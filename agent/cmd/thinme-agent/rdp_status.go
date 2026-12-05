package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/eclipse/paho.golang/paho"
)

// The RDP session state comes from evidence, never from the process alone (SPEC §04, §12.3): the user
// unit's state and restarts, the client's TCP connection to the server, the file Remmina writes after a
// login, and the FreeRDP error codes in the unit's journal (G-27: errors go to stderr, unbuffered).

const rdpCheckInterval = 5 * time.Second

// rdpStatus follows protocol/v1/status.schema.json (status.rdp).
type rdpStatus struct {
	State          string   `json:"state"`
	Since          string   `json:"since"`
	Restarts       int      `json:"restarts"`
	PendingRestart bool     `json:"pendingRestart"`
	LastError      rdpError `json:"lastError,omitzero"`
}

type rdpError struct {
	Code string `json:"code"`
	At   string `json:"at"`
}

// errorCode matches FreeRDP's codes in its log lines; the rest of a line (user names in TRACE, addresses)
// never leaves the device. The certificate lines are those observed in the lab (C1).
var errorCode = regexp.MustCompile(`\b(ERRCONNECT|ERRINFO)_[A-Z0-9_]+\b|certificate_name_mismatch|NEW HOST IDENTIFICATION`)

// lastErrorCode returns the latest error code in journalctl -o short-unix output, with its time.
func lastErrorCode(journal string) (code string, at time.Time) {
	for line := range strings.Lines(journal) {
		stamp, message, ok := strings.Cut(line, " ")
		match := errorCode.FindString(message)
		seconds, err := strconv.ParseFloat(stamp, 64)
		if !ok || match == "" || err != nil || strings.HasSuffix(match, "_SUCCESS") {
			continue
		}
		code = strings.ToUpper(strings.ReplaceAll(match, " ", "_"))
		at = time.Unix(0, int64(seconds*1e9))
	}
	return code, at
}

// rdpEvidence is what the agent observed; deriveRDP turns it into a state.
type rdpEvidence struct {
	configured bool
	// systemctl show properties of the unit; nil when the operativo has no session.
	unit      map[string]string
	retrying  bool      // the retry timer is waiting: the unit stopped after too many starts
	connected bool      // the client has an established TCP connection to the server's port
	loggedIn  time.Time // last login completed by Remmina (its last-success file)
	errorCode string
	errorAt   time.Time
	changedAt time.Time // when the agent last changed the session's files
}

func deriveRDP(e rdpEvidence) rdpStatus {
	s := rdpStatus{State: "stopped"}
	if e.errorCode != "" {
		s.LastError = rdpError{Code: e.errorCode, At: e.errorAt.UTC().Format(time.RFC3339)}
	}
	if !e.configured {
		s.State = "not_configured"
		return s
	}
	if e.unit == nil {
		return s
	}
	s.Restarts, _ = strconv.Atoi(e.unit["NRestarts"])
	started := startedAt(e.unit["ExecMainStartTimestamp"])
	switch e.unit["ActiveState"] {
	case "active":
		s.PendingRestart = started.Before(e.changedAt)
		loggedIn := !e.loggedIn.Before(started)
		switch {
		case loggedIn && e.connected:
			s.State = "connected"
		case loggedIn, e.errorCode != "" && !e.errorAt.Before(started):
			s.State = "disconnected"
		default:
			s.State = "connecting"
		}
	case "activating", "reloading":
		s.State = "connecting"
	default:
		if e.retrying {
			s.State = "paused"
		}
	}
	return s
}

// startedAt parses a systemctl show timestamp printed with --timestamp=us+utc. Microseconds matter:
// the unit's preparation rewrites Remmina's last-success file in the same second the client starts.
func startedAt(value string) time.Time {
	t, _ := time.Parse("Mon 2006-01-02 15:04:05.999999 MST", value)
	return t
}

// observeRDP collects the evidence of the operativo's RDP session. Errors are returned: a check that
// cannot be made is not a state.
func (d *device) observeRDP() (rdpEvidence, error) {
	d.mu.Lock()
	config, changedAt := d.state.Config, d.state.RDPChangedAt
	d.mu.Unlock()
	e := rdpEvidence{changedAt: changedAt}
	if _, ok := config["rdp.host"]; !ok {
		return e, nil // applied by an agent before slice 05: no RDP session
	}
	r, err := rdpFrom(config)
	name, _ := config["session.userName"].(string)
	if err != nil || r.host == "" {
		return e, err
	}
	e.configured = true
	s, err := readSystem()
	if err != nil {
		return e, err
	}
	u, ok := s.user(name)
	if !ok {
		return e, fmt.Errorf("account %s mancante", name)
	}
	journal, err := exec.Command("journalctl", "-b", "-q", "--no-pager", "-o", "short-unix", "-n", "500",
		"_SYSTEMD_USER_UNIT="+rdpUnit, "_UID="+strconv.Itoa(u.UID)).Output()
	if err != nil {
		return e, fmt.Errorf("journalctl: %w", err)
	}
	e.errorCode, e.errorAt = lastErrorCode(string(journal))
	out, running, err := userManager(u.UID, name, "show", rdpUnit, "--timestamp=us+utc",
		"-p", "ActiveState", "-p", "NRestarts", "-p", "ExecMainPID", "-p", "ExecMainStartTimestamp")
	if err != nil || !running {
		return e, err
	}
	timer, _, err := userManager(u.UID, name, "show", rdpTimer, "-p", "ActiveState", "--value")
	if err != nil {
		return e, err
	}
	e.retrying = strings.TrimSpace(timer) == "active"
	e.unit = map[string]string{}
	for line := range strings.Lines(out) {
		if k, v, ok := strings.Cut(strings.TrimSpace(line), "="); ok {
			e.unit[k] = v
		}
	}
	if info, err := os.Stat(filepath.Join(u.Home, ".cache/remmina/rdp.remmina.state")); err == nil {
		e.loggedIn = info.ModTime()
	}
	pid, _ := strconv.Atoi(e.unit["ExecMainPID"])
	port, _ := strconv.Atoi(r.port)
	if e.unit["ActiveState"] == "active" && pid > 0 {
		e.connected, err = established(pid, port)
		if errors.Is(err, fs.ErrNotExist) {
			err = nil // the client exited in the meantime: the next check sees the unit's new state
		}
	}
	return e, err
}

// established reports whether process pid has an established TCP connection to remote port.
func established(pid, port int) (bool, error) {
	fds, err := os.ReadDir(fmt.Sprintf("/proc/%d/fd", pid))
	if err != nil {
		return false, err
	}
	sockets := map[string]bool{}
	for _, fd := range fds {
		link, _ := os.Readlink(fmt.Sprintf("/proc/%d/fd/%s", pid, fd.Name()))
		if inode, ok := strings.CutPrefix(link, "socket:["); ok {
			sockets[strings.TrimSuffix(inode, "]")] = true
		}
	}
	for _, table := range []string{"tcp", "tcp6"} {
		f, err := os.Open(fmt.Sprintf("/proc/%d/net/%s", pid, table))
		if err != nil {
			return false, err
		}
		found := tcpEstablished(bufio.NewScanner(f), port, sockets)
		f.Close()
		if found {
			return true, nil
		}
	}
	return false, nil
}

// tcpEstablished scans a /proc/net/tcp table: remote address field 2, state field 3 (01 = ESTABLISHED),
// inode field 9.
func tcpEstablished(rows *bufio.Scanner, port int, inodes map[string]bool) bool {
	for rows.Scan() {
		f := strings.Fields(rows.Text())
		if len(f) < 10 || f[3] != "01" || !inodes[f[9]] {
			continue
		}
		_, hexPort, _ := strings.Cut(f[2], ":")
		if p, err := strconv.ParseUint(hexPort, 16, 16); err == nil && int(p) == port {
			return true
		}
	}
	return false
}

// watchRDP publishes the session state when it changes; the state is sent again at every connection.
// A check that fails is reported as unknown, with the cause in the agent's log.
func (d *device) watchRDP(ctx context.Context) {
	ticker := time.NewTicker(rdpCheckInterval)
	defer ticker.Stop()
	var lastErr string
	for {
		d.mu.Lock()
		adopted := d.state.Adopted
		d.mu.Unlock()
		if adopted {
			e, err := d.observeRDP()
			s := deriveRDP(e)
			if err != nil {
				if err.Error() != lastErr {
					d.logger.Printf("rdp: %v", err)
				}
				s = rdpStatus{State: "unknown", LastError: s.LastError}
			}
			lastErr = fmt.Sprint(err)
			d.setRDP(ctx, s)
			// The operativo logged in again: the server learns that the pending changes reached it.
			d.mu.Lock()
			announced := d.announced != nil && d.announced.PendingLogout
			d.mu.Unlock()
			if d.pendingLogout() != announced {
				if err := d.publishHello(ctx); err != nil {
					d.logger.Printf("publish hello: %v", err)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (d *device) setRDP(ctx context.Context, s rdpStatus) {
	d.mu.Lock()
	if d.rdp != nil && d.rdp.State == s.State {
		s.Since = d.rdp.Since
	} else {
		s.Since = time.Now().UTC().Format(time.RFC3339)
	}
	same := d.rdp != nil && *d.rdp == s
	d.rdp = &s
	d.mu.Unlock()
	if !same {
		d.logger.Printf("rdp: %s", s.State)
		d.publishRDP(ctx)
	}
}

// publishRDP sends the latest RDP state, not retained: the retained message of the topic stays the hello.
func (d *device) publishRDP(ctx context.Context) {
	d.mu.Lock()
	cm, s := d.cm, d.rdp
	d.mu.Unlock()
	if cm == nil || s == nil {
		return
	}
	data, err := statusMessage("status.rdp", *s)
	if err == nil {
		ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		_, err = cm.Publish(ctx, &paho.Publish{Topic: "thinme/v1/devices/" + d.id + "/status", QoS: 1, Payload: data})
	}
	if err != nil {
		d.logger.Printf("publish rdp state: %v", err)
	}
}
