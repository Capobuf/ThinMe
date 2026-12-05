package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestTCPListening(t *testing.T) {
	// Port 3389 established (01) as the local end of a connection, then 3390 listening (0A).
	table := `  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode
   0: 0A0200C0:0D3D 320200C0:A1B2 01 00000000:00000000 00:00000000 00000000  1004        0 4242 1 0000000000000000 20 4 30 10 -1
   1: 00000000:0D3E 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1004        0 4243 1 0000000000000000 100 0 0 10 0
`
	if tcpListening(strings.NewReader(table), 3389) || !tcpListening(strings.NewReader(table), 3390) {
		t.Error("wrong match on the TCP table")
	}
}

func TestLoginKeyring(t *testing.T) {
	dir := t.TempDir()
	home, err := os.OpenRoot(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer home.Close()
	keyring := filepath.Join(dir, ".local/share/keyrings/login.keyring")
	read := func(path string) string {
		data, err := os.ReadFile(path)
		if err != nil {
			return ""
		}
		return string(data)
	}
	apply := func(autologin bool) {
		t.Helper()
		if err := loginKeyring(home, os.Getuid(), os.Getgid(), autologin); err != nil {
			t.Fatal(err)
		}
	}

	// Left by a password login: encrypted, it cannot be opened with the autologin.
	if err := os.MkdirAll(filepath.Dir(keyring), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(keyring, []byte("GnomeKeyring\n\r\x00\n..."), 0o600); err != nil {
		t.Fatal(err)
	}
	apply(false)
	if !strings.HasPrefix(read(keyring), "GnomeKeyring") {
		t.Error("a password login keeps its encrypted keyring")
	}
	apply(true)
	info, err := os.Stat(keyring)
	if read(keyring) != plainKeyring || err != nil || info.Mode().Perm() != 0o600 {
		t.Errorf("autologin: %q", read(keyring))
	}
	if read(filepath.Join(dir, ".local/share/keyrings/default")) != "login" {
		t.Error("the login keyring is not the default one")
	}
	// Secrets saved since are kept.
	saved := plainKeyring + "\n[1]\nitem-type=0\ndisplay-name=GNOME Remote Desktop RDP credentials\nsecret=x\n"
	if err := os.WriteFile(keyring, []byte(saved), 0o600); err != nil {
		t.Fatal(err)
	}
	apply(true)
	if read(keyring) != saved {
		t.Error("autologin rewrote a keyring that opens without a password")
	}
	apply(false)
	if _, err := os.Stat(keyring); !os.IsNotExist(err) {
		t.Error("an unencrypted keyring outlived the autologin")
	}
}
