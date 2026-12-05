package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDecodeCommandFixtures(t *testing.T) {
	for want, files := range fixtures(t, "command") {
		for _, data := range files {
			if _, err := decodeCommand(data); (err == nil) != (want == "valid") {
				t.Errorf("expected %s, got error %v\n%s", want, err, data)
			}
		}
	}
}

func TestResultsMatchSchema(t *testing.T) {
	schema := compileSchema(t, "result")
	pending := true
	for _, r := range []result{
		{State: "accepted"},
		{State: "running", Phase: "cleanup"},
		{State: "expired"},
		{State: "succeeded", PendingReboot: &pending},
		failed("preflight", "preflight", errors.New(strings.Repeat("è", 600))),
		failed("interrupted", "", errors.New("interrotto")),
	} {
		data, err := json.Marshal(resultMessage{
			envelope:  envelope{SchemaVersion: 1, MessageID: newUUID(), Type: "command.result", Timestamp: time.Now().UTC().Format(time.RFC3339), Payload: r},
			CommandID: newUUID(),
		})
		if err != nil {
			t.Fatal(err)
		}
		if err := validate(schema, data); err != nil {
			t.Errorf("%v\n%s", err, data)
		}
	}
}

func testDevice(t *testing.T, s state) *device {
	t.Helper()
	path := filepath.Join(t.TempDir(), "credentials.state")
	s.DeviceID = newUUID()
	if err := writeJSON(path, s); err != nil {
		t.Fatal(err)
	}
	d, err := loadDevice(credentials{DeviceID: s.DeviceID}, path, "boot-2", nil)
	if err != nil {
		t.Fatal(err)
	}
	d.logger = log.New(io.Discard, "", 0)
	return d
}

// saved reads the state back from disk: what survives a restart.
func saved(t *testing.T, d *device) state {
	t.Helper()
	again, err := loadDevice(credentials{DeviceID: d.id}, d.path, d.bootID, nil)
	if err != nil {
		t.Fatal(err)
	}
	return again.state
}

func TestResumeNeverRepeatsNorReportsUnverifiedSuccess(t *testing.T) {
	const id = "9a4f2c7e-6b1d-4e3a-8c5f-0b2d4e6f8a13"
	for name, tc := range map[string]struct {
		adoption *adoption
		code     string
	}{
		"interrupted during the cleanup": {&adoption{CommandID: id, Phase: "cleanup"}, "interrupted"},
		"reboot not happened":            {&adoption{CommandID: id, Phase: "reboot", RebootFrom: "boot-2"}, "interrupted"},
		// After the reboot the system is checked; here it is not a provisioned host, so it must fail.
		"rebooted, result not verified": {&adoption{CommandID: id, Phase: "reboot", RebootFrom: "boot-1", Config: map[string]any{}}, "verify"},
		"config command interrupted":    {nil, "interrupted"},
	} {
		t.Run(name, func(t *testing.T) {
			d := testDevice(t, state{Running: id, Adoption: tc.adoption})
			d.resume()
			s := saved(t, d)
			if s.Running != "" || len(s.Done) != 1 || s.Done[0].CommandID != id {
				t.Fatalf("unexpected state %+v", s)
			}
			if r := s.Done[0].Result; r.State != "failed" || r.Error.Code != tc.code {
				t.Errorf("result %+v, want failed %s", r, tc.code)
			}
			if s.Adopted {
				t.Error("adopted without verification")
			}
		})
	}
}

func command(t *testing.T, commandType string, expiresAt time.Time) []byte {
	t.Helper()
	data, err := json.Marshal(map[string]any{
		"schemaVersion": 1, "messageId": newUUID(), "type": commandType, "commandId": "7d9b1f3a-5c2e-4a8d-b6f1-2e4a6c8d0f75",
		"timestamp": time.Now().UTC(), "expiresAt": expiresAt.UTC(), "revision": 2,
		"payload": map[string]any{"config": map[string]any{}},
	})
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestStateBelongsToTheIdentity(t *testing.T) {
	d := testDevice(t, state{Adopted: true, Managed: map[string]int{"utente": 1001}})
	again, err := loadDevice(credentials{DeviceID: newUUID()}, d.path, d.bootID, nil)
	if err != nil || again.state.Adopted || again.state.Managed != nil {
		t.Errorf("a new enrollment kept the previous state: %+v, %v", again.state, err)
	}
}

func TestHandle(t *testing.T) {
	ctx := t.Context()
	t.Run("a duplicate gets the same answer and runs nothing", func(t *testing.T) {
		d := testDevice(t, state{})
		c := command(t, "config.apply", time.Now().Add(time.Minute))
		d.handle(ctx, c)
		d.handle(ctx, c)
		s := saved(t, d)
		if len(s.Done) != 1 || s.Done[0].Result.Error.Code != "not_adopted" || s.Running != "" {
			t.Errorf("unexpected state %+v", s)
		}
	})
	t.Run("an expired command is not run", func(t *testing.T) {
		d := testDevice(t, state{Adopted: true})
		d.handle(ctx, command(t, "config.apply", time.Now().Add(-time.Second)))
		if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.State != "expired" || s.AppliedRevision != 0 {
			t.Errorf("unexpected state %+v", s)
		}
	})
	t.Run("nothing runs while the adoption reboots", func(t *testing.T) {
		d := testDevice(t, state{Running: "9a4f2c7e-6b1d-4e3a-8c5f-0b2d4e6f8a13"})
		d.handle(ctx, command(t, "config.apply", time.Now().Add(time.Minute)))
		if s := saved(t, d); s.Running == "" || len(s.Done) != 1 || s.Done[0].Result.State != "failed" {
			t.Errorf("unexpected state %+v", s)
		}
	})
	t.Run("a copy of the command in progress changes nothing", func(t *testing.T) {
		const id = "7d9b1f3a-5c2e-4a8d-b6f1-2e4a6c8d0f75" // the one command() sends
		d := testDevice(t, state{Running: id})
		d.handle(ctx, command(t, "config.apply", time.Now().Add(time.Minute)))
		if s := saved(t, d); s.Running != id || len(s.Done) != 0 {
			t.Errorf("unexpected state %+v", s)
		}
	})
	t.Run("an unknown type is refused, not applied as a configuration", func(t *testing.T) {
		d := testDevice(t, state{Adopted: true, AppliedRevision: 1})
		d.handle(ctx, command(t, "device.shell", time.Now().Add(time.Minute)))
		if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.Error.Code != "invalid" || s.AppliedRevision != 1 {
			t.Errorf("unexpected state %+v", s)
		}
	})
	t.Run("an invalid command is refused", func(t *testing.T) {
		d := testDevice(t, state{})
		d.handle(ctx, command(t, "device.adopt", time.Now().Add(time.Minute))) // no credentials
		if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.Error.Code != "invalid" || s.Adoption != nil {
			t.Errorf("unexpected state %+v", s)
		}
	})
}

func TestHelloAfterUpgrade(t *testing.T) {
	d := testDevice(t, state{Adopted: true, AppliedRevision: 5})
	d.announced = &helloPayload{}
	if err := d.publishHello(context.Background()); err != nil || d.announced.AppliedRevision != 0 {
		t.Errorf("revision applied without the desktop policy: %d, %v", d.announced.AppliedRevision, err)
	}
	d.state.SessionPolicy = "1004 it_IT.UTF-8 true"
	if err := d.publishHello(context.Background()); err != nil || d.announced.AppliedRevision != 5 {
		t.Errorf("revision applied by this agent: %d, %v", d.announced.AppliedRevision, err)
	}
}

func rebootCommand(t *testing.T, expiresAt time.Time) []byte {
	t.Helper()
	data, err := json.Marshal(map[string]any{
		"schemaVersion": 1, "messageId": newUUID(), "type": "device.reboot", "commandId": "4e6a8c0d-2f1b-4d3c-9a5e-7c9e1b3d5f97",
		"timestamp": time.Now().UTC(), "expiresAt": expiresAt.UTC(), "payload": map[string]any{},
	})
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestReboot(t *testing.T) {
	const id = "4e6a8c0d-2f1b-4d3c-9a5e-7c9e1b3d5f97" // the one rebootCommand sends
	ctx := t.Context()
	var calls int
	var rebootErr error
	defer func(original func() error) { runReboot = original }(runReboot)
	runReboot = func() error { calls++; return rebootErr }
	t.Run("waits for the next boot without a result", func(t *testing.T) {
		calls = 0
		d := testDevice(t, state{Adopted: true, AppliedRevision: 3})
		c := rebootCommand(t, time.Now().Add(time.Minute))
		d.handle(ctx, c)
		d.handle(ctx, c) // a duplicate while the system goes down
		s := saved(t, d)
		if calls != 1 || s.Running != id || s.RebootFrom != "boot-2" || len(s.Done) != 0 || s.AppliedRevision != 3 {
			t.Errorf("calls %d, state %+v", calls, s)
		}
	})
	t.Run("is not run when expired or on a device not adopted", func(t *testing.T) {
		calls = 0
		for _, tc := range []struct {
			adopted bool
			expires time.Time
			want    string
		}{{true, time.Now().Add(-time.Second), "expired"}, {false, time.Now().Add(time.Minute), "failed"}} {
			d := testDevice(t, state{Adopted: tc.adopted})
			d.handle(ctx, rebootCommand(t, tc.expires))
			if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.State != tc.want || s.Running != "" {
				t.Errorf("unexpected state %+v", s)
			}
		}
		if calls != 0 {
			t.Errorf("rebooted %d times", calls)
		}
	})
	t.Run("reports a refused systemctl", func(t *testing.T) {
		rebootErr = errors.New("systemctl: Access denied")
		defer func() { rebootErr = nil }()
		d := testDevice(t, state{Adopted: true})
		d.handle(ctx, rebootCommand(t, time.Now().Add(time.Minute)))
		s := saved(t, d)
		if len(s.Done) != 1 || s.Done[0].Result.Error.Code != "apply" || s.Running != "" || s.RebootFrom != "" {
			t.Errorf("unexpected state %+v", s)
		}
	})
	// testDevice runs in boot-2.
	for from, want := range map[string]string{"boot-1": "succeeded", "boot-2": "failed"} {
		t.Run("resumed after a run from "+from, func(t *testing.T) {
			d := testDevice(t, state{Adopted: true, Running: id, RebootFrom: from})
			d.resume()
			s := saved(t, d)
			if len(s.Done) != 1 || s.Done[0].Result.State != want || s.Running != "" || s.RebootFrom != "" {
				t.Errorf("unexpected state %+v", s)
			}
		})
	}
}
