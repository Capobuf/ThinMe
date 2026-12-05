package main

import (
	"slices"
	"strings"
	"testing"
)

// A fresh Ubuntu Desktop: the installer (in sudo), an account named like the operativo, system accounts.
var ubuntu = map[string]string{
	"/etc/passwd": `root:x:0:0:root:/root:/bin/bash
daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin
gdm:x:120:125:Gnome Display Manager:/var/lib/gdm3:/bin/false
installer:x:1000:1000:Installer:/home/installer:/bin/bash
utente:x:1001:1001::/home/utente:/bin/bash
nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin
`,
	"/etc/group": `root:x:0:
sudo:x:27:installer
installer:x:1000:
utente:x:1001:
`,
	"/etc/shadow":          "root:*:20000:0:99999:7:::\ninstaller:$6$salt$hash:20000:0:99999:7:::\nutente:!:0::::::\n",
	"/etc/login.defs":      "# comment\nUID_MIN\t\t\t 1000\nUID_MAX\t\t\t60000\n",
	"/proc/self/mountinfo": "22 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw\n90 22 0:5 / /media/installer/USB\\040KEY rw - vfat /dev/sdb1 rw\n",
	"/etc/os-release":      "PRETTY_NAME=\"Ubuntu 26.04.1 LTS\"\nVERSION_ID=\"26.04\"\n",
}

var profile = accountConfig{user: "utente", admin: "thinme-admin", autologin: true}

func parse(t *testing.T, change func(map[string]string)) system {
	t.Helper()
	files := map[string]string{}
	for k, v := range ubuntu {
		files[k] = v
	}
	if change != nil {
		change(files)
	}
	s, err := parseSystem(files)
	if err != nil {
		t.Fatal(err)
	}
	s.homes = map[string]homeDir{"installer": {uid: 1000}, "utente": {uid: 1001}}
	return s
}

func names(users []passwdEntry) []string {
	var out []string
	for _, u := range users {
		out = append(out, u.Name)
	}
	return out
}

func TestParseSystem(t *testing.T) {
	s := parse(t, nil)
	if s.uidMin != 1000 || s.uidMax != 60000 || s.release != "26.04" || !slices.Contains(s.mounts, "/media/installer/USB KEY") {
		t.Errorf("unexpected %+v", s)
	}
	if !s.inGroup("installer", "sudo") || s.inGroup("utente", "sudo") || !s.inGroup("utente", "utente") {
		t.Error("wrong group membership")
	}
	if !s.mustChange["utente"] || s.mustChange["installer"] {
		t.Error("password change required only where the last change is 0")
	}
	files := map[string]string{}
	for k, v := range ubuntu {
		files[k] = v
	}
	files["/etc/login.defs"] = "UID_MIN 0\n"
	if _, err := parseSystem(files); err == nil {
		t.Error("UID_MIN 0 would make root a human account")
	}
}

func TestCleanup(t *testing.T) {
	t.Run("removes every human account the agent did not create", func(t *testing.T) {
		got, err := cleanup(parse(t, nil), profile, nil)
		if err != nil || !slices.Equal(names(got), []string{"installer", "utente"}) {
			t.Errorf("got %v, %v", names(got), err)
		}
	})
	t.Run("keeps the accounts the agent created, only under the configured names", func(t *testing.T) {
		got, err := cleanup(parse(t, nil), profile, map[string]int{"utente": 1001, "installer": 1000})
		if err != nil || !slices.Equal(names(got), []string{"installer"}) {
			t.Errorf("got %v, %v", names(got), err)
		}
	})
	t.Run("same name, another UID: not ours", func(t *testing.T) {
		got, err := cleanup(parse(t, nil), profile, map[string]int{"utente": 1002})
		if err != nil || !slices.Contains(names(got), "utente") {
			t.Errorf("got %v, %v", names(got), err)
		}
	})
	for name, tc := range map[string]struct {
		change  func(map[string]string)
		profile accountConfig
		homes   map[string]homeDir
		want    string
	}{
		"home outside /home": {change: func(f map[string]string) {
			f["/etc/passwd"] += "svc:x:1500:1500::/srv/svc:/bin/sh\n"
		}, want: "fuori da /home"},
		"mount inside a home": {change: func(f map[string]string) {
			f["/proc/self/mountinfo"] += "91 22 0:6 / /home/installer/nas rw - cifs //nas/x rw\n"
		}, want: "montato /home/installer/nas"},
		"name of a system account": {profile: accountConfig{user: "gdm", admin: "thinme-admin"}, want: "account di sistema"},
		"group that is not the account's": {change: func(f map[string]string) {
			f["/etc/group"] += "thinme-admin:x:1600:\n"
		}, want: "gruppo \"thinme-admin\""},
		"home left without its account": {homes: map[string]homeDir{"installer": {uid: 1000}, "utente": {uid: 1001}, "thinme-admin": {uid: 1002}}, want: "/home/thinme-admin"},
		"home that is a link":           {homes: map[string]homeDir{"installer": {symlink: true}, "utente": {uid: 1001}}, want: "/home/installer è un collegamento"},
		"home owned by another UID":     {homes: map[string]homeDir{"installer": {uid: 0}, "utente": {uid: 1001}}, want: "non appartiene a \"installer\""},
		"no sudo group": {change: func(f map[string]string) {
			f["/etc/group"] = strings.Replace(f["/etc/group"], "sudo:x:27:installer\n", "", 1)
		}, want: "sudo"},
	} {
		t.Run("refuses: "+name, func(t *testing.T) {
			s := parse(t, tc.change)
			if tc.homes != nil {
				s.homes = tc.homes
			}
			p := profile
			if tc.profile.user != "" {
				p = tc.profile
			}
			if _, err := cleanup(s, p, nil); err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Errorf("got %v, want an error with %q", err, tc.want)
			}
		})
	}
}

const ubuntuGDM = `# GDM configuration storage

[daemon]
# Uncomment the line below to force the login screen to use Xorg
#WaylandEnable=false

# Enabling automatic login
#  AutomaticLoginEnable = true
#  AutomaticLogin = user1

[security]

[debug]
#Enable=true
`

func TestGDMConfig(t *testing.T) {
	on := gdmConfig(ubuntuGDM, true, "utente")
	if !strings.Contains(on, "[daemon]\nAutomaticLoginEnable=true\nAutomaticLogin=utente\n# Uncomment") ||
		!strings.Contains(on, "#  AutomaticLogin = user1\n") || !strings.HasSuffix(on, "[debug]\n#Enable=true\n") {
		t.Errorf("unexpected:\n%s", on)
	}
	if gdmConfig(on, true, "utente") != on {
		t.Error("not idempotent")
	}
	off := gdmConfig(on, false, "utente")
	if strings.Count(off, "AutomaticLoginEnable=") != 1 || !strings.Contains(off, "AutomaticLoginEnable=false\n") {
		t.Errorf("unexpected:\n%s", off)
	}
	// The installer may have enabled autologin for itself.
	installer := strings.Replace(ubuntuGDM, "[daemon]\n", "[daemon]\nAutomaticLoginEnable=True\nAutomaticLogin = installer\n", 1)
	if gdmConfig(installer, true, "utente") != on {
		t.Errorf("unexpected:\n%s", gdmConfig(installer, true, "utente"))
	}
	if got := gdmConfig("[security]\n", false, "utente"); got != "[security]\n\n[daemon]\nAutomaticLoginEnable=false\nAutomaticLogin=utente\n" {
		t.Errorf("unexpected:\n%s", got)
	}
}

func TestAccountsFrom(t *testing.T) {
	config := map[string]any{"session.userName": "utente", "session.adminName": "thinme-admin", "session.autologin": false, "session.requirePasswordChange": true}
	if _, err := accountsFrom(config, &passwords{Admin: "$6$a"}); err == nil {
		t.Error("login with password needs the operativo's password")
	}
	if a, err := accountsFrom(config, &passwords{Admin: "$6$a", User: "$6$b"}); err != nil || a.autologin || !a.changePassword {
		t.Errorf("got %+v, %v", a, err)
	}
	config["session.adminName"] = "utente"
	if _, err := accountsFrom(config, &passwords{Admin: "$6$a", User: "$6$b"}); err == nil {
		t.Error("same name for both accounts")
	}
}
