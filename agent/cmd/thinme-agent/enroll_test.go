package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEnrollKeepsIdentityAcrossRetries(t *testing.T) {
	var requests []map[string]any
	refuse := true
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if r.URL.Path != "/api/enrollments" || json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Errorf("unexpected request %s", r.URL.Path)
		}
		requests = append(requests, body)
		if refuse {
			w.WriteHeader(http.StatusServiceUnavailable)
			w.Write([]byte(`{"message":"broker unreachable"}`))
			return
		}
		w.WriteHeader(http.StatusCreated)
		w.Write([]byte(`{"password":"secret"}`))
	}))
	defer server.Close()
	manager, _ := url.Parse(server.URL)
	path := filepath.Join(t.TempDir(), "thinme", "credentials.json")

	err := enroll(manager, path, strings.NewReader("tok\n"), false)
	if err == nil || !strings.Contains(err.Error(), "broker unreachable") {
		t.Fatalf("expected the server's message, got %v", err)
	}
	refuse = false
	if err := enroll(manager, path, strings.NewReader("tok\n"), false); err != nil {
		t.Fatal(err)
	}
	if err := enroll(manager, path, strings.NewReader(""), false); err != nil {
		t.Fatal(err) // already enrolled: no token needed, no request
	}

	if len(requests) != 2 || requests[0]["deviceId"] != requests[1]["deviceId"] || requests[1]["token"] != "tok" {
		t.Fatalf("a retry must reuse the identity: %v", requests)
	}
	c, err := readCredentials(path)
	if err != nil || c.DeviceID != requests[0]["deviceId"] || c.Password != "secret" {
		t.Fatalf("saved %+v, %v", c, err)
	}
	if info, _ := os.Stat(path); info.Mode().Perm() != 0o600 {
		t.Errorf("credentials readable by others: %v", info.Mode())
	}
}

func TestEnrollNewIdentityKeepsCredentialsUntilAccepted(t *testing.T) {
	var requests []map[string]any
	refuse := true
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		requests = append(requests, body)
		if refuse {
			w.WriteHeader(http.StatusConflict)
			w.Write([]byte(`{"message":"ancora registrato"}`))
			return
		}
		w.WriteHeader(http.StatusCreated)
		w.Write([]byte(`{"password":"new"}`))
	}))
	defer server.Close()
	manager, _ := url.Parse(server.URL)
	path := filepath.Join(t.TempDir(), "credentials.json")
	old := credentials{DeviceID: "00000000-0000-4000-8000-000000000001", Password: "old"}
	if err := writeJSON(path, old); err != nil {
		t.Fatal(err)
	}

	// Still managed: refused, and the current credentials stay as they were.
	if err := enroll(manager, path, strings.NewReader("tok\n"), true); err == nil || !strings.Contains(err.Error(), "ancora registrato") {
		t.Fatalf("expected the refusal, got %v", err)
	}
	if c, _ := readCredentials(path); c != old {
		t.Fatalf("credentials changed after a refusal: %+v", c)
	}
	refuse = false
	if err := enroll(manager, path, strings.NewReader("tok\n"), true); err != nil {
		t.Fatal(err)
	}
	c, _ := readCredentials(path)
	if len(requests) != 2 || requests[1]["previousId"] != old.DeviceID || requests[1]["deviceId"] != c.DeviceID ||
		c.DeviceID == old.DeviceID || c.Password != "new" {
		t.Fatalf("requests %v, saved %+v", requests, c)
	}
}
