// Command thinme-agent is the ThinMe endpoint agent for Ubuntu Desktop LTS.
package main

import (
	"flag"
	"fmt"
	"os"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

func main() {
	showVersion := flag.Bool("version", false, "print the version and exit")
	flag.Parse()

	if *showVersion {
		fmt.Println(version)
		return
	}
	fmt.Fprintln(os.Stderr, "thinme-agent: no functionality implemented yet; see docs/SPEC.md (TM-09)")
	os.Exit(1)
}
