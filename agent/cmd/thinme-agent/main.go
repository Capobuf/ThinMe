// Command thinme-agent is the ThinMe endpoint agent for Ubuntu Desktop LTS.
//
// With -enroll it registers the installation with the manager (token on stdin) and saves its credentials.
// Otherwise it keeps one MQTT 5 connection per credentials file: a real device passes one file,
// the development simulator passes several. The broker is reached over WebSocket at <manager>/mqtt.
// Next to each credentials file the agent keeps its state (<name>.state): adoption, applied revision, results.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/eclipse/paho.golang/autopaho"
	"github.com/eclipse/paho.golang/paho"
)

// version is set at build time with -ldflags "-X main.version=...".
var version = "dev"

// disconnectWithWill asks the broker to publish the will (offline) on a clean shutdown too.
const disconnectWithWill = 0x04

type credentials struct {
	DeviceID string `json:"deviceId"`
	Password string `json:"password"`
}

func main() {
	showVersion := flag.Bool("version", false, "print the version and exit")
	manager := flag.String("manager", "", "manager URL, for example http://<server>:<port>")
	enrollPath := flag.String("enroll", "", "enroll with the token read from stdin and save the credentials to this file")
	again := flag.Bool("new-identity", false, "with -enroll: replace an identity the manager no longer manages (removed, revoked or rejected)")
	updateID := flag.String("install-update", "", "internal, run by systemd-run for agent.update: install the package downloaded for this command, then restart the agent")
	flag.Usage = func() {
		fmt.Fprintln(os.Stderr, "usage: thinme-agent -manager <url> <credentials.json>...\n       thinme-agent -manager <url> -enroll <credentials.json> [-new-identity] < token")
		flag.PrintDefaults()
	}
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	if *updateID != "" {
		os.Exit(installUpdate(*updateID))
	}
	if *manager == "" || (*enrollPath == "") == (flag.NArg() == 0) {
		flag.Usage()
		os.Exit(2)
	}
	managerURL, err := url.Parse(*manager)
	if err == nil && managerURL.Scheme != "http" && managerURL.Scheme != "https" {
		err = fmt.Errorf("scheme must be http or https")
	}
	if err != nil {
		log.Fatalf("invalid -manager: %v", err)
	}
	if *enrollPath != "" {
		if err := enroll(managerURL, *enrollPath, os.Stdin, *again); err != nil {
			log.Fatal(err)
		}
		return
	}
	brokerURL := managerURL.JoinPath("mqtt")
	brokerURL.Scheme = map[string]string{"http": "ws", "https": "wss"}[managerURL.Scheme]
	bootID, err := os.ReadFile("/proc/sys/kernel/random/boot_id")
	if err != nil {
		log.Fatalf("read boot id: %v", err)
	}
	devices := make([]*device, 0, flag.NArg())
	for _, path := range flag.Args() {
		c, err := readCredentials(path)
		if err != nil {
			log.Fatal(err)
		}
		d, err := loadDevice(c, statePath(path), strings.TrimSpace(string(bootID)), managerURL)
		if err != nil {
			log.Fatal(err)
		}
		devices = append(devices, d)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	var wg sync.WaitGroup
	for _, d := range devices {
		wg.Go(func() { d.run(ctx, brokerURL) })
	}
	wg.Wait()
}

func readCredentials(path string) (credentials, error) {
	var c credentials
	data, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(data, &c)
	}
	if err == nil && (c.DeviceID == "" || c.Password == "") {
		err = fmt.Errorf("deviceId and password are required")
	}
	if err != nil {
		return c, fmt.Errorf("credentials %s: %w", path, err)
	}
	return c, nil
}

// run keeps the device connected until ctx is cancelled, announcing itself with a hello on every connection,
// and runs its commands.
func (d *device) run(ctx context.Context, broker *url.URL) {
	logger := d.logger
	statusTopic := "thinme/v1/devices/" + d.id + "/status"
	commandTopic := "thinme/v1/devices/" + d.id + "/command"
	capabilities := []string{"inventory_refresh", "command_query"}
	if err := checkHost(); err != nil {
		logger.Printf("adoption not available: %v", err)
	} else {
		capabilities = append(capabilities, "adoption", "desktop", "reboot", "shutdown", "agent_restart", "logs_read", "logs_follow")
		if err := checkTools(updateTools); err != nil {
			logger.Printf("remote update not available: %v", err)
		} else {
			capabilities = append(capabilities, "agent_update")
		}
		go d.watchRDP(ctx)
		if err := checkTools(assistTools); err != nil {
			logger.Printf("remote assistance not available: %v", err)
		} else {
			capabilities = append(capabilities, "assist")
		}
	}
	d.resume()
	go d.work(ctx, d.queue)
	go d.work(ctx, d.diag)
	go d.answer(ctx)
	var sessionID string // one per connection, written and read on the connection goroutine
	cm, err := autopaho.NewConnection(ctx, autopaho.ClientConfig{
		ServerUrls: []*url.URL{broker},
		KeepAlive:  30,
		// Jitter spreads the fleet's reconnects after a broker restart.
		ReconnectBackoff:              autopaho.NewExponentialBackoff(time.Second, 2*time.Minute, 5*time.Second, 2),
		CleanStartOnInitialConnection: true,
		ConnectUsername:               d.id,
		ConnectPassword:               []byte(d.password),
		ConnectPacketBuilder: func(cp *paho.Connect, _ *url.URL) (*paho.Connect, error) {
			sessionID = newUUID()
			offline, err := statusMessage("status.offline", offlinePayload{SessionID: sessionID})
			cp.WillMessage = &paho.WillMessage{Topic: statusTopic, QoS: 1, Retain: true, Payload: offline}
			return cp, err
		},
		OnConnectionUp: func(cm *autopaho.ConnectionManager, _ *paho.Connack) {
			d.connected(cm)
			// Facts are read again on every connection: addresses change with the network.
			f, err := collectFacts()
			if err != nil {
				logger.Printf("build hello: %v", err)
				return
			}
			d.mu.Lock()
			d.announced = &helloPayload{AgentVersion: version, BootID: d.bootID, SessionID: sessionID, facts: f, Capabilities: capabilities}
			d.mu.Unlock()
			go func() {
				// Before the hello, which makes the server send what is pending. Refused while the enrollment is pending.
				subscribe := &paho.Subscribe{Subscriptions: []paho.SubscribeOptions{{Topic: commandTopic, QoS: 1}}}
				if _, err := cm.Subscribe(ctx, subscribe); err != nil {
					logger.Printf("subscribe to commands: %v", err)
				}
				if err := d.publishHello(ctx); err != nil {
					logger.Printf("publish hello: %v", err)
					return
				}
				logger.Print("connected")
				d.publishRDP(ctx)
				if err := d.publishInventory(ctx); err != nil {
					logger.Printf("publish inventory: %v", err)
				}
				d.flush(ctx)
			}()
		},
		OnConnectError: func(err error) { logger.Printf("connection failed: %v", err) },
		DisconnectPacketBuilder: func() *paho.Disconnect {
			return &paho.Disconnect{ReasonCode: disconnectWithWill}
		},
		ClientConfig: paho.ClientConfig{
			ClientID: d.id,
			OnPublishReceived: []func(paho.PublishReceived) (bool, error){
				func(r paho.PublishReceived) (bool, error) {
					if r.Packet.Topic == commandTopic {
						d.receive(r.Packet.Payload)
					}
					return true, nil
				},
			},
			OnClientError:      func(err error) { logger.Printf("client error: %v", err) },
			OnServerDisconnect: func(d *paho.Disconnect) { logger.Printf("disconnected by broker: reason %d", d.ReasonCode) },
		},
	})
	if err != nil {
		logger.Printf("start: %v", err)
		return
	}
	<-cm.Done()
	logger.Print("stopped")
}
