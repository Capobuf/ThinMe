package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

const updateID = "8b0d2f4a-6c5e-4a7b-9d1f-3a5c7e9b1d42"

// buildDeb builds a package like agent/package.sh does, with the host's architecture unless arch is given.
func buildDeb(t *testing.T, version, arch string) []byte {
	t.Helper()
	if arch == "" {
		out, err := exec.Command("dpkg", "--print-architecture").Output()
		if err != nil {
			t.Skip("dpkg not available")
		}
		arch = strings.TrimSpace(string(out))
	}
	root := t.TempDir()
	if err := os.MkdirAll(filepath.Join(root, "DEBIAN"), 0o755); err != nil {
		t.Fatal(err)
	}
	control := "Package: thinme-agent\nVersion: " + version + "\nArchitecture: " + arch + "\nMaintainer: test\nDescription: test\n"
	if err := os.WriteFile(filepath.Join(root, "DEBIAN", "control"), []byte(control), 0o644); err != nil {
		t.Fatal(err)
	}
	deb := filepath.Join(t.TempDir(), "thinme-agent.deb")
	if out, err := exec.Command("dpkg-deb", "--build", "--root-owner-group", root, deb).CombinedOutput(); err != nil {
		t.Fatalf("dpkg-deb: %v %s", err, out)
	}
	data, err := os.ReadFile(deb)
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func updateCommand(t *testing.T, version, sum string) []byte {
	t.Helper()
	data, err := json.Marshal(map[string]any{
		"schemaVersion": 1, "messageId": newUUID(), "type": "agent.update", "commandId": updateID,
		"timestamp": time.Now().UTC(), "expiresAt": time.Now().Add(time.Minute).UTC(),
		"payload": map[string]any{"version": version, "sha256": sum},
	})
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func hexSum(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// withUpdateHost runs the agent as version 0.12.0 with its update files in a temporary directory and the helper
// replaced: it returns the commands the helper was started for.
func withUpdateHost(t *testing.T) *[]string {
	t.Helper()
	original, originalDir, originalStart, originalActive := version, updateDir, startHelper, helperActive
	t.Cleanup(func() {
		version, updateDir, startHelper, helperActive = original, originalDir, originalStart, originalActive
	})
	version, updateDir = "0.12.0", filepath.Join(t.TempDir(), "cache")
	var started []string
	startHelper = func(id string) error { started = append(started, id); return nil }
	helperActive = func(string) bool { return false }
	return &started
}

func TestUpgrade(t *testing.T) {
	started := withUpdateHost(t)
	good := buildDeb(t, "0.13.0", "")
	served := good
	manager := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/agent/thinme-agent.deb" || served == nil {
			http.NotFound(w, r)
			return
		}
		w.Write(served)
	}))
	defer manager.Close()
	managerURL, _ := url.Parse(manager.URL)
	newDevice := func(adopted bool) *device {
		d := testDevice(t, state{Adopted: adopted, AppliedRevision: 4})
		d.manager = managerURL
		return d
	}

	t.Run("hands a verified package to the helper, once", func(t *testing.T) {
		*started = nil
		d := newDevice(true)
		c := updateCommand(t, "0.13.0", hexSum(good))
		d.handle(t.Context(), c)
		d.handle(t.Context(), c) // a duplicate while the helper runs
		s := saved(t, d)
		if len(*started) != 1 || s.Running != updateID || s.Power != "agent.update" || s.UpdateTo != "0.13.0" ||
			s.RebootFrom != "boot-2" || len(s.Done) != 0 || s.AppliedRevision != 4 {
			t.Fatalf("started %v, state %+v", *started, s)
		}
		if _, err := os.Stat(updatePackage(updateID)); err != nil {
			t.Errorf("package for the helper: %v", err)
		}
	})

	for name, tc := range map[string]struct {
		adopted       bool
		version, sum  string
		served        []byte
		code, phase   string
		downloadsNone bool
	}{
		"hash differs":           {true, "0.13.0", strings.Repeat("0", 64), good, "integrity", "verify", false},
		"metadata differ":        {true, "0.13.0", "", buildDeb(t, "0.13.1", ""), "integrity", "verify", false},
		"architecture differs":   {true, "0.13.0", "", buildDeb(t, "0.13.0", "arm64"), "integrity", "verify", false},
		"same version":           {true, "0.12.0", hexSum(good), good, "preflight", "preflight", true},
		"implicit downgrade":     {true, "0.11.1", hexSum(good), good, "preflight", "preflight", true},
		"package not on manager": {true, "0.13.0", hexSum(good), nil, "download", "download", false},
		"device not adopted":     {false, "0.13.0", hexSum(good), good, "not_adopted", "", true},
	} {
		t.Run(name, func(t *testing.T) {
			*started = nil
			served = tc.served
			defer func() { served = good }()
			sum := tc.sum
			if sum == "" {
				sum = hexSum(tc.served)
			}
			d := newDevice(tc.adopted)
			d.handle(t.Context(), updateCommand(t, tc.version, sum))
			s := saved(t, d)
			if len(*started) != 0 || s.Running != "" || s.Power != "" || s.UpdateTo != "" || len(s.Done) != 1 {
				t.Fatalf("started %v, state %+v", *started, s)
			}
			if r := s.Done[0].Result; r.State != "failed" || r.Error.Code != tc.code || r.Phase != tc.phase {
				t.Errorf("result %+v, want failed %s in %q", r, tc.code, tc.phase)
			}
			if _, err := os.Stat(updateDir); !os.IsNotExist(err) {
				t.Errorf("download left behind: %v", err)
			}
		})
	}
}

func TestResumeUpdate(t *testing.T) {
	withUpdateHost(t)
	pending := state{Adopted: true, Running: updateID, RunningType: "agent.update", RebootFrom: "boot-2", Power: "agent.update"}

	t.Run("succeeds from the requested version", func(t *testing.T) {
		s := pending
		s.UpdateTo = "0.12.0"
		d := testDevice(t, s)
		d.resume()
		if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.State != "succeeded" || s.Running != "" || s.Power != "" || s.UpdateTo != "" {
			t.Errorf("unexpected state %+v", s)
		}
	})
	t.Run("fails with APT's output when the old version restarted", func(t *testing.T) {
		os.MkdirAll(updateDir, 0o755)
		os.WriteFile(updateLog(updateID), []byte("E: Unable to correct problems, you have held broken packages.\n"), 0o644)
		s := pending
		s.UpdateTo = "0.13.0"
		d := testDevice(t, s)
		d.resume()
		s = saved(t, d)
		if len(s.Done) != 1 || s.Running != "" {
			t.Fatalf("unexpected state %+v", s)
		}
		if r := s.Done[0].Result; r.State != "failed" || r.Error.Code != "install" || !strings.Contains(r.Error.Message, "held broken packages") {
			t.Errorf("result %+v", r)
		}
		if _, err := os.Stat(updateDir); !os.IsNotExist(err) {
			t.Errorf("update files left behind: %v", err)
		}
	})
	t.Run("waits while the helper still installs", func(t *testing.T) {
		// The agent goes on watching the helper: here it never ends.
		watching := make(chan struct{})
		calls := 0
		helperActive = func(string) bool {
			if calls++; calls > 1 {
				close(watching)
				select {}
			}
			return true
		}
		s := pending
		s.UpdateTo = "0.13.0"
		d := testDevice(t, s)
		d.resume()
		<-watching
		if s := saved(t, d); len(s.Done) != 0 || s.Running != updateID || s.UpdateTo != "0.13.0" {
			t.Errorf("unexpected state %+v", s)
		}
		if k := d.known([]string{updateID}).Commands[0]; k.State != "running" || k.Phase != "install" {
			t.Errorf("query answer %+v", k)
		}
	})
}
