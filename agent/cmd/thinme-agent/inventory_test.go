package main

import (
	"strings"
	"testing"
	"time"
)

func TestDMIValue(t *testing.T) {
	for in, want := range map[string]string{
		"LENOVO\n": "LENOVO", "VMware-42 1a 2b\n": "VMware-42 1a 2b",
		"To Be Filled By O.E.M.\n": "", "Default string": "", "0000000000": "", " ": "", "System Serial Number": "",
	} {
		got := dmiValue(in, true)
		if (got == nil) != (want == "") || (got != nil && *got != want) {
			t.Errorf("dmiValue(%q) = %v, want %q", in, got, want)
		}
	}
	if dmiValue("", false) != nil {
		t.Error("an unreadable field must be nil")
	}
}

func TestSMBIOSUUID(t *testing.T) {
	for in, want := range map[string]string{
		"420EB8F2-3FFB-5103-37A3-67BE0BDCB9A9\n": "420eb8f2-3ffb-5103-37a3-67be0bdcb9a9",
		"00000000-0000-0000-0000-000000000000":   "",
		"FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF":   "",
		"03000200-0400-0500-0006-000700080009":   "",
		"Not Settable":                           "",
	} {
		got := smbiosUUID(in, true)
		if (got == nil) != (want == "") || (got != nil && *got != want) {
			t.Errorf("smbiosUUID(%q) = %v, want %q", in, got, want)
		}
	}
	if smbiosUUID("", false) != nil {
		t.Error("an unreadable UUID must be nil")
	}
}

func TestParseCPUInfo(t *testing.T) {
	info := "processor\t: 0\nmodel name\t: Intel(R) Core(TM) i3\nphysical id\t: 0\ncore id\t\t: 0\n\n" +
		"processor\t: 1\nmodel name\t: Intel(R) Core(TM) i3\nphysical id\t: 0\ncore id\t\t: 0\n\n" +
		"processor\t: 2\nmodel name\t: Intel(R) Core(TM) i3\nphysical id\t: 0\ncore id\t\t: 1\n"
	model, cores, threads := parseCPUInfo(info)
	if model == nil || *model != "Intel(R) Core(TM) i3" || cores == nil || *cores != 2 || threads == nil || *threads != 3 {
		t.Errorf("got %v %v %v", model, cores, threads)
	}
	// Some ARM kernels report neither model name nor core id: not detected, not guessed.
	model, cores, threads = parseCPUInfo("processor\t: 0\nBogoMIPS\t: 48.00\n")
	if model != nil || cores != nil || threads == nil || *threads != 1 {
		t.Errorf("got %v %v %v", model, cores, threads)
	}
}

func TestParseMemTotal(t *testing.T) {
	if got := parseMemTotal("MemTotal:        8034144 kB\nMemFree: 1 kB\n"); got == nil || *got != 8034144*1024 {
		t.Errorf("got %v", got)
	}
	if parseMemTotal("MemFree: 1 kB\n") != nil {
		t.Error("missing MemTotal must be nil")
	}
}

func TestBootedAt(t *testing.T) {
	now := time.Date(2026, 12, 6, 10, 0, 0, 0, time.UTC)
	if got := bootedAt("3600.42 7000.00\n", now); got == nil || *got != "2026-12-06T09:00:00Z" {
		t.Errorf("got %v", got)
	}
	if bootedAt("", now) != nil {
		t.Error("empty uptime must be nil")
	}
}

func TestParseLsblk(t *testing.T) {
	disks, err := parseLsblk([]byte(`{"blockdevices":[
		{"name":"sda","model":"Virtual disk    ","size":53687091200,"rota":true,"tran":null,"type":"disk"},
		{"name":"sr0","model":"VMware SATA CD01","size":1073741312,"rota":true,"tran":"sata","type":"rom"},
		{"name":"loop0","model":null,"size":4096,"rota":false,"tran":null,"type":"loop"},
		{"name":"nvme0n1","model":"","size":256060514304,"rota":false,"tran":"nvme","type":"disk"}]}`))
	if err != nil {
		t.Fatal(err)
	}
	if len(disks) != 2 || disks[0].Name != "sda" || *disks[0].Model != "Virtual disk" || !*disks[0].Rotational ||
		disks[0].Transport != nil || disks[1].Model != nil || *disks[1].Transport != "nvme" {
		t.Errorf("got %+v", disks)
	}
	if _, err := parseLsblk([]byte("lsblk: unknown column")); err == nil {
		t.Error("garbage must be an error")
	}
}

func TestParseDefaultGateway(t *testing.T) {
	route := "Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\t\tMTU\tWindow\tIRTT\n" +
		"wlp2s0\t00000000\t0102A8C0\t0003\t0\t0\t600\t00000000\t0\t0\t0\n" +
		"enp1s0\t00000000\t01001EAC\t0003\t0\t0\t100\t00000000\t0\t0\t0\n" +
		"enp1s0\t00001EAC\t00000000\t0001\t0\t0\t100\t0000FFFF\t0\t0\t0\n"
	if got := parseDefaultGateway(route); got == nil || *got != "172.30.0.1" {
		t.Errorf("got %v", got)
	}
	if parseDefaultGateway(route[:strings.Index(route, "wlp2s0")]) != nil {
		t.Error("no default route must be nil")
	}
}

func TestParseNameservers(t *testing.T) {
	got := parseNameservers("# generated\nnameserver 192.0.2.53\nnameserver fe80::1%enp1s0\nnameserver 2001:db8::53\nsearch lan\n")
	if len(got) != 2 || got[0] != "192.0.2.53" || got[1] != "2001:db8::53" {
		t.Errorf("got %v", got)
	}
}

func TestCollectInventoryMatchesSchema(t *testing.T) {
	inv, _ := collectInventory()
	data, err := statusMessage("status.inventory", inv)
	if err != nil {
		t.Fatal(err)
	}
	if err := validate(compileSchema(t, "status"), data); err != nil {
		t.Errorf("%v\n%s", err, data)
	}
}

func TestInventoryRefreshWithoutBroker(t *testing.T) {
	d := testDevice(t, state{Adopted: true})
	d.handle(t.Context(), powerCommand(t, "inventory.refresh", time.Now().Add(time.Minute)))
	if s := saved(t, d); len(s.Done) != 1 || s.Done[0].Result.State != "failed" || s.Done[0].Result.Error.Code != "publish" || s.Running != "" {
		t.Errorf("unexpected state %+v", s)
	}
}

func TestParseDpkgQuery(t *testing.T) {
	out := "remmina\tii \t1.4.43+dfsg-0ubuntu0.26.04.2\nzoom\trc \t6.4.0\ngnome-shell\tiU \t50.1\n"
	got := parseDpkgQuery(out, []string{"remmina", "gnome-shell", "zoom", "google-chrome-stable"})
	if len(got) != 4 || got[0].Version == nil || *got[0].Version != "1.4.43+dfsg-0ubuntu0.26.04.2" {
		t.Fatalf("got %+v", got)
	}
	// Unpacked but not configured, removed, never installed: all absent.
	for _, s := range got[1:] {
		if s.Version != nil {
			t.Errorf("%s: version %q, want absent", s.Name, *s.Version)
		}
	}
}
