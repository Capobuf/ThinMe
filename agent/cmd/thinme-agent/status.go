package main

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"time"
)

// Messages follow protocol/v1/status.schema.json; status_test.go checks them against it.
type envelope struct {
	SchemaVersion int    `json:"schemaVersion"`
	MessageID     string `json:"messageId"`
	Type          string `json:"type"`
	Timestamp     string `json:"timestamp"`
	Payload       any    `json:"payload"`
}

type helloPayload struct {
	AgentVersion string `json:"agentVersion"`
	BootID       string `json:"bootId"`
	SessionID    string `json:"sessionId"`
	facts
	Capabilities    []string `json:"capabilities"`
	Adopted         bool     `json:"adopted"`
	AppliedRevision int      `json:"appliedRevision"`
	PendingReboot   bool     `json:"pendingReboot"`
	PendingLogout   bool     `json:"pendingLogout"`
}

type offlinePayload struct {
	SessionID string `json:"sessionId"`
}

func statusMessage(messageType string, payload any) ([]byte, error) {
	return json.Marshal(envelope{
		SchemaVersion: 1,
		MessageID:     newUUID(),
		Type:          messageType,
		Timestamp:     time.Now().UTC().Format(time.RFC3339),
		Payload:       payload,
	})
}

// newUUID returns a random (version 4) UUID; the standard library uuid package needs Go 1.27.
func newUUID() string {
	var b [16]byte
	rand.Read(b[:])
	b[6] = b[6]&0x0f | 0x40
	b[8] = b[8]&0x3f | 0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
