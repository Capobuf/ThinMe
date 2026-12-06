package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/url"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"
)

// Commands and results follow protocol/v1/command.schema.json and result.schema.json; commands_test.go
// checks this code against their fixtures.

type commandMessage struct {
	SchemaVersion int       `json:"schemaVersion"`
	Type          string    `json:"type"`
	CommandID     string    `json:"commandId"`
	ExpiresAt     time.Time `json:"expiresAt"`
	Revision      int       `json:"revision"`
	Payload       struct {
		Config      map[string]any `json:"config"`
		Credentials *passwords     `json:"credentials"`
		assistRequest
		updateRequest
		// command.query: the commands asked about.
		CommandIDs []string `json:"commandIds"`
	} `json:"payload"`
}

// Control messages answer at once, outside the command queue (SPEC 12.6).
const (
	ackType   = "result.ack"
	queryType = "command.query"
	// The most commands a query may list (protocol/v1/command.schema.json).
	maxQueried = 50
)

// lanes says which commands may run together (protocol/v1/lanes.json, checked by the tests): two conflict when they
// are in the same lane or either is exclusive. Diagnostic commands have their own worker; the others share one.
var lanes = map[string]string{
	"logs.read":         "diagnostic",
	"logs.follow":       "diagnostic",
	"inventory.refresh": "diagnostic",
	"config.apply":      "modification",
	"assist.open":       "modification",
	"assist.close":      "modification",
	"device.adopt":      "exclusive",
	"device.reboot":     "exclusive",
	"device.shutdown":   "exclusive",
	"agent.restart":     "exclusive",
	"agent.update":      "exclusive",
}

// passwords are crypt(3) SHA-512 hashes: the server never sends a password in plain text.
type passwords struct {
	Admin string `json:"adminPasswordHash"`
	User  string `json:"userPasswordHash,omitempty"`
}

type result struct {
	State         string       `json:"state"`
	Phase         string       `json:"phase,omitempty"`
	PendingReboot *bool        `json:"pendingReboot,omitempty"`
	PendingLogout *bool        `json:"pendingLogout,omitempty"`
	Error         *resultError `json:"error,omitempty"`
}

type resultError struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type resultMessage struct {
	envelope
	CommandID string `json:"commandId"`
}

var (
	uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	hashPattern = regexp.MustCompile(`^\$6\$(rounds=[0-9]{4,9}\$)?[./0-9A-Za-z]{1,16}\$[./0-9A-Za-z]{86}$`)
	// The credential goes to a terminal one line each: no line breaks or other control characters.
	assistUserPattern     = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)
	assistPasswordPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{22,128}$`)
)

// decodeCommand returns the command and an error if it is not one this agent may run.
// The command id is returned when it could be read, so the refusal can be reported.
func decodeCommand(data []byte) (commandMessage, error) {
	var c commandMessage
	if err := json.Unmarshal(data, &c); err != nil {
		return c, err
	}
	switch {
	case c.SchemaVersion != 1:
		return c, fmt.Errorf("schemaVersion %d non supportata", c.SchemaVersion)
	case !uuidPattern.MatchString(c.CommandID):
		return c, fmt.Errorf("commandId non valido")
	case c.ExpiresAt.IsZero():
		return c, fmt.Errorf("scadenza mancante")
	}
	switch c.Type {
	case "device.adopt", "config.apply":
		if c.Revision < 1 || c.Payload.Config == nil {
			return c, fmt.Errorf("revisione o configurazione mancanti")
		}
		if c.Type == "device.adopt" && c.Payload.Credentials == nil {
			return c, fmt.Errorf("password mancanti")
		}
	case "device.reboot", "device.shutdown", "agent.restart", "assist.close", "inventory.refresh", "logs.read", "logs.follow", ackType:
		// A power command never carries configuration.
		if c.Revision != 0 || c.Payload.Config != nil || c.Payload.Credentials != nil || c.Payload.assistRequest != (assistRequest{}) || c.Payload.CommandIDs != nil {
			return c, fmt.Errorf("il comando %s non ha revisione né configurazione", c.Type)
		}
	case queryType:
		ids := c.Payload.CommandIDs
		seen := map[string]bool{}
		for _, id := range ids {
			if !uuidPattern.MatchString(id) || seen[id] {
				return c, errors.New("richiesta di stato non valida")
			}
			seen[id] = true
		}
		if c.Revision != 0 || c.Payload.Config != nil || c.Payload.Credentials != nil || c.Payload.assistRequest != (assistRequest{}) ||
			len(ids) == 0 || len(ids) > maxQueried {
			return c, errors.New("richiesta di stato non valida")
		}
	case "agent.update":
		u := c.Payload.updateRequest
		if c.Revision != 0 || c.Payload.Config != nil || c.Payload.Credentials != nil || c.Payload.CommandIDs != nil || c.Payload.assistRequest != (assistRequest{}) ||
			!debVersionPattern.MatchString(u.Version) || !sha256Pattern.MatchString(u.SHA256) {
			return c, errors.New("richiesta di aggiornamento non valida")
		}
	case "assist.open":
		a := c.Payload.assistRequest
		if c.Revision != 0 || c.Payload.Config != nil || c.Payload.Credentials != nil || c.Payload.CommandIDs != nil || a.ViewOnly == nil ||
			!assistUserPattern.MatchString(a.Username) || !assistPasswordPattern.MatchString(a.Password) {
			return c, errors.New("richiesta di assistenza non valida")
		}
	default:
		return c, fmt.Errorf("tipo di comando %q non supportato", c.Type)
	}
	if c.Type != "agent.update" && c.Payload.updateRequest != (updateRequest{}) {
		return c, fmt.Errorf("il comando %s non porta un aggiornamento", c.Type)
	}
	if p := c.Payload.Credentials; p != nil {
		if !hashPattern.MatchString(p.Admin) || (p.User != "" && !hashPattern.MatchString(p.User)) {
			return c, fmt.Errorf("formato delle password non valido")
		}
	}
	return c, nil
}

func failed(code, phase string, err error) result {
	message := err.Error()
	if len(message) > 500 {
		message = message[:497] + "..."
	}
	return result{State: "failed", Phase: phase, Error: &resultError{Code: code, Message: message}}
}

// state is the agent's own record, root-only next to its credentials. It survives restarts and reboots:
// the server never has to replay anything.
type state struct {
	// The identity this state belongs to: after a revocation and a new enrollment it starts over.
	DeviceID        string         `json:"deviceId"`
	Adopted         bool           `json:"adopted"`
	AppliedRevision int            `json:"appliedRevision"`
	Config          map[string]any `json:"config,omitempty"`
	// Hashes last set by the agent: a password is set again only when the server sends another one.
	AdminHash string `json:"adminHash,omitempty"`
	UserHash  string `json:"userHash,omitempty"`
	// Accounts the agent created, by name: same name with another UID is somebody else's account.
	Managed map[string]int `json:"managed,omitempty"`
	// Boot in which a setting that needs a reboot was applied.
	RebootBoot string `json:"rebootBoot,omitempty"`
	// Last change of the RDP session's files: a client started before it runs the previous configuration.
	RDPChangedAt time.Time `json:"rdpChangedAt,omitzero"`
	// What a session of the operativo reads only at login (profile link, language, kiosk), and the sessions
	// of the boot in which it last changed: they still run the previous one.
	SessionPolicy  string   `json:"sessionPolicy,omitempty"`
	LogoutBoot     string   `json:"logoutBoot,omitempty"`
	LogoutSessions []string `json:"logoutSessions,omitempty"`
	// Command started and not finished: after a crash it is reported as interrupted, never run again.
	// Running is a modification or exclusive command (empty type: an agent before 0.12, taken as exclusive),
	// Diagnostic one of the diagnostic worker.
	Running     string `json:"running,omitempty"`
	RunningType string `json:"runningType,omitempty"`
	Diagnostic  string `json:"diagnostic,omitempty"`
	// Boot in which the running power command called systemctl, and its type (empty = device.reboot, saved by
	// agents before 0.4.2): resume reports its result.
	RebootFrom string `json:"rebootFrom,omitempty"`
	Power      string `json:"power,omitempty"`
	// agent.update: the version the helper installs; the agent that starts next reports the update.
	UpdateTo string    `json:"updateTo,omitempty"`
	Adoption *adoption `json:"adoption,omitempty"`
	// Final results: each one is sent again at every connection until the manager confirms it saved it (result.ack);
	// confirmed ones stay a while, so a duplicate command gets the same answer instead of running again.
	Done []done `json:"done,omitempty"`
}

// done is a final result. Agents before 0.11 kept "sent" (the broker's PUBACK, not the manager's): those results
// load as not confirmed and are sent again once.
type done struct {
	CommandID string `json:"commandId"`
	Result    result `json:"result"`
	Acked     bool   `json:"acked,omitempty"`
}

const (
	// Confirmed results kept for duplicates, the oldest leave first.
	keepAcked = 50
	// Unconfirmed results are never dropped: past this many the agent starts nothing new (busy) until the manager
	// confirms some, so the state file stays bounded.
	maxUnacked = 100
)

// device runs the commands of one identity in arrival order: one at a time in each worker (see lanes).
type device struct {
	id       string
	password string
	manager  *url.URL
	path     string
	bootID   string
	logger   *log.Logger
	queue    chan []byte
	// Diagnostic commands: they run beside a modification, never beside an exclusive command.
	diag chan []byte
	// Control messages (result.ack, command.query): never behind a running command.
	control chan []byte

	mu    sync.Mutex // guards state, cm, rdp and followCancel
	state state
	cm    *autopaho.ConnectionManager
	rdp   *rdpStatus // last observed RDP session state
	// The hello of the current connection, sent again when pendingLogout changes.
	announced *helloPayload
	// Ends the running logs.follow.
	followCancel context.CancelFunc
}

func loadDevice(c credentials, path, bootID string, manager *url.URL) (*device, error) {
	logger := log.New(os.Stderr, c.DeviceID+" ", log.LstdFlags)
	d := &device{id: c.DeviceID, password: c.Password, manager: manager, path: path, bootID: bootID, logger: logger, queue: make(chan []byte, 8), diag: make(chan []byte, 8), control: make(chan []byte, 32)}
	d.state.DeviceID = c.DeviceID
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return d, nil
	}
	if err == nil {
		err = json.Unmarshal(data, &d.state)
	}
	if err != nil {
		return nil, fmt.Errorf("state %s: %w", path, err)
	}
	if d.state.DeviceID != c.DeviceID {
		logger.Printf("state of %s ignored: new identity", d.state.DeviceID)
		d.state = state{DeviceID: c.DeviceID}
	}
	return d, nil
}

// statePath keeps one state file per credentials file: /var/lib/thinme/credentials.state (JSON, 0600).
// Not .json, so a glob of credentials files (the development simulator) does not match it.
func statePath(credentialsPath string) string {
	return strings.TrimSuffix(credentialsPath, ".json") + ".state"
}

// save must be called with d.mu held. Losing the state would lose the adoption markers: a failed write
// stops the command.
func (d *device) save() error {
	return writeJSON(d.path, d.state)
}

func (d *device) update(change func(*state)) error {
	d.mu.Lock()
	defer d.mu.Unlock()
	change(&d.state)
	return d.save()
}

// publishHello sends the hello of the current connection with the agent's current state; it stays retained.
func (d *device) publishHello(ctx context.Context) error {
	logout := d.pendingLogout()
	d.mu.Lock()
	cm, h := d.cm, d.announced
	if h != nil {
		h.Adopted, h.AppliedRevision, h.PendingReboot, h.PendingLogout = d.state.Adopted, d.state.AppliedRevision, d.state.RebootBoot == d.bootID, logout
		// Applied by an agent without the desktop policy (before slice 06): the server sends the revision again.
		if d.state.SessionPolicy == "" {
			h.AppliedRevision = 0
		}
	}
	var hello []byte
	var err error
	if h != nil {
		hello, err = statusMessage("status.hello", *h)
	}
	d.mu.Unlock()
	if cm == nil || h == nil || err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err = cm.Publish(ctx, &paho.Publish{Topic: "thinme/v1/devices/" + d.id + "/status", QoS: 1, Retain: true, Payload: hello})
	return err
}

// resume settles what the previous run left: an adoption that rebooted is verified and reported, a reboot or
// shutdown succeeded only in another boot, an agent restart in this new process; any other unfinished command
// is reported as interrupted. Nothing is executed again.
func (d *device) resume() {
	d.mu.Lock()
	id, a, rebootFrom, power, diagnostic := d.state.Running, d.state.Adoption, d.state.RebootFrom, d.state.Power, d.state.Diagnostic
	d.mu.Unlock()
	if diagnostic != "" {
		d.finish(diagnostic, failed("interrupted", "", errors.New("comando interrotto (riavvio o arresto dell'agent): riprova dalla console")))
	}
	if id == "" {
		return
	}
	if a != nil && a.CommandID == id && a.Phase == "reboot" && a.RebootFrom != d.bootID {
		d.finish(id, d.verifyAdoption(a))
		return
	}
	if rebootFrom != "" {
		switch {
		case power == "agent.update":
			d.resumeUpdate(id)
		case power == "agent.restart" || rebootFrom != d.bootID:
			d.finish(id, result{State: "succeeded"})
		case power == "device.shutdown":
			d.finish(id, failed("interrupted", "shutdown", errors.New("l'agent è ripartito senza un nuovo avvio del sistema: lo spegnimento non è avvenuto")))
		default:
			d.finish(id, failed("interrupted", "reboot", errors.New("l'agent è ripartito senza un nuovo avvio del sistema: il riavvio non è avvenuto")))
		}
		return
	}
	phase := ""
	if a != nil && a.CommandID == id {
		phase = a.Phase
	}
	d.finish(id, failed("interrupted", phase, fmt.Errorf("comando interrotto (riavvio o arresto dell'agent): riprova dalla console; le fasi già completate non si ripetono")))
}

// receive is called by the MQTT client: it must not block. A command dropped here is never accepted: the manager
// expires it; a dropped query or ack is asked or sent again by the manager.
func (d *device) receive(payload []byte) {
	var head struct {
		Type string `json:"type"`
	}
	queue := d.queue
	if json.Unmarshal(payload, &head) == nil {
		switch {
		case head.Type == ackType || head.Type == queryType:
			queue = d.control
		case lanes[head.Type] == "diagnostic":
			queue = d.diag
		}
	}
	select {
	case queue <- payload:
	default:
		d.logger.Printf("%s dropped: queue full", head.Type)
	}
}

func (d *device) work(ctx context.Context, queue <-chan []byte) {
	for {
		select {
		case <-ctx.Done():
			return
		case payload := <-queue:
			d.handle(ctx, payload)
		}
	}
}

// answer handles control messages: they only read or mark the agent's records, so a running command never delays them.
func (d *device) answer(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case payload := <-d.control:
			c, err := decodeCommand(payload)
			if err != nil {
				d.logger.Printf("refused %s %s: %v", c.Type, c.CommandID, err)
				continue
			}
			if c.Type == ackType {
				d.acked(c.CommandID)
				continue
			}
			if time.Now().After(c.ExpiresAt) {
				continue // the manager stopped waiting: it asks again if it still needs to
			}
			if err := d.publishStatus(ctx, c.CommandID, d.known(c.Payload.CommandIDs)); err != nil {
				d.logger.Printf("answer query %s: %v", c.CommandID, err)
			}
		}
	}
}

// acked marks a final result as saved by the manager; only the latest confirmed ones are kept.
func (d *device) acked(commandID string) {
	err := d.update(func(s *state) {
		confirmed := 0
		for i := len(s.Done) - 1; i >= 0; i-- {
			if s.Done[i].CommandID == commandID {
				s.Done[i].Acked = true
			}
			if s.Done[i].Acked {
				if confirmed++; confirmed > keepAcked {
					s.Done = append(s.Done[:i], s.Done[i+1:]...)
				}
			}
		}
	})
	if err != nil {
		d.logger.Printf("save ack of %s: %v", commandID, err)
	}
}

// knownCommand is what the agent knows of one queried command (protocol/v1/result.schema.json, known).
type knownCommand struct {
	CommandID string `json:"commandId"`
	result
}

type statusPayload struct {
	BootID   string         `json:"bootId"`
	Commands []knownCommand `json:"commands"`
}

// known reads the records: the running command, a kept final result, or unknown (never "not run").
func (d *device) known(ids []string) statusPayload {
	d.mu.Lock()
	defer d.mu.Unlock()
	s := statusPayload{BootID: d.bootID, Commands: make([]knownCommand, 0, len(ids))}
	for _, id := range ids {
		k := knownCommand{CommandID: id, result: result{State: "unknown"}}
		if id == d.state.Diagnostic {
			k.State = "running"
		}
		if id == d.state.Running {
			k.State = "running"
			if a := d.state.Adoption; a != nil && a.CommandID == id {
				k.Phase = a.Phase
			} else if d.state.RebootFrom != "" {
				k.Phase = powerCommands[d.state.Power].phase
				if d.state.Power == "" {
					k.Phase = "reboot"
				}
				if d.state.Power == "agent.update" {
					k.Phase = "install"
				}
			}
		}
		for _, r := range d.state.Done {
			if r.CommandID == id {
				k.result = r.Result
			}
		}
		s.Commands = append(s.Commands, k)
	}
	return s
}

func (d *device) unacked() int {
	d.mu.Lock()
	defer d.mu.Unlock()
	n := 0
	for _, r := range d.state.Done {
		if !r.Acked {
			n++
		}
	}
	return n
}

func (d *device) handle(ctx context.Context, payload []byte) {
	c, err := decodeCommand(payload)
	if err != nil {
		d.logger.Printf("refused command %s: %v", c.CommandID, err)
		if uuidPattern.MatchString(c.CommandID) {
			d.finish(c.CommandID, failed("invalid", "", err))
		}
		return
	}
	d.mu.Lock()
	for _, r := range d.state.Done {
		if r.CommandID == c.CommandID {
			d.mu.Unlock()
			d.progress(ctx, c.CommandID, r.Result) // a duplicate: the same answer again
			return
		}
	}
	running, diagnostic := d.state.Running, d.state.Diagnostic
	d.mu.Unlock()
	if running == c.CommandID || diagnostic == c.CommandID {
		return // a copy of the command in progress: its result comes when it ends (a reboot's after the reboot)
	}
	if n := d.unacked(); n >= maxUnacked {
		// Not recorded: there is no room. The manager expires the command if this answer is lost.
		d.progress(ctx, c.CommandID, failed("busy", "", fmt.Errorf("%d esiti in attesa di conferma dal manager: comando non avviato", n)))
		return
	}
	if time.Now().After(c.ExpiresAt) {
		d.finish(c.CommandID, result{State: "expired"})
		return
	}
	if r, ok := d.claim(c); !ok {
		d.finish(c.CommandID, r)
		return
	}
	d.progress(ctx, c.CommandID, result{State: "accepted"})
	d.logger.Printf("%s %s, revision %d", c.Type, c.CommandID, c.Revision)
	switch c.Type {
	case "device.adopt":
		if r, final := d.adopt(ctx, c); final {
			d.finish(c.CommandID, r)
		}
	case "config.apply":
		d.finish(c.CommandID, d.apply(ctx, c))
	case "device.reboot", "device.shutdown", "agent.restart":
		if r, final := d.power(ctx, c); final {
			d.finish(c.CommandID, r)
		}
	case "agent.update":
		if r, final := d.upgrade(ctx, c); final {
			d.finish(c.CommandID, r)
		}
	case "assist.open":
		d.finish(c.CommandID, d.openAssist(ctx, c))
	case "assist.close":
		d.finish(c.CommandID, d.stopAssist(ctx))
	case "inventory.refresh":
		if err := d.publishInventory(ctx); err != nil {
			d.finish(c.CommandID, failed("publish", "", err))
		} else {
			d.finish(c.CommandID, result{State: "succeeded"})
		}
	case "logs.read", "logs.follow":
		d.stopFollow() // a newer request replaces the snapshot the follow extends
		cursor, err := d.publishLogs(ctx, c.CommandID)
		if err != nil {
			d.finish(c.CommandID, failed("apply", "", err))
			return
		}
		if c.Type == "logs.follow" {
			d.startFollow(ctx, c.CommandID, cursor)
		}
		d.finish(c.CommandID, result{State: "succeeded"})
	}
}

// claim records the command as started, unless one it may not run with is (lanes): checked and saved under one
// lock, so the two workers never both start conflicting commands.
func (d *device) claim(c commandMessage) (result, bool) {
	d.mu.Lock()
	defer d.mu.Unlock()
	s := &d.state
	lane := lanes[c.Type]
	switch {
	// The worker of the others is free again unless a reboot command (adoption or power command) waits for its result.
	case lane != "diagnostic" && s.Running != "":
		return failed("busy", "", errors.New("riavvio o spegnimento in corso: comando non avviato")), false
	case lane == "diagnostic" && s.Running != "" && lanes[s.RunningType] != "modification":
		return failed("busy", "", errors.New("riavvio, spegnimento o configurazione della postazione in corso: comando non avviato")), false
	case lane == "exclusive" && s.Diagnostic != "":
		return failed("busy", "", errors.New("lettura diagnostica in corso: comando non avviato, riprova al suo termine")), false
	}
	before := *s
	if lane == "diagnostic" {
		s.Diagnostic = c.CommandID
	} else {
		s.Running, s.RunningType = c.CommandID, c.Type
	}
	if err := d.save(); err != nil {
		*s = before
		return failed("apply", "", err), false
	}
	return result{}, true
}

// systemctl is replaced in the tests.
var systemctl = func(args ...string) error { return run("", "systemctl", args...) }

// powerCommands: the phase each power command reports and what it asks systemd. The restart does not wait for
// its job: it stops this process and, with it, systemctl.
var powerCommands = map[string]struct {
	phase string
	args  []string
}{
	"device.reboot":   {"reboot", []string{"reboot"}},
	"device.shutdown": {"shutdown", []string{"poweroff"}},
	"agent.restart":   {"restart", []string{"--no-block", "restart", "thinme-agent.service"}},
}

// power asks systemd for a clean reboot, shutdown or agent restart. The boot is saved first: resume reports a
// reboot from the next boot, an agent restart from the new process; an agent that restarts in the same boot
// reports a reboot or shutdown as not happened. A shutdown succeeds once systemd accepted the poweroff: a device
// that is off cannot confirm anything later.
func (d *device) power(ctx context.Context, c commandMessage) (result, bool) {
	p := powerCommands[c.Type]
	d.mu.Lock()
	adopted := d.state.Adopted
	d.mu.Unlock()
	if !adopted {
		return failed("not_adopted", "", errors.New("il dispositivo non è adottato")), true
	}
	if err := d.update(func(s *state) { s.RebootFrom, s.Power = d.bootID, c.Type }); err != nil {
		return failed("apply", p.phase, err), true
	}
	d.progress(ctx, c.CommandID, result{State: "running", Phase: p.phase})
	if err := systemctl(p.args...); err != nil {
		return failed("apply", p.phase, err), true
	}
	if c.Type == "device.shutdown" {
		return result{State: "succeeded", Phase: p.phase}, true
	}
	return result{}, false
}

// progress sends a state that is not recorded again: intermediate, or an answer already kept in Done.
func (d *device) progress(ctx context.Context, commandID string, r result) {
	if err := d.publish(ctx, commandID, r); err != nil {
		d.logger.Printf("publish %s %s: %v", r.State, commandID, err)
	}
}

// finish records the final result before sending it: it is kept until the manager confirms it saved it.
func (d *device) finish(commandID string, r result) {
	err := d.update(func(s *state) {
		if s.Running == commandID {
			s.Running, s.RunningType, s.RebootFrom, s.Power, s.UpdateTo = "", "", "", "", ""
		}
		if s.Diagnostic == commandID {
			s.Diagnostic = ""
		}
		s.Done = append(s.Done, done{CommandID: commandID, Result: r})
	})
	if err != nil {
		d.logger.Printf("save result of %s: %v", commandID, err)
	}
	d.logger.Printf("command %s: %s", commandID, r.State)
	d.flush(context.Background())
}

// flush sends the final results the manager has not confirmed yet. The broker's PUBACK proves nothing here: the
// manager may restart before saving, so only its result.ack ends the resending.
func (d *device) flush(ctx context.Context) {
	d.mu.Lock()
	var unacked []done
	for _, r := range d.state.Done {
		if !r.Acked {
			unacked = append(unacked, r)
		}
	}
	d.mu.Unlock()
	for _, r := range unacked {
		if err := d.publish(ctx, r.CommandID, r.Result); err != nil {
			d.logger.Printf("result of %s not sent yet: %v", r.CommandID, err)
			return
		}
	}
}

func (d *device) publish(ctx context.Context, commandID string, r result) error {
	return d.publishResult(ctx, commandID, "command.result", r)
}

// publishStatus answers a command.query, with the query's id.
func (d *device) publishStatus(ctx context.Context, queryID string, s statusPayload) error {
	return d.publishResult(ctx, queryID, "command.status", s)
}

func (d *device) publishResult(ctx context.Context, commandID, kind string, payload any) error {
	d.mu.Lock()
	cm := d.cm
	d.mu.Unlock()
	if cm == nil {
		return autopaho.ConnectionDownError
	}
	data, err := json.Marshal(resultMessage{
		envelope:  envelope{SchemaVersion: 1, MessageID: newUUID(), Type: kind, Timestamp: time.Now().UTC().Format(time.RFC3339), Payload: payload},
		CommandID: commandID,
	})
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err = cm.Publish(ctx, &paho.Publish{Topic: "thinme/v1/devices/" + d.id + "/result", QoS: 1, Payload: data})
	return err
}

func (d *device) connected(cm *autopaho.ConnectionManager) {
	d.mu.Lock()
	d.cm = cm
	d.mu.Unlock()
}
