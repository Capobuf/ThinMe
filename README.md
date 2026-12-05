# ThinMe

Piattaforma self-hosted per la gestione centralizzata di thin client basati su Ubuntu Desktop LTS: console web, server NestJS, broker MQTT 5 e agent Go sui dispositivi.

Stato: TM-06 (fondamenta applicative): setup, accesso e utenti con Better Auth, console Refine + shadcn/ui, presenza dei dispositivi e agent simulato. Specifica consolidata in [docs/SPEC.md](docs/SPEC.md), regole UI in [docs/UI.md](docs/UI.md), regole per chi sviluppa in [AGENTS.md](AGENTS.md).

## Struttura

| Percorso  | Contenuto                                                                 |
| --------- | ------------------------------------------------------------------------- |
| `server/` | NestJS 12, Prisma 7 (PostgreSQL), Better Auth, MQTT.js, OpenAPI su `/api/docs` |
| `web/`    | React 19, Vite 8, Refine, shadcn/ui (Radix, preset Nova), Tailwind 4      |
| `agent/`  | Agent Go per Ubuntu Desktop: connessione MQTT, hello e LWT (presenza)     |
| `protocol/` | Schema JSON dei messaggi MQTT (v1) e fixture, usati da server e agent   |
| `deploy/` | Compose di sviluppo: PostgreSQL 18, Mosquitto 2.1 (Dynamic Security), simulatore di agent |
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

Un dispositivo si registra dall'host: il comando crea identità e ACL sul broker e stampa le credenziali, che vanno in `deploy/dev-agents/` (esclusa da git).

```bash
mkdir -p deploy/dev-agents
```

```bash
docker compose -f deploy/compose.dev.yaml exec -T server npm run -s cli -w server -- device <nome> > deploy/dev-agents/<nome>.json
```

Il simulatore avvia un agent per ogni file in `deploy/dev-agents/`; dopo una nuova registrazione va riavviato (`restart` al posto di `up -d`).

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
docker run --rm -v "$PWD:/src" -w /src/agent golang:1.27.4-trixie sh -c 'test -z "$(gofmt -l .)" && go vet ./... && go test ./... && go build ./...'
```

La CI (`.github/workflows/ci.yml`) esegue gli stessi comandi.
