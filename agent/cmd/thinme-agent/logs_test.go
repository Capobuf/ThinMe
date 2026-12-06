package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func journalLine(comm, pid, identifier string, message any) string {
	data, _ := json.Marshal(map[string]any{
		"__REALTIME_TIMESTAMP": "1796551200123456", "PRIORITY": "6", "_COMM": comm, "_PID": pid,
		"SYSLOG_IDENTIFIER": identifier, "MESSAGE": message, "_CMDLINE": "/usr/bin/thinme-agent -manager http://x",
	})
	return string(data) + "\n"
}

func agentLine(message string) string {
	return journalLine("thinme-agent", "812", "thinme-agent", "e52ba5f1-0d6c-4a52-9c39-1f7e2b6a9d10 2026/12/06 10:00:00 "+message)
}

func TestParseJournal(t *testing.T) {
	journal := agentLine("connected") +
		journalLine("systemd", "1", "systemd", "thinme-agent.service: Main process exited, code=exited, status=1/FAILURE") +
		agentLine("logs.read 8d3f5b7c-2e4a-4f6b-9c8d-0e1f2a3b4c60, revision 0") +
		agentLine("command 8d3f5b7c-2e4a-4f6b-9c8d-0e1f2a3b4c60: succeeded") +
		agentLine("assist: password Xy7kQ2") + // names a secret
		agentLine("rdp: aB3dE5fG7hJ9kL1mN3pQ5rS") + // token-like
		agentLine("desktop: hash $6$salt$abc") +
		agentLine("an unknown line from a library") +
		agentLine("inventory: bad\x1b[31m") + // control characters
		journalLine("remmina", "900", "remmina", "connected to rds as cassa") + // another process
		journalLine("thinme-agent", "812", "thinme-agent", []int{0xff, 0xfe}) + // not UTF-8
		"{not json\n" +
		agentLine("desktop: updated gnome-remote-desktop-daemon, "+strings.Repeat("à", 600))
	entries, truncated, omitted := parseJournal([]byte(journal))
	var got []string
	for _, e := range entries {
		got = append(got, e.Source+" "+e.Message)
	}
	if len(entries) != 5 || omitted != 8 || truncated {
		t.Fatalf("entries %q, omitted %d, truncated %v", got, omitted, truncated)
	}
	if !strings.HasPrefix(got[0], "thinme-agent desktop: updated gnome-remote-desktop-daemon") || len([]rune(entries[0].Message)) != logMessageMax {
		t.Errorf("newest first, cut at %d runes: %q", logMessageMax, got[0])
	}
	if got[4] != "thinme-agent connected" || got[3] != "systemd thinme-agent.service: Main process exited, code=exited, status=1/FAILURE" {
		t.Errorf("unexpected entries %q", got)
	}
	if entries[4].Time != "2026-12-06T10:00:00.123456Z" || entries[4].Priority == nil || *entries[4].Priority != 6 {
		t.Errorf("unexpected time or priority %+v", entries[4])
	}
	for _, e := range entries {
		if strings.Contains(e.Message, "Xy7kQ2") || strings.Contains(e.Message, "cassa") || strings.Contains(e.Message, "$6$") {
			t.Errorf("secret or user content exported: %q", e.Message)
		}
	}
}

func TestParseJournalLimits(t *testing.T) {
	var journal strings.Builder
	for i := range 150 {
		journal.WriteString(agentLine(fmt.Sprintf("desktop: updated %d %s", i, strings.Repeat("x", 400))))
	}
	entries, truncated, omitted := parseJournal([]byte(journal.String()))
	data, _ := json.Marshal(entries)
	if !truncated || omitted != 0 || len(data) > logBudget || len(entries) == 0 || !strings.HasPrefix(entries[0].Message, "desktop: updated 149 ") {
		t.Errorf("%d entries, %d bytes, truncated %v, omitted %d", len(entries), len(data), truncated, omitted)
	}
	entries, _, _ = parseJournal([]byte(strings.Repeat(agentLine("connected"), 150)))
	if len(entries) != logWindow {
		t.Errorf("%d entries, want at most %d", len(entries), logWindow)
	}
	if entries, truncated, omitted := parseJournal(nil); entries == nil || len(entries) != 0 || truncated || omitted != 0 {
		t.Errorf("empty journal: %v %v %d", entries, truncated, omitted)
	}
}

func TestLogsMatchSchema(t *testing.T) {
	entries, truncated, omitted := parseJournal([]byte(agentLine("connected") + agentLine("unknown") +
		journalLine("systemd", "1", "systemd", "Started thinme-agent.service - ThinMe agent.")))
	data, err := statusMessage("status.logs", logsPayload{CommandID: newUUID(), Entries: entries, Truncated: truncated, Omitted: omitted})
	if err != nil {
		t.Fatal(err)
	}
	if err := validate(compileSchema(t, "status"), data); err != nil {
		t.Errorf("%v\n%s", err, data)
	}
}

// fakeJournalctl puts a journalctl script first in PATH.
func fakeJournalctl(t *testing.T, script string) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "journalctl"), []byte("#!/bin/sh\n"+script+"\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
}

func TestReadJournal(t *testing.T) {
	t.Run("the arguments bound the window", func(t *testing.T) {
		fakeJournalctl(t, `echo "$*"`)
		out, err := readJournal(t.Context())
		if err != nil || strings.TrimSpace(string(out)) != "--unit=thinme-agent.service --no-pager --output=json -n 100" {
			t.Errorf("%q %v", out, err)
		}
	})
	t.Run("oversized output is refused, not parsed", func(t *testing.T) {
		fakeJournalctl(t, `exec yes '{"MESSAGE":"connected"}'`)
		if out, err := readJournal(t.Context()); err == nil || out != nil {
			t.Errorf("expected an error, got %d bytes", len(out))
		}
	})
	t.Run("a journalctl that hangs times out", func(t *testing.T) {
		fakeJournalctl(t, `exec sleep 30`)
		start := time.Now()
		_, err := readJournal(context.Background())
		if err == nil || !strings.Contains(err.Error(), "tempo scaduto") || time.Since(start) > logTimeout+2*time.Second {
			t.Errorf("%v after %v", err, time.Since(start))
		}
	})
	t.Run("a failure is an error", func(t *testing.T) {
		fakeJournalctl(t, `exit 1`)
		if _, err := readJournal(t.Context()); err == nil {
			t.Error("expected an error")
		}
	})
}

func TestLogsReadWithoutBroker(t *testing.T) {
	fakeJournalctl(t, "true")
	d := testDevice(t, state{Adopted: true})
	d.handle(t.Context(), powerCommand(t, "logs.read", time.Now().Add(time.Minute)))
	if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.State != "failed" || s.Done[0].Result.Error.Code != "apply" || s.Running != "" {
		t.Errorf("unexpected state %+v", s)
	}
}
