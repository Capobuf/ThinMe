package main

import (
	"bufio"
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// facts describe the device in the enrollment request and in every hello; they are never its identity.
type facts struct {
	Hostname  string   `json:"hostname"`
	OSName    string   `json:"osName"`
	Addresses []string `json:"addresses"`
	Hardware  hardware `json:"hardware"`
}

// hardware is the firmware's identity, which survives a reinstallation of Ubuntu: the server only uses it to
// propose a reassociation to an admin. MAC addresses, hostname and machine-id are left out on purpose.
type hardware struct {
	UUID   *string `json:"uuid"`
	Vendor *string `json:"vendor"`
	Serial *string `json:"serial"`
}

func collectHardware() hardware {
	read := func(name string) (string, bool) {
		data, err := os.ReadFile("/sys/class/dmi/id/" + name)
		return string(data), err == nil
	}
	return hardware{
		UUID:   smbiosUUID(read("product_uuid")),
		Vendor: dmiValue(read("sys_vendor")),
		Serial: dmiValue(read("product_serial")),
	}
}

// smbiosUUID drops what firmware writes instead of a real UUID: all zeros, all ones and a filler shared by
// many boards.
func smbiosUUID(s string, ok bool) *string {
	v := strings.ToLower(strings.TrimSpace(s))
	if !ok || !uuidPattern.MatchString(v) || strings.Trim(v, "0-") == "" || strings.Trim(v, "f-") == "" ||
		v == "03000200-0400-0500-0006-000700080009" {
		return nil
	}
	return &v
}

func collectFacts() (facts, error) {
	f := facts{Addresses: []string{}}
	var err error
	if f.Hostname, err = os.Hostname(); err != nil {
		return f, err
	}
	release, err := os.ReadFile("/etc/os-release")
	if err != nil {
		return f, err
	}
	for line := range strings.Lines(string(release)) {
		if name, ok := strings.CutPrefix(strings.TrimSpace(line), "PRETTY_NAME="); ok {
			f.OSName = strings.Trim(name, `"'`)
		}
	}
	if f.OSName == "" {
		return f, fmt.Errorf("/etc/os-release: no PRETTY_NAME")
	}
	addrs, err := net.InterfaceAddrs()
	if err != nil {
		return f, err
	}
	for _, addr := range addrs {
		if ip, ok := addr.(*net.IPNet); ok && ip.IP.IsGlobalUnicast() && len(f.Addresses) < 32 {
			f.Addresses = append(f.Addresses, ip.IP.String())
		}
	}
	f.Hardware = collectHardware()
	return f, nil
}

// enroll registers this installation once. The identity is saved before the request, so a retry
// (same file) sends the same device ID; a file that already holds a password means nothing to do, unless again
// asks for a new identity (installer --nuova-registrazione): the manager accepts it only if the admin already took
// the current one out of management, and the current credentials are replaced only once it has.
func enroll(manager *url.URL, path string, stdin io.Reader, again bool) error {
	var c credentials
	if data, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(data, &c); err != nil {
			return fmt.Errorf("credentials %s: %w", path, err)
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	var previousID string
	if c.Password != "" {
		if !again {
			fmt.Println("already enrolled as", c.DeviceID)
			return nil
		}
		previousID = c.DeviceID
		c = credentials{DeviceID: newUUID()}
	} else if c.DeviceID == "" {
		c.DeviceID = newUUID()
		if err := writeJSON(path, c); err != nil {
			return err
		}
	}
	token, _ := bufio.NewReader(stdin).ReadString('\n')
	token = strings.TrimSpace(token)
	if token == "" {
		return fmt.Errorf("no enrollment token on stdin")
	}
	f, err := collectFacts()
	if err != nil {
		return err
	}
	body, err := json.Marshal(struct {
		Token        string `json:"token"`
		DeviceID     string `json:"deviceId"`
		PreviousID   string `json:"previousId,omitempty"`
		AgentVersion string `json:"agentVersion"`
		facts
	}{token, c.DeviceID, previousID, version, f})
	if err != nil {
		return err
	}
	client := http.Client{Timeout: 30 * time.Second}
	resp, err := client.Post(manager.JoinPath("api/enrollments").String(), "application/json", bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("enrollment request: %w", err)
	}
	defer resp.Body.Close()
	reply, err := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	if err != nil {
		return fmt.Errorf("enrollment response: %w", err)
	}
	var result struct {
		Password string `json:"password"`
		Message  any    `json:"message"`
	}
	if err := json.Unmarshal(reply, &result); err != nil || resp.StatusCode != http.StatusCreated || result.Password == "" {
		return fmt.Errorf("enrollment refused (HTTP %d): %v", resp.StatusCode, cmp.Or[any](result.Message, string(reply)))
	}
	c.Password = result.Password
	if err := writeJSON(path, c); err != nil {
		return err
	}
	fmt.Println("enrollment requested as", c.DeviceID)
	return nil
}

// writeJSON replaces the file atomically; only root can read it.
func writeJSON(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
