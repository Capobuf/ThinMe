package main

import (
	"context"
	"errors"
	"fmt"
	"maps"
)

// adoption is the marker of the adoption in progress: its phase is saved before the phase runs, so after an
// interruption the agent knows how far it got (SPEC §02).
type adoption struct {
	CommandID  string         `json:"commandId"`
	Revision   int            `json:"revision"`
	Config     map[string]any `json:"config"`
	Phase      string         `json:"phase"`
	RebootFrom string         `json:"rebootFrom,omitempty"`
}

func (d *device) mark(ctx context.Context, c commandMessage, phase string) error {
	err := d.update(func(s *state) {
		s.Adoption = &adoption{CommandID: c.CommandID, Revision: c.Revision, Config: c.Payload.Config, Phase: phase}
		if phase == "reboot" {
			s.Adoption.RebootFrom = d.bootID
		}
	})
	if err == nil {
		d.progress(ctx, c.CommandID, result{State: "running", Phase: phase})
	}
	return err
}

func (d *device) managed() map[string]int {
	d.mu.Lock()
	defer d.mu.Unlock()
	return maps.Clone(d.state.Managed)
}

// adopt runs preflight → accounts → cleanup → reboot; the result comes after the reboot, from resume.
// A retry starts again from the preflight: accounts the agent created are kept and removed ones are gone,
// so nothing destructive runs twice. The bool is false when the result will come after the reboot.
func (d *device) adopt(ctx context.Context, c commandMessage) (result, bool) {
	d.mu.Lock()
	adopted := d.state.Adopted
	d.mu.Unlock()
	if adopted {
		return failed("already_adopted", "", errors.New("il dispositivo è già adottato")), true
	}
	if err := d.mark(ctx, c, "preflight"); err != nil {
		return failed("apply", "preflight", err), true
	}
	a, err := accountsFrom(c.Payload.Config, c.Payload.Credentials)
	var r rdpConfig
	if err == nil {
		r, err = rdpFrom(c.Payload.Config)
	}
	var dc desktopConfig
	if err == nil {
		dc, err = desktopFrom(c.Payload.Config)
	}
	if err == nil {
		err = checkSystem(dc)
	}
	if err == nil {
		err = checkHost()
	}
	var s system
	if err == nil {
		s, err = readSystem()
	}
	var remove []passwdEntry
	if err == nil {
		remove, err = cleanup(s, a, d.managed())
	}
	if err != nil {
		return failed("preflight", "preflight", err), true
	}
	for _, u := range remove {
		d.logger.Printf("preflight: account %s (UID %d, %s) will be removed", u.Name, u.UID, u.Home)
	}

	// The new admin is complete and verified before any previous account is removed.
	if err := d.mark(ctx, c, "accounts"); err != nil {
		return failed("apply", "accounts", err), true
	}
	err = d.ensureAccount(a.admin, true)
	if err == nil {
		err = d.ensureAccount(a.user, false)
	}
	if err == nil {
		err = d.setPasswords(a, *c.Payload.Credentials)
	}
	if err == nil {
		_, err = setAutologin(a)
	}
	if err == nil {
		err = d.applyRDP(a, r)
	}
	if err == nil {
		err = d.applyDesktop(a, r, dc)
	}
	if err != nil {
		return failed("apply", "accounts", err), true
	}
	err = d.verify(a)
	if err == nil {
		err = verifyRDP(a, r)
	}
	if err == nil {
		err = d.verifyDesktop(a, r, dc)
	}
	if err != nil {
		return failed("verify", "accounts", err), true
	}

	if err := d.mark(ctx, c, "cleanup"); err != nil {
		return failed("apply", "cleanup", err), true
	}
	s, err = readSystem()
	if err == nil {
		remove, err = cleanup(s, a, d.managed())
	}
	for _, u := range remove {
		if err != nil {
			break
		}
		d.logger.Printf("cleanup: removing account %s (UID %d, %s)", u.Name, u.UID, u.Home)
		if err = removeAccount(u); err == nil {
			err = d.update(func(s *state) { delete(s.Managed, u.Name) })
		}
	}
	if err != nil {
		return failed("apply", "cleanup", err), true
	}

	// GDM applies autologin at boot, and the previous sessions are gone: the adoption ends with a reboot.
	if err := d.mark(ctx, c, "reboot"); err != nil {
		return failed("apply", "reboot", err), true
	}
	if err := run("", "systemctl", "reboot"); err != nil {
		return failed("apply", "reboot", err), true
	}
	return result{}, false
}

// verifyAdoption runs in the boot after the adoption's reboot: the device is adopted only if the result holds.
func (d *device) verifyAdoption(a *adoption) result {
	d.mu.Lock()
	p := &passwords{Admin: d.state.AdminHash, User: d.state.UserHash}
	d.mu.Unlock()
	accounts, err := accountsFrom(a.Config, p)
	var r rdpConfig
	if err == nil {
		r, err = rdpFrom(a.Config)
	}
	var dc desktopConfig
	if err == nil {
		dc, err = desktopFrom(a.Config)
	}
	if err == nil {
		err = d.verify(accounts)
	}
	if err == nil {
		err = verifyRDP(accounts, r)
	}
	if err == nil {
		err = d.verifyDesktop(accounts, r, dc)
	}
	var s system
	if err == nil {
		s, err = readSystem()
	}
	var left []passwdEntry
	if err == nil {
		left, err = cleanup(s, accounts, d.managed())
	}
	if err == nil && len(left) > 0 {
		err = fmt.Errorf("account precedenti ancora presenti, a partire da %s", left[0].Name)
	}
	if err != nil {
		return failed("verify", "verify", err)
	}
	pending := false
	err = d.update(func(s *state) {
		s.Adopted, s.AppliedRevision, s.Config, s.Adoption = true, a.Revision, a.Config, nil
	})
	if err != nil {
		return failed("apply", "verify", err)
	}
	logout := d.pendingLogout()
	return result{State: "succeeded", PendingReboot: &pending, PendingLogout: &logout}
}

// apply brings an adopted device to a configuration revision. Account names are fixed at the adoption.
func (d *device) apply(ctx context.Context, c commandMessage) result {
	d.mu.Lock()
	adopted, applied, current := d.state.Adopted, d.state.AppliedRevision, d.state.Config
	d.mu.Unlock()
	if !adopted {
		return failed("not_adopted", "", errors.New("il dispositivo non è adottato"))
	}
	if c.Revision < applied {
		return failed("stale_revision", "", fmt.Errorf("revisione %d precedente a quella applicata (%d)", c.Revision, applied))
	}
	d.progress(ctx, c.CommandID, result{State: "running", Phase: "apply"})
	a, err := accountsFrom(c.Payload.Config, c.Payload.Credentials)
	if err == nil && (a.user != current["session.userName"] || a.admin != current["session.adminName"]) {
		err = errors.New("i nomi degli account non cambiano dopo l'adozione")
	}
	var r rdpConfig
	if err == nil {
		r, err = rdpFrom(c.Payload.Config)
	}
	var dc desktopConfig
	if err == nil {
		dc, err = desktopFrom(c.Payload.Config)
	}
	if err == nil {
		err = checkSystem(dc)
	}
	if err == nil {
		err = d.setPasswords(a, *c.Payload.Credentials)
	}
	if err == nil {
		var changed bool
		changed, err = setAutologin(a)
		if err == nil && changed {
			// Saved now: GDM reads the file only at boot, even if the verification below fails.
			err = d.update(func(s *state) { s.RebootBoot = d.bootID })
		}
	}
	if err == nil {
		err = d.applyRDP(a, r)
	}
	if err == nil {
		err = d.applyDesktop(a, r, dc)
	}
	if err != nil {
		return failed("apply", "apply", err)
	}
	err = d.verify(a)
	if err == nil {
		err = verifyRDP(a, r)
	}
	if err == nil {
		err = d.verifyDesktop(a, r, dc)
	}
	if err != nil {
		return failed("verify", "verify", err)
	}
	pending := false
	err = d.update(func(s *state) {
		s.AppliedRevision, s.Config = c.Revision, c.Payload.Config
		pending = s.RebootBoot == d.bootID
	})
	if err != nil {
		return failed("apply", "apply", err)
	}
	logout := d.pendingLogout()
	return result{State: "succeeded", PendingReboot: &pending, PendingLogout: &logout}
}
