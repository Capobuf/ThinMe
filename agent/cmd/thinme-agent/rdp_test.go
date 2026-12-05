package main

import (
	"bufio"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"strings"
	"testing"
	"time"
)

func rdpConfigValues(changes map[string]any) map[string]any {
	config := map[string]any{
		"rdp.host": "rds.example.test", "rdp.port": "3389", "rdp.domain": "ad.example.test",
		"rdp.security": "auto", "rdp.certificate": "system", "rdp.certificatePem": "",
		"rdp.allMonitors": false, "rdp.clipboard": true, "rdp.audio": true, "rdp.printers": false,
		"rdp.reconnect": true, "rdp.desktopAccess": false, "rdp.rememberPassword": false,
	}
	for k, v := range changes {
		config[k] = v
	}
	return config
}

func testCertificate(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	template := &x509.Certificate{SerialNumber: big.NewInt(1), Subject: pkix.Name{CommonName: "rds.example.test"},
		NotBefore: time.Now(), NotAfter: time.Now().Add(time.Hour)}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	return string(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}))
}

func TestRDPFrom(t *testing.T) {
	cert := testCertificate(t)
	valid := []map[string]any{
		rdpConfigValues(nil),
		rdpConfigValues(map[string]any{"rdp.host": ""}),
		rdpConfigValues(map[string]any{"rdp.host": "10.0.0.5", "rdp.domain": "", "rdp.security": "nla"}),
		rdpConfigValues(map[string]any{"rdp.certificate": "pinned", "rdp.certificatePem": cert}),
	}
	for _, config := range valid {
		if _, err := rdpFrom(config); err != nil {
			t.Errorf("%v: %v", config, err)
		}
	}
	missing := rdpConfigValues(nil)
	delete(missing, "rdp.audio")
	// Values end up in a profile file and in argv: a newline or a space must never pass.
	invalid := []map[string]any{
		missing,
		rdpConfigValues(map[string]any{"rdp.host": "rds\nusername=x"}),
		rdpConfigValues(map[string]any{"rdp.host": "rds.example.test:3390"}),
		rdpConfigValues(map[string]any{"rdp.domain": "ad example"}),
		rdpConfigValues(map[string]any{"rdp.port": "03389"}),
		rdpConfigValues(map[string]any{"rdp.port": "65536"}),
		rdpConfigValues(map[string]any{"rdp.security": "none"}),
		rdpConfigValues(map[string]any{"rdp.certificate": "pinned"}),
		rdpConfigValues(map[string]any{"rdp.certificate": "pinned", "rdp.certificatePem": cert + cert}),
		rdpConfigValues(map[string]any{"rdp.certificate": "pinned", "rdp.certificatePem": "-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----\n"}),
	}
	for _, config := range invalid {
		if _, err := rdpFrom(config); err == nil {
			t.Errorf("accepted %v", config)
		}
	}
}

func TestRDPUnit(t *testing.T) {
	cert := testCertificate(t)
	unit := func(autologin bool, changes map[string]any) string {
		r, err := rdpFrom(rdpConfigValues(changes))
		if err != nil {
			t.Fatal(err)
		}
		return string(rdpFiles("utente", autologin, r)["/etc/systemd/user/thinme-rdp.service"])
	}

	denied := unit(true, nil)
	for _, want := range []string{"ConditionUser=utente", "--enable-extra-hardening", "--set-option keyboard_grab=1",
		"shortcuts-inhibitor", "--set-option server=rds.example.test:3389", "--set-option security= ",
		"grep -qx server=rds.example.test:3389 %E/thinme/rdp.remmina || install -m 600 /etc/thinme/rdp/thinme.remmina %E/thinme/rdp.remmina",
		"rm -f %E/freerdp/server/rds.example.test_3389.pem", "StartLimitBurst=4", "OnFailure=thinme-rdp-retry.timer"} {
		if !strings.Contains(denied, want) {
			t.Errorf("unit without desktop access lacks %q", want)
		}
	}
	allowed := unit(true, map[string]any{"rdp.desktopAccess": true})
	if strings.Contains(allowed, "hardening") || strings.Contains(allowed, "shortcuts-inhibitor") || !strings.Contains(allowed, "keyboard_grab=0") {
		t.Error("desktop access allowed still grabs the keyboard")
	}
	// The keyring stays locked with autologin: the password is never stored, whatever the profile says.
	if !strings.Contains(unit(true, map[string]any{"rdp.rememberPassword": true}), "disablepasswordstoring=1") {
		t.Error("autologin allows storing the password")
	}
	if !strings.Contains(unit(false, map[string]any{"rdp.rememberPassword": true}), "disablepasswordstoring=0") {
		t.Error("password login with remember does not allow storing it")
	}
	if !strings.Contains(unit(false, map[string]any{"rdp.host": "RDS.Example.test", "rdp.certificate": "pinned", "rdp.certificatePem": cert}),
		"install -m 600 /etc/thinme/rdp/server.pem %E/freerdp/server/rds.example.test_3389.pem") {
		t.Error("pinned certificate not installed in FreeRDP's store")
	}

	r, _ := rdpFrom(rdpConfigValues(map[string]any{"rdp.host": ""}))
	for path, content := range rdpFiles("utente", true, r) {
		if content != nil {
			t.Errorf("%s kept without an RDP server", path)
		}
	}
}

func TestLastErrorCode(t *testing.T) {
	journal := `1796480000.100000 tc remmina[1]: [16:00:00:100] [1:2] [INFO][com.freerdp.core] - ERRCONNECT_SUCCESS
1796480001.250000 tc remmina[1]: [16:00:01:250] [1:2] [ERROR][com.freerdp.core] - [nla_recv_pdu]: ERRCONNECT_LOGON_FAILURE [0x00020014]
1796480002.000000 tc remmina[1]: Gtk-WARNING: something unrelated
`
	code, at := lastErrorCode(journal)
	if code != "ERRCONNECT_LOGON_FAILURE" || at.Unix() != 1796480001 {
		t.Errorf("got %s at %v", code, at)
	}
	if code, _ := lastErrorCode("1796480003.0 tc remmina[1]: certificate_name_mismatch\n"); code != "CERTIFICATE_NAME_MISMATCH" {
		t.Errorf("got %s", code)
	}
}

func TestDeriveRDP(t *testing.T) {
	start := time.Date(2026, 12, 5, 15, 53, 15, 650000000, time.UTC)
	unit := func(active string) map[string]string {
		return map[string]string{"ActiveState": active, "NRestarts": "3", "ExecMainStartTimestamp": "Sat 2026-12-05 15:53:15.650000 UTC"}
	}
	cases := []struct {
		name string
		e    rdpEvidence
		want string
	}{
		{"no server", rdpEvidence{}, "not_configured"},
		{"no session", rdpEvidence{configured: true}, "stopped"},
		{"prompt", rdpEvidence{configured: true, unit: unit("active"), connected: true}, "connecting"},
		{"logged in", rdpEvidence{configured: true, unit: unit("active"), connected: true, loggedIn: start.Add(time.Second)}, "connected"},
		// The login file is from an earlier run, or from the unit's preparation just before the start.
		{"earlier login", rdpEvidence{configured: true, unit: unit("active"), connected: true, loggedIn: start.Add(-time.Hour)}, "connecting"},
		{"preparation", rdpEvidence{configured: true, unit: unit("active"), connected: true, loggedIn: start.Add(-time.Millisecond)}, "connecting"},
		{"network lost", rdpEvidence{configured: true, unit: unit("active"), loggedIn: start.Add(time.Second)}, "disconnected"},
		{"refused", rdpEvidence{configured: true, unit: unit("active"), errorCode: "ERRCONNECT_LOGON_FAILURE", errorAt: start.Add(time.Second)}, "disconnected"},
		{"error of the previous run", rdpEvidence{configured: true, unit: unit("active"), errorCode: "ERRINFO_LOGOFF_BY_USER", errorAt: start.Add(-time.Second)}, "connecting"},
		{"restarting", rdpEvidence{configured: true, unit: unit("activating")}, "connecting"},
		// systemd keeps the result of the last exit (e.g. signal), not start-limit-hit: the waiting timer tells.
		{"too many starts", rdpEvidence{configured: true, unit: unit("failed"), retrying: true}, "paused"},
		{"failed", rdpEvidence{configured: true, unit: unit("failed")}, "stopped"},
		{"stopped", rdpEvidence{configured: true, unit: unit("inactive")}, "stopped"},
	}
	for _, c := range cases {
		if got := deriveRDP(c.e); got.State != c.want {
			t.Errorf("%s: got %s, want %s", c.name, got.State, c.want)
		}
	}
	s := deriveRDP(rdpEvidence{configured: true, unit: unit("active"), changedAt: start.Add(time.Minute)})
	if !s.PendingRestart || s.Restarts != 3 {
		t.Errorf("pending restart or restarts not reported: %+v", s)
	}
}

func TestTCPEstablished(t *testing.T) {
	// 192.0.2.10:3389 established (01) on inode 4242; the same port listening (0A) on 4243.
	table := `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 320200C0:A1B2 0A0200C0:0D3D 01 00000000:00000000 00:00000000 00000000  1004        0 4242 1 0000000000000000 20 4 30 10 -1
   1: 00000000:0D3D 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1004        0 4243 1 0000000000000000 100 0 0 10 0
`
	scan := func(inodes map[string]bool) bool {
		return tcpEstablished(bufio.NewScanner(strings.NewReader(table)), 3389, inodes)
	}
	if !scan(map[string]bool{"4242": true}) || scan(map[string]bool{"4243": true}) || scan(map[string]bool{"1": true}) {
		t.Error("wrong match on the TCP table")
	}
}

func TestRDPStatusSchema(t *testing.T) {
	schema := compileSchema(t, "status")
	s := deriveRDP(rdpEvidence{configured: true, unit: map[string]string{"ActiveState": "active", "NRestarts": "0"},
		errorCode: "ERRCONNECT_CONNECT_CANCELLED", errorAt: time.Now()})
	s.Since = time.Now().UTC().Format(time.RFC3339)
	data, err := statusMessage("status.rdp", s)
	if err != nil {
		t.Fatal(err)
	}
	if err := validate(schema, data); err != nil {
		t.Errorf("%s: %v", data, err)
	}
}
