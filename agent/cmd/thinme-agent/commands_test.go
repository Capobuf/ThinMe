package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"maps"
	"os"
	"path/filepath"
	"strings"
	"sync"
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
		{State: "succeeded", Phase: "shutdown"},
		{State: "running", Phase: "restart"},
		{State: "expired"},
		{State: "succeeded", PendingReboot: &pending},
		failed("preflight", "preflight", errors.New(strings.Repeat("è", 600))),
		failed("interrupted", "", errors.New("interrotto")),
		{State: "running", Phase: "download"},
		failed("install", "install", errors.New("apt-get: exit status 100")),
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

func powerCommand(t *testing.T, commandType string, expiresAt time.Time) []byte {
	t.Helper()
	data, err := json.Marshal(map[string]any{
		"schemaVersion": 1, "messageId": newUUID(), "type": commandType, "commandId": "4e6a8c0d-2f1b-4d3c-9a5e-7c9e1b3d5f97",
		"timestamp": time.Now().UTC(), "expiresAt": expiresAt.UTC(), "payload": map[string]any{},
	})
	if err != nil {
		t.Fatal(err)
	}
	return data
}

func TestPower(t *testing.T) {
	const id = "4e6a8c0d-2f1b-4d3c-9a5e-7c9e1b3d5f97" // the one powerCommand sends
	ctx := t.Context()
	var calls [][]string
	var systemctlErr error
	defer func(original func(...string) error) { systemctl = original }(systemctl)
	systemctl = func(args ...string) error { calls = append(calls, args); return systemctlErr }
	for _, tc := range []struct {
		command string
		args    string
	}{
		{"device.reboot", "reboot"},
		{"agent.restart", "--no-block restart thinme-agent.service"},
	} {
		t.Run(tc.command+" waits for its result after the restart", func(t *testing.T) {
			calls = nil
			d := testDevice(t, state{Adopted: true, AppliedRevision: 3})
			c := powerCommand(t, tc.command, time.Now().Add(time.Minute))
			d.handle(ctx, c)
			d.handle(ctx, c) // a duplicate while the system or the agent goes down
			s := saved(t, d)
			if len(calls) != 1 || strings.Join(calls[0], " ") != tc.args || s.Running != id || s.RebootFrom != "boot-2" ||
				s.Power != tc.command || len(s.Done) != 0 || s.AppliedRevision != 3 {
				t.Errorf("calls %v, state %+v", calls, s)
			}
		})
	}
	t.Run("device.shutdown succeeds once systemd accepted the poweroff, once", func(t *testing.T) {
		calls = nil
		d := testDevice(t, state{Adopted: true})
		c := powerCommand(t, "device.shutdown", time.Now().Add(time.Minute))
		d.handle(ctx, c)
		d.handle(ctx, c)
		s := saved(t, d)
		if len(calls) != 1 || calls[0][0] != "poweroff" || s.Running != "" || s.Power != "" || len(s.Done) != 1 ||
			s.Done[0].Result.State != "succeeded" || s.Done[0].Result.Phase != "shutdown" {
			t.Errorf("calls %v, state %+v", calls, s)
		}
	})
	t.Run("is not run when expired or on a device not adopted", func(t *testing.T) {
		calls = nil
		for _, command := range []string{"device.reboot", "device.shutdown", "agent.restart"} {
			for _, tc := range []struct {
				adopted bool
				expires time.Time
				want    string
			}{{true, time.Now().Add(-time.Second), "expired"}, {false, time.Now().Add(time.Minute), "failed"}} {
				d := testDevice(t, state{Adopted: tc.adopted})
				d.handle(ctx, powerCommand(t, command, tc.expires))
				if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.State != tc.want || s.Running != "" {
					t.Errorf("%s: unexpected state %+v", command, s)
				}
			}
		}
		if len(calls) != 0 {
			t.Errorf("systemctl called: %v", calls)
		}
	})
	t.Run("reports a refused systemctl", func(t *testing.T) {
		systemctlErr = errors.New("systemctl: Access denied")
		defer func() { systemctlErr = nil }()
		d := testDevice(t, state{Adopted: true})
		d.handle(ctx, powerCommand(t, "device.shutdown", time.Now().Add(time.Minute)))
		s := saved(t, d)
		if len(s.Done) != 1 || s.Done[0].Result.Error.Code != "apply" || s.Running != "" || s.RebootFrom != "" || s.Power != "" {
			t.Errorf("unexpected state %+v", s)
		}
	})
	// testDevice runs in boot-2; an empty type is a device.reboot saved by an earlier agent.
	for _, tc := range []struct{ power, from, want string }{
		{"", "boot-1", "succeeded"},
		{"", "boot-2", "failed"},
		{"device.reboot", "boot-2", "failed"},
		{"device.shutdown", "boot-1", "succeeded"},
		{"device.shutdown", "boot-2", "failed"},
		{"agent.restart", "boot-2", "succeeded"},
	} {
		t.Run("resumed "+tc.power+" after a run from "+tc.from, func(t *testing.T) {
			d := testDevice(t, state{Adopted: true, Running: id, RebootFrom: tc.from, Power: tc.power})
			d.resume()
			s := saved(t, d)
			if len(s.Done) != 1 || s.Done[0].Result.State != tc.want || s.Running != "" || s.RebootFrom != "" || s.Power != "" {
				t.Errorf("unexpected state %+v", s)
			}
		})
	}
}

func unconfirmed(s state) int {
	n := 0
	for _, r := range s.Done {
		if !r.Acked {
			n++
		}
	}
	return n
}

func TestResultsWaitForTheManager(t *testing.T) {
	ctx := t.Context()
	const legacy = "9a4f2c7e-6b1d-4e3a-8c5f-0b2d4e6f8a13"
	t.Run("results confirmed only by the broker before 0.11 are sent again", func(t *testing.T) {
		d := testDevice(t, state{})
		data := []byte(`{"deviceId":"` + d.id + `","done":[{"commandId":"` + legacy + `","result":{"state":"succeeded"},"sent":true}]}`)
		if err := os.WriteFile(d.path, data, 0o600); err != nil {
			t.Fatal(err)
		}
		s := saved(t, d)
		if len(s.Done) != 1 || s.Done[0].Acked || unconfirmed(s) != 1 {
			t.Errorf("a legacy result counts as confirmed: %+v", s.Done)
		}
	})
	t.Run("an ack keeps the latest confirmed results and every unconfirmed one", func(t *testing.T) {
		var s state
		for range keepAcked + 10 {
			s.Done = append(s.Done, done{CommandID: newUUID(), Result: result{State: "succeeded"}, Acked: true})
		}
		s.Done = append(s.Done, done{CommandID: legacy, Result: result{State: "succeeded"}})
		s.Done = append(s.Done, done{CommandID: newUUID(), Result: result{State: "failed", Error: &resultError{Code: "apply", Message: "x"}}})
		d := testDevice(t, s)
		d.acked(legacy)
		got := saved(t, d)
		if len(got.Done) != keepAcked+1 || unconfirmed(got) != 1 {
			t.Fatalf("kept %d results, %d unconfirmed", len(got.Done), unconfirmed(got))
		}
		if last := got.Done[len(got.Done)-2]; last.CommandID != legacy || !last.Acked {
			t.Errorf("the confirmed result is not the newest kept: %+v", last)
		}
	})
	t.Run("nothing new starts while too many results wait", func(t *testing.T) {
		var s state
		s.Adopted = true
		for range maxUnacked {
			s.Done = append(s.Done, done{CommandID: newUUID(), Result: result{State: "succeeded"}})
		}
		d := testDevice(t, s)
		d.handle(ctx, command(t, "config.apply", time.Now().Add(time.Minute)))
		if got := saved(t, d); len(got.Done) != maxUnacked || got.Running != "" || got.AppliedRevision != 0 {
			t.Errorf("a command ran or was recorded: %d results, running %q", len(got.Done), got.Running)
		}
	})
	t.Run("a command refused because another runs is busy, not run", func(t *testing.T) {
		d := testDevice(t, state{Running: legacy})
		d.handle(ctx, command(t, "config.apply", time.Now().Add(time.Minute)))
		if s := saved(t, d); s.Running != legacy || len(s.Done) != 1 || s.Done[0].Result.Error.Code != "busy" {
			t.Errorf("unexpected state %+v", s)
		}
	})
}

func TestQueryAnswer(t *testing.T) {
	running, kept, unknown := newUUID(), newUUID(), newUUID()
	d := testDevice(t, state{
		Running: running, RebootFrom: "boot-1", Power: "device.reboot",
		Done: []done{{CommandID: kept, Result: result{State: "failed", Error: &resultError{Code: "apply", Message: "dconf"}}}},
	})
	got := d.known([]string{running, kept, unknown})
	want := []string{"running/reboot", "failed/", "unknown/"}
	for i, k := range got.Commands {
		if k.State+"/"+k.Phase != want[i] {
			t.Errorf("%s: got %s/%s, want %s", k.CommandID, k.State, k.Phase, want[i])
		}
	}
	data, err := json.Marshal(resultMessage{
		envelope:  envelope{SchemaVersion: 1, MessageID: newUUID(), Type: "command.status", Timestamp: time.Now().UTC().Format(time.RFC3339), Payload: d.known([]string{running, kept, unknown})},
		CommandID: newUUID(),
	})
	if err != nil {
		t.Fatal(err)
	}
	// A real boot id: testDevice uses a placeholder.
	data = []byte(strings.Replace(string(data), `"boot-2"`, `"`+newUUID()+`"`, 1))
	if err := validate(compileSchema(t, "result"), data); err != nil {
		t.Errorf("%v\n%s", err, data)
	}
}

func TestControlMessagesSkipTheCommandQueue(t *testing.T) {
	d := testDevice(t, state{})
	for range cap(d.queue) {
		d.receive(command(t, "config.apply", time.Now().Add(time.Minute)))
	}
	query, _ := json.Marshal(map[string]any{
		"schemaVersion": 1, "messageId": newUUID(), "type": "command.query", "commandId": newUUID(),
		"timestamp": time.Now().UTC(), "expiresAt": time.Now().Add(time.Minute).UTC(), "payload": map[string]any{"commandIds": []string{newUUID()}},
	})
	d.receive(query)
	if len(d.control) != 1 || len(d.queue) != cap(d.queue) {
		t.Errorf("query not on the control queue: control %d, commands %d", len(d.control), len(d.queue))
	}
}

func TestLanesMatchTheProtocol(t *testing.T) {
	data, err := os.ReadFile(filepath.Join(protocolDir, "lanes.json"))
	if err != nil {
		t.Fatal(err)
	}
	var file struct {
		Lanes map[string]string `json:"lanes"`
	}
	if err := json.Unmarshal(data, &file); err != nil {
		t.Fatal(err)
	}
	if !maps.Equal(file.Lanes, lanes) {
		t.Errorf("lanes differ from protocol/v1/lanes.json:\nagent    %v\nprotocol %v", lanes, file.Lanes)
	}
}

func TestLanes(t *testing.T) {
	const other = "0c8e2b4d-6f1a-4c3e-9b5d-7a2f4e6c8b10"
	claim := func(s state, commandType string) (state, bool) {
		d := testDevice(t, s)
		var c commandMessage
		if err := json.Unmarshal(command(t, commandType, time.Now().Add(time.Minute)), &c); err != nil {
			t.Fatal(err)
		}
		_, ok := d.claim(c)
		return saved(t, d), ok
	}
	for _, tc := range []struct {
		name    string
		state   state
		command string
		ok      bool
	}{
		{"logs during a configuration", state{Running: other, RunningType: "config.apply"}, "logs.read", true},
		{"inventory during an assistance opening", state{Running: other, RunningType: "assist.open"}, "inventory.refresh", true},
		{"no logs during a reboot", state{Running: other, RunningType: "device.reboot"}, "logs.read", false},
		{"no logs during an adoption", state{Running: other, RunningType: "device.adopt"}, "logs.follow", false},
		{"no logs beside a command of an older agent", state{Running: other}, "logs.read", false},
		{"no reboot during a log reading", state{Diagnostic: other}, "device.reboot", false},
		{"a configuration during a log reading", state{Diagnostic: other}, "config.apply", true},
		{"nothing else while a reboot waits", state{Running: other, RunningType: "device.reboot"}, "config.apply", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s, ok := claim(tc.state, tc.command)
			started := s.Running == "7d9b1f3a-5c2e-4a8d-b6f1-2e4a6c8d0f75" || s.Diagnostic == "7d9b1f3a-5c2e-4a8d-b6f1-2e4a6c8d0f75"
			if ok != tc.ok || started != tc.ok {
				t.Errorf("claim = %v, recorded %v, want %v (%+v)", ok, started, tc.ok, s)
			}
		})
	}
	t.Run("two workers never start conflicting commands", func(t *testing.T) {
		for range 50 {
			d := testDevice(t, state{Adopted: true})
			var reboot, logs commandMessage
			_ = json.Unmarshal(command(t, "device.reboot", time.Now().Add(time.Minute)), &reboot)
			_ = json.Unmarshal(command(t, "logs.read", time.Now().Add(time.Minute)), &logs)
			logs.CommandID = other
			var wg sync.WaitGroup
			var started [2]bool
			for i, c := range []commandMessage{reboot, logs} {
				wg.Go(func() { _, started[i] = d.claim(c) })
			}
			wg.Wait()
			if started[0] == started[1] {
				t.Fatalf("reboot started %v, logs started %v", started[0], started[1])
			}
		}
	})
	t.Run("a log reading cut by a crash is reported as interrupted", func(t *testing.T) {
		d := testDevice(t, state{Diagnostic: other})
		d.resume()
		s := saved(t, d)
		if s.Diagnostic != "" || len(s.Done) != 1 || s.Done[0].CommandID != other || s.Done[0].Result.Error.Code != "interrupted" {
			t.Errorf("unexpected state %+v", s)
		}
		if k := d.known([]string{other}); k.Commands[0].State != "failed" {
			t.Errorf("query answer %+v", k.Commands[0])
		}
	})
	t.Run("after a reboot both open commands get their result", func(t *testing.T) {
		const reboot = "5b7d9f1e-3a2c-4e6b-8d0f-1c3e5a7b9d21"
		d := testDevice(t, state{Adopted: true, Diagnostic: other, Running: reboot, RunningType: "device.reboot", RebootFrom: "boot-1", Power: "device.reboot"})
		d.resume()
		s := saved(t, d)
		k := d.known([]string{other, reboot})
		if s.Running != "" || s.RunningType != "" || s.Diagnostic != "" || len(s.Done) != 2 ||
			k.Commands[0].Error.Code != "interrupted" || k.Commands[1].State != "succeeded" {
			t.Errorf("unexpected state %+v, answers %+v", s, k.Commands)
		}
	})
	t.Run("diagnostic commands have their own worker", func(t *testing.T) {
		d := testDevice(t, state{})
		d.receive(command(t, "logs.read", time.Now().Add(time.Minute)))
		d.receive(command(t, "config.apply", time.Now().Add(time.Minute)))
		if len(d.diag) != 1 || len(d.queue) != 1 {
			t.Errorf("diagnostic %d, others %d", len(d.diag), len(d.queue))
		}
	})
}
