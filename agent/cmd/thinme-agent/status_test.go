package main

import (
	"bytes"
	"os"
	"path/filepath"
	"testing"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

const protocolDir = "../../../protocol/v1"

func compileSchema(t *testing.T, name string) *jsonschema.Schema {
	t.Helper()
	path, err := filepath.Abs(filepath.Join(protocolDir, name+".schema.json"))
	if err != nil {
		t.Fatal(err)
	}
	c := jsonschema.NewCompiler()
	c.AssertFormat()
	schema, err := c.Compile(path)
	if err != nil {
		t.Fatal(err)
	}
	return schema
}

func validate(schema *jsonschema.Schema, data []byte) error {
	instance, err := jsonschema.UnmarshalJSON(bytes.NewReader(data))
	if err != nil {
		return err
	}
	return schema.Validate(instance)
}

// fixtures returns the fixture files of a schema by expected outcome.
func fixtures(t *testing.T, name string) map[string][][]byte {
	t.Helper()
	out := map[string][][]byte{}
	for _, want := range []string{"valid", "invalid"} {
		files, _ := filepath.Glob(filepath.Join(protocolDir, "fixtures", name, want, "*.json"))
		if len(files) == 0 {
			t.Fatalf("no %s %s fixtures", want, name)
		}
		for _, file := range files {
			data, err := os.ReadFile(file)
			if err != nil {
				t.Fatal(err)
			}
			out[want] = append(out[want], data)
		}
	}
	return out
}

func TestFixtures(t *testing.T) {
	for _, name := range []string{"status", "command", "result"} {
		schema := compileSchema(t, name)
		for want, files := range fixtures(t, name) {
			for _, data := range files {
				if err := validate(schema, data); (err == nil) != (want == "valid") {
					t.Errorf("%s fixture expected %s, got error %v\n%s", name, want, err, data)
				}
			}
		}
	}
}

func TestStatusMessagesMatchSchema(t *testing.T) {
	schema := compileSchema(t, "status")
	for messageType, payload := range map[string]any{
		"status.hello": helloPayload{
			AgentVersion: version, BootID: newUUID(), SessionID: newUUID(), Capabilities: []string{"adoption"},
			Adopted: true, AppliedRevision: 3, PendingReboot: true,
			facts: facts{Hostname: "tc-01", OSName: "Ubuntu 26.04 LTS", Addresses: []string{"192.0.2.10"},
				Hardware: hardware{UUID: smbiosUUID("420EB8F2-3FFB-5103-37A3-67BE0BDCB9A9", true)}},
		},
		"status.offline": offlinePayload{SessionID: newUUID()},
	} {
		data, err := statusMessage(messageType, payload)
		if err != nil {
			t.Fatal(err)
		}
		if err := validate(schema, data); err != nil {
			t.Errorf("%s: %v\n%s", messageType, err, data)
		}
	}
}
