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
	return f, nil
}

// enroll registers this installation once. The identity is saved before the request, so a retry
// (same file) sends the same device ID; a file that already holds a password means nothing to do.
func enroll(manager *url.URL, path string, stdin io.Reader) error {
	var c credentials
	if data, err := os.ReadFile(path); err == nil {
		if err := json.Unmarshal(data, &c); err != nil {
			return fmt.Errorf("credentials %s: %w", path, err)
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if c.Password != "" {
		fmt.Println("already enrolled as", c.DeviceID)
		return nil
	}
	if c.DeviceID == "" {
		c.DeviceID = newUUID()
		if err := writeCredentials(path, c); err != nil {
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
		AgentVersion string `json:"agentVersion"`
		facts
	}{token, c.DeviceID, version, f})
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
	if err := writeCredentials(path, c); err != nil {
		return err
	}
	fmt.Println("enrollment requested as", c.DeviceID)
	return nil
}

// writeCredentials replaces the file atomically; only root can read it.
func writeCredentials(path string, c credentials) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	data, err := json.Marshal(c)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
