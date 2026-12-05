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

	err := enroll(manager, path, strings.NewReader("tok\n"))
	if err == nil || !strings.Contains(err.Error(), "broker unreachable") {
		t.Fatalf("expected the server's message, got %v", err)
	}
	refuse = false
	if err := enroll(manager, path, strings.NewReader("tok\n")); err != nil {
		t.Fatal(err)
	}
	if err := enroll(manager, path, strings.NewReader("")); err != nil {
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
