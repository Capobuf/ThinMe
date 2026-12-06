package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"
)

// agent.update (#50): the manager's own package replaces this agent through APT. The agent downloads and checks it,
// then a systemd-run unit of its own installs it and restarts the service, so stopping this process never stops APT.
// The agent that starts next settles the command: succeeded only when it is the requested version.

var (
	// Downloaded packages and the helper's APT output; world-readable like APT's own cache (APT reads the package
	// as its _apt user).
	updateDir = "/var/cache/thinme"
	// What agent.update needs on the host: without it the agent does not announce agent_update.
	updateTools       = []string{"systemd-run", "apt-get", "dpkg", "dpkg-deb"}
	debVersionPattern = regexp.MustCompile(`^[0-9][A-Za-z0-9.+~]{0,63}$`)
)

const (
	// Far above the package (about 10 MB).
	maxPackageBytes = 200 << 20
	// Asked before downloading: the package, APT's unpacking and the dependencies it may fetch.
	minFreeBytes = 500 << 20
)

type updateRequest struct {
	Version string `json:"version,omitempty"`
	SHA256  string `json:"sha256,omitempty"`
}

func updatePackage(commandID string) string { return filepath.Join(updateDir, commandID+".deb") }
func updateLog(commandID string) string     { return filepath.Join(updateDir, commandID+".log") }

// startHelper runs the installation in a transient unit named after the command: it outlives a restart of
// thinme-agent.service, and a second start for the same command fails instead of running APT twice.
var startHelper = func(commandID string) error {
	return run("", "systemd-run", "--unit=thinme-agent-update-"+commandID, "--description=ThinMe agent update",
		"--collect", "--quiet", "/usr/bin/thinme-agent", "-install-update", commandID)
}

var helperActive = func(commandID string) bool {
	return exec.Command("systemctl", "is-active", "--quiet", "thinme-agent-update-"+commandID+".service").Run() == nil
}

// upgrade checks the request and the downloaded package, then starts the helper. Not final once the helper runs:
// the agent it restarts reports the result.
func (d *device) upgrade(ctx context.Context, c commandMessage) (result, bool) {
	want := c.Payload.updateRequest
	d.mu.Lock()
	adopted := d.state.Adopted
	d.mu.Unlock()
	if !adopted {
		return failed("not_adopted", "", errors.New("il dispositivo non è adottato")), true
	}
	if err := newer(version, want.Version); err != nil {
		return failed("preflight", "preflight", err), true
	}
	if err := freeSpace(filepath.Dir(updateDir)); err != nil {
		return failed("preflight", "preflight", err), true
	}
	started := false
	defer func() {
		if !started {
			os.RemoveAll(updateDir)
		}
	}()
	d.progress(ctx, c.CommandID, result{State: "running", Phase: "download"})
	sum, err := d.download(ctx, updatePackage(c.CommandID))
	if err != nil {
		return failed("download", "download", err), true
	}
	d.progress(ctx, c.CommandID, result{State: "running", Phase: "verify"})
	if err := checkPackage(updatePackage(c.CommandID), sum, want); err != nil {
		return failed("integrity", "verify", err), true
	}
	// Saved before the helper starts: whichever agent runs next settles the command and never starts it again.
	if err := d.update(func(s *state) { s.RebootFrom, s.Power, s.UpdateTo = d.bootID, c.Type, want.Version }); err != nil {
		return failed("apply", "install", err), true
	}
	d.progress(ctx, c.CommandID, result{State: "running", Phase: "install"})
	if err := startHelper(c.CommandID); err != nil {
		return failed("install", "install", err), true
	}
	started = true
	return result{}, false
}

// runningUpdate is the version the helper is installing, if any.
func (d *device) runningUpdate() string {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.state.UpdateTo
}

// newer refuses the same or an older version (Debian order): a downgrade or a reinstall is the installer's job.
func newer(current, target string) error {
	if exec.Command("dpkg", "--compare-versions", current, "lt", target).Run() == nil {
		return nil
	}
	if exec.Command("dpkg", "--compare-versions", current, "eq", target).Run() == nil {
		return fmt.Errorf("l'agent è già alla versione %s: aggiornamento non eseguito", current)
	}
	return fmt.Errorf("l'agent %s non è più vecchio di %s: un downgrade si fa solo con l'installer, aggiornamento non eseguito", current, target)
}

func freeSpace(dir string) error {
	var fs syscall.Statfs_t
	if err := syscall.Statfs(dir, &fs); err != nil {
		return err
	}
	if free := fs.Bavail * uint64(fs.Bsize); free < minFreeBytes {
		return fmt.Errorf("spazio libero insufficiente in %s: %d MB, ne servono %d", dir, free>>20, minFreeBytes>>20)
	}
	return nil
}

// download saves the package the manager serves and returns its SHA-256. Only from the manager the agent is
// registered with: the command carries no URL.
func (d *device) download(ctx context.Context, path string) (string, error) {
	if err := os.MkdirAll(updateDir, 0o755); err != nil {
		return "", err
	}
	ctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, d.manager.JoinPath("api/agent/thinme-agent.deb").String(), nil)
	if err != nil {
		return "", err
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return "", fmt.Errorf("download del pacchetto dal manager non riuscito: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return "", fmt.Errorf("download del pacchetto: il manager risponde %s", response.Status)
	}
	f, err := os.OpenFile(path, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return "", err
	}
	hash := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, hash), io.LimitReader(response.Body, maxPackageBytes+1))
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err == nil && n > maxPackageBytes {
		err = fmt.Errorf("oltre %d MB", maxPackageBytes>>20)
	}
	if err != nil {
		return "", fmt.Errorf("download del pacchetto interrotto: %w", err)
	}
	return hex.EncodeToString(hash.Sum(nil)), nil
}

// checkPackage compares the download with the request: SHA-256, then name, version and architecture of the DEB.
// The hash proves the package is the one the manager offered, not who built it.
func checkPackage(path, sum string, want updateRequest) error {
	if sum != want.SHA256 {
		return errors.New("il pacchetto scaricato non corrisponde alla richiesta (SHA-256): nulla è stato installato. Il server offre forse un'altra build: richiedi di nuovo l'aggiornamento")
	}
	fields, err := output("dpkg-deb", "--field", path, "Package", "Version", "Architecture")
	if err != nil {
		return fmt.Errorf("pacchetto non leggibile: %w", err)
	}
	arch, err := output("dpkg", "--print-architecture")
	if err != nil {
		return err
	}
	got := map[string]string{}
	for line := range strings.Lines(fields) {
		name, value, _ := strings.Cut(strings.TrimSpace(line), ": ")
		got[name] = value
	}
	if got["Package"] != "thinme-agent" || got["Version"] != want.Version || got["Architecture"] != arch {
		return fmt.Errorf("il pacchetto è %s %s %s, richiesto thinme-agent %s %s: nulla è stato installato",
			got["Package"], got["Version"], got["Architecture"], want.Version, arch)
	}
	return nil
}

// installUpdate is the helper started by systemd-run (-install-update): APT installs the downloaded package with
// the dependencies it needs from the Ubuntu repositories, removing nothing and never downgrading, then the agent
// restarts whatever APT did. The package has no maintainer scripts: only this restart makes the device run, and
// report, the outcome.
func installUpdate(commandID string) int {
	if !uuidPattern.MatchString(commandID) {
		fmt.Fprintln(os.Stderr, "invalid command id")
		return 2
	}
	logFile, err := os.Create(updateLog(commandID))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer logFile.Close()
	apt := exec.Command("apt-get", "-q", "-y", "--no-remove", "-o", "DPkg::Lock::Timeout=120", "install", updatePackage(commandID))
	apt.Env = append(os.Environ(), "DEBIAN_FRONTEND=noninteractive")
	apt.Stdout, apt.Stderr = logFile, logFile
	code := 0
	if err := apt.Run(); err != nil {
		fmt.Fprintf(logFile, "apt-get: %v\n", err)
		code = 1
	}
	for _, args := range [][]string{{"daemon-reload"}, {"--no-block", "restart", "thinme-agent.service"}} {
		if err := systemctl(args...); err != nil {
			fmt.Fprintln(logFile, err)
			code = 1
		}
	}
	return code
}

// resumeUpdate settles an agent.update once this agent started. While the helper still runs, this agent restarted
// on its own: the helper restarts it again when APT is done.
func (d *device) resumeUpdate(id string) {
	want := d.runningUpdate()
	switch {
	case want == version:
		d.finish(id, result{State: "succeeded"})
	case helperActive(id):
		go d.awaitHelper(id)
		return
	default:
		d.finish(id, failed("install", "install", fmt.Errorf("aggiornamento a %s non riuscito, l'agent resta alla versione %s: %s", want, version, logTail(id))))
	}
	os.RemoveAll(updateDir)
}

// awaitHelper settles the update if the helper ends without restarting this agent.
func (d *device) awaitHelper(id string) {
	for helperActive(id) {
		time.Sleep(5 * time.Second)
	}
	time.Sleep(30 * time.Second) // its restart of the service may still be on its way
	d.resumeUpdate(id)
}

// logTail is the end of the helper's APT output, for the console.
func logTail(id string) string {
	data, err := os.ReadFile(updateLog(id))
	if err != nil {
		return "registro dell'installazione non disponibile"
	}
	text := strings.TrimSpace(string(data))
	if len(text) > 300 {
		text = "…" + text[len(text)-300:]
	}
	return text
}
