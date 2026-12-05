package main

import (
	"crypto/x509"
	"encoding/pem"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// RDP session (SPEC §04): a systemd user unit of the operativo account runs Remmina in fullscreen after the
// local login. The unit and the files it copies are root's; before every start the unit sets the managed
// keys of the user's profile with Remmina itself (--update-profile), so Remmina keeps what it saves there:
// the user name and, only if the profile allows it, the password in the local keyring.

const (
	rdpDir      = "/etc/thinme/rdp"
	userUnitDir = "/etc/systemd/user"
	rdpUnit     = "thinme-rdp.service"
	rdpTimer    = "thinme-rdp-retry.timer"
	// In the operativo's home, from the unit (%E = ~/.config).
	rdpProfile = "%E/thinme/rdp.remmina"
)

var rdpWants = filepath.Join(userUnitDir, "graphical-session.target.wants", rdpUnit)

var (
	hostPattern   = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$`)
	domainPattern = regexp.MustCompile(`^([A-Za-z0-9][A-Za-z0-9._-]{0,252})?$`)
	// Remmina's values for the profile's security key; "" is its automatic negotiation.
	securityModes = map[string]string{"auto": "", "nla": "nla", "tls": "tls", "rdp": "rdp"}
)

type rdpConfig struct {
	host, port, domain, security, certificate string
	pem                                       []byte
	allMonitors, clipboard, audio, printers   bool
	reconnect, desktopAccess, remember        bool
}

// rdpFrom reads the RDP section of the configuration again here: its values end up in files and argv.
// An empty host means no RDP session.
func rdpFrom(config map[string]any) (rdpConfig, error) {
	var r rdpConfig
	var bad []string
	str := func(key string) string {
		v, ok := config[key].(string)
		if !ok {
			bad = append(bad, key)
		}
		return v
	}
	flag := func(key string) bool {
		v, ok := config[key].(bool)
		if !ok {
			bad = append(bad, key)
		}
		return v
	}
	r.host, r.port, r.domain = str("rdp.host"), str("rdp.port"), str("rdp.domain")
	r.security, r.certificate = str("rdp.security"), str("rdp.certificate")
	certificate := str("rdp.certificatePem")
	r.allMonitors, r.clipboard, r.audio, r.printers = flag("rdp.allMonitors"), flag("rdp.clipboard"), flag("rdp.audio"), flag("rdp.printers")
	r.reconnect, r.desktopAccess, r.remember = flag("rdp.reconnect"), flag("rdp.desktopAccess"), flag("rdp.rememberPassword")
	if len(bad) > 0 {
		return r, fmt.Errorf("configurazione RDP non valida: %s", strings.Join(bad, ", "))
	}
	if r.host == "" {
		return r, nil
	}
	port, err := strconv.Atoi(r.port)
	_, security := securityModes[r.security]
	switch {
	case len(r.host) > 253 || !hostPattern.MatchString(r.host):
		return r, errors.New("server RDP non valido")
	case err != nil || port < 1 || port > 65535 || strconv.Itoa(port) != r.port:
		return r, errors.New("porta RDP non valida")
	case !domainPattern.MatchString(r.domain):
		return r, errors.New("dominio RDP non valido")
	case !security:
		return r, errors.New("modalità di sicurezza RDP non valida")
	case r.certificate != "system" && r.certificate != "pinned" && r.certificate != "ignore":
		return r, errors.New("policy del certificato RDP non valida")
	}
	if r.certificate == "pinned" {
		block, rest := pem.Decode([]byte(certificate))
		if block == nil || block.Type != "CERTIFICATE" || len(strings.TrimSpace(string(rest))) > 0 {
			return r, errors.New("certificato RDP attendibile mancante o non in formato PEM")
		}
		if _, err := x509.ParseCertificate(block.Bytes); err != nil {
			return r, fmt.Errorf("certificato RDP attendibile non valido: %w", err)
		}
		r.pem = pem.EncodeToMemory(block)
	}
	return r, nil
}

func yesNo(b bool) string {
	if b {
		return "1"
	}
	return "0"
}

// rdpFiles returns what the RDP session needs on disk, by path; nil content means the path must not exist.
// The password can be remembered only with a password login: with autologin the keyring stays locked and
// Remmina would fall back to its own file encryption (SPEC §04, G-06, G-18).
func rdpFiles(user string, autologin bool, r rdpConfig) map[string][]byte {
	files := map[string][]byte{
		filepath.Join(rdpDir, "thinme.remmina"): nil,
		filepath.Join(rdpDir, "remmina.pref"):   nil,
		filepath.Join(rdpDir, "server.pem"):     nil,
		filepath.Join(userUnitDir, rdpUnit):     nil,
		filepath.Join(userUnitDir, rdpTimer):    nil,
	}
	if r.host == "" {
		return files
	}
	files[filepath.Join(rdpDir, "thinme.remmina")] = []byte("[remmina]\nname=ThinMe\nprotocol=RDP\n")
	// Without the tray icon Remmina exits with its last connection and no second instance intercepts
	// the next start (G-22).
	files[filepath.Join(rdpDir, "remmina.pref")] = []byte("[remmina_pref]\ndisable_tray_icon=true\n")
	if r.certificate == "pinned" {
		files[filepath.Join(rdpDir, "server.pem")] = r.pem
	}
	files[filepath.Join(userUnitDir, rdpUnit)] = []byte(rdpUnitFile(user, r, r.remember && !autologin))
	files[filepath.Join(userUnitDir, rdpTimer)] = []byte(`# Written by thinme-agent.
[Unit]
Description=ThinMe RDP session: new attempt after repeated failures

[Timer]
OnActiveSec=2min
RemainAfterElapse=no
Unit=` + rdpUnit + "\n")
	return files
}

func rdpUnitFile(user string, r rdpConfig, remember bool) string {
	server := r.host + ":" + r.port
	options := []string{
		"server=" + server,
		"domain=" + r.domain,
		"security=" + securityModes[r.security],
		"cert_ignore=" + yesNo(r.certificate == "ignore"),
		"viewmode=4", // fullscreen
		"multimon=" + yesNo(r.allMonitors),
		"disableclipboard=" + yesNo(!r.clipboard),
		"sound=" + map[bool]string{true: "local", false: "off"}[r.audio],
		"shareprinter=" + yesNo(r.printers),
		"disableautoreconnect=" + yesNo(!r.reconnect),
		// Without desktop access the GNOME shortcuts go to the server (SPEC §01, D1).
		"keyboard_grab=" + yesNo(!r.desktopAccess),
		// When set, Remmina also deletes a password it had saved in the keyring.
		"disablepasswordstoring=" + yesNo(!remember),
	}
	var update strings.Builder
	for _, o := range options {
		update.WriteString(" --set-option " + o)
	}
	// FreeRDP's trust store for this server (C1.a): host in lowercase.
	certificate := fmt.Sprintf("%%E/freerdp/server/%s_%s.pem", strings.ToLower(r.host), r.port)
	trust := "ExecStartPre=/usr/bin/rm -f " + certificate
	if r.certificate == "pinned" {
		trust = "ExecStartPre=/usr/bin/install -m 600 " + rdpDir + "/server.pem " + certificate
	}
	launcher := "/usr/bin/remmina --disable-toolbar --no-tray-icon --disable-news --disable-stats"
	shortcuts := ""
	if !r.desktopAccess {
		launcher += " --enable-extra-hardening"
		// Allows Remmina's keyboard grab without asking the user (D1.h); the store is in the home.
		shortcuts = "ExecStartPre=/usr/bin/gdbus call --session --dest org.freedesktop.impl.portal.PermissionStore" +
			" --object-path /org/freedesktop/impl/portal/PermissionStore" +
			" --method org.freedesktop.impl.portal.PermissionStore.SetPermission" +
			" gnome true shortcuts-inhibitor org.remmina.Remmina.desktop \"['GRANTED']\"\n"
	}
	return `# Written by thinme-agent from the device configuration: changes are overwritten.
[Unit]
Description=ThinMe RDP session
ConditionUser=` + user + `
PartOf=graphical-session.target
After=graphical-session.target
# A client that keeps exiting must not flood the RDS server with connections (SPEC §04, G-26):
# after 4 starts in a minute the unit stops and the timer tries again later.
StartLimitIntervalSec=60
StartLimitBurst=4
OnFailure=` + rdpTimer + `

[Service]
ConfigurationDirectory=thinme remmina freerdp/server
ConfigurationDirectoryMode=0700
# A new server starts from a new profile: saved credentials never go to another destination (SPEC §04).
ExecStartPre=/bin/sh -c 'grep -qx server=` + server + ` ` + rdpProfile + ` || install -m 600 ` + rdpDir + `/thinme.remmina ` + rdpProfile + `'
ExecStartPre=/usr/bin/remmina --update-profile ` + rdpProfile + update.String() + `
ExecStartPre=/usr/bin/install -m 600 ` + rdpDir + `/remmina.pref %E/remmina/remmina.pref
ExecStartPre=/usr/bin/rm -f %E/autostart/remmina-applet.desktop
` + trust + "\n" + shortcuts + `ExecStart=` + launcher + ` -c ` + rdpProfile + `
Restart=always
RestartSec=0

[Install]
WantedBy=graphical-session.target
`
}

// userManager runs systemctl in the user's own service manager; ok is false when the user has no session.
func userManager(uid int, user string, args ...string) (out string, ok bool, err error) {
	if _, err := os.Stat(fmt.Sprintf("/run/user/%d/bus", uid)); err != nil {
		return "", false, nil
	}
	cmd := exec.Command("systemctl", append([]string{"--machine=" + user + "@.host", "--user"}, args...)...)
	cmd.Env = append(os.Environ(), "LC_ALL=C")
	data, err := cmd.CombinedOutput()
	if err != nil {
		return string(data), true, fmt.Errorf("systemctl --user %s: %w: %s", args[0], err, strings.TrimSpace(string(data)))
	}
	return string(data), true, nil
}

// applyRDP writes the session's files. A running client keeps its configuration until its next start;
// a session without a running client starts it now. Without a host the session is stopped and removed.
func (d *device) applyRDP(a accountConfig, r rdpConfig) error {
	if r.host != "" {
		if _, err := exec.LookPath("remmina"); err != nil {
			return errors.New("Remmina non è installato: serve il pacchetto remmina con remmina-plugin-rdp")
		}
	}
	u, err := lookupUID(a.user)
	if err != nil {
		return err
	}
	if _, err := os.Stat(filepath.Join(userUnitDir, rdpUnit)); r.host == "" && err == nil {
		if _, _, err := userManager(u, a.user, "stop", rdpUnit); err != nil {
			return err
		}
	}
	changed := false
	for path, content := range rdpFiles(a.user, a.autologin, r) {
		old, err := os.ReadFile(path)
		switch {
		case err != nil && !errors.Is(err, fs.ErrNotExist):
			return err
		case content == nil && err == nil:
			if err := os.Remove(path); err != nil {
				return err
			}
			changed = true
		case content != nil && string(old) != string(content):
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				return err
			}
			tmp := path + ".thinme"
			if err := os.WriteFile(tmp, content, 0o644); err != nil {
				return err
			}
			if err := os.Rename(tmp, path); err != nil {
				return err
			}
			changed = true
		}
	}
	link, _ := os.Readlink(rdpWants)
	switch {
	case r.host == "" && link != "":
		err = os.Remove(rdpWants)
		changed = true
	case r.host != "" && link != filepath.Join(userUnitDir, rdpUnit):
		_ = os.Remove(rdpWants)
		if err = os.MkdirAll(filepath.Dir(rdpWants), 0o755); err == nil {
			err = os.Symlink(filepath.Join(userUnitDir, rdpUnit), rdpWants)
		}
		changed = true
	}
	if err != nil || !changed {
		return err
	}
	if err := d.update(func(s *state) { s.RDPChangedAt = time.Now() }); err != nil {
		return err
	}
	if _, running, err := userManager(u, a.user, "daemon-reload"); err != nil || !running || r.host == "" {
		return err
	}
	// After a change also a paused session starts again; a running client is left alone.
	if out, _, _ := userManager(u, a.user, "is-active", "graphical-session.target"); strings.TrimSpace(out) != "active" {
		return nil
	}
	if _, _, err := userManager(u, a.user, "reset-failed", rdpUnit); err != nil {
		return err
	}
	_, _, err = userManager(u, a.user, "start", "--no-block", rdpUnit)
	return err
}

// verifyRDP reads the session's files back: the result counts, not what applyRDP believes it wrote.
func verifyRDP(a accountConfig, r rdpConfig) error {
	for path, content := range rdpFiles(a.user, a.autologin, r) {
		old, err := os.ReadFile(path)
		switch {
		case content == nil && !errors.Is(err, fs.ErrNotExist):
			return fmt.Errorf("%s non dovrebbe esistere", path)
		case content != nil && (err != nil || string(old) != string(content)):
			return fmt.Errorf("%s non corrisponde alla configurazione", path)
		}
	}
	link, _ := os.Readlink(rdpWants)
	if (r.host == "") != (link == "") || (link != "" && link != filepath.Join(userUnitDir, rdpUnit)) {
		return fmt.Errorf("avvio automatico della sessione RDP non applicato (%s)", rdpWants)
	}
	return nil
}

func lookupUID(name string) (int, error) {
	s, err := readSystem()
	if err != nil {
		return 0, err
	}
	u, ok := s.user(name)
	if !ok {
		return 0, fmt.Errorf("account %s mancante", name)
	}
	return u.UID, nil
}
