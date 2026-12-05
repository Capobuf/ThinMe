package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
)

// Desktop policy of the operativo account (SPEC §05.6): a dconf system database that only the operativo's
// mandatory profile reads, with locks on what the configuration imposes; a polkit rule for the operativo; the
// terminal denied at OS level; and, when managed, the system keyboard, language and timezone. The admin
// account does not read the profile and keeps GNOME's defaults, its terminal and its permissions.
// These are native controls, not a sandbox: programs saved in the home still run.

const (
	dconfProfile  = "/etc/dconf/profile/thinme"
	dconfDB       = "/etc/dconf/db/thinme.d"
	dconfTmpfiles = "/etc/tmpfiles.d/thinme-dconf.conf"
	polkitRules   = "/etc/polkit-1/rules.d/50-thinme.rules"
	wallpaperDir  = "/usr/share/backgrounds/thinme"
	maxWallpaper  = 5 << 20
	unmanaged     = "unmanaged"
)

var (
	dconfKeyfile    = filepath.Join(dconfDB, "00-thinme")
	dconfLocks      = filepath.Join(dconfDB, "locks", "00-thinme")
	keyboardPattern = regexp.MustCompile(`^[a-z]{2,3}(\+[a-z0-9_]{1,32})?$`)
	localePattern   = regexp.MustCompile(`^[a-z]{2,3}_[A-Z]{2}\.UTF-8$`)
	zonePattern     = regexp.MustCompile(`^[A-Za-z0-9_+-]{1,64}(/[A-Za-z0-9_+-]{1,64}){0,2}$`)
	sha256Pattern   = regexp.MustCompile(`^[0-9a-f]{64}$`)
	screenOffValues = []string{"0", "60", "300", "600", "900", "1800"}
	// With the desktop denied every shortcut of the shell and of the window manager is emptied: before the RDP
	// client grabs the keyboard (prompt, errors) they would open GNOME (G-32), and Super+Esc and Ctrl+Alt+F1–F12
	// would leave the session even after (G-29).
	kioskSchemas = []string{
		"org.gnome.desktop.wm.keybindings",
		"org.gnome.shell.keybindings",
		"org.gnome.mutter.keybindings",
		"org.gnome.mutter.wayland.keybindings",
	}
	// Session keys that open GNOME panels, applications or the logout dialog; volume and brightness keys stay.
	kioskMediaKeys = []string{"logout", "control-center", "home", "search", "www", "email", "help", "calculator", "screensaver"}
)

type desktopConfig struct {
	wallpaper, keyboard, language, timezone, screenOff, wifi              string
	wallpaperLocked, keyboardLocked, screenOffLocked, screenLock, suspend bool
}

// desktopFrom reads the desktop section again here: its values end up in files and argv.
func desktopFrom(config map[string]any) (desktopConfig, error) {
	var d desktopConfig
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
	d.wallpaper, d.keyboard, d.language = str("desktop.wallpaper"), str("desktop.keyboard"), str("desktop.language")
	d.timezone, d.screenOff, d.wifi = str("desktop.timezone"), str("desktop.screenOff"), str("desktop.wifi")
	d.wallpaperLocked, d.keyboardLocked, d.screenOffLocked = flag("desktop.wallpaperLocked"), flag("desktop.keyboardLocked"), flag("desktop.screenOffLocked")
	d.screenLock, d.suspend = flag("desktop.screenLock"), flag("desktop.suspend")
	if len(bad) > 0 {
		return d, fmt.Errorf("configurazione del desktop non valida: %s", strings.Join(bad, ", "))
	}
	valid := func(value string, pattern *regexp.Regexp) bool {
		return value == unmanaged || pattern.MatchString(value)
	}
	switch {
	case d.wallpaper != "" && !sha256Pattern.MatchString(d.wallpaper):
		return d, errors.New("sfondo non valido")
	case !valid(d.keyboard, keyboardPattern):
		return d, errors.New("layout di tastiera non valido")
	case !valid(d.language, localePattern):
		return d, errors.New("lingua non valida")
	case !valid(d.timezone, zonePattern):
		return d, errors.New("fuso orario non valido")
	case d.screenOff != unmanaged && !slices.Contains(screenOffValues, d.screenOff):
		return d, errors.New("spegnimento dello schermo non valido")
	case d.wifi != "allowed" && d.wifi != "admin":
		return d, errors.New("policy Wi-Fi non valida")
	}
	return d, nil
}

// setting is a key of the policy with its value as gsettings prints it, so the readback compares text.
type setting struct {
	schema, key, value string
	locked             bool
}

// desktopSettings returns the policy's keys. kioskKeys holds, by schema, the keys of kioskSchemas this
// GNOME has; wallpaper is the local image file, "" for none.
func desktopSettings(d desktopConfig, autologin, kiosk bool, kioskKeys map[string][]string, wallpaper string) []setting {
	s := []setting{
		// Alt+F2 would run any command; the terminals themselves are denied by denyTerminal (G-30).
		{"org.gnome.desktop.lockdown", "disable-command-line", "true", true},
		{"org.gnome.settings-daemon.plugins.media-keys", "terminal", "@as []", true},
		{"org.gnome.shell", "disable-user-extensions", "true", true},
	}
	// Without a password the lock screen would keep the operativo out (G-04).
	if autologin || !d.screenLock {
		s = append(s,
			setting{"org.gnome.desktop.screensaver", "lock-enabled", "false", true},
			setting{"org.gnome.desktop.screensaver", "ubuntu-lock-on-suspend", "false", true},
			setting{"org.gnome.desktop.lockdown", "disable-lock-screen", "true", true})
	} else {
		s = append(s, setting{"org.gnome.desktop.screensaver", "lock-enabled", "true", true})
	}
	if !d.suspend {
		s = append(s,
			setting{"org.gnome.settings-daemon.plugins.power", "sleep-inactive-ac-type", "'nothing'", true},
			setting{"org.gnome.settings-daemon.plugins.power", "sleep-inactive-battery-type", "'nothing'", true})
	}
	if d.screenOff != unmanaged {
		s = append(s, setting{"org.gnome.desktop.session", "idle-delay", "uint32 " + d.screenOff, d.screenOffLocked})
	}
	if d.keyboard != unmanaged {
		s = append(s, setting{"org.gnome.desktop.input-sources", "sources", "[('xkb', '" + d.keyboard + "')]", d.keyboardLocked})
	}
	if wallpaper != "" {
		uri := "'file://" + wallpaper + "'"
		s = append(s,
			setting{"org.gnome.desktop.background", "picture-uri", uri, d.wallpaperLocked},
			setting{"org.gnome.desktop.background", "picture-uri-dark", uri, d.wallpaperLocked})
	}
	if kiosk {
		for _, schema := range kioskSchemas {
			for _, key := range kioskKeys[schema] {
				s = append(s, setting{schema, key, "@as []", true})
			}
		}
		for _, key := range kioskMediaKeys {
			s = append(s, setting{"org.gnome.settings-daemon.plugins.media-keys", key, "@as []", true})
		}
		s = append(s,
			setting{"org.gnome.mutter", "overlay-key", "''", true},
			setting{"org.gnome.desktop.interface", "enable-hot-corners", "false", true},
			// Dock and desktop icons would show between two starts of the RDP client (G-24).
			setting{"org.gnome.shell", "disabled-extensions", "['ubuntu-dock@ubuntu.com', 'ding@rastersoft.com']", true})
	}
	return s
}

// dconfFiles returns the keyfile and the locks of the policy; paths maps a schema to its dconf directory.
func dconfFiles(settings []setting, paths map[string]string) (keyfile, locks []byte) {
	groups := map[string][]string{}
	var locked []string
	for _, s := range settings {
		dir := strings.Trim(paths[s.schema], "/")
		groups[dir] = append(groups[dir], s.key+"="+s.value)
		if s.locked {
			locked = append(locked, paths[s.schema]+s.key)
		}
	}
	header := "# Written by thinme-agent from the device configuration: changes are overwritten.\n"
	var b strings.Builder
	b.WriteString(header)
	for _, dir := range slices.Sorted(func(yield func(string) bool) {
		for dir := range groups {
			if !yield(dir) {
				return
			}
		}
	}) {
		lines := groups[dir]
		slices.Sort(lines)
		b.WriteString("\n[" + dir + "]\n" + strings.Join(lines, "\n") + "\n")
	}
	slices.Sort(locked)
	return []byte(b.String()), []byte(header + strings.Join(locked, "\n") + "\n")
}

// dconfProfileFile: the operativo reads its own database, then ThinMe's, then the system databases of this
// machine's default profile, so the administrator's site settings keep applying below ThinMe's.
func dconfProfileFile(userProfile string) []byte {
	lines := []string{"user-db:user", "system-db:thinme"}
	for _, line := range strings.Split(userProfile, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "system-db:") && !slices.Contains(lines, line) {
			lines = append(lines, line)
		}
	}
	return []byte(strings.Join(lines, "\n") + "\n")
}

// polkitRule returns the operativo's rule, nil when the Ubuntu defaults apply. Those already ask for the admin
// password for IP, DNS and system connections, printers, installations and accounts (SPEC §05.4).
func polkitRule(user string, d desktopConfig) []byte {
	var rules []string
	if !d.suspend {
		rules = append(rules, `    if (/^org\.freedesktop\.login1\.(suspend|hibernate)/.test(action.id))
        return polkit.Result.NO;`)
	}
	if d.wifi == "admin" {
		rules = append(rules, `    if (/^org\.freedesktop\.NetworkManager\.(enable-disable-wifi|network-control|settings\.modify\.own|wifi\.share\.)/.test(action.id))
        return polkit.Result.AUTH_ADMIN;`)
	}
	if len(rules) == 0 {
		return nil
	}
	return []byte(`// Written by thinme-agent from the device configuration: changes are overwritten.
// Only the operativo account: the local admin keeps the Ubuntu defaults.
polkit.addRule(function (action, subject) {
    if (subject.user != "` + user + `")
        return polkit.Result.NOT_HANDLED;
` + strings.Join(rules, "\n") + `
    return polkit.Result.NOT_HANDLED;
});
`)
}

func desktopFiles(user string, uid int, userProfile string, d desktopConfig, settings []setting, paths map[string]string) map[string][]byte {
	keyfile, locks := dconfFiles(settings, paths)
	return map[string][]byte{
		dconfProfile: dconfProfileFile(userProfile),
		dconfKeyfile: keyfile,
		dconfLocks:   locks,
		// A root link in /run/dconf/user wins over DCONF_PROFILE: the operativo cannot choose another profile (E1).
		dconfTmpfiles: fmt.Appendf(nil, "# Written by thinme-agent: the operativo account always reads the ThinMe dconf profile.\nd /run/dconf/user 0755 root root -\nL+ /run/dconf/user/%d - - - - %s\n", uid, dconfProfile),
		polkitRules:   polkitRule(user, d),
	}
}

// writeFiles brings each path to its content (nil = absent); changed lists the paths it touched.
func writeFiles(files map[string][]byte) (changed []string, err error) {
	for path, content := range files {
		old, err := os.ReadFile(path)
		switch {
		case err != nil && !errors.Is(err, fs.ErrNotExist):
			return changed, err
		case content == nil && err == nil:
			if err := os.Remove(path); err != nil {
				return changed, err
			}
			changed = append(changed, path)
		case content != nil && string(old) != string(content):
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				return changed, err
			}
			tmp := path + ".thinme"
			if err := os.WriteFile(tmp, content, 0o644); err != nil {
				return changed, err
			}
			if err := os.Rename(tmp, path); err != nil {
				return changed, err
			}
			changed = append(changed, path)
		}
	}
	return changed, nil
}

func verifyFiles(files map[string][]byte) error {
	for path, content := range files {
		old, err := os.ReadFile(path)
		switch {
		case content == nil && !errors.Is(err, fs.ErrNotExist):
			return fmt.Errorf("%s non dovrebbe esistere", path)
		case content != nil && (err != nil || string(old) != string(content)):
			return fmt.Errorf("%s non corrisponde alla configurazione", path)
		}
	}
	return nil
}

func output(name string, args ...string) (string, error) {
	cmd := exec.Command(name, args...)
	cmd.Env = append(os.Environ(), "LC_ALL=C")
	out, err := cmd.Output()
	if err != nil {
		var exit *exec.ExitError
		if errors.As(err, &exit) {
			err = fmt.Errorf("%s: %w: %s", name, err, strings.TrimSpace(string(exit.Stderr)))
		}
		return "", err
	}
	return strings.TrimSpace(string(out)), nil
}

// schemaInfo reads, from this machine's GSettings schemas, the dconf directory of every schema and the
// keys of type "as" of kioskSchemas. A key the policy needs and GNOME lacks is an error, never skipped.
func schemaInfo(settings []setting) (paths map[string]string, kioskKeys map[string][]string, err error) {
	out, err := output("gsettings", "list-schemas", "--print-paths")
	if err != nil {
		return nil, nil, err
	}
	paths = map[string]string{}
	for _, line := range strings.Split(out, "\n") {
		if schema, path, ok := strings.Cut(line, " "); ok {
			paths[schema] = path
		}
	}
	kioskKeys = map[string][]string{}
	for _, schema := range kioskSchemas {
		if paths[schema] == "" {
			return nil, nil, fmt.Errorf("schema GSettings %s assente", schema)
		}
		keys, err := output("gsettings", "list-keys", schema)
		if err != nil {
			return nil, nil, err
		}
		for _, key := range strings.Fields(keys) {
			if t, err := output("gsettings", "range", schema, key); err != nil {
				return nil, nil, err
			} else if t == "type as" {
				kioskKeys[schema] = append(kioskKeys[schema], key)
			}
		}
	}
	for _, s := range settings {
		if paths[s.schema] == "" {
			return nil, nil, fmt.Errorf("schema GSettings %s assente: impostazione non supportata da questa versione di GNOME", s.schema)
		}
	}
	return paths, kioskKeys, nil
}

// terminals returns the programs of the installed terminal emulators: the Exec of each .desktop file in the
// TerminalEmulator category and, for one started over D-Bus, of its D-Bus service (G-30).
func terminals(applications, services string) ([]string, error) {
	entries, err := filepath.Glob(filepath.Join(applications, "*.desktop"))
	if err != nil {
		return nil, err
	}
	var programs []string
	add := func(exec string) error {
		fields := strings.Fields(exec)
		if len(fields) == 0 {
			return nil
		}
		path, err := lookPath(strings.Trim(fields[0], `"`))
		if err == nil {
			path, err = filepath.EvalSymlinks(path)
		}
		if err != nil {
			return fmt.Errorf("terminale %s: %w", fields[0], err)
		}
		if !slices.Contains(programs, path) {
			programs = append(programs, path)
		}
		return nil
	}
	for _, entry := range entries {
		keys, err := desktopEntry(entry)
		if err != nil {
			return nil, err
		}
		if !slices.Contains(strings.Split(keys["Categories"], ";"), "TerminalEmulator") {
			continue
		}
		if err := add(keys["Exec"]); err != nil {
			return nil, err
		}
		if keys["DBusActivatable"] == "true" {
			service := filepath.Join(services, strings.TrimSuffix(filepath.Base(entry), ".desktop")+".service")
			if s, err := desktopEntry(service); err == nil {
				err = add(s["Exec"])
			}
			if err != nil && !errors.Is(err, fs.ErrNotExist) {
				return nil, err
			}
		}
	}
	slices.Sort(programs)
	return programs, nil
}

var lookPath = exec.LookPath

// desktopEntry returns the keys of the main group of a .desktop or D-Bus .service file.
func desktopEntry(path string) (map[string]string, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	keys := map[string]string{}
	main := false
	for _, line := range strings.Split(string(data), "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			main = line == "[Desktop Entry]" || line == "[D-BUS Service]"
		} else if key, value, ok := strings.Cut(line, "="); ok && main {
			if _, seen := keys[key]; !seen {
				keys[key] = value
			}
		}
	}
	return keys, nil
}

// denyTerminal lets only root and the sudo group (the admin) run program; dpkg keeps it across updates (E1).
func denyTerminal(program string) error {
	current, err := statOverride(program)
	switch {
	case err != nil:
		return err
	case current == "":
		return run("", "dpkg-statoverride", "--update", "--add", "root", "sudo", "0750", program)
	case current != "root sudo 750 "+program:
		return fmt.Errorf("%s ha già un dpkg-statoverride non impostato da ThinMe (%s)", program, current)
	}
	return nil
}

func statOverride(program string) (string, error) {
	out, err := exec.Command("dpkg-statoverride", "--list", program).Output()
	var exit *exec.ExitError
	if errors.As(err, &exit) && exit.ExitCode() == 1 {
		return "", nil // no override
	}
	return strings.Join(strings.Fields(string(out)), " "), err
}

// wallpaperFile returns the local copy of an image uploaded in the console, downloading it if needed.
// The hash is the image's name in the configuration: a different file is refused.
func (d *device) wallpaperFile(sha string) (string, error) {
	if matches, _ := filepath.Glob(filepath.Join(wallpaperDir, sha+".*")); len(matches) == 1 {
		return matches[0], nil
	}
	client := http.Client{Timeout: time.Minute}
	resp, err := client.Get(d.manager.JoinPath("api", "agent", "assets", sha).String())
	if err != nil {
		return "", fmt.Errorf("download dello sfondo: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("download dello sfondo: HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxWallpaper+1))
	if err != nil {
		return "", fmt.Errorf("download dello sfondo: %w", err)
	}
	sum := sha256.Sum256(data)
	ext := map[string]string{"image/png": ".png", "image/jpeg": ".jpg"}[http.DetectContentType(data)]
	switch {
	case len(data) > maxWallpaper:
		return "", errors.New("sfondo oltre 5 MB")
	case hex.EncodeToString(sum[:]) != sha:
		return "", errors.New("sfondo scaricato diverso da quello caricato in console")
	case ext == "":
		return "", errors.New("sfondo non in formato PNG o JPEG")
	}
	path := filepath.Join(wallpaperDir, sha+ext)
	_, err = writeFiles(map[string][]byte{path: data})
	return path, err
}

// userSessions returns the login sessions of the account; none when it is not logged in.
func userSessions(user string) []string {
	out, err := output("loginctl", "show-user", user, "--property=Sessions", "--value")
	if err != nil {
		return nil
	}
	return strings.Fields(out)
}

// readback checks, as the operativo and with its profile, what GNOME reads: a locked key has the policy's
// value and is not writable; a default the user may change has the policy's value in the system databases.
func readback(user string, settings []setting, paths map[string]string) error {
	var script strings.Builder
	for _, s := range settings {
		// Schemas, keys and paths come from gsettings itself; values are not part of the script.
		read := fmt.Sprintf("gsettings get %s %s", s.schema, s.key)
		if !s.locked {
			read = "dconf read -d " + paths[s.schema] + s.key
		}
		fmt.Fprintf(&script, "printf '%%s\\t%%s\\n' \"$(%s 2>&1)\" \"$(gsettings writable %s %s 2>&1)\"\n", read, s.schema, s.key)
	}
	out, err := output("runuser", "-u", user, "--", "sh", "-c", script.String())
	if err != nil {
		return err
	}
	lines := strings.Split(out, "\n")
	if len(lines) != len(settings) {
		return fmt.Errorf("verifica delle impostazioni GNOME: %d risposte per %d chiavi", len(lines), len(settings))
	}
	for i, s := range settings {
		value, writable, _ := strings.Cut(lines[i], "\t")
		if value != s.value || writable != strconv.FormatBool(!s.locked) {
			return fmt.Errorf("impostazione GNOME %s %s: letta %s (modificabile: %s), attesa %s", s.schema, s.key, value, writable, s.value)
		}
	}
	return nil
}

// system settings: localectl and timedatectl, the same for every account and for the login screen.
func systemSettings() (keyboard, language, timezone string, err error) {
	status, err := output("localectl", "status")
	if err == nil {
		timezone, err = output("timedatectl", "show", "--property=Timezone", "--value")
	}
	field := func(name string) string {
		for _, line := range strings.Split(status, "\n") {
			if k, v, ok := strings.Cut(strings.TrimSpace(line), ": "); ok && k == name {
				return v
			}
		}
		return ""
	}
	keyboard = field("X11 Layout")
	if variant := field("X11 Variant"); variant != "" {
		keyboard += "+" + variant
	}
	return keyboard, strings.TrimPrefix(field("System Locale"), "LANG="), timezone, err
}

func applySystem(d desktopConfig) error {
	keyboard, language, timezone, err := systemSettings()
	if err != nil {
		return err
	}
	if d.keyboard != unmanaged && d.keyboard != keyboard {
		layout, variant, _ := strings.Cut(d.keyboard, "+")
		if err := run("", "localectl", "set-x11-keymap", layout, "", variant); err != nil {
			return err
		}
	}
	if d.language != unmanaged && d.language != language {
		if err := run("", "localectl", "set-locale", "LANG="+d.language); err != nil {
			return err
		}
	}
	if d.timezone != unmanaged && d.timezone != timezone {
		return run("", "timedatectl", "set-timezone", d.timezone)
	}
	return nil
}

// checkSystem refuses, before anything is written, a language or time zone the device does not have.
func checkSystem(d desktopConfig) error {
	if d.language != unmanaged {
		locales, err := output("locale", "-a")
		if err != nil {
			return err
		}
		lang, _, _ := strings.Cut(d.language, ".")
		if !slices.Contains(strings.Fields(locales), lang+".utf8") {
			return fmt.Errorf("lingua %s non installata sul dispositivo", d.language)
		}
	}
	if d.timezone != unmanaged {
		if _, err := os.Stat(filepath.Join("/usr/share/zoneinfo", d.timezone)); err != nil {
			return fmt.Errorf("fuso orario %s non disponibile sul dispositivo", d.timezone)
		}
	}
	return nil
}

func verifySystem(d desktopConfig) error {
	keyboard, language, timezone, err := systemSettings()
	switch {
	case err != nil:
		return err
	case d.keyboard != unmanaged && d.keyboard != keyboard:
		return fmt.Errorf("layout di sistema %s, atteso %s", keyboard, d.keyboard)
	case d.language != unmanaged && d.language != language:
		return fmt.Errorf("lingua di sistema %s, attesa %s", language, d.language)
	case d.timezone != unmanaged && d.timezone != timezone:
		return fmt.Errorf("fuso orario %s, atteso %s", timezone, d.timezone)
	}
	return nil
}

// desktopPolicy computes what the device needs: the operativo's UID, the settings and the files.
type desktopPolicy struct {
	uid      int
	settings []setting
	paths    map[string]string
	files    map[string][]byte
}

func (d *device) desktopPolicy(a accountConfig, r rdpConfig, dc desktopConfig, wallpaper string) (desktopPolicy, error) {
	var p desktopPolicy
	var err error
	if p.uid, err = lookupUID(a.user); err != nil {
		return p, err
	}
	kiosk := r.host != "" && !r.desktopAccess
	probe := desktopSettings(dc, a.autologin, kiosk, nil, wallpaper)
	paths, kioskKeys, err := schemaInfo(probe)
	if err != nil {
		return p, err
	}
	p.paths = paths
	p.settings = desktopSettings(dc, a.autologin, kiosk, kioskKeys, wallpaper)
	userProfile, err := os.ReadFile("/etc/dconf/profile/user")
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return p, err
	}
	p.files = desktopFiles(a.user, p.uid, string(userProfile), dc, p.settings, paths)
	return p, nil
}

// applyDesktop writes the policy. dconf databases apply to running sessions; the mandatory profile, the
// language and the hidden desktop icons reach a session of the operativo only at its next login.
func (d *device) applyDesktop(a accountConfig, r rdpConfig, dc desktopConfig) error {
	wallpaper := ""
	if dc.wallpaper != "" {
		var err error
		if wallpaper, err = d.wallpaperFile(dc.wallpaper); err != nil {
			return err
		}
	}
	p, err := d.desktopPolicy(a, r, dc, wallpaper)
	if err != nil {
		return err
	}
	changed, err := writeFiles(p.files)
	if err != nil {
		return err
	}
	if len(changed) > 0 {
		d.logger.Printf("desktop: updated %s", strings.Join(changed, ", "))
	}
	if slices.ContainsFunc(changed, func(path string) bool { return path != polkitRules }) {
		if err := run("", "dconf", "update"); err != nil {
			return err
		}
	}
	if err := run("", "systemd-tmpfiles", "--create", dconfTmpfiles); err != nil {
		return err
	}
	programs, err := terminals("/usr/share/applications", "/usr/share/dbus-1/services")
	for _, program := range programs {
		if err == nil {
			err = denyTerminal(program)
		}
	}
	if err == nil {
		err = applySystem(dc)
	}
	if err != nil {
		return err
	}
	// Images of earlier configurations: the directory is the agent's own.
	old, _ := filepath.Glob(filepath.Join(wallpaperDir, "*"))
	for _, path := range old {
		if path != wallpaper {
			_ = os.Remove(path)
		}
	}
	// The language the system has, not the field: setting it to the current one needs no new login.
	_, language, _, err := systemSettings()
	if err != nil {
		return err
	}
	session := fmt.Sprintf("%d %s %t", p.uid, language, r.host != "" && !r.desktopAccess)
	return d.update(func(s *state) {
		if s.SessionPolicy != session {
			s.SessionPolicy, s.LogoutBoot, s.LogoutSessions = session, d.bootID, userSessions(a.user)
		}
	})
}

// verifyDesktop reads the policy back: files, the profile link, what GNOME reads as the operativo, the
// terminals and the system settings.
func (d *device) verifyDesktop(a accountConfig, r rdpConfig, dc desktopConfig) error {
	wallpaper := ""
	if dc.wallpaper != "" {
		matches, _ := filepath.Glob(filepath.Join(wallpaperDir, dc.wallpaper+".*"))
		if len(matches) != 1 {
			return errors.New("sfondo assente sul dispositivo")
		}
		wallpaper = matches[0]
	}
	p, err := d.desktopPolicy(a, r, dc, wallpaper)
	if err != nil {
		return err
	}
	if err := verifyFiles(p.files); err != nil {
		return err
	}
	if link, _ := os.Readlink(fmt.Sprintf("/run/dconf/user/%d", p.uid)); link != dconfProfile {
		return fmt.Errorf("profilo dconf obbligatorio non attivo per %s", a.user)
	}
	if err := readback(a.user, p.settings, p.paths); err != nil {
		return err
	}
	programs, err := terminals("/usr/share/applications", "/usr/share/dbus-1/services")
	if err != nil {
		return err
	}
	for _, program := range programs {
		if current, err := statOverride(program); err != nil || current != "root sudo 750 "+program {
			return fmt.Errorf("terminale %s non negato all'account operativo", program)
		}
		if info, err := os.Stat(program); err != nil || info.Mode().Perm() != 0o750 {
			return fmt.Errorf("terminale %s: permessi non applicati", program)
		}
	}
	return verifySystem(dc)
}

// pendingLogout: a change applied during a session of the operativo reaches that session at its next login.
func (d *device) pendingLogout() bool {
	d.mu.Lock()
	boot, waiting := d.state.LogoutBoot, d.state.LogoutSessions
	user, _ := d.state.Config["session.userName"].(string)
	d.mu.Unlock()
	if boot != d.bootID || len(waiting) == 0 || user == "" {
		return false
	}
	return slices.ContainsFunc(userSessions(user), func(id string) bool { return slices.Contains(waiting, id) })
}
