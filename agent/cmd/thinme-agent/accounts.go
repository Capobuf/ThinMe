package main

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
)

// Local accounts (SPEC §01, §02): the agent creates the operativo and admin accounts, applies the profile's
// password hashes and GDM autologin and, at the adoption only, removes every other human account.

const gdmConfigPath = "/etc/gdm3/custom.conf"

var (
	accountPattern = regexp.MustCompile(`^[a-z][a-z0-9-]{0,30}$`)
	tools          = []string{"useradd", "usermod", "userdel", "groupmod", "chpasswd", "chage", "loginctl", "pkill", "systemctl", "sudo",
		// Desktop policy, applied from the adoption on.
		"dconf", "gsettings", "runuser", "systemd-tmpfiles", "dpkg-statoverride", "localectl", "timedatectl", "locale"}
)

// checkHost returns why this host cannot be adopted; nil means the adoption capability is announced.
func checkHost() error {
	if os.Geteuid() != 0 {
		return errors.New("l'agent non è eseguito come root")
	}
	if _, err := os.Stat(gdmConfigPath); err != nil {
		return fmt.Errorf("GDM non trovato: %w", err)
	}
	return checkTools(tools)
}

func checkTools(tools []string) error {
	for _, tool := range tools {
		if _, err := exec.LookPath(tool); err != nil {
			return err
		}
	}
	return nil
}

type accountConfig struct {
	user, admin               string
	autologin, changePassword bool
}

func accountsFrom(config map[string]any, p *passwords) (accountConfig, error) {
	var a accountConfig
	var ok [4]bool
	a.user, ok[0] = config["session.userName"].(string)
	a.admin, ok[1] = config["session.adminName"].(string)
	a.autologin, ok[2] = config["session.autologin"].(bool)
	a.changePassword, ok[3] = config["session.requirePasswordChange"].(bool)
	switch {
	case ok != [4]bool{true, true, true, true} || !accountPattern.MatchString(a.user) || !accountPattern.MatchString(a.admin) || a.user == a.admin:
		return a, errors.New("configurazione degli account non valida")
	case p == nil || (!a.autologin && p.User == ""):
		return a, errors.New("password mancanti")
	}
	return a, nil
}

type passwdEntry struct {
	Name     string
	UID, GID int
	Home     string
}

// homeDir is an entry of /home as it is, without following links.
type homeDir struct {
	symlink bool
	uid     int
}

type groupEntry struct {
	name    string
	gid     int
	members []string
}

// system is what the agent reads before changing accounts; parseSystem keeps it testable.
type system struct {
	users          []passwdEntry
	groups         []groupEntry
	shadow         map[string]string // name → password field
	mustChange     map[string]bool   // last change 0: a new password is required at the next login
	uidMin, uidMax int
	mounts         []string
	homes          map[string]homeDir
	release        string // VERSION_ID, for the gnome-initial-setup marker
}

var systemFiles = []string{"/etc/passwd", "/etc/group", "/etc/shadow", "/etc/login.defs", "/proc/self/mountinfo", "/etc/os-release"}

func readSystem() (system, error) {
	files := map[string]string{}
	for _, path := range systemFiles {
		data, err := os.ReadFile(path)
		if err != nil {
			return system{}, err
		}
		files[path] = string(data)
	}
	s, err := parseSystem(files)
	entries, readErr := os.ReadDir("/home")
	s.homes = map[string]homeDir{}
	for _, e := range entries {
		info, err := e.Info() // lstat
		if err != nil {
			readErr = errors.Join(readErr, err)
			continue
		}
		s.homes[e.Name()] = homeDir{symlink: info.Mode()&fs.ModeSymlink != 0, uid: int(info.Sys().(*syscall.Stat_t).Uid)}
	}
	return s, errors.Join(err, readErr)
}

func parseSystem(files map[string]string) (system, error) {
	s := system{shadow: map[string]string{}, mustChange: map[string]bool{}, uidMin: 1000, uidMax: 60000}
	records := func(path string, n int, each func([]string) error) error {
		for line := range strings.Lines(files[path]) {
			line = strings.TrimRight(line, "\n")
			if line == "" || strings.HasPrefix(line, "#") {
				continue
			}
			f := strings.Split(line, ":")
			if len(f) < n {
				return fmt.Errorf("%s: riga non valida", path)
			}
			if err := each(f); err != nil {
				return fmt.Errorf("%s: %w", path, err)
			}
		}
		return nil
	}
	err := records("/etc/passwd", 7, func(f []string) error {
		uid, err1 := strconv.Atoi(f[2])
		gid, err2 := strconv.Atoi(f[3])
		s.users = append(s.users, passwdEntry{Name: f[0], UID: uid, GID: gid, Home: f[5]})
		return errors.Join(err1, err2)
	})
	if err == nil {
		err = records("/etc/group", 4, func(f []string) error {
			gid, err := strconv.Atoi(f[2])
			s.groups = append(s.groups, groupEntry{name: f[0], gid: gid, members: strings.FieldsFunc(f[3], func(r rune) bool { return r == ',' })})
			return err
		})
	}
	if err == nil {
		err = records("/etc/shadow", 3, func(f []string) error {
			s.shadow[f[0]], s.mustChange[f[0]] = f[1], f[2] == "0"
			return nil
		})
	}
	if err != nil {
		return s, err
	}
	for line := range strings.Lines(files["/etc/login.defs"]) {
		if f := strings.Fields(line); len(f) == 2 {
			n, err := strconv.Atoi(f[1])
			switch {
			case err != nil:
			case f[0] == "UID_MIN":
				s.uidMin = n
			case f[0] == "UID_MAX":
				s.uidMax = n
			}
		}
	}
	unescape := strings.NewReplacer(`\040`, " ", `\011`, "\t", `\012`, "\n", `\134`, `\`)
	for line := range strings.Lines(files["/proc/self/mountinfo"]) {
		if f := strings.Fields(line); len(f) > 4 {
			s.mounts = append(s.mounts, unescape.Replace(f[4]))
		}
	}
	for line := range strings.Lines(files["/etc/os-release"]) {
		if v, ok := strings.CutPrefix(strings.TrimSpace(line), "VERSION_ID="); ok {
			s.release = strings.Trim(v, `"'`)
		}
	}
	switch {
	case s.release == "" || len(s.users) == 0:
		return s, errors.New("/etc/passwd o /etc/os-release incompleti")
	case s.uidMin < 1000 || s.uidMax < s.uidMin:
		// The range decides which accounts are human, i.e. removed by the adoption: never root or system accounts.
		return s, fmt.Errorf("/etc/login.defs: UID_MIN %d e UID_MAX %d inattesi", s.uidMin, s.uidMax)
	}
	return s, nil
}

func (s system) user(name string) (passwdEntry, bool) {
	i := slices.IndexFunc(s.users, func(u passwdEntry) bool { return u.Name == name })
	if i < 0 {
		return passwdEntry{}, false
	}
	return s.users[i], true
}

func (s system) group(name string) (groupEntry, bool) {
	i := slices.IndexFunc(s.groups, func(g groupEntry) bool { return g.name == name })
	if i < 0 {
		return groupEntry{}, false
	}
	return s.groups[i], true
}

func (s system) inGroup(name, group string) bool {
	u, ok1 := s.user(name)
	g, ok2 := s.group(group)
	return ok1 && ok2 && (u.GID == g.gid || slices.Contains(g.members, name))
}

// usable: a crypt hash that is not locked, so the account can log in with it (GDM hides locked accounts).
func usable(field string) bool { return strings.HasPrefix(field, "$") }

// cleanup returns the human accounts the adoption removes: every account in the UID_MIN–UID_MAX range except
// the two the agent created for this configuration. It changes nothing and refuses anything outside the
// perimeter (home outside /home, mounts inside a home, system names): the adoption stops before touching data.
func cleanup(s system, a accountConfig, managed map[string]int) ([]passwdEntry, error) {
	if _, ok := s.group("sudo"); !ok {
		return nil, errors.New("gruppo sudo assente")
	}
	for _, name := range []string{a.admin, a.user} {
		u, exists := s.user(name)
		if exists && (u.UID < s.uidMin || u.UID > s.uidMax) {
			return nil, fmt.Errorf("%q è un account di sistema (UID %d): scegli un altro nome nel profilo", name, u.UID)
		}
		if g, ok := s.group(name); ok && (!exists || g.gid != u.GID) {
			return nil, fmt.Errorf("esiste già il gruppo %q, non privato di un account: scegli un altro nome nel profilo", name)
		}
		if _, ok := s.homes[name]; ok && (!exists || filepath.Clean(u.Home) != "/home/"+name) {
			return nil, fmt.Errorf("/home/%s non è la home dell'account %s: fuori perimetro, nessuna modifica", name, name)
		}
	}
	var remove []passwdEntry
	for _, u := range s.users {
		kept := (u.Name == a.admin || u.Name == a.user) && managed[u.Name] == u.UID
		if kept || u.UID < s.uidMin || u.UID > s.uidMax {
			continue
		}
		home := filepath.Clean(u.Home)
		if u.Name != filepath.Base(u.Name) || u.Name == ".." || filepath.Dir(home) != "/home" {
			return nil, fmt.Errorf("account %q con home %s fuori da /home: fuori perimetro, nessuna modifica", u.Name, u.Home)
		}
		// userdel -r would follow a link out of /home, and keeps a home owned by someone else.
		if h, ok := s.homes[filepath.Base(home)]; ok && (h.symlink || h.uid != u.UID) {
			return nil, fmt.Errorf("%s è un collegamento o non appartiene a %q: fuori perimetro, nessuna modifica", home, u.Name)
		}
		for _, m := range s.mounts {
			if m == home || strings.HasPrefix(m, home+"/") {
				return nil, fmt.Errorf("nella home di %q è montato %s: fuori perimetro, nessuna modifica", u.Name, m)
			}
		}
		remove = append(remove, u)
	}
	return remove, nil
}

// gdmConfig returns custom.conf with the autologin keys set at the top of [daemon]; the rest is kept as is.
func gdmConfig(content string, autologin bool, name string) string {
	keys := []string{"AutomaticLoginEnable=" + strconv.FormatBool(autologin), "AutomaticLogin=" + name}
	var out []string
	section, found := "", false
	for line := range strings.Lines(content) {
		line = strings.TrimRight(line, "\n")
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") {
			section = trimmed
		}
		key, _, _ := strings.Cut(trimmed, "=")
		if section == "[daemon]" && (strings.TrimSpace(key) == "AutomaticLoginEnable" || strings.TrimSpace(key) == "AutomaticLogin") {
			continue
		}
		out = append(out, line)
		if trimmed == "[daemon]" && !found {
			out, found = append(out, keys...), true
		}
	}
	if !found {
		out = append(out, "", "[daemon]")
		out = append(out, keys...)
	}
	return strings.Join(out, "\n") + "\n"
}

// setAutologin writes custom.conf when it differs; GDM reads it at boot, so a change needs a reboot.
func setAutologin(a accountConfig) (changed bool, err error) {
	old, err := os.ReadFile(gdmConfigPath)
	if err != nil {
		return false, err
	}
	conf := gdmConfig(string(old), a.autologin, a.user)
	if conf == string(old) {
		return false, nil
	}
	tmp := gdmConfigPath + ".thinme"
	if err := os.WriteFile(tmp, []byte(conf), 0o644); err != nil {
		return false, err
	}
	return true, os.Rename(tmp, gdmConfigPath)
}

func run(stdin, name string, args ...string) error {
	cmd := exec.Command(name, args...)
	cmd.Stdin = strings.NewReader(stdin)
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("%s: %w: %s", name, err, strings.TrimSpace(string(out)))
	}
	return nil
}

// withoutSessions closes the account's sessions and runs change, again while the account is still busy
// (exit status 8 of usermod and userdel): logind ends sessions asynchronously.
func withoutSessions(u passwdEntry, change func() error) error {
	for attempt := 1; ; attempt++ {
		_ = run("", "loginctl", "terminate-user", u.Name)
		_ = run("", "pkill", "-KILL", "-u", strconv.Itoa(u.UID))
		err := change()
		var exit *exec.ExitError
		if err == nil || !errors.As(err, &exit) || exit.ExitCode() != 8 || attempt == 10 {
			return err
		}
		time.Sleep(time.Second)
	}
}

// removeNamed deletes what the system keeps by account name, so a new account with the same name starts clean.
func removeNamed(name string) error {
	var errs []error
	for _, dir := range []string{"/var/lib/AccountsService/users", "/var/lib/AccountsService/icons", "/var/spool/cron/crontabs", "/var/mail", "/var/lib/systemd/linger"} {
		if err := os.Remove(filepath.Join(dir, name)); err != nil && !errors.Is(err, fs.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// ensureAccount creates name, or keeps it if the agent created it. An account with the same name that the
// agent did not create is renamed thinme-old-<uid>, out of the way of the new one, and removed by the cleanup.
func (d *device) ensureAccount(name string, admin bool) error {
	s, err := readSystem()
	if err != nil {
		return err
	}
	d.mu.Lock()
	uid, managed := d.state.Managed[name]
	d.mu.Unlock()
	u, exists := s.user(name)
	managed = managed && exists && u.UID == uid // also when the account was deleted by hand
	if exists && !managed {
		old := fmt.Sprintf("thinme-old-%d", u.UID)
		d.logger.Printf("account %s already exists (UID %d): renaming it %s, the cleanup removes it", name, u.UID, old)
		// Group first: if interrupted in between, the preflight of the retry still accepts the state.
		var err error
		if g, ok := s.group(name); ok && g.gid == u.GID {
			err = run("", "groupmod", "-n", old, name)
		}
		if err == nil {
			err = withoutSessions(u, func() error { return run("", "usermod", "-l", old, "-d", "/home/"+old, "-m", name) })
		}
		if err != nil {
			return err
		}
	}
	if !managed {
		// What is kept by name (crontab, AccountsService, linger) must not pass to the new account.
		if err := removeNamed(name); err != nil {
			return err
		}
		if err := run("", "useradd", "-m", "-U", "-s", "/bin/bash", name); err != nil {
			return err
		}
		created, err := user.Lookup(name)
		if err == nil {
			uid, err = strconv.Atoi(created.Uid)
		}
		if err == nil {
			err = d.update(func(s *state) {
				if s.Managed == nil {
					s.Managed = map[string]int{}
				}
				s.Managed[name] = uid
			})
		}
		if err != nil {
			return err
		}
	}
	if admin {
		if err := run("", "usermod", "-aG", "sudo", name); err != nil {
			return err
		}
	}
	return initialSetupDone(name, s.release)
}

// initialSetupDone writes the markers that skip gnome-initial-setup at the first login (SPEC §01, G-01).
// os.Root keeps root's writes inside the home even if the user replaced a directory with a symlink.
func initialSetupDone(name, release string) error {
	u, err := user.Lookup(name)
	if err != nil {
		return err
	}
	uid, _ := strconv.Atoi(u.Uid)
	gid, _ := strconv.Atoi(u.Gid)
	home, err := os.OpenRoot(u.HomeDir)
	if err != nil {
		return err
	}
	defer home.Close()
	files := map[string]string{".config/gnome-initial-setup-done": "yes", ".config/gnome-initial-setup/upgrade-" + release + "-done": ""}
	err = home.MkdirAll(".config/gnome-initial-setup", 0o700)
	for path, content := range files {
		if err == nil {
			err = home.WriteFile(path, []byte(content), 0o644)
		}
	}
	for _, path := range []string{".config", ".config/gnome-initial-setup", ".config/gnome-initial-setup-done", ".config/gnome-initial-setup/upgrade-" + release + "-done"} {
		if err == nil {
			err = home.Lchown(path, uid, gid)
		}
	}
	return err
}

// setPasswords applies a hash only when the server sends a new one or the account has no usable password:
// a sync never resets what the user changed. The hashes go to chpasswd on stdin, never in argv.
func (d *device) setPasswords(a accountConfig, p passwords) error {
	s, err := readSystem()
	if err != nil {
		return err
	}
	d.mu.Lock()
	adminHash, userHash := d.state.AdminHash, d.state.UserHash
	d.mu.Unlock()
	if p.Admin != adminHash || !usable(s.shadow[a.admin]) {
		if err := run(a.admin+":"+p.Admin+"\n", "chpasswd", "-e"); err != nil {
			return err
		}
		if err := d.update(func(s *state) { s.AdminHash = p.Admin }); err != nil {
			return err
		}
	}
	field := s.shadow[a.user]
	locked := strings.HasPrefix(field, "!")
	hash, mustChange := strings.TrimPrefix(field, "!"), s.mustChange[a.user]
	u, ok := s.user(a.user)
	if !ok {
		return fmt.Errorf("account %s mancante", a.user)
	}
	home, err := os.OpenRoot(u.Home)
	if err != nil {
		return err
	}
	defer home.Close()
	if err := loginKeyring(home, u.UID, u.GID, a.autologin); err != nil {
		return fmt.Errorf("portachiavi di %s: %w", a.user, err)
	}
	if a.autologin {
		// Autologin with a locked password (SPEC §01, B1).
		if !locked {
			if err := run("", "usermod", "-L", a.user); err != nil {
				return err
			}
		}
		// A required change makes pam_unix refuse GDM's autologin (expired password).
		if mustChange {
			if err := run("", "chage", "-d", time.Now().Format(time.DateOnly), a.user); err != nil {
				return err
			}
		}
		return nil
	}
	switch {
	case p.User != userHash || !usable(hash):
		if err := run(a.user+":"+p.User+"\n", "chpasswd", "-e"); err != nil {
			return err
		}
		if err := d.update(func(s *state) { s.UserHash = p.User }); err != nil {
			return err
		}
		hash, mustChange = p.User, false // chpasswd dates the change today
	case locked:
		// Back from autologin: the password the account had is valid again.
		if err := run("", "usermod", "-U", a.user); err != nil {
			return err
		}
	}
	// The change at the first login applies while the password is still the profile's; one the user chose stays as it is.
	if hash == p.User && a.changePassword != mustChange {
		day := time.Now().Format(time.DateOnly)
		if a.changePassword {
			day = "0"
		}
		return run("", "chage", "-d", day, a.user)
	}
	return nil
}

// verify checks the result on the system itself, never on what the agent believes it did.
func (d *device) verify(a accountConfig) error {
	s, err := readSystem()
	if err != nil {
		return err
	}
	d.mu.Lock()
	adminUID, userUID := d.state.Managed[a.admin], d.state.Managed[a.user]
	d.mu.Unlock()
	conf, err := os.ReadFile(gdmConfigPath)
	if err != nil {
		return err
	}
	u, okAdmin := s.user(a.admin)
	v, okUser := s.user(a.user)
	userPassword := s.shadow[a.user]
	// What sudo itself grants, so also a sudoers rule naming the account (e.g. left by a removed one).
	sudo := exec.Command("sudo", "-n", "-l", "-U", a.user)
	sudo.Env = append(os.Environ(), "LC_ALL=C")
	rights, sudoErr := sudo.CombinedOutput()
	switch {
	case !okAdmin || u.UID != adminUID || !okUser || v.UID != userUID:
		return fmt.Errorf("gli account %s e %s non sono quelli creati da ThinMe", a.admin, a.user)
	case !s.inGroup(a.admin, "sudo") || !usable(s.shadow[a.admin]):
		return fmt.Errorf("l'amministratore %s non ha sudo o una password valida", a.admin)
	case sudoErr != nil:
		return fmt.Errorf("controllo di sudo per %s: %w", a.user, sudoErr)
	case !strings.Contains(string(rights), "is not allowed to run sudo"):
		return fmt.Errorf("l'account operativo %s può usare sudo (gruppo o regola sudoers)", a.user)
	case a.autologin && (!strings.HasPrefix(userPassword, "!") || s.mustChange[a.user]), !a.autologin && !usable(userPassword):
		return fmt.Errorf("la password dell'account operativo %s non corrisponde alla modalità di accesso", a.user)
	case gdmConfig(string(conf), a.autologin, a.user) != string(conf):
		return errors.New("autologin non applicato in " + gdmConfigPath)
	}
	return nil
}

// removeAccount deletes the account, its home and what is kept by its name; success is checked on the system.
func removeAccount(u passwdEntry) error {
	err := withoutSessions(u, func() error { return run("", "userdel", "-r", u.Name) })
	_, lookup := user.Lookup(u.Name)
	var unknown user.UnknownUserError
	if !errors.As(lookup, &unknown) {
		return fmt.Errorf("account %s non rimosso: %w", u.Name, errors.Join(err, lookup))
	}
	if _, statErr := os.Lstat(u.Home); !errors.Is(statErr, fs.ErrNotExist) {
		return fmt.Errorf("home %s non rimossa: %w", u.Home, errors.Join(err, statErr))
	}
	return removeNamed(u.Name)
}

// The file GNOME writes for a keyring with an empty password: not encrypted, opened without a prompt.
const plainKeyring = "[keyring]\ndisplay-name=Login\nctime=0\nmtime=0\nlock-on-idle=false\nlock-after=false\n"

// loginKeyring gives the operativo the login keyring its login can open (SPEC §01). With autologin nobody types
// a password, so it is the unencrypted keyring GNOME creates for an empty password: GNOME Remote Desktop,
// Remmina and Chrome keep their secrets there, on disk, protected only by the permissions of the home. An
// encrypted one left by a password login could never be unlocked and is replaced. With a password login PAM
// creates and unlocks an encrypted one: an unencrypted one left by the autologin is removed. gnome-keyring reads
// a keyring created during a session only at the next login.
func loginKeyring(home *os.Root, uid, gid int, autologin bool) error {
	const dir = ".local/share/keyrings"
	path := dir + "/login.keyring"
	data, err := home.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	plain := strings.HasPrefix(string(data), "[keyring]\n")
	if !autologin {
		if plain {
			return home.Remove(path)
		}
		return nil
	}
	if err := home.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	files := map[string]string{dir + "/default": "login"}
	if !plain {
		files[path] = plainKeyring
	}
	for _, p := range []string{".local", ".local/share", dir} {
		if err := home.Lchown(p, uid, gid); err != nil {
			return err
		}
	}
	for p, content := range files {
		if old, err := home.ReadFile(p); err == nil && string(old) == content {
			continue
		}
		tmp := p + ".thinme"
		if err := home.WriteFile(tmp, []byte(content), 0o600); err != nil {
			return err
		}
		if err := home.Lchown(tmp, uid, gid); err != nil {
			return err
		}
		if err := home.Rename(tmp, p); err != nil {
			return err
		}
	}
	return nil
}
