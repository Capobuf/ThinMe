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
	} `json:"payload"`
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
	case "device.reboot", "device.shutdown", "agent.restart", "assist.close", "inventory.refresh", "logs.read", "logs.follow":
		// A power command never carries configuration.
		if c.Revision != 0 || c.Payload.Config != nil || c.Payload.Credentials != nil || c.Payload.assistRequest != (assistRequest{}) {
			return c, fmt.Errorf("il comando %s non ha revisione né configurazione", c.Type)
		}
	case "assist.open":
		a := c.Payload.assistRequest
		if c.Revision != 0 || c.Payload.Config != nil || c.Payload.Credentials != nil || a.ViewOnly == nil ||
			!assistUserPattern.MatchString(a.Username) || !assistPasswordPattern.MatchString(a.Password) {
			return c, errors.New("richiesta di assistenza non valida")
		}
	default:
		return c, fmt.Errorf("tipo di comando %q non supportato", c.Type)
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
	Running string `json:"running,omitempty"`
	// Boot in which the running power command called systemctl, and its type (empty = device.reboot, saved by
	// agents before 0.4.2): resume reports its result.
	RebootFrom string    `json:"rebootFrom,omitempty"`
	Power      string    `json:"power,omitempty"`
	Adoption   *adoption `json:"adoption,omitempty"`
	// Final results of the latest commands: a duplicate gets the same answer, an unsent one goes at the
	// next connection.
	Done []done `json:"done,omitempty"`
}

type done struct {
	CommandID string `json:"commandId"`
	Result    result `json:"result"`
	Sent      bool   `json:"sent"`
}

const keepResults = 20

// device runs the commands of one identity, one at a time, in arrival order.
type device struct {
	id       string
	password string
	manager  *url.URL
	path     string
	bootID   string
	logger   *log.Logger
	queue    chan []byte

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
	d := &device{id: c.DeviceID, password: c.Password, manager: manager, path: path, bootID: bootID, logger: logger, queue: make(chan []byte, 8)}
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
	id, a, rebootFrom, power := d.state.Running, d.state.Adoption, d.state.RebootFrom, d.state.Power
	d.mu.Unlock()
	if id == "" {
		return
	}
	if a != nil && a.CommandID == id && a.Phase == "reboot" && a.RebootFrom != d.bootID {
		d.finish(id, d.verifyAdoption(a))
		return
	}
	if rebootFrom != "" {
		switch {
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

// receive is called by the MQTT client: it must not block.
func (d *device) receive(payload []byte) {
	select {
	case d.queue <- payload:
	default:
		d.logger.Print("command dropped: queue full")
	}
}

func (d *device) work(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case payload := <-d.queue:
			d.handle(ctx, payload)
		}
	}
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
	for i, r := range d.state.Done {
		if r.CommandID == c.CommandID {
			d.state.Done[i].Sent = false // a duplicate: the same answer again
			d.mu.Unlock()
			d.flush(ctx)
			return
		}
	}
	running := d.state.Running // only between a reboot command (adoption or power command) and its result
	d.mu.Unlock()
	if running == c.CommandID {
		return // a copy of the command itself: its result comes after the reboot
	}
	busy := running != ""
	if busy {
		d.finish(c.CommandID, failed("apply", "", errors.New("riavvio o spegnimento in corso")))
		return
	}
	if time.Now().After(c.ExpiresAt) {
		d.finish(c.CommandID, result{State: "expired"})
		return
	}
	if err := d.update(func(s *state) { s.Running = c.CommandID }); err != nil {
		d.finish(c.CommandID, failed("apply", "", err))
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

// progress sends an intermediate state; it is not kept if the connection is down.
func (d *device) progress(ctx context.Context, commandID string, r result) {
	if err := d.publish(ctx, commandID, r); err != nil {
		d.logger.Printf("publish %s %s: %v", r.State, commandID, err)
	}
}

// finish records the final result before sending it, so it survives until the broker has it.
func (d *device) finish(commandID string, r result) {
	err := d.update(func(s *state) {
		if s.Running == commandID {
			s.Running, s.RebootFrom, s.Power = "", "", ""
		}
		s.Done = append(s.Done, done{CommandID: commandID, Result: r})
		if len(s.Done) > keepResults {
			s.Done = s.Done[len(s.Done)-keepResults:]
		}
	})
	if err != nil {
		d.logger.Printf("save result of %s: %v", commandID, err)
	}
	d.logger.Printf("command %s: %s", commandID, r.State)
	d.flush(context.Background())
}

// flush sends the final results the broker has not acknowledged yet.
func (d *device) flush(ctx context.Context) {
	d.mu.Lock()
	var unsent []done
	for _, r := range d.state.Done {
		if !r.Sent {
			unsent = append(unsent, r)
		}
	}
	d.mu.Unlock()
	for _, r := range unsent {
		if err := d.publish(ctx, r.CommandID, r.Result); err != nil {
			d.logger.Printf("result of %s not sent yet: %v", r.CommandID, err)
			return
		}
		_ = d.update(func(s *state) {
			for i := range s.Done {
				if s.Done[i].CommandID == r.CommandID {
					s.Done[i].Sent = true
				}
			}
		})
	}
}

func (d *device) publish(ctx context.Context, commandID string, r result) error {
	d.mu.Lock()
	cm := d.cm
	d.mu.Unlock()
	if cm == nil {
		return autopaho.ConnectionDownError
	}
	data, err := json.Marshal(resultMessage{
		envelope:  envelope{SchemaVersion: 1, MessageID: newUUID(), Type: "command.result", Timestamp: time.Now().UTC().Format(time.RFC3339), Payload: r},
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
