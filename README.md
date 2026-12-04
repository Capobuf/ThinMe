# ThinMe

Piattaforma self-hosted per la gestione centralizzata di thin client basati su Ubuntu Desktop LTS: console web, server NestJS, broker MQTT 5 e agent Go sui dispositivi.

Stato: fondamenta del repository (TM-01). Specifica consolidata in [docs/SPEC.md](docs/SPEC.md), regole UI in [docs/UI.md](docs/UI.md), regole per chi sviluppa in [AGENTS.md](AGENTS.md).

## Struttura

| Percorso  | Contenuto                                                                 |
| --------- | ------------------------------------------------------------------------- |
| `server/` | NestJS 12, Prisma 7 (PostgreSQL), MQTT.js                                 |
| `web/`    | React 19, Vite 8, shadcn/ui (Radix, preset Nova), Tailwind 4, TanStack Query |
| `agent/`  | Agent Go per Ubuntu Desktop (solo modulo e build, nessuna funzionalità)   |
| `deploy/` | Compose di sviluppo con PostgreSQL 18 e Mosquitto 2.1                     |
| `docs/`   | Specifica e regole UI                                                     |

## Ambiente di sviluppo

Requisito sull'host: Docker Engine con il plugin Compose. Node.js, npm e Go girano nei container.

```bash
docker compose -f deploy/compose.dev.yaml up -d
```

La console è su `http://<IP-host>:5173`; l'API è esposta dallo stesso indirizzo sotto `/api` (proxy Vite). Le modifiche a `web/` arrivano via HMR, quelle a `server/` riavviano il processo NestJS in watch: nessun rebuild manuale. Database e broker non sono pubblicati sull'host e conservano i dati nei volumi Docker.

HTTP non cifra traffico né credenziali: usare l'ambiente di sviluppo solo su LAN fidata.

## Verifiche

Dentro il container del server, con lo stack avviato:

```bash
docker compose -f deploy/compose.dev.yaml exec server sh -c 'npm run format:check && npm run lint && npm run typecheck && npm test && npm run build'
```

Agent Go:

```bash
docker run --rm -v "$PWD/agent:/src" -w /src golang:1.27.4-trixie sh -c 'test -z "$(gofmt -l .)" && go vet ./... && go test ./... && go build ./...'
```

La CI (`.github/workflows/ci.yml`) esegue gli stessi comandi.
