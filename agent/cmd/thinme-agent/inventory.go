package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"os"
	"os/exec"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/eclipse/paho.golang/paho"
)

// inventory is the device's latest hardware and network snapshot (status.inventory): sent at every connection
// and on inventory.refresh, never retained, never kept by the agent. A nil field is "not detected": nothing is
// guessed. Hostname, OS name and identity stay in the hello.
type inventory struct {
	Vendor         *string        `json:"vendor"`
	Model          *string        `json:"model"`
	Serial         *string        `json:"serial"`
	CPUModel       *string        `json:"cpuModel"`
	CPUCores       *int           `json:"cpuCores"`
	CPUThreads     *int           `json:"cpuThreads"`
	MemoryBytes    *int64         `json:"memoryBytes"`
	Kernel         *string        `json:"kernel"`
	BootedAt       *string        `json:"bootedAt"`
	RootFilesystem *filesystem    `json:"rootFilesystem"`
	Disks          []disk         `json:"disks"`
	Interfaces     []netInterface `json:"interfaces"`
	Gateway        *string        `json:"gateway"`
	DNS            []string       `json:"dns"`
	Software       []software     `json:"software"`
}

// software is one managed component: a nil version means the package is not installed.
type software struct {
	Name    string  `json:"name"`
	Version *string `json:"version"`
}

// managedPackages are the Debian packages of what ThinMe runs or configures on the device: the RDP client and its
// FreeRDP library, the assistance backend, the desktop, the browser and the meeting app. The agent's own version
// is in the hello.
var managedPackages = []string{
	"remmina", "remmina-plugin-rdp", "libfreerdp3-3", "gnome-remote-desktop", "gnome-shell", "google-chrome-stable", "zoom",
}

type filesystem struct {
	SizeBytes      uint64 `json:"sizeBytes"`
	AvailableBytes uint64 `json:"availableBytes"`
}

type disk struct {
	Name       string  `json:"name"`
	Model      *string `json:"model"`
	SizeBytes  uint64  `json:"sizeBytes"`
	Rotational *bool   `json:"rotational"`
	Transport  *string `json:"transport"`
}

type netInterface struct {
	Name      string   `json:"name"`
	MAC       *string  `json:"mac"`
	State     *string  `json:"state"`
	Addresses []string `json:"addresses"`
}

const (
	maxInterfaces = 32
	maxAddresses  = 16
	maxDisks      = 32
	maxDNS        = 8
)

// collectInventory reads native Linux sources. A source that is missing leaves its fields nil; any other failure
// is returned too, so the agent can log it.
func collectInventory() (inventory, []error) {
	var inv inventory
	var errs []error
	read := func(path string) (string, bool) {
		data, err := os.ReadFile(path)
		if err != nil {
			if !errors.Is(err, fs.ErrNotExist) {
				errs = append(errs, err)
			}
			return "", false
		}
		return string(data), true
	}
	inv.Vendor = dmiValue(read("/sys/class/dmi/id/sys_vendor"))
	inv.Model = dmiValue(read("/sys/class/dmi/id/product_name"))
	inv.Serial = dmiValue(read("/sys/class/dmi/id/product_serial"))
	if s, ok := read("/proc/cpuinfo"); ok {
		inv.CPUModel, inv.CPUCores, inv.CPUThreads = parseCPUInfo(s)
	}
	if s, ok := read("/proc/meminfo"); ok {
		inv.MemoryBytes = parseMemTotal(s)
	}
	if s, ok := read("/proc/sys/kernel/osrelease"); ok {
		inv.Kernel = nonEmpty(s)
	}
	if s, ok := read("/proc/uptime"); ok {
		inv.BootedAt = bootedAt(s, time.Now())
	}
	var st syscall.Statfs_t
	if err := syscall.Statfs("/", &st); err != nil {
		errs = append(errs, fmt.Errorf("statfs /: %w", err))
	} else {
		inv.RootFilesystem = &filesystem{SizeBytes: st.Blocks * uint64(st.Bsize), AvailableBytes: st.Bavail * uint64(st.Bsize)}
	}
	out, err := exec.Command("lsblk", "--json", "--bytes", "--nodeps", "--output", "NAME,MODEL,SIZE,ROTA,TRAN,TYPE").Output()
	if err == nil {
		inv.Disks, err = parseLsblk(out)
	}
	if err != nil {
		errs = append(errs, fmt.Errorf("lsblk: %w", err))
	}
	if inv.Interfaces, err = interfaces(); err != nil {
		errs = append(errs, err)
	}
	if s, ok := read("/proc/net/route"); ok {
		inv.Gateway = parseDefaultGateway(s)
	}
	// systemd-resolved keeps the real servers here; /etc/resolv.conf then names only its local stub.
	if s, ok := read("/run/systemd/resolve/resolv.conf"); ok {
		inv.DNS = parseNameservers(s)
	} else if s, ok := read("/etc/resolv.conf"); ok {
		inv.DNS = parseNameservers(s)
	}
	// Exit status 1 only says that some package is unknown to dpkg, i.e. not installed.
	out, err = exec.Command("dpkg-query", append([]string{"--show", "--showformat", "${Package}\t${db:Status-Abbrev}\t${Version}\n"}, managedPackages...)...).Output()
	if exit, ok := err.(*exec.ExitError); ok && exit.ExitCode() == 1 {
		err = nil
	}
	if err != nil {
		errs = append(errs, fmt.Errorf("dpkg-query: %w", err))
	} else {
		inv.Software = parseDpkgQuery(string(out), managedPackages)
	}
	return inv, errs
}

// parseDpkgQuery returns every package of names, in order, with its version when dpkg reports it installed.
func parseDpkgQuery(out string, names []string) []software {
	installed := map[string]string{}
	for line := range strings.Lines(out) {
		f := strings.Split(strings.TrimRight(line, "\n"), "\t")
		// db:Status-Abbrev is desired action, status, error flag: "ii " is installed, "rc " removed with its config.
		if len(f) == 3 && len(f[1]) >= 2 && f[1][1] == 'i' && f[2] != "" {
			installed[f[0]] = f[2]
		}
	}
	list := make([]software, 0, len(names))
	for _, name := range names {
		s := software{Name: name}
		if v, ok := installed[name]; ok {
			s.Version = &v
		}
		list = append(list, s)
	}
	return list
}

// publishInventory collects and sends a snapshot, not retained: the retained message of the topic stays the hello.
func (d *device) publishInventory(ctx context.Context) error {
	inv, errs := collectInventory()
	for _, err := range errs {
		d.logger.Printf("inventory: %v", err)
	}
	d.mu.Lock()
	cm := d.cm
	d.mu.Unlock()
	if cm == nil {
		return errors.New("non connesso al broker")
	}
	data, err := statusMessage("status.inventory", inv)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	_, err = cm.Publish(ctx, &paho.Publish{Topic: "thinme/v1/devices/" + d.id + "/status", QoS: 1, Payload: data})
	return err
}

// dmiPlaceholders are what firmware writes when the manufacturer left a DMI field empty.
var dmiPlaceholders = []string{
	"none", "default string", "to be filled by o.e.m.", "not specified", "not applicable", "not available",
	"system manufacturer", "system product name", "system serial number", "chassis serial number",
	"o.e.m.", "oem", "invalid", "unknown", "0123456789",
}

// dmiValue returns a DMI field only when it holds a real value.
func dmiValue(s string, ok bool) *string {
	v := strings.TrimSpace(s)
	if !ok || slices.Contains(dmiPlaceholders, strings.ToLower(v)) || strings.Trim(v, "0 .-_xX") == "" {
		return nil
	}
	return &v
}

func nonEmpty(s string) *string {
	v := strings.TrimSpace(s)
	if v == "" {
		return nil
	}
	return &v
}

// parseCPUInfo returns the first model name, the physical cores (distinct physical id/core id pairs, when the
// kernel reports them) and the logical CPUs.
func parseCPUInfo(s string) (model *string, cores, threads *int) {
	type core struct{ pkg, id string }
	seen := map[core]bool{}
	var current core
	n := 0
	for line := range strings.Lines(s) {
		key, value, _ := strings.Cut(line, ":")
		key, value = strings.TrimSpace(key), strings.TrimSpace(value)
		switch key {
		case "processor":
			n++
			current = core{}
		case "model name":
			if model == nil {
				model = nonEmpty(value)
			}
		case "physical id":
			current.pkg = value
		case "core id":
			current.id = value
			seen[current] = true
		}
	}
	if n > 0 {
		threads = &n
	}
	if len(seen) > 0 {
		c := len(seen)
		cores = &c
	}
	return model, cores, threads
}

func parseMemTotal(s string) *int64 {
	for line := range strings.Lines(s) {
		if rest, ok := strings.CutPrefix(line, "MemTotal:"); ok {
			fields := strings.Fields(rest)
			if len(fields) == 2 && fields[1] == "kB" {
				if kb, err := strconv.ParseInt(fields[0], 10, 64); err == nil {
					b := kb * 1024
					return &b
				}
			}
		}
	}
	return nil
}

func bootedAt(uptime string, now time.Time) *string {
	fields := strings.Fields(uptime)
	if len(fields) == 0 {
		return nil
	}
	seconds, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return nil
	}
	t := now.Add(-time.Duration(seconds * float64(time.Second))).Round(time.Second).UTC().Format(time.RFC3339)
	return &t
}

// parseLsblk keeps whole disks: lsblk --json --bytes --nodeps --output NAME,MODEL,SIZE,ROTA,TRAN,TYPE.
func parseLsblk(data []byte) ([]disk, error) {
	var out struct {
		BlockDevices []struct {
			Name  string  `json:"name"`
			Model *string `json:"model"`
			Size  uint64  `json:"size"`
			Rota  *bool   `json:"rota"`
			Tran  *string `json:"tran"`
			Type  string  `json:"type"`
		} `json:"blockdevices"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, err
	}
	disks := []disk{}
	for _, b := range out.BlockDevices {
		if b.Type != "disk" || len(disks) == maxDisks {
			continue
		}
		model := b.Model
		if model != nil {
			model = nonEmpty(*model)
		}
		disks = append(disks, disk{Name: b.Name, Model: model, SizeBytes: b.Size, Rotational: b.Rota, Transport: b.Tran})
	}
	return disks, nil
}

// interfaces lists the network interfaces but loopback, with their global addresses (CIDR) and the kernel's
// operational state.
func interfaces() ([]netInterface, error) {
	ifaces, err := net.Interfaces()
	if err != nil {
		return nil, err
	}
	out := []netInterface{}
	for _, iface := range ifaces {
		if iface.Flags&net.FlagLoopback != 0 || len(out) == maxInterfaces {
			continue
		}
		n := netInterface{Name: iface.Name, Addresses: []string{}}
		if len(iface.HardwareAddr) > 0 {
			mac := iface.HardwareAddr.String()
			n.MAC = &mac
		}
		if state, err := os.ReadFile("/sys/class/net/" + iface.Name + "/operstate"); err == nil {
			n.State = nonEmpty(string(state))
		}
		addrs, err := iface.Addrs()
		if err != nil {
			return nil, fmt.Errorf("addresses of %s: %w", iface.Name, err)
		}
		for _, addr := range addrs {
			if ip, ok := addr.(*net.IPNet); ok && ip.IP.IsGlobalUnicast() && len(n.Addresses) < maxAddresses {
				n.Addresses = append(n.Addresses, ip.String())
			}
		}
		out = append(out, n)
	}
	return out, nil
}

// parseDefaultGateway reads /proc/net/route: the IPv4 default route with the lowest metric.
func parseDefaultGateway(s string) *string {
	var gateway *string
	best := -1
	for line := range strings.Lines(s) {
		f := strings.Fields(line)
		// Iface Destination Gateway Flags RefCnt Use Metric ...; flag 0x2 = RTF_GATEWAY
		if len(f) < 7 || f[1] != "00000000" {
			continue
		}
		flags, err1 := strconv.ParseUint(f[3], 16, 32)
		raw, err2 := strconv.ParseUint(f[2], 16, 32)
		metric, err3 := strconv.Atoi(f[6])
		if err1 != nil || err2 != nil || err3 != nil || flags&0x2 == 0 || (best >= 0 && metric >= best) {
			continue
		}
		// The kernel writes the address in host (little-endian) byte order.
		ip := net.IPv4(byte(raw), byte(raw>>8), byte(raw>>16), byte(raw>>24)).String()
		gateway, best = &ip, metric
	}
	return gateway
}

func parseNameservers(s string) []string {
	servers := []string{}
	for line := range strings.Lines(s) {
		f := strings.Fields(line)
		if len(f) >= 2 && f[0] == "nameserver" && net.ParseIP(f[1]) != nil && len(servers) < maxDNS {
			servers = append(servers, f[1])
		}
	}
	return servers
}
