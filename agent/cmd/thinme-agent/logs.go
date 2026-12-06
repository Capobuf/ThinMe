package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/eclipse/paho.golang/paho"
)

// logs.read (issue #41): a bounded window of the agent service's journal, only known technical events, redacted
// on the device. Fixed limits: 100 events, 32 KiB of entries, 5 s.
const (
	logWindow     = 100
	logBudget     = 32 * 1024
	logTimeout    = 5 * time.Second
	logMessageMax = 512
	// journalctl output read at most: 100 events with journald's 48 KiB line limit, plus their fields.
	journalReadMax = 8 << 20
)

type logEntry struct {
	Time     string `json:"time"`
	Source   string `json:"source"`
	Priority *int   `json:"priority,omitempty"`
	Message  string `json:"message"`
}

type logsPayload struct {
	CommandID string     `json:"commandId"`
	Entries   []logEntry `json:"entries"`
	Truncated bool       `json:"truncated"`
	Omitted   int        `json:"omitted"`
}

// readJournal is replaced in the tests.
var readJournal = func(ctx context.Context) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, logTimeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, "journalctl", "--unit=thinme-agent.service", "--no-pager", "--output=json",
		"-n", strconv.Itoa(logWindow))
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("journalctl: %w", err)
	}
	out, readErr := io.ReadAll(io.LimitReader(stdout, journalReadMax+1))
	if len(out) > journalReadMax {
		_ = cmd.Process.Kill()
	}
	waitErr := cmd.Wait()
	switch {
	case ctx.Err() != nil:
		return nil, errors.New("journalctl: tempo scaduto (5 s)")
	case len(out) > journalReadMax:
		return nil, errors.New("journalctl: output oltre il limite")
	case readErr != nil:
		return nil, fmt.Errorf("journalctl: %w", readErr)
	case waitErr != nil:
		return nil, fmt.Errorf("journalctl: %w", waitErr)
	}
	return out, nil
}

// journalEntry holds the journal fields used. MESSAGE stays raw: journald writes a non-UTF-8 one as a byte array.
type journalEntry struct {
	Realtime   string          `json:"__REALTIME_TIMESTAMP"`
	Priority   string          `json:"PRIORITY"`
	Comm       string          `json:"_COMM"`
	PID        string          `json:"_PID"`
	Identifier string          `json:"SYSLOG_IDENTIFIER"`
	Message    json.RawMessage `json:"MESSAGE"`
}

var (
	// The prefix of the agent's log.Logger: device id, then date and time (journald has its own time).
	agentPrefix = regexp.MustCompile(`^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12} )?\d{4}/\d\d/\d\d \d\d:\d\d:\d\d `)
	// The agent's own messages (logger calls in this package). Anything else it writes is not exported.
	knownAgentMessage = regexp.MustCompile(`^(?:` +
		`(?:connected|stopped|command dropped: queue full)$` +
		`|(?:assist|preflight|cleanup|desktop|inventory|rdp|logs|start|build hello|subscribe to commands|connection failed|client error|adoption not available|remote assistance not available|publish [a-z ]+): ` +
		`|(?:refused command|command|result of|save result of|state of|account|disconnected by broker:) ` +
		`|[a-z]+\.[a-z]+ [0-9a-f-]{36}, revision \d+$)`)
	uuidText = regexp.MustCompile(`[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}`)
	// Words that name a secret, and crypt(3) hashes.
	secretText = regexp.MustCompile(`(?i)passw|secret|token|bearer|authoriz|credential|private.?key|api.?key|cookie|\$[0-9a-z]{1,2}\$`)
	longWord   = regexp.MustCompile(`[A-Za-z0-9_+/=-]{20,}`)
)

// tokenLike reports a long word mixing upper case, lower case and digits, as random passwords and keys do; names
// such as gnome-remote-desktop-daemon and UUIDs do not.
func tokenLike(message string) bool {
	for _, w := range longWord.FindAllString(uuidText.ReplaceAllString(message, " "), -1) {
		if strings.ContainsAny(w, "ABCDEFGHIJKLMNOPQRSTUVWXYZ") && strings.ContainsAny(w, "abcdefghijklmnopqrstuvwxyz") &&
			strings.ContainsAny(w, "0123456789") {
			return true
		}
	}
	return false
}

// sanitize returns the message to export, or false when it is not a known event or might carry a secret.
func sanitize(source, message string) (string, bool) {
	if source == "thinme-agent" {
		message = agentPrefix.ReplaceAllString(message, "")
		if !knownAgentMessage.MatchString(message) {
			return "", false
		}
	}
	if message == "" || !utf8.ValidString(message) || secretText.MatchString(message) || tokenLike(message) {
		return "", false
	}
	for _, r := range message {
		if unicode.IsControl(r) {
			return "", false
		}
	}
	if utf8.RuneCountInString(message) > logMessageMax {
		message = string([]rune(message)[:logMessageMax-1]) + "…"
	}
	return message, true
}

// parseJournal turns journalctl --output=json (oldest first) into entries, newest first, within the budget.
// Only the agent's own process and systemd's messages about the unit are sources; the rest is counted as omitted.
func parseJournal(out []byte) (entries []logEntry, truncated bool, omitted int) {
	entries = []logEntry{}
	var lines [][]byte
	for line := range bytes.Lines(out) {
		if line = bytes.TrimSpace(line); len(line) > 0 {
			lines = append(lines, line)
		}
	}
	if len(lines) > logWindow {
		lines = lines[len(lines)-logWindow:]
	}
	size := 2 // the brackets of the JSON array; each entry adds a comma
	for i := len(lines) - 1; i >= 0; i-- {
		var j journalEntry
		var message string
		if json.Unmarshal(lines[i], &j) != nil || json.Unmarshal(j.Message, &message) != nil {
			omitted++
			continue
		}
		source := ""
		switch {
		case j.Comm == "thinme-agent":
			source = "thinme-agent"
		case j.PID == "1" && j.Identifier == "systemd":
			source = "systemd"
		}
		micros, err := strconv.ParseInt(j.Realtime, 10, 64)
		message, ok := sanitize(source, message)
		if source == "" || err != nil || !ok {
			omitted++
			continue
		}
		e := logEntry{Time: time.UnixMicro(micros).UTC().Format(time.RFC3339Nano), Source: source, Message: message}
		if p, err := strconv.Atoi(j.Priority); err == nil && p >= 0 && p <= 7 {
			e.Priority = &p
		}
		encoded, _ := json.Marshal(e)
		if size+len(encoded)+1 > logBudget {
			truncated = true
			break
		}
		size += len(encoded) + 1
		entries = append(entries, e)
	}
	return entries, truncated, omitted
}

// publishLogs reads the journal and sends the snapshot for this command, not retained.
func (d *device) publishLogs(ctx context.Context, commandID string) error {
	out, err := readJournal(ctx)
	if err != nil {
		return err
	}
	p := logsPayload{CommandID: commandID}
	p.Entries, p.Truncated, p.Omitted = parseJournal(out)
	d.mu.Lock()
	cm := d.cm
	d.mu.Unlock()
	if cm == nil {
		return errors.New("non connesso al broker")
	}
	data, err := statusMessage("status.logs", p)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err = cm.Publish(ctx, &paho.Publish{Topic: "thinme/v1/devices/" + d.id + "/status", QoS: 1, Payload: data})
	return err
}
