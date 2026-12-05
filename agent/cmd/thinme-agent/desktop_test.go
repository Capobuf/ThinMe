package main

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func desktopConfigValues(changes map[string]any) map[string]any {
	config := map[string]any{
		"desktop.wallpaper": "", "desktop.wallpaperLocked": false, "desktop.keyboard": "unmanaged",
		"desktop.keyboardLocked": false, "desktop.language": "unmanaged", "desktop.timezone": "unmanaged",
		"desktop.screenOff": "unmanaged", "desktop.screenOffLocked": false, "desktop.screenLock": true,
		"desktop.suspend": false, "desktop.wifi": "allowed",
	}
	for k, v := range changes {
		config[k] = v
	}
	return config
}

func TestDesktopFrom(t *testing.T) {
	valid := []map[string]any{
		desktopConfigValues(nil),
		desktopConfigValues(map[string]any{"desktop.keyboard": "ch+fr", "desktop.language": "de_DE.UTF-8",
			"desktop.timezone": "America/Argentina/Buenos_Aires", "desktop.screenOff": "0", "desktop.wifi": "admin",
			"desktop.wallpaper": strings.Repeat("ab", 32)}),
	}
	for _, config := range valid {
		if _, err := desktopFrom(config); err != nil {
			t.Errorf("%v: %v", config, err)
		}
	}
	invalid := []map[string]any{
		desktopConfigValues(map[string]any{"desktop.suspend": "no"}),
		desktopConfigValues(map[string]any{"desktop.keyboard": "it'; rm"}),
		desktopConfigValues(map[string]any{"desktop.language": "it_IT"}),
		desktopConfigValues(map[string]any{"desktop.timezone": "../../etc/passwd"}),
		desktopConfigValues(map[string]any{"desktop.screenOff": "42"}),
		desktopConfigValues(map[string]any{"desktop.wifi": "denied"}),
		desktopConfigValues(map[string]any{"desktop.wallpaper": "../x"}),
	}
	for _, config := range invalid {
		if _, err := desktopFrom(config); err == nil {
			t.Errorf("%v: accepted", config)
		}
	}
}

func find(settings []setting, schema, key string) (setting, bool) {
	i := slices.IndexFunc(settings, func(s setting) bool { return s.schema == schema && s.key == key })
	if i < 0 {
		return setting{}, false
	}
	return settings[i], true
}

func TestDesktopSettings(t *testing.T) {
	d, _ := desktopFrom(desktopConfigValues(nil))
	keys := map[string][]string{"org.gnome.mutter.wayland.keybindings": {"restore-shortcuts", "switch-to-session-3"}}

	// Autologin: the lock screen is always off, whatever the field says (G-04); suspend off by default.
	s := desktopSettings(d, true, false, keys, "")
	for _, want := range []setting{
		{"org.gnome.desktop.screensaver", "lock-enabled", "false", true},
		{"org.gnome.desktop.lockdown", "disable-lock-screen", "true", true},
		{"org.gnome.settings-daemon.plugins.power", "sleep-inactive-ac-type", "'nothing'", true},
		{"org.gnome.desktop.lockdown", "disable-command-line", "true", true},
	} {
		if got, ok := find(s, want.schema, want.key); !ok || got != want {
			t.Errorf("%s %s = %+v, want %+v", want.schema, want.key, got, want)
		}
	}
	// Desktop allowed: no kiosk key, nothing unmanaged.
	for _, absent := range [][2]string{{"org.gnome.mutter.wayland.keybindings", "restore-shortcuts"}, {"org.gnome.shell", "disabled-extensions"},
		{"org.gnome.desktop.session", "idle-delay"}, {"org.gnome.desktop.input-sources", "sources"}, {"org.gnome.desktop.background", "picture-uri"}} {
		if _, ok := find(s, absent[0], absent[1]); ok {
			t.Errorf("%s %s managed", absent[0], absent[1])
		}
	}

	// Password login with the lock screen, desktop denied, managed values as defaults or locked.
	d, _ = desktopFrom(desktopConfigValues(map[string]any{"desktop.suspend": true, "desktop.screenOff": "600",
		"desktop.keyboard": "ch+fr", "desktop.keyboardLocked": true}))
	s = desktopSettings(d, false, true, keys, "/usr/share/backgrounds/thinme/a.png")
	for _, want := range []setting{
		{"org.gnome.desktop.screensaver", "lock-enabled", "true", true},
		{"org.gnome.desktop.session", "idle-delay", "uint32 600", false},
		{"org.gnome.desktop.input-sources", "sources", "[('xkb', 'ch+fr')]", true},
		{"org.gnome.desktop.background", "picture-uri-dark", "'file:///usr/share/backgrounds/thinme/a.png'", false},
		{"org.gnome.mutter.wayland.keybindings", "switch-to-session-3", "@as []", true},
		{"org.gnome.settings-daemon.plugins.media-keys", "logout", "@as []", true},
		{"org.gnome.mutter", "overlay-key", "''", true},
		{"org.gnome.shell", "disabled-extensions", "['ubuntu-dock@ubuntu.com', 'ding@rastersoft.com']", true},
	} {
		if got, ok := find(s, want.schema, want.key); !ok || got != want {
			t.Errorf("%s %s = %+v, want %+v", want.schema, want.key, got, want)
		}
	}
	if _, ok := find(s, "org.gnome.settings-daemon.plugins.power", "sleep-inactive-ac-type"); ok {
		t.Error("suspend allowed but managed")
	}
}

func TestDconfFiles(t *testing.T) {
	paths := map[string]string{"org.gnome.desktop.session": "/org/gnome/desktop/session/", "org.gnome.mutter": "/org/gnome/mutter/"}
	keyfile, locks := dconfFiles([]setting{
		{"org.gnome.mutter", "overlay-key", "''", true},
		{"org.gnome.desktop.session", "idle-delay", "uint32 300", false},
	}, paths)
	wantKeyfile := "# Written by thinme-agent from the device configuration: changes are overwritten.\n\n" +
		"[org/gnome/desktop/session]\nidle-delay=uint32 300\n\n[org/gnome/mutter]\noverlay-key=''\n"
	if string(keyfile) != wantKeyfile {
		t.Errorf("keyfile:\n%s", keyfile)
	}
	if !strings.HasSuffix(string(locks), "\n/org/gnome/mutter/overlay-key\n") || strings.Contains(string(locks), "idle-delay") {
		t.Errorf("locks:\n%s", locks)
	}
}

func TestDconfProfileFile(t *testing.T) {
	if got := string(dconfProfileFile("")); got != "user-db:user\nsystem-db:thinme\n" {
		t.Errorf("no site profile: %q", got)
	}
	got := string(dconfProfileFile("user-db:user\nsystem-db:local\nsystem-db:thinme\n"))
	if got != "user-db:user\nsystem-db:thinme\nsystem-db:local\n" {
		t.Errorf("site profile kept below ThinMe: %q", got)
	}
}

func TestPolkitRule(t *testing.T) {
	d, _ := desktopFrom(desktopConfigValues(map[string]any{"desktop.suspend": true}))
	if rule := polkitRule("cassa", d); rule != nil {
		t.Errorf("Ubuntu defaults need no rule:\n%s", rule)
	}
	d, _ = desktopFrom(desktopConfigValues(map[string]any{"desktop.wifi": "admin"}))
	rule := string(polkitRule("cassa", d))
	for _, want := range []string{`subject.user != "cassa"`, `login1\.(suspend|hibernate)`, "return polkit.Result.NO;", "enable-disable-wifi", "AUTH_ADMIN"} {
		if !strings.Contains(rule, want) {
			t.Errorf("rule without %q:\n%s", want, rule)
		}
	}
}

func TestTerminals(t *testing.T) {
	dir := t.TempDir()
	applications, services, bin := filepath.Join(dir, "applications"), filepath.Join(dir, "services"), filepath.Join(dir, "bin")
	for _, d := range []string{applications, services, bin} {
		if err := os.Mkdir(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	files := map[string]string{
		filepath.Join(applications, "org.gnome.Ptyxis.desktop"):   "[Desktop Entry]\nExec=ptyxis --new-window\nDBusActivatable=true\nCategories=GNOME;GTK;System;TerminalEmulator;\n\n[Desktop Action new-tab]\nExec=other --tab\n",
		filepath.Join(services, "org.gnome.Ptyxis.service"):       "[D-BUS Service]\nName=org.gnome.Ptyxis\nExec=" + filepath.Join(bin, "ptyxis-server") + " --gapplication-service\n",
		filepath.Join(applications, "org.gnome.Nautilus.desktop"): "[Desktop Entry]\nExec=nautilus\nCategories=GNOME;Utility;\n",
		filepath.Join(bin, "ptyxis"):                              "",
		filepath.Join(bin, "ptyxis-server"):                       "",
	}
	for path, content := range files {
		if err := os.WriteFile(path, []byte(content), 0o755); err != nil {
			t.Fatal(err)
		}
	}
	saved := lookPath
	lookPath = func(file string) (string, error) {
		if filepath.IsAbs(file) {
			return file, nil
		}
		return filepath.Join(bin, file), nil
	}
	defer func() { lookPath = saved }()
	got, err := terminals(applications, services)
	want := []string{filepath.Join(bin, "ptyxis"), filepath.Join(bin, "ptyxis-server")}
	if err != nil || !slices.Equal(got, want) {
		t.Errorf("terminals = %v, %v; want %v", got, err, want)
	}
}
