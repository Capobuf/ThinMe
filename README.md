# ThinMe

Piattaforma self-hosted per la gestione centralizzata di thin client basati su Ubuntu Desktop LTS: console web, server NestJS, broker MQTT 5 e agent Go sui dispositivi.

Stato: slice 04 (#4): setup, accesso e utenti con Better Auth, console Refine + shadcn/ui, installazione dell'agent con enrollment (richiesta, approvazione, rifiuto, revoca), presenza dei dispositivi via MQTT su WebSocket, gruppi annidati, profili e override con configurazione effettiva calcolata dal server, adozione distruttiva (account locali, password del profilo, autologin GDM) e applicazione della configurazione con stati e Attività; agent simulato per lo sviluppo. Specifica consolidata in [docs/SPEC.md](docs/SPEC.md), regole UI in [docs/UI.md](docs/UI.md), regole per chi sviluppa in [AGENTS.md](AGENTS.md).

## Struttura

| Percorso  | Contenuto                                                                 |
| --------- | ------------------------------------------------------------------------- |
| `server/` | NestJS 12, Prisma 7 (PostgreSQL), Better Auth, MQTT.js, OpenAPI su `/api/docs` |
| `web/`    | React 19, Vite 8, Refine, shadcn/ui (Radix, preset Nova), Tailwind 4      |
| `agent/`  | Agent Go per Ubuntu Desktop: enrollment, connessione MQTT su WebSocket, hello e LWT (presenza), comandi di adozione e configurazione; pacchetto `.deb` e script di installazione |
| `protocol/` | Schema JSON dei messaggi MQTT (v1) e fixture, usati da server e agent   |
| `deploy/` | Compose di sviluppo: PostgreSQL 18, Mosquitto 2.1 (Dynamic Security), `guacd` 1.6.0 per il viewer di assistenza, simulatore di agent |
| `docs/`   | Specifica e regole UI                                                     |

## Ambiente di sviluppo

Requisito sull'host: Docker Engine con il plugin Compose. Node.js, npm e Go girano nei container.

```bash
docker compose -f deploy/compose.dev.yaml up -d
```

La console è su `http://<IP-host>:5173`; l'API è esposta dallo stesso indirizzo sotto `/api` (proxy Vite). Le modifiche a `web/` arrivano via HMR, quelle a `server/` riavviano il processo NestJS in watch: nessun rebuild manuale. Database e broker non sono pubblicati sull'host e conservano i dati nei volumi Docker.

HTTP non cifra traffico né credenziali: usare l'ambiente di sviluppo solo su LAN fidata. Password e secret in `deploy/compose.dev.yaml` valgono solo per lo sviluppo; le variabili del server sono descritte in `server/.env.example`. Per HTTPS dietro un reverse proxy TLS: `SECURE_COOKIES=true`, il proxy conserva l'header `Host` e non bufferizza `/api/events`, `TRUST_PROXY` indica il proxy (vedi l'esempio).

### Setup iniziale, recupero dell'amministratore e dispositivi simulati

Al primo avvio la console apre la pagina di setup: nome azienda, indirizzo del server e primo amministratore (email e password). Serve un token monouso, valido un'ora, generato dall'host:

```bash
docker compose -f deploy/compose.dev.yaml exec server npm run -s cli -w server -- setup-token
```

Gli altri account li crea un amministratore da Impostazioni › Utenti. Se nessun amministratore può accedere, dall'host si imposta una nuova password (mostrata una sola volta) per un account esistente, che torna amministratore e attivo; le sue sessioni aperte si chiudono:

```bash
docker compose -f deploy/compose.dev.yaml exec server npm run -s cli -w server -- admin <email>
```

I dispositivi si aggiungono dalla console, Dispositivi › Aggiungi dispositivo (solo amministratori): il comando mostrato si esegue su Ubuntu Desktop 26.04 LTS e installa l'agent, che compare nella lista come In attesa di adozione finché non viene adottato. Rieseguirlo sullo stesso PC aggiorna l'agent e conserva l'identità (è anche il primo aggiornamento degli agent precedenti a 0.13.0 e il recupero se un aggiornamento remoto non va a buon fine). Dalla versione 0.13.0 un amministratore aggiorna l'agent dalla console, Aggiorna agent nel dettaglio del dispositivo o tra le azioni sui selezionati, alla versione del pacchetto servito (SHA-256 verificato, installazione con APT, SPEC §12.6); per registrare di nuovo un PC rimosso, rifiutato o revocato dalla console si aggiunge `--nuova-registrazione` in fondo al comando (il server la rifiuta finché il PC è ancora gestito). Il pacchetto che il server offre (`agent/dist/`, `AGENT_DIST_DIR`) lo costruisce il servizio `agent-package` a ogni `up`; per ricostruirlo a mano:

```bash
docker compose -f deploy/compose.dev.yaml run --rm agent-package
```

Il simulatore avvia un agent per ogni file di credenziali in `deploy/dev-agents/` (esclusa da git). Un dispositivo simulato si registra con il token del comando di Aggiungi dispositivo (la parte tra apici dopo il secondo `echo`), passato su stdin; poi si adotta dalla lista della console:

```bash
mkdir -p deploy/dev-agents
```

```bash
docker compose -f deploy/compose.dev.yaml --profile sim run --rm -T agent-sim sh -c 'go run ./cmd/thinme-agent -manager http://web:5173 -enroll /src/deploy/dev-agents/<nome>.json' < <file-con-il-token>
```

Dopo una nuova registrazione il simulatore va riavviato (`restart` al posto di `up -d`). Accanto a ogni file di credenziali l'agent salva il proprio stato (`<nome>.state`). Il simulatore non gira come root su Ubuntu con GDM, quindi non annuncia la funzione di adozione: si adotta e si sposta, ma non si configura la postazione (la preparazione distruttiva si prova su una VM, vedi SPEC §02).

```bash
docker compose -f deploy/compose.dev.yaml --profile sim up -d agent-sim
```

## Verifiche

Dentro il container del server, con lo stack avviato. I test usano il broker dello stack e il database `thinme_test`, ricreato a ogni esecuzione.

```bash
docker compose -f deploy/compose.dev.yaml exec server sh -c 'npm run format:check && npm run lint && npm run typecheck && npm test && npm run build'
```

Agent Go (i test leggono lo schema in `protocol/`, quindi si monta tutto il repository):

```bash
docker run --rm -v "$PWD:/src" -w /src/agent golang:1.27.4-trixie sh -c 'test -z "$(gofmt -l .)" && go vet ./... && go test ./... && go build ./... && sh package.sh'
```

La CI (`.github/workflows/ci.yml`) esegue gli stessi comandi.
