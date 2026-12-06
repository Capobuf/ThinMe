# ThinMe — stato operativo, decisioni e punti aperti

Registro sintetico da leggere all'inizio di ogni incarico. Aggiornarlo soltanto se una decisione, un limite o un problema cambia; non è un diario delle sessioni né una copia delle issue. I riferimenti portano alle evidenze e allo scope di dettaglio. La metodologia è in [AGENTS.md](../AGENTS.md), i requisiti in [SPEC.md](SPEC.md), le priorità nella [roadmap #65](https://github.com/Capobuf/ThinMe/issues/65).

## Decisioni vigenti

- Prima una versione utilizzabile in laboratorio e feedback del maintainer; completezza, collaudo generale e produzione sono fasi successive. Installazione pulita per validazione personale solo su richiesta (#76).
- Definizione e scelta tecnica concordate prima dell'assegnazione; agent singolo oppure orchestrazione. /ponytail full durante lo sviluppo; nessuna ponytail-review finale automatica. Test proporzionati (leggeri per UI, più strutturati per backend/agent). Stack dev e laboratorio riutilizzabili; integrazione autorizzata su develop, mai main/produzione senza autorizzazione.
- Ubuntu Desktop 26.04 LTS amd64, GNOME standard; agent Go/systemd, installazione da console con DEB e token 24 h; adozione dalla lista come sola presa in carico (nessun comando né profilo obbligatorio) e Configura postazione distruttiva esplicita, account admin/operativo ([#96](https://github.com/Capobuf/ThinMe/issues/96)). Identità UUID persistente; una reinstallazione è riconosciuta dall'hardware DMI solo come proposta, con Riassocia e Rimuovi espliciti dell'admin ([#97](https://github.com/Capobuf/ThinMe/issues/97)); la sincronizzazione non ripete la pulizia. Dettagli SPEC §§01–04.
- NestJS + Better Auth (email), Prisma/PostgreSQL, MQTT/Mosquitto, REST/SSE, React/Vite/Refine + shadcn/ui. Server risolve profili e override, agent applica e verifica. RDP operativo diretto al server Windows via Remmina/FreeRDP; non cambiare stack per un limite non ancora valutato.
- Assistenza web: GNOME Remote Desktop Desktop Sharing RDP + Guacamole/guacd, un solo backend. Policy disabilitata/controllo/sola visione, senza modalità consenso (decisione registrata in [PR #72](https://github.com/Capobuf/ThinMe/pull/72)). Credenziali GRD nel keyring locale, non cifrato in autologin, con permessi restrittivi; compromesso accettato per evitare interferenze con Remmina. Non generalizzare questa scelta ad altri segreti.
- LAN fidata, HTTP/WS IP:porta ammessi con avviso, HTTPS/WSS opzionale. Autenticazione, ruoli, isolamento MQTT, protezione segreti, conferme distruttive e audit essenziali restano obbligatori; niente hardening enterprise speculativo. Nessuna esposizione HTTP non protetta a Internet.

## Stato di riferimento (06/12/2026)

P0 integrata su develop, commit `72dcac7`: [PR #77](https://github.com/Capobuf/ThinMe/pull/77), [CI verde](https://github.com/Capobuf/ThinMe/actions/runs/47637338828). Adozione, configurazione, profili, GNOME/RDP, operazioni singole e viewer remoto presenti. Spegnimento/riaccensione verificati su VM tramite vCenter, [#63](https://github.com/Capobuf/ThinMe/issues/63). Non è una validazione utente né una release di produzione. Aggiornare questo riferimento quando cambia in modo utile, non a ogni commit.

## Problemi, limiti e decisioni da rivalutare

| Punto | Stato e azione |
|---|---|
| Installer e versione DEB | [#90](https://github.com/Capobuf/ThinMe/issues/90): versione unica in `agent/VERSION`, dipendenze del DEB risolte da APT; la reinstallazione con lo stesso manager conserva identità e configurazione. Installazione reale PASS sul VM lab ripristinato a Ubuntu Desktop 26.04 pulito ([esito](https://github.com/Capobuf/ThinMe/issues/90#issuecomment-7458145646)): Remmina da APT, richiesta in console, reinstallazione senza nuovo dispositivo, adozione con Remmina avviato. Validazione personale in #76. Firma, aggiornamenti e packaging definitivo restano in #53. |
| Dispositivi duplicati e riassociazione | [#97](https://github.com/Capobuf/ThinMe/issues/97): riconoscimento, Riassocia e Rimuovi sullo stack dev. I tre record della VM di laboratorio (uno revocato, uno adottato offline, quello attuale) non sono stati toccati: il maintainer decide se rimuoverli. Prova reale di reinstallazione sulla VM e validazione del maintainer da fare. [#101](https://github.com/Capobuf/ThinMe/issues/101): operazioni per stato uniche per API e console (SPEC §02), Rinomina, Rimuovi anche online, nuova registrazione esplicita con `--nuova-registrazione` (agent 0.10.0); installer provato in container Ubuntu 26.04, non sulla VM per non rimuovere il dispositivo del maintainer. |
| Interfaccia premium | #80 ([PR #87](https://github.com/Capobuf/ThinMe/pull/87)) e #81 ([PR #88](https://github.com/Capobuf/ThinMe/pull/88)) su develop: validazione visiva del maintainer sullo stack dev da fare. #82 e #83 partono dopo la valutazione. |
| Interfaccia web | [#67](https://github.com/Capobuf/ThinMe/issues/67): bozza persa con Indietro, colonna Attività ridondante, retry su 404; correggere se ancora presenti. |
| Log essenziali | [#41](https://github.com/Capobuf/ThinMe/issues/41): scheda Log (ultimo snapshot redatto, admin/tecnico) con Segui in tempo reale mentre la scheda è aperta. Validazione del maintainer sullo stack dev da fare; storico/live in #42, debug in #43. |
| UI locale dell'agent | Assente nel codice di riferimento; [#40](https://github.com/Capobuf/ThinMe/issues/40). Una piccola vista in sola lettura è una proposta, toolkit e scope ancora da concordare; non implementare una console locale completa. |
| Assistenza: transizione autologin → password | [#78](https://github.com/Capobuf/ThinMe/issues/78): il demone keyring può riscrivere il file in chiaro nella sessione precedente; prova NOT RUN. Credenziale GRD residua dopo logout/reboot, «Riprova chiusura» durante comando in corso, perdita capability e possibile interruzione Remmina non riprodotta: stessa issue. Non ripetere review #37; rivalutare in base all'uso. |
| Assistenza: compromessi da confermare | #78: password casuale di sessione nel DB/MQTT, GRD ascolta su tutte le interfacce sulla 3389 durante la sessione, viewer usa il primo IPv4. Limiti osservati, non nuove decisioni approvate; mantenere le protezioni esistenti, correggere subito revoche non effettive. |
| Assistenza: collaudo residuo | PR #77: reboot a viewer attivo, lock/prelogin, idle oltre 5 min, multimonitor, indicatore, HTTPS/WSS e hardware non riprovati o NOT RUN nella review. Riutilizzare le prove precedenti; non sono un gate automatico. |
| Operazioni remote senza esito | [#75](https://github.com/Capobuf/ThinMe/issues/75): da rivalutare; spegnimento normale PASS #63, esito non confermabile su hardware reale NOT RUN. Non ripetere comandi distruttivi o inventare successo. |
| Cambio password RDS | [#74](https://github.com/Capobuf/ThinMe/issues/74): da rivalutare dopo prove personali; un limite Remmina può essere accettato. |
| USB/redirezione RDP | [#31](https://github.com/Capobuf/ThinMe/issues/31), [#32](https://github.com/Capobuf/ThinMe/issues/32): evidenze di laboratorio parziali, hardware reale da provare quando utile. Nessun cambio stack imposto. |
| Validazione personale | [#76](https://github.com/Capobuf/ThinMe/issues/76): solo su richiesta. Il maintainer prova installazione e prodotto; l'agent consegna istruzioni essenziali e corregge problemi concreti. |

## Backlog non bloccante

Seguire #65 e le singole issue: Chrome/app/meeting (#23–#28), dati/USB (#29–#33), diagnostica/log avanzati (#40, #42–#44), WoL/massive/aggiornamenti (#46, #64, #47–#51), packaging/backup/release (#52–#59). Review approfondite e consolidamento documentale sono attività da richiedere/pianificare, non passaggi obbligatori al termine di ogni slice. Non duplicare issue già presenti; registrare qui solo decisioni e problemi trasversali o necessari alla continuità del lavoro.

Non pubblicare credenziali, indirizzi di lab, dati personali o evidenze non redatte.
