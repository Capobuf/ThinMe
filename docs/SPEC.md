# ThinMe — Specifica consolidata

Specifica di riferimento per lo sviluppo di ThinMe, consolidata dalle sezioni 00–13 della specifica di progetto (Jira DEV-24) e dal report del laboratorio §13.0 su VM Ubuntu 26.04. Le decisioni più recenti prevalgono su quelle precedenti e sulla visione iniziale; questo file riporta solo lo stato valido. Le regole operative per chi sviluppa sono in [AGENTS.md](../AGENTS.md), quelle della console in [UI.md](UI.md).

Ogni sezione distingue:

- **Decisioni**: approvate o consolidate; vincolanti.
- **Baseline proposta**: indirizzo di lavoro da validare; non trasformarla in requisito senza conferma.
- **Punti aperti / gate**: PoC o scelte non ancora fatte; non presupporne l'esito.
- **Evidenza laboratorio 13.0**: esito di prove pratiche (PASS / PARTIAL / FAIL / NOT RUN) con l'ID della prova o del gap (`G-xx`).

Quando una decisione cambia, aggiornare la sezione interessata nella stessa PR che introduce il cambiamento.

## Indice

- [01 — Modalità operative, sessione locale e identità](#01--modalità-operative-sessione-locale-e-identità)
- [02 — Sistema operativo, distribuzione e onboarding](#02--sistema-operativo-distribuzione-e-onboarding)
- [03 — Azienda, gruppi, profili, override e sincronizzazione](#03--azienda-gruppi-profili-override-e-sincronizzazione)
- [04 — Connessioni RDP: client e requisiti di compatibilità](#04--connessioni-rdp-client-e-requisiti-di-compatibilità)
- [05 — Desktop GNOME, applicazioni locali, browser e periferiche](#05--desktop-gnome-applicazioni-locali-browser-e-periferiche)
- [06 — Persistenza dei dati, pulizia e storage USB](#06--persistenza-dei-dati-pulizia-e-storage-usb)
- [07 — Agent, comunicazione real-time, assistenza integrata e diagnostica](#07--agent-comunicazione-real-time-assistenza-integrata-e-diagnostica)
- [08 — Aggiornamenti, stabilità e ripristino](#08--aggiornamenti-stabilità-e-ripristino)
- [09 — Architettura server, stack e distribuzione](#09--architettura-server-stack-e-distribuzione)
- [10 — Utenti, ruoli e autorizzazioni della console](#10--utenti-ruoli-e-autorizzazioni-della-console)
- 11 — UI/UX: vedi [UI.md](UI.md)
- [12 — Modello dati, API e comunicazione agent-server](#12--modello-dati-api-e-comunicazione-agent-server)
- [13 — PoC, roadmap e piano di implementazione](#13--poc-roadmap-e-piano-di-implementazione)

---

## 01 — Modalità operative, sessione locale e identità

Linea guida: poche funzioni e varianti nell'MVP, perché ognuna va mantenuta sulle future LTS. Componenti nativi; funzioni nuove solo per esigenze concrete.

### Decisioni (03/12/2026)

- **Modello unico RDP**: dopo il login locale parte una connessione RDP fullscreen. Il flag di profilo **uscita consentita/vietata** permette o impedisce di uscire dal fullscreen, minimizzare e usare il desktop locale. Con uscita consentita si torna alla stessa sessione senza disconnetterla. Niente modalità separate (kiosk, ibrida, desktop gestito).
- GNOME standard con funzioni limitate; nessun launcher o desktop proprietario.
- Accesso locale: autologin di default, login con credenziali come alternativa.
- **Account operativo**: uno per dispositivo, standard, senza `sudo`. Nome comune configurabile nel profilo (default `utente`); a livello OS ogni dispositivo ha comunque il suo account.
- Login con credenziali: password comune dal profilo, oppure password iniziale con cambio obbligatorio al primo accesso. La password cambiata resta locale: non viene raccolta, mostrata o ripristinata al check-in.
- **Admin locale** distinto: nome e password dalla configurazione effettiva (§03), comuni ai client con la stessa configurazione. Niente LAPS né password per dispositivo. Selezionabile dalla schermata di login anche con autologin.
- **Credenziali RDP**: le inserisce l'utente. Il profilo può abilitare "Ricorda password", solo locale e protetta, da collaudare con autologin (§04). Niente vault centrale; la password RDP non passa dal server ThinMe. Riconnessione nativa obbligatoria. Prompt chiaro con la UI nativa del client; accettato che non sia centrato (G-21).
- **Permessi locali**: consentito / con admin / vietato, solo dove c'è un meccanismo nativo affidabile. Le preferenze senza polkit sono libere oppure bloccate. Nessun wrapper di autenticazione generico.
- **Regole decise in laboratorio**:
  - solo pacchetti della distribuzione e opzioni native: niente sorgenti modificati, ricompilazioni o componenti custom; un limite non configurabile si accetta e si documenta;
  - nessun dialogo tecnico mostrato all'utente: decide la configurazione del server, applicata dall'agent (G-15).

### Baseline proposta

- L'agent crea e gestisce entrambi gli account. GDM per autologin e login; PAM/shadow (`chage -d 0`) per il cambio obbligatorio, con flusso grafico da collaudare. Il cambio esiste solo nella modalità con password.
- Segreti applicati al provisioning o quando cambia la revisione della credenziale; reset solo esplicito e tracciato, mai al check-in. Password centrali cifrate con accesso autorizzato, applicate come hash dove possibile; log redatti. Su HTTP il traffico non è cifrato (§07).
- La password admin condivisa è accettata per semplicità, ma espone tutto il profilo: deve essere robusta e ruotata esplicitamente, con stato per dispositivo. Mai credenziali nei ticket.
- In autologin il logout porta a GDM senza loop; da lì si sceglie l'admin. Serve un percorso di manutenzione anche con RDP bloccato e senza rete. L'admin non ha autostart RDP.
- Adozione (§02): account ThinMe puliti anche se il nome coincide. Verificare admin finale e integrità del sistema prima di rimuovere l'ultimo admin precedente; nessun vecchio account come recovery.
- Restrizioni solo sull'account operativo, mai dconf globale sul desktop tecnico.
- **Permessi di base** (matrice definitiva in §05):
  - **liberi**: audio, mouse, tastiera/layout, schermi, con preferenze conservate. Per audio e display niente prompt admin o blocco granulare promessi senza PoC;
  - **rete NetworkManager**: le operazioni protette (Wi-Fi, connessioni, IP/DNS) possono essere consentite, negate o con admin. Default: Ethernet/DHCP gestito, IP/DNS e profili solo con admin, Wi-Fi da decidere. Verificare scelta, creazione e modifica separatamente;
  - **stampanti**: uso libero; aggiunta/modifica con admin via CUPS/polkit, da verificare;
  - **alimentazione**: spegnimento e riavvio sì, sospensione no (logind/polkit). Lo spegnimento fisico forzato resta sempre possibile;
  - **sistema**: installazioni (anche user-local/Snap), account e servizi solo admin; terminale e modifiche all'agent vietati; GUI diagnostica consultabile, modifiche con admin;
  - **GNOME**: dconf/GSettings con lock dove supportato. Nascondere un'icona non è una sandbox; le policy save/print valgono solo per le app che le rispettano. Persistenza/USB in §06, browser in §05. Nessun pannello impostazioni alternativo.

**Fuori dall'MVP**: desktop dedicato, più account nominativi, AD/SSSD, password admin per dispositivo. Da rivalutare solo per necessità effettive.

### Evidenza laboratorio 13.0

VM di laboratorio: Ubuntu 26.04.1 LTS, GNOME 50.1 su Wayland (gdm3 50.1, poi 50.3 dopo gli aggiornamenti di sicurezza), Remmina 1.4.43 / FreeRDP 3.33.1 da APT. Remmina è solo candidato: la scelta del client spetta a §04. Le prove residue del 04/12/2026 (DEV-27) sono indicate come E1–E8.

**B1 — Account operativo, admin, autologin GDM: PASS**

- Meccanismo: `adduser --disabled-password` (admin aggiunto a `sudo`), verifica con `id`, `passwd -S`, `sudo -l -U`; autologin con `AutomaticLoginEnable=true` e `AutomaticLogin=<account>` in `[daemon]` di `/etc/gdm3/custom.conf`, scritti in modo idempotente.
- PASS: privilegi separati; autologin dopo reboot anche con password bloccata; logout al greeter senza loop (B1.b); admin selezionabile con autologin attivo (B1.d).
- B1.e (E7, PASS):
  - con uscita vietata l'autologin riapre il kiosk a ogni boot; per raggiungere GDM è stato usato il login a tempo (`TimedLoginEnable=true`, `TimedLogin=<operativo>`, `TimedLoginDelay=90`);
  - con la rete scollegata l'admin entra da GDM, `sudo -v` e `sudo -l` funzionano e `passwd` cambia la password (il controllo del dizionario rifiuta quelle deboli).
- Cambio obbligatorio dell'operativo (E7, PASS): password iniziale + `chage -d 0` con autologin disattivato. Al login GDM/PAM segnala la password scaduta e chiede la nuova; poi parte la sessione con il kiosk.
- Effetto del login con password: GNOME crea `~/.local/share/keyrings/login.keyring` cifrato con la password scelta. Tornando all'autologin l'agent blocca la password e sostituisce il keyring di login, che altrimenti resterebbe bloccato, con uno non cifrato (§07.4); tornando al login con password lo rimuove.
- B1.a (PASS): con i default Ubuntu l'operativo senza password resterebbe bloccato fuori dal lock screen. Le chiavi del blocco ora stanno nel system-db con lock (E1, G-04, §05).
- B1.c, PASS: senza intervento, `gnome-initial-setup` parte al primo login. Prima del primo login l'agent crea per ogni account `~/.config/gnome-initial-setup-done` e `~/.config/gnome-initial-setup/upgrade-<release>-done`. Il secondo nome cambia con la release; il caso dell'account nuovo non è provato (G-01).
- G-02: GDM nasconde gli account con password bloccata. La password admin va applicata prima di dare per valido il percorso di manutenzione. Resta da decidere se l'operativo debba comparire.
- G-03: dopo il logout, l'operativo senza password non rientra da GDM senza reboot. Il comportamento è da definire.
- G-06/G-18: con l'autologin il keyring GNOME resta bloccato. Remmina cifra la password nel profilo `.remmina` con una chiave nella stessa home, quindi la protegge solo con i permessi dei file. `disablepasswordstoring=1` impedisce il salvataggio (C5 PASS); dettagli in §04.

**D1 — Flag uscita consentita/vietata: PASS**

- **Uscita consentita** (D1.a/b): `remmina --disable-toolbar --no-tray-icon -c <profilo>`, senza `keyboard_grab`. Si esce con Ctrl destro+F9 o +f e si torna con Alt+Tab o dal dock; il processo e la connessione TCP restano gli stessi. Nessuna toolbar.
- G-30: con l'uscita consentita Super e Ctrl+Alt+T restano a GNOME, e Ctrl+Alt+T apre un terminale locale. Il terminale va vietato con qualunque valore del flag (§05).
- **Uscita vietata** (D1.d–h) richiede tutte e quattro le misure:
  1. `--enable-extra-hardening`, che disattiva le host-key di Remmina;
  2. `keyboard_grab=1` nel profilo, così le scorciatoie GNOME arrivano al server;
  3. permesso `shortcuts-inhibitor` = `GRANTED` per `org.remmina.Remmina.desktop`, impostato dall'agent con `PermissionStore.SetPermission` (D-Bus di sessione). Senza, compare un dialogo GNOME (G-28). Il permesso sopravvive al reboot (D1.h); sta nella home dell'utente, quindi l'agent lo verifica e lo reimposta;
  4. in `org.gnome.mutter.wayland.keybindings`, `restore-shortcuts=[]` e `switch-to-session-1..12=[]`. Senza, Super+Esc e Ctrl+Alt+F1–F12 fanno uscire (G-29).
- Neanche il mouse fa uscire (riferito dall'utente). G-29 risolto: le chiavi stanno nel system-db con lock e, con RDS connesso, Super+Esc e Ctrl+Alt+F3 non fanno uscire (E1, E8). La manutenzione passa da GDM (logout o reboot), non dalla tty.
- G-32 (E1): finché Remmina non è connesso (prompt, errore) il grab non è attivo e Super, panoramica, Alt+Tab e ricerca funzionano. Con uscita vietata il system-db svuota anche le scorciatoie di shell e window manager (§05.6).
- Alt+F4 (E8): va a Windows, nessuna uscita verso GNOME; nel caso osservato il server ha però chiuso la sessione con logoff (G-41).
- Start di Windows → utente → "Disconnetti" (E8): in Windows in italiano la voce equivale a *Esci* (logoff); Remmina torna al prompt. NOT RUN: la disconnessione vera dal pulsante di spegnimento.
- D1.c PASS: dopo una disconnessione senza logoff (host-key o reboot) la sessione RDS viene ripresa. C2 PASS: dopo il reboot l'RDP parte in autologin e chiede le credenziali. Il rilancio è in §04 (`Restart=always`, `RestartSec=0`, `disable_tray_icon=true`, G-22).

### Punti aperti / gate

- Logout, cambio utente e manutenzione con uscita vietata; lock screen; logout remoto (§04); G-02, G-03.
- Matrice permessi e default (§05), dopo l'inventario delle azioni native e i test GNOME/Wayland.
- Reset della password iniziale; transizione distruttiva degli account (§02).
- Prompt e uscita senza componenti superflui: §04 esclude un editor di hotkey e usa le combinazioni standard del client.
- **Chiuso (05/12/2026, #6)** — percorso admin con uscita vietata: **solo dalla console**. L'autologin resta immediato, senza login a tempo, e non c'è un percorso admin offline. Per la manutenzione si riattiva l'accesso al desktop (oppure si disattiva l'accesso automatico) dalla console; vale dal prossimo accesso dell'operativo.

### Criteri di accettazione

| Criterio | Esito laboratorio |
|---|---|
| Boot con autologin e prompt RDP | PASS (B1, C2) |
| Cambio password una sola volta, non annullato dalla sync | cambio obbligatorio PASS (E7); sync NOT RUN (serve l'agent) |
| Admin scelto da GDM, accesso anche offline | PASS (B1.d, E7) |
| Nessun `sudo` per l'utente | PASS |
| Uscita vietata non eludibile; uscita consentita con ritorno alla stessa sessione | PASS (D1, E1, E8), con G-32 e G-41 |
| Restrizioni che non limitano l'admin | PASS (E1: l'admin non usa il profilo dconf e mantiene il terminale) |

---

## 02 — Sistema operativo, distribuzione e onboarding

Obiettivo: il PC diventa un dispositivo esclusivamente ThinMe. L'adozione cancella account e dati personali preesistenti: ThinMe non è un RMM per desktop da preservare.

### Decisioni (03/12/2026)

- **OS**: Ubuntu Desktop LTS scaricato dal sito ufficiale e installato a mano. Niente ISO ospitata, in cache o modificata, niente autoinstall né PXE. Versione candidata 26.04 LTS, da confermare col PoC.
- **Bootstrap**: un solo comando da terminale, al più con `sudo` locale, senza SSH. Installa l'agent, imposta l'endpoint, abilita il servizio e registra la richiesta di adozione. È idempotente e verifica pacchetto firmato, connessione HTTP/HTTPS al manager (§07) e prerequisiti; l'esito è chiaro.
- Dopo il bootstrap non servono interventi locali. L'installatore serve solo per `sudo`; la console non ne conosce né raccoglie le credenziali.
- **Adozione in stile UniFi**: richiesta → destinazione nella gerarchia (§03) → profilo effettivo → conferma distruttiva → provisioning → stato operativo. La sola registrazione non autorizza modifiche distruttive.
- **Cosa elimina l'adozione**: tutti gli account umani non previsti dalla configurazione finale, installatore compreso, con home, dati e configurazioni. Un nome coincidente genera comunque un account pulito, con credenziali e privilegi del profilo e senza dati precedenti. Nessuna conservazione, migrazione, backup o ripristino. Restano solo operativo, admin (§01) e gli account tecnici e di sistema.
- **Avviso prima della conferma**: uso esclusivo ThinMe; account e dati precedenti eliminati e non recuperabili tramite ThinMe. Non è una formattazione né un secure erase del disco.
- Le credenziali RDP non passano mai dal server (§04); quelle degli account Ubuntu derivano dalla configurazione effettiva (§03).

### Flusso operativo

1. Installare Ubuntu con un account admin temporaneo e la rete attiva.
2. Copiare dalla console il comando, che contiene l'endpoint HTTP/HTTPS (IP:porta o DNS) e un'autorizzazione di enrollment temporanea. Eseguendolo si scarica e verifica il pacchetto, si installa il servizio systemd, si genera l'identità e si registra la richiesta. Nessuna cancellazione in questa fase.
3. La richiesta compare come **In attesa di adozione** con hostname, IP/MAC (non usati come identità), modello e seriale se disponibili, versioni, ID e timestamp.
4. **Adotta**: si scelgono nome e destinazione, si vede l'anteprima del profilo effettivo, si conferma la cancellazione. Senza un profilo valido vale §03.
5. Il server autorizza l'identità e invia configurazione e segreti solo a quel dispositivo. L'agent esegue il preflight, crea i nuovi account e un accesso admin valido, chiude le vecchie sessioni, elimina account e dati precedenti, poi applica policy, applicazioni e RDP.
6. Verifica, eventuale riavvio remoto, esito e conformità in console; nessuna conferma locale.

### Baseline proposta — salvaguardie

- **Pulizia** delimitata a home umane, profili browser e file personali. Gestire collisioni di nome/UID e sessioni attive. Mai toccare mount, volumi esterni, filesystem di sistema o dati tecnici. Documentare i percorsi effettivi e segnalare i dati fuori perimetro senza dichiararli puliti.
- **Da preservare**: OS, rete/driver del management, agent e identità, root e account di servizio, integrità del sistema. Verificare admin finale e servizio prima di togliere l'ultimo accesso admin. Un accesso tecnico temporaneo usato durante il provisioning non è un vecchio account da conservare.
- **Pulizia una tantum**, esplicita e tracciata; non si ripete a sync o cambi di profilo/gruppo. Dopo un'interruzione si riprende dallo stato noto senza ripetere fasi distruttive. Nessun rollback dei dati.
- **Enrollment**: token a scadenza e identità revocabile; HTTP/WS su LAN fidata, HTTPS/WSS opzionale anche autofirmato autorizzato. Niente configurazione o segreti a richieste non autorizzate, niente segreti nei log. Reinstallazione distinta dal retry del bootstrap.
- **Stati indipendenti**:
  - adozione: In attesa / In corso / Adottato / Rifiutato o Revocato (nomi finali in §12);
  - connettività: Online / Offline;
  - conformità: In corso / Conforme / Errore / Riavvio richiesto.

  Gli errori di pulizia sono espliciti; mai un successo non verificato.

**Fuori dall'MVP**: ISO ospitate, in cache o personalizzate, PXE, provisioning SSH, discovery, conservazione o migrazione di utenti e dati, ripristino del desktop precedente. Per tornare non gestiti si reinstalla Ubuntu; revoca e re-enrollment non cancellano il disco.

### Implementazione (slice 02, #2 — 05/12/2026)

- **Aggiungi dispositivo** (solo admin) genera un token di enrollment valido **24 h**, riusabile da più installazioni finché non scade (nel DB solo lo SHA-256), e un comando unico:
  `wget -qO thinme-install.sh '<manager>/api/agent/install.sh' && echo '<sha256>  thinme-install.sh' | sha256sum -c --quiet && echo '<token>' | sudo sh thinme-install.sh '<manager>'`.
  - **Integrità senza PKI**: l'hash dello script arriva dalla console autenticata; lo script contiene a sua volta l'hash del `.deb` (scritto da `agent/package.sh`). Su HTTP la catena protegge da sostituzioni del download, non dall'intercettazione del token: vale l'avviso HTTP. Nessuna firma GPG: da rivalutare con gli aggiornamenti (§08).
  - Il token arriva allo script su stdin (`echo` è un builtin di bash): mai in URL o argv. Resta nella cronologia della shell dell'installatore, account che l'adozione elimina.
- **Script** (`agent/packaging/install.sh`): richiede root, Ubuntu `26.04`, amd64, systemd attivo e `gnome-shell`, altrimenti si ferma con un messaggio. Installa il `.deb` con APT (`apt-get update` e `install --reinstall`, senza upgrade generale né PPA), che risolve dai repository Ubuntu le dipendenze dichiarate nel pacchetto: Remmina con i plugin RDP e secret, assenti nell'installazione predefinita di Ubuntu Desktop, più i componenti già presenti che l'agent usa (GDM, GNOME, GNOME Remote Desktop, dconf, sudo…). Un errore di APT ferma lo script prima della registrazione; una versione più vecchia di quella installata è rifiutata. Il pacchetto contiene `/usr/bin/thinme-agent` e la unit `thinme-agent.service` (`Restart=on-failure` ogni 10 s); lo script scrive `/etc/thinme/agent.env` (`THINME_MANAGER`), registra e avvia il servizio. Nessuna modifica ad account, dati, autologin o profili.
- **Identità**: UUID generato dall'agent e salvato in `/var/lib/thinme/credentials.json` (0600) **prima** della richiesta. Rieseguire il comando (retry o reinstallazione con lo stesso manager) riusa l'UUID e non duplica il dispositivo; con le credenziali già salvate non registra di nuovo e conserva stato e configurazione. Con le credenziali di un altro manager lo script si ferma senza modificare nulla. Una reinstallazione da zero genera una nuova identità e una nuova richiesta. **Nuova registrazione** (#101) di un PC rifiutato, revocato o rimosso: lo stesso comando con `--nuova-registrazione` in fondo; l'agent (≥ 0.10) invia un nuovo UUID con `previousId` = l'identità attuale e il server accetta solo se quella è in uno stato finale (`rejected`, `revoked`, `removed`), altrimenti `409` e le credenziali restano invariate. Le nuove credenziali sostituiscono le vecchie solo dopo la risposta del server; il risultato è una richiesta `pending` come le altre, senza autorizzazione, wipe o riavvio automatici. Senza l'opzione, un PC già registrato conserva l'identità e lo script lo dice.
- **Stati** (`Device.enrollment`): `pending` (richiesta), `registered` (approvata, non convertita: "In attesa di adozione"), `rejected`, `revoked`. La conversione distruttiva arriva con l'adozione (#4).
- **Attesa senza polling**: alla richiesta il server crea sul broker un client con il ruolo `thinme-pending`, che può solo pubblicare il proprio `status`; la presenza della richiesta è quindi visibile in tempo reale. L'approvazione sostituisce il ruolo con `thinme-device`: Dynamic Security chiude la connessione e l'agent si ricollega da solo con il nuovo ruolo, che gli permette di ricevere i comandi (verificato il 05/12/2026). Rifiuto e revoca eliminano il client, che viene disconnesso e non può più collegarsi. Una richiesta pending non scade da sola: scade il token che la autorizza.

### Implementazione (slice 04, #4 — 05/12/2026)

- **Adotta** (solo admin; `POST /api/devices/:id/adopt` → `202` con `activityId`): nome e destinazione. Il server richiede un dispositivo registrato o con adozione non riuscita, online, con la funzione `adoption` annunciata dall'agent e un profilo effettivo con la password dell'amministratore (e dell'operativo senza autologin). Nome, gruppo, stato `adopting` e attività si salvano in una transazione, poi parte un solo comando `device.adopt`. La console mostra prima l'anteprima della configurazione effettiva, lo stato delle password e l'avviso distruttivo, e chiede una conferma esplicita. Rifiuto, mancata conferma o preflight fallito non toccano il dispositivo.
- **Funzione `adoption`**: l'agent la annuncia solo se gira come root con GDM (`/etc/gdm3/custom.conf`) e trova `useradd`, `usermod`, `userdel`, `groupmod`, `chpasswd`, `chage`, `loginctl`, `pkill`, `systemctl`, `sudo`. Il simulatore di sviluppo non la annuncia.
- **Fasi sul dispositivo**: la fase si salva prima di eseguirla, nello stato dell'agent (`/var/lib/thinme/credentials.state`, 0600, legato all'identità: dopo revoca e nuova registrazione riparte vuoto).
  1. *preflight*, in sola lettura (perimetro sotto).
  2. *accounts*: prima l'amministratore (gruppo `sudo`, password del profilo), poi l'operativo senza privilegi, i marcatori `gnome-initial-setup` (G-01) e l'autologin in `[daemon]` di `custom.conf`; tutto verificato sul sistema prima di rimuovere qualunque account precedente, compreso `sudo -l -U`: l'operativo non deve poter usare `sudo` né per gruppo né per una regola sudoers che ne riporta il nome. Un account con lo stesso nome non creato dall'agent viene rinominato `thinme-old-<uid>` (gruppo privato e home compresi, dati legati al nome eliminati) e rimosso nella pulizia: il nuovo account nasce vuoto.
  3. *cleanup*: per ogni account umano (UID tra `UID_MIN` e `UID_MAX` di `/etc/login.defs`) diverso dai due creati: chiusura delle sessioni (`loginctl terminate-user`, `pkill -KILL`), `userdel -r` (home e posta), poi i file legati al nome in `/var/lib/AccountsService/users` e `icons`, `/var/spool/cron/crontabs`, `/var/mail`, `/var/lib/systemd/linger`. Successo solo se account e home risultano spariti.
  4. *reboot*: `systemctl reboot` (GDM applica l'autologin all'avvio; le vecchie sessioni sono chiuse). Al boot successivo (nuovo `bootId`) l'agent verifica account, gruppi, password, GDM e assenza di altri account umani; solo allora si considera adottato e invia `succeeded`.
- **Perimetro della pulizia**: account umani, le loro home sotto `/home` (con profili dei browser e file personali) e i dati per nome elencati sopra. Il preflight si ferma senza modifiche se trova home fuori da `/home`, home che sono collegamenti simbolici o non appartengono al loro account (`userdel -r` seguirebbe il collegamento o lascerebbe la home), punti di mount dentro una home, nomi del profilo uguali ad account di sistema o a gruppi non privati, una `/home/<nome>` già presente senza il suo account o un `UID_MIN` inferiore a 1000. Restano fuori perimetro, e non sono dichiarati puliti, i file degli utenti fuori dalla home (es. `/var/tmp`) e tutti i mount e volumi esterni, mai toccati. Non è un secure erase.
- **Interruzione e retry**: un comando avviato e non concluso (crash dell'agent, spegnimento) si riporta al riavvio dell'agent come `failed` con codice `interrupted` e la fase raggiunta; non si riesegue mai da solo. Un nuovo Adotta riparte dal preflight: riusa gli account già creati dall'agent e non ritrova quelli già rimossi, quindi nessuna fase distruttiva si ripete.
- **Password**: il server calcola l'hash SHA-512 crypt (`unixcrypt`, 50 000 round) quando il profilo viene salvato. DB e comandi contengono solo hash; la password in chiaro non compare in log, audit, SSE o risposte. L'agent applica gli hash con `chpasswd -e` da stdin, all'adozione e quando l'hash del profilo cambia (reset esplicito, che l'anteprima segnala per dispositivo); una sincronizzazione non sovrascrive una password cambiata sul dispositivo. Con l'autologin la password dell'operativo resta bloccata, un cambio ancora richiesto si annulla (altrimenti `pam_unix` rifiuta l'autologin come password scaduta) e il keyring di login diventa non cifrato (§07.4). Senza autologin vale la password del profilo, o quella che l'utente si è scelto; finché è ancora quella del profilo, il cambio al primo accesso segue l'impostazione (`chage -d 0` o la data odierna), mentre una password scelta dall'utente non si tocca. L'amministratore entra da GDM con la password del profilo. Nel profilo la password dell'operativo si imposta anche con l'autologin attivo, perché un gruppo o un dispositivo può disattivarlo.
- **Comandi ed esiti**: `protocol/v1/command.schema.json` (`device.adopt`, `config.apply`, con `commandId`, `revision`, `expiresAt`, configurazione effettiva e hash) e `result.schema.json` (`accepted`, `running` con fase, `succeeded`, `failed` con codice, `expired`; `pendingReboot`). `Activity` e `ActivityTarget` (ID del target = `commandId`) si salvano prima del publish; QoS 1, mai retained, message expiry pari al TTL residuo (60 s). Un target non accettato entro la scadenza più 30 s diventa `expired` e il server riallinea il dispositivo (il comando può essersi perso prima che il broker notasse la disconnessione); un `expired` dichiarato dall'agent, invece, non provoca un nuovo invio immediato. Dopo `accepted` non c'è timeout. Qualunque risposta diversa da `expired` aggiorna la revisione ricevuta. Gli stati non regrediscono con duplicati o risposte tardive. L'agent esegue un comando alla volta, controlla la scadenza prima di iniziare, salva l'esito finale prima di inviarlo e lo reinvia alla riconnessione; un `commandId` già concluso riceve lo stesso esito senza essere rieseguito.
- **Riallineamento**: dopo una modifica della configurazione, un hello live, la riconnessione del server al broker e la fine di un comando, il server invia `config.apply` ai dispositivi adottati e online che riportano un'altra revisione e non hanno comandi incompatibili in corso (§12.6, corsie). Una revisione fallita non si reinvia da sola: **Sincronizza** (admin e tecnico, `POST /api/devices/:id/sync`) la riapplica. L'agent rifiuta revisioni inferiori a quella applicata (`stale_revision`) e cambi di nome degli account, che il server già blocca sui dispositivi in adozione o adottati.
- **Stati**: lifecycle `adopting`, `adopted`, `failed` (Adozione in corso, Adottato, Adozione non riuscita), separato da presenza e configurazione (`desiredRevision`, `receivedRevision`, `appliedRevision`, `configError`, `pendingReboot`). La console mostra la configurazione come Applicata, In corso, In attesa di connessione, Riavvio richiesto, Errore o Senza profilo; esiti e fasi per dispositivo nel dettaglio e in Attività.
- **Limiti**: nessun timeout dopo `accepted` (un target `running` resta aperto se l'agent non torna); nomi degli account fissati all'adozione; password solo a livello di profilo, senza reset per singolo dispositivo; dopo revoca e nuova registrazione, una nuova adozione ricrea anche gli account ThinMe; orologi di server e dispositivo devono essere sincronizzati (scadenza dei comandi).

### Adozione e preparazione separate (#96 — 06/12/2026)

Decisione del maintainer: **Adotta** prende in carico il dispositivo, **Configura postazione** esegue la conversione distruttiva. Supera il flusso "richiesta → destinazione → profilo → conferma distruttiva" delle Decisioni e del punto 4 del Flusso operativo per la sola presa in carico; il resto della slice 04 resta valido.

- **Adotta** (solo admin) è l'approvazione della slice 02 (`PATCH /api/devices/:id` con `enrollment: registered`, nessun contratto nuovo): ruolo `thinme-device` sul broker, nessun comando, nessun profilo richiesto, dispositivo anche offline. Resta nella radice, dove la richiesta lo ha già messo, con l'hostname come nome. La configurazione effettiva calcolata dal server è solo desiderata: `config.apply`, comandi e funzioni dell'agent restano riservati ai dispositivi convertiti (`adopted`), come prima. Un secondo Adotta sullo stesso dispositivo riceve `409` senza effetti.
- **Stati** senza migrazione: `pending` = In attesa di adozione; `registered`, `adopting`, `adopted`, `failed` = Adottato; la preparazione è nello stato della configurazione: Da configurare (`registered` con profilo effettivo) o Senza profilo, Configurazione postazione in corso (`adopting`), Configurazione postazione non riuscita (`failed`), poi gli stati della configurazione già esistenti. I registrati storici risultano adottati e da configurare, senza modifiche sul dispositivo.
- **Configura postazione** (solo admin, `POST /api/devices/:id/adopt`) è la conversione distruttiva descritta sopra, invariata: profilo effettivo valido con le password, online, funzione `adoption`, anteprima, conferma esplicita, preflight, verifica dopo il riavvio, retry senza ripetere fasi distruttive. Non parte mai da Adotta, da uno spostamento o da un cambio di profilo.
- **Spostamento**: menu di riga Sposta in… e trascinamento del dispositivo su un gruppo dell'albero usano la stessa `PATCH /api/devices/:id/configuration` con anteprima e conferma dell'impatto (solo admin). Non cancella nulla e non converte; un dispositivo già convertito conserva identità, revisioni e ultima configurazione valida anche in un gruppo senza profilo.

### Operazioni per stato (#101 — 06/12/2026)

Regole uniche per API, menu di lista e dettaglio, trascinamento e azioni massive (`EDITABLE` e `REMOVABLE` in `server/src/devices/devices.types.ts`, condivisi con la console); il server ricontrolla sempre. Solo admin; tecnico e sola lettura invariati.

| Stato | Operazioni ordinarie |
|---|---|
| `pending` | Adotta, Rifiuta, Riassocia a un dispositivo offline idoneo |
| `registered`, `adopted`, `failed` | Rinomina, Sposta, override, Rimuovi (anche online), destinazione di Riassocia solo offline; Configura postazione su `registered`/`failed` con i suoi prerequisiti; comandi e assistenza solo su `adopted` come prima |
| `adopting` | Consultazione e avanzamento; nessuna rinomina, spostamento, override, rimozione o riassociazione. Resta la revoca d'emergenza via API (`enrollment: revoked`); l'adozione scaduta passa a `failed` |
| `revoked` | Consultazione e Rimuovi |
| `rejected`, `removed` | Solo consultazione dal link, fuori da lista e conteggi |

- **Rinomina**: `PATCH /api/devices/:id/name { name }`, 1–100 caratteri dopo il trim, non univoco; cambia solo il nome mostrato (hostname, UUID, credenziali, gruppo, override e revisioni invariati), nessun comando. Audit `device.rename`, nessun audit se invariato. L'hello non tocca il nome.
- **Sposta e override** (`devices/:id/configuration`, `groups/:id/devices`) aggiornano solo dispositivi `EDITABLE`; lo spostamento di una selezione è tutto o niente (`409` se uno non è più idoneo). Le modifiche indirette di gruppo o profilo durante `adopting` restano possibili: l'adozione applica la revisione con cui è partita e il riallineamento invia la successiva; i nomi degli account sono già bloccati (§03).
- **Concorrenza**: approva, rifiuta, revoca, rimuovi e riassocia bloccano le righe dei dispositivi coinvolti (`SELECT … FOR UPDATE`) e controllano lo stato, la presenza e fanno le modifiche al broker sotto quel lock; adozione, spostamenti e aggiornamenti di presenza degli stessi dispositivi aspettano. Due decisioni contemporanee: una vince, l'altra riceve `409` senza toccare il broker.
- **Eliminare un gruppo** sposta nella radice i suoi dispositivi rifiutati, revocati o rimossi (non spostabili); quelli attivi vanno spostati prima.

### Riconoscimento, riassociazione e rimozione (#97 — 06/12/2026)

Causa dei duplicati nel dev: tre record della stessa VM di laboratorio (stesso seriale DMI e MAC) con tre UUID di installazione: uno revocato nella prova della slice 02, uno adottato e rimasto offline dopo il ripristino dello snapshot "Installazione Pulita" (credenziali perse, quindi nuova identità), il terzo è l'installazione attuale. La lista mostrava i revocati e non riconosceva la reinstallazione.

- **Identità**: resta l'UUID di installazione con la sua credenziale broker individuale. Accanto, l'agent (≥ 0.9) invia in enrollment e in ogni hello `hardware` = `{ uuid, vendor, serial }` dal DMI (`product_uuid`, `sys_vendor`, `product_serial`), scartando valori mancanti, segnaposto, UUID tutti 0/F e il riempitivo `03000200-0400-0500-0006-000700080009`. Hostname, IP, MAC e machine-id non contano. Salvato in `Device.hardware` (JSON, nessun vincolo di unicità); la migrazione lo ricava da produttore e seriale dell'inventario già ricevuto, l'UUID arriva con il primo hello di un agent aggiornato. Non autentica nulla: propone soltanto.
- **Stessa macchina**: almeno un identificativo uguale (UUID, oppure produttore+seriale) e nessuno diverso. La richiesta `pending` entra nella riga del dispositivo gestito solo se la corrispondenza è univoca in entrambi i sensi e quel dispositivo è offline; calcolato a ogni `GET /devices` (campo `replacement`, la richiesta non ha una riga propria). Cloni, più candidati, vecchio online o sconosciuto, dati assenti: la richiesta resta separata, con Riassocia a un dispositivo… (scelta esplicita tra gli offline) oppure Adotta.
- **Riassocia** (solo admin): `PATCH /devices/:id { enrollment: registered, replaces: <vecchio> }`. Il server ricontrolla richiesta `pending`, vecchio gestito e offline; elimina prima il client broker del vecchio, poi dà il ruolo `thinme-device` al nuovo, infine nel DB (condizionato) il vecchio diventa `removed` e il nuovo `registered` con nome, gruppo e override del vecchio e `replacesId`. Errore del DB: il nuovo torna al ruolo pending, il DB resta com'era e la richiesta si può ripetere; mai due installazioni autorizzate. La configurazione si ricalcola sul server; la nuova installazione è "Da configurare" (#96), nessun comando né preparazione automatica. Storico, attività e sessioni restano sul vecchio record, raggiungibile dal dettaglio del nuovo (Sostituisce). Comandi non consegnati al vecchio scadono come di consueto. Audit `device.removed` + `device.reassociated`. Scelta minima rispetto a mantenere lo stesso ID logico, che richiederebbe di separare identità MQTT e `Device.id`.
- **Rimuovi** (solo admin, `enrollment: removed`): da `registered`, `adopted`, `failed` o `revoked`, online od offline; non durante `adopting` (#101). È la revoca (client broker eliminato, viewer chiusi) più l'uscita dalla lista; il record resta (`GET /devices/:id`, storico). Nulla viene eseguito sul PC: nessuno spegnimento, ripristino o disinstallazione, sessione e ultima configurazione restano. Le richieste in attesa si rifiutano. Per tornare in gestione: comando di installazione con `--nuova-registrazione` (§02). Nessuna scadenza automatica degli offline.

### Collaudo slice 04 (VM di laboratorio, 05/12/2026)

Ubuntu 26.04.1 installata con l'account dell'installatore (in `sudo`, usato anche per SSH) più un operativo in autologin e un `thinme-admin` creati a mano; agent come servizio. Profilo di prova: operativo `cassa`, admin `thinme-admin` (nome coincidente). Prove dalla console reale, esito controllato anche sul sistema.

- **Profilo mancante: PASS.** Destinazione senza profilo: Adotta disattivato con il motivo; la stessa richiesta via API riceve `409`. Nessuna attività, VM invariata (hash di `passwd`, `group`, `shadow`, `custom.conf`).
- **Rifiuto: PASS.** Senza la conferma Adotta resta disattivo; Annulla non crea attività né tocca la VM.
- **Preflight fallito: PASS.** Un `tmpfs` montato dentro la home dell'operativo esistente: `failed` in *controlli preliminari* ("fuori perimetro, nessuna modifica"), account e GDM invariati.
- **Interruzione e retry: PASS.** Agent ucciso (`SIGKILL`) appena entrato nella fase *account*, e una seconda volta tra la rinomina del gruppo `thinme-admin` e quella dell'account. Al riavvio l'agent riporta `failed`/`interrupted` con la fase, una sola volta e senza rieseguire. Il retry da Adotta riparte da quello stato a metà e conclude.
- **Adozione, nomi coincidenti, reboot: PASS.** Dopo il retry: rimossi l'installatore, il vecchio operativo e il vecchio `thinme-admin` (rinominato `thinme-old-<uid>`), con home e dati per nome; restano solo `thinme-admin` (UID nuovo, `sudo`, password del profilo) e `cassa` (nessun `sudo`, password bloccata). Riavvio, nuovo boot ID, esito `succeeded` dopo la verifica; console su Adottato e Applicata in circa 30 s. Autologin di `cassa` su seat0, nessun `gnome-initial-setup` né keyring di login.
- **Password e cambio obbligatorio: PASS.** Autologin disattivato e cambio richiesto con una personalizzazione del dispositivo: Riavvio richiesto, poi greeter GDM dopo il reboot e Applicata. Accesso di `cassa` con la password del profilo: accettato con cambio obbligatorio; password errata rifiutata. Una password scelta poi dall'utente resta identica dopo Sincronizza; un reset dal profilo la sostituisce e richiede di nuovo il cambio.
- **Ritorno all'autologin: FAIL, corretto e ripassato.** Con un cambio ancora richiesto GDM non entrava (`pam_unix: expired password`) mentre la console mostrava Applicata. L'agent ora annulla il cambio pendente e la verifica lo controlla; dopo l'aggiornamento e il reboot l'autologin funziona.
- **Admin da GDM: PASS.** Il greeter elenca `thinme-admin` come amministratore e `cassa` come standard. Dalla console della VM: logout dell'operativo, accesso di `thinme-admin` dal greeter con la password del profilo (`gdm-password`), nessun `gnome-initial-setup`, `sudo` dal Terminale; dopo il riavvio l'operativo rientra con l'autologin.
- **Sudo dell'operativo: PASS.** Con una regola in `/etc/sudoers.d` che nomina `cassa`, Sincronizza fallisce in verifica ("può usare sudo") e la console mostra Errore; tolta la regola, torna Applicata.
- **Fuori prova**: scadenza dei comandi. Le regole sudoers per nome non vengono toccate dalla pulizia: sulla VM resta una regola NOPASSWD per l'account rimosso dell'installatore, inerte finché quel nome non esiste; se un profilo riusa quel nome, la verifica lo blocca.

### Evidenza laboratorio 13.0

- **A0 — Inventario: PASS.** Raccolto in sola lettura con `os-release`, `hostnamectl`, `loginctl`, `dpkg-query`, `snap`, `systemctl`, `ip`, `nmcli`, `ss`, `ufw`. Un'installazione 26.04.1 parte con un solo account umano, l'installatore in `sudo`, autologin spento e sessione Wayland.
- **A1 — Upgrade APT non interattivo + reboot: PASS** (§08).
- **G-07**: l'account installatore resta visibile nel greeter. Si rimuove nella prova di adozione, con console di recupero e admin finale già verificato. Ordine di provisioning: marcatori `gnome-initial-setup` (G-01) e password admin applicata prima di considerare valida la manutenzione (G-02).
- **NOT RUN**: bootstrap, enrollment e adozione distruttiva, perché la Fase A non ha server; l'adozione è stata provata poi con la slice 04 (sopra). Doppio monitor non verificabile in VM.

### Punti aperti

- Token singolo o batch, scadenza, reinstallazione e revoca: decisi per la slice 02 (sopra). Installazione reale verificata sulla VM di laboratorio il 05/12/2026 (Ubuntu 26.04.1, `sudo-rs` 0.2.13, comando eseguito da terminale): registrazione, comando rieseguito senza duplicati, approvazione, riavvio del servizio e della VM, revoca (l'agent ritenta con backoff fino a 2 minuti) e nuova registrazione dopo aver eliminato le credenziali. Resta da verificare HTTPS con certificato autofirmato.
- LTS e requisiti hardware; installazione su IP:porta senza certificato (§07); prova con HTTPS autofirmato.
- Perimetro della pulizia e collisioni: implementati e provati in laboratorio con la slice 04 (sopra). Nessuna UI per conservare i vecchi utenti.

### Criteri di accettazione

- Installazione → un comando → richiesta in console, con dati intatti fino alla conferma.
- Dopo l'adozione:
  - vecchi account e dati rimossi;
  - account nuovi e puliti anche con nomi coincidenti;
  - sistema, agent e rete funzionanti senza intervento locale;
  - admin e operativo funzionanti dopo il reboot.
- Rifiuto o mancata conferma non cancellano nulla. Nessun profilo o segreto a dispositivi non autorizzati.
- Errori di preflight e provisioning visibili; perdita di rete gestita. Un retry non duplica il dispositivo né ripete cancellazioni. Gli aggiornamenti del profilo non rifanno la pulizia.

---

## 03 — Azienda, gruppi, profili, override e sincronizzazione

Obiettivo: un albero con configurazione ereditabile, override e interruzione esplicita, senza combinazioni ambigue di più profili o gruppi paralleli.

### Decisioni (03/12/2026)

- Il nome azienda (impostazioni generali) è la **radice** di Dispositivi. I nuovi dispositivi stanno sotto la radice; i **gruppi** si possono annidare (es. Azienda/Uffici/Tecnici).
- **Profili** riutilizzabili, gestiti nella sezione Profili e assegnati ai gruppi; i sottogruppi li ereditano di default.
- Un sottogruppo può **bloccare l'ereditarietà**: senza un profilo proprio il ramo resta senza profilo e non riceve la policy superiore.
- **Override** di singoli campi:
  - a livello di gruppo: valgono anche per i sottogruppi, salvo interruzione o override più vicino;
  - a livello di dispositivo: con la stessa struttura dell'editor profilo.

  Un override non tocca il profilo né altri nodi, e ogni campo può tornare all'eredità.
- **Fonte autorevole**: il server per profili, ereditarietà e revisioni. L'agent applica e verifica la configurazione effettiva senza risolvere la gerarchia (AGENTS.md, §07.1).

### Modello deterministico (baseline proposta)

- Un'azienda per istanza, niente multi-tenancy. Ogni gruppo ha un solo padre, ogni dispositivo un solo nodo.
- **Policy del nodo**, una sola scelta:
  - Eredita (default);
  - Assegna profilo: apre un ramo nuovo e ignora gli override precedenti;
  - Nessun profilo: interrompe profilo e override degli antenati. Un discendente può assegnarne un altro.
- **Risoluzione**:
  1. risalire fino alla prima assegnazione o interruzione; se è un'interruzione, non c'è profilo;
  2. applicare al profilo gli override dal nodo che lo assegna fino al gruppo del dispositivo;
  3. applicare per ultimi gli override del dispositivo.

  Vince il valore esplicito più vicino al dispositivo; mai merge fra profili.
- **Regole sugli override**:
  - richiedono una base valida; quelli dormienti si conservano ma non si applicano;
  - al cambio di profilo si validano le incompatibilità senza copiare valori ereditati;
  - un override esplicito resta tale anche se vale `false`, `0`, vuoto o uguale al padre;
  - liste e oggetti si sostituiscono per intero.
- Le credenziali Ubuntu da profilo/override sono protette. Il cambio della password iniziale non si annulla (§01). Password RDP solo in locale (§04). Resolver in §12.2.

**Baseline di lavoro** (adottata per proseguire, non confermata dall'utente):

- profilo assegnabile alla radice;
- un nodo per dispositivo;
- una nuova assegnazione apre una nuova catena di override;
- un dispositivo nuovo senza profilo si registra ma non si converte;
- un dispositivo adottato senza profilo mantiene l'ultima configurazione valida e segnala l'anomalia;
- uno spostamento ricalcola la configurazione senza riadozione.

### Esempio (illustrativo)

- Azienda (nessun profilo)
  - Uffici: P-Uffici (RDP `rds-a`, desktop locale consentito, USB negato)
    - Amministrazione: interruzione, poi P-Amministrazione senza override di Uffici
    - Tecnici: eredita, con override USB consentito
      - TC-001: USB consentito, RDP `rds-a`
      - TC-002: override RDP `rds-b`, USB da Tecnici
  - Produzione: P-Produzione

Se cambia P-Uffici, Tecnici riceve i campi non sovrascritti e Amministrazione nulla. Se si azzera l'override USB di Tecnici, TC-001 e TC-002 tornano al valore del profilo, salvo override individuali.

### UI e operazioni (baseline proposta)

- Albero Azienda/gruppi con dispositivi, conteggi, stato e profilo effettivo. Gruppi e dispositivi si creano, rinominano e spostano senza cicli né orfani.
- **Dettaglio gruppo**: policy, origine, override, configurazione effettiva in anteprima e dispositivi coinvolti.
- **Dettaglio dispositivo**: profilo effettivo, origine di ogni campo, override, "Ripristina eredità". Stesso editor del profilo con valori ereditati ed espliciti evidenziati, senza duplicare la UI (§11).
- Prima di cambi di profilo, interruzioni o spostamenti: anteprima di dispositivi e differenze, inclusi reboot/logout e cambi di credenziali. Profili in uso e gruppi con discendenti non si eliminano senza destinazione.
- Senza profilo: stato esplicito "Senza profilo", nessun fallback. Un dispositivo adottato resta non conforme con l'ultima configurazione valida e richiede intervento, senza tornare libero né perdere restrizioni (da confermare).

### Sincronizzazione

- **Decisione (§07/§09)**: canale persistente, bidirezionale ed event-driven (MQTT 5 / Mosquitto). Niente polling né heartbeat o applicazione a intervalli fissi di 30/60 s. Latenza e capacità da misurare.
- Baseline:
  - il server ricalcola revisione e configurazione quando cambiano profilo, gruppo, override o posizione, e invia subito solo il necessario;
  - stati desiderato/ricevuto/applicato con errori;
  - ACK applicativo e riconciliazione alla riconnessione; offline resta l'ultima configurazione valida;
  - impatto classificato come a caldo / riavvio app / logout / reboot; nessuna interruzione di sessione senza policy;
  - preferenze locali consentite (display, tastiera, audio) non sovrascritte; si distingue imposto da libero;
  - conferma per le modifiche ad alto impatto. Bozze e rollback da valutare; nessun motore di workflow.

### Implementazione (slice 03, #3 — 05/12/2026)

- **Albero**: tabella `Group` con un solo padre; la radice ha un ID fisso, creata dalla migrazione, mostra il nome azienda di Impostazioni e non è mai "Eredita". Vincoli SQL: una sola radice, profilo presente se e solo se la policy è "Assegna", nome unico tra fratelli. Ogni dispositivo ha un `groupId` obbligatorio: alla registrazione sta sotto la radice.
- **Resolver** (`server/src/config/resolver.ts`): funzione pura, l'unica che calcola l'ereditarietà; restituisce profilo, gruppo che lo assegna, valore e origine di ogni campo. Console e agent non la reimplementano.
- **Modifiche**: ogni scrittura su gruppi, profili, override e posizione dei dispositivi passa da una sola transazione serializzata (advisory lock): applica la modifica, risolve di nuovo tutto l'albero, rifiuta combinazioni non valide per qualunque gruppo o dispositivo (`400` con errori per campo), poi salva. Cicli, spostamenti della radice, nomi duplicati, eliminazione di gruppi non vuoti o di profili assegnati danno `409`: niente eliminazioni o riassegnazioni implicite.
- **Anteprima e conflitti**: l'anteprima è la stessa modifica annullata prima del commit; elenca i dispositivi registrati la cui configurazione effettiva cambia, campo per campo. `Settings.configRevision` cresce a ogni modifica: un salvataggio che cambia configurazioni deve riportare la revisione della sua anteprima, altrimenti `409` e nuova anteprima. Una revisione globale sostituisce le revisioni per profilo e per gruppo di §12.1: l'anteprima dipende da tutto l'albero, non dal solo oggetto modificato.
- **Configurazione desiderata**: `Device.desiredConfig` e `Device.desiredRevision`. La revisione cresce solo se la configurazione effettiva cambia davvero. Senza profilo il dispositivo conserva l'ultima configurazione valida e la console lo segnala. Dalla slice 04 la configurazione e gli hash delle password del profilo vanno ai dispositivi adottati, con stati ricevuto e applicato (§02).
- **Non incluso**: classificazione dell'impatto (a caldo, logout, reboot), che richiede altri campi applicati; per ora l'unico effetto segnalato è il riavvio richiesto dall'autologin. Dalla slice 06 i campi dichiarano l'impatto (`impact`: sessione o riavvio, §05).

### Punti aperti

- **03.1** Profilo sulla radice, un gruppo per dispositivo, nuova assegnazione che azzera la catena.
- **03.2** Rami senza profilo, spostamenti, override incompatibili.
- **03.3** Priorità e rilevamento delle preferenze locali.
- **03.4** Pubblicazione, modifiche disruptive, retry/errori, rollback.

### Evidenza laboratorio 13.0

Non coperto (la Fase A non ha server): verifica nel vertical slice core (Gate B, §13).

### Criteri di accettazione

- Radice col nome azienda e nuovi dispositivi sotto di essa; nessun ciclo né appartenenza ambigua.
- Sull'esempio: P-Uffici arriva ad Amministrazione e Tecnici; l'interruzione in Amministrazione blocca profilo e override superiori; una nuova assegnazione crea un ramo indipendente.
- L'override di Tecnici vale per i discendenti, quello di TC-002 solo per il suo campo; il reset di un campo ripristina l'eredità; modificare il profilo non sovrascrive gli override.
- Configurazione effettiva e origine di ogni campo leggibili, nessun fallback nascosto; spostamenti senza riadozione distruttiva.
- Stati desiderato/applicato, offline ed errori visibili; nessun cambio di credenziali o reboot non autorizzato.

---

## 04 — Connessioni RDP: client e requisiti di compatibilità

Le voci "Evidenza laboratorio 13.0" vengono da una VM VMware di laboratorio:
- Ubuntu 26.04.1 LTS, GNOME 50.1 su Wayland;
- Remmina 1.4.43 e FreeRDP 3.33.1 installati da APT, configurati solo con opzioni native;
- un server RDS di laboratorio con certificato autofirmato (versione di Windows non verificata).

Sono evidenze, non garanzie. Non sono stati provati hardware reale, USB fisiche, configurazioni multi-monitor né RDS 2022 e 2025 come server distinti.

### Decisioni

- **Nessun client o protocollo RDP proprio.** Il server ThinMe non fa da proxy, gateway né terminatore RDP: traffico e credenziali vanno direttamente dal thin client al server RDS. ThinMe distribuisce le policy e raccoglie la diagnostica, senza contenuti né credenziali.
- **Versioni di Windows Server.**
  - Obbligatorie: 2022 e 2025, con ruolo RDS/RD Session Host.
  - 2019, 2016 e 2012/R2: best effort legacy, nessuna promessa di supporto. Il 2012/R2 è fuori dal supporto standard e l'ultimo ESU ordinario è terminato a ottobre 2026.
- **Configurazioni di sicurezza RDS diverse, anche non ottimali.**
  - Modalità: negoziazione automatica, oppure NLA, TLS o RDP legacy autorizzati in modo esplicito.
  - Certificato: attendibile, autofirmato, oppure non valido con eccezione amministrativa.
  - L'amministratore può configurare eccezioni o "ignora certificato" nel profilo e negli override. Una connessione autorizzata espressamente non va bloccata.
- **Nessun dialogo tecnico all'utente** (decisione 03/12/2026). L'utente normale non modifica parametri tecnici. Certificato e casi analoghi dipendono dalla configurazione del server ThinMe, applicata dall'agent; unica eccezione accettata: G-16.
- **Solo pacchetti della distribuzione, opzioni ufficiali (CLI, file di configurazione) e meccanismi nativi** (decisione 03/12/2026).
  - Nessun sorgente modificato, nessun pacchetto ricompilato, nessun componente custom per aggirare i limiti.
  - Il sorgente si legge solo per verificare quali opzioni ha la versione installata.
  - Un comportamento non configurabile in modo nativo si accetta e si documenta.
- **Requisiti bloccanti per il client.**
  - Multi-monitor reale; fullscreen e avvio automatico dopo il login locale; riconnessione automatica; clipboard.
  - Chiavette USB visibili in RDS anche se inserite dopo il login.
  - Cambio della password Windows in sessione, e un percorso definito per password scaduta o cambio obbligatorio.
  - Con il flag "uscita consentita" (§01), accesso a GNOME senza chiudere la sessione RDP.
- **Credenziali.** Login RDP interattivo per default; il profilo può abilitare "Ricorda password". Le credenziali le inserisce l'utente; se salvate, restano solo sul dispositivo, protette, e non vanno mai al server ThinMe. Nessun vault centralizzato.
- **Interfaccia.** Nessun editor di hotkey: si usano le combinazioni standard del client. Assistenza nella schermata di errore solo se fattibile, senza dipendenze RMM obbligatorie.
- **Rilancio immediato.** Dopo un logoff o una disconnessione dalla sessione RDS il client ritenta subito, senza mostrare il desktop locale (richiesta dell'utente, C3). Lo gestisce un'unità systemd utente con `Restart=always` e `RestartSec=0`. Dalla slice 05 si ferma dopo 4 avvii in un minuto e riprende dopo 2 minuti (G-26), da confermare.

### Limiti nativi accettati (decisione 03/12/2026)

- **G-25 — errore di connessione e "Annulla".**
  - Sia su errore di connessione sia dopo "Annulla", Remmina mostra uno schermo nero con «Impossibile connettersi…» e il pulsante "Chiudi".
  - Nessun nuovo tentativo né prompt finché l'utente non preme "Chiudi"; ESC non chiude il messaggio né annulla il prompt.
  - La causa è nel codice di Remmina, anche in 1.4.44 e in master; non esiste un'opzione nativa.
- **G-21 — prompt non centrati.** Il prompt e il dialogo certificato compaiono in alto, non al centro. Questa decisione prevale sul "prompt centrato" richiesto da §01.
- **C5 — interruttore disattivato.** Quando il salvataggio è vietato, l'interruttore "Salvare la password" resta visibile ma disattivato.
- **G-16 — certificato diverso da quello precaricato.**
  - Se il certificato presentato differisce dalla fiducia precaricata, Remmina chiede all'utente; se accetta, il PEM viene sovrascritto.
  - Nessuna azione richiesta, anche se questo comportamento diverge dal principio "l'utente non ignora l'errore certificato".

### Implementazione (slice 05, #5 — 05/12/2026)

Client: Remmina con il plugin RDP dai repository Ubuntu, configurato solo con opzioni native. Il pacchetto dell'agent non lo dichiara come dipendenza: senza `remmina` l'applicazione fallisce con un errore esplicito.

- **Campi del profilo** (sezione Connessione RDP, §12.2): server, porta, dominio, sicurezza (Auto, NLA, TLS, RDP legacy), certificato (CA del sistema, attendibile se uguale a quello caricato, ignorato) con il PEM, tutti i monitor, appunti, audio e microfono, stampanti, riconnessione automatica, accesso al desktop locale, ricorda password. Server vuoto = nessuna sessione RDP (default). Il server valida valori e combinazioni; l'agent rivalida tutto, perché i valori finiscono in file e argv.
- **File sul dispositivo** (root, scritti dall'agent e verificati rileggendoli):
  - `/etc/thinme/rdp/`: modello minimo del profilo, `remmina.pref` (`disable_tray_icon=true`, G-22) e, con il certificato fissato, `server.pem`;
  - `/etc/systemd/user/thinme-rdp.service` e `thinme-rdp-retry.timer`, abilitati con un collegamento in `graphical-session.target.wants`. `ConditionUser=` limita l'unità all'account operativo: l'amministratore che entra da GDM non avvia la sessione.
- **Prima di ogni avvio** l'unità:
  - crea il profilo `~/.config/thinme/rdp.remmina` dal modello se manca o se il server è cambiato: nome utente e password salvati per un server non vanno mai a un altro. La password resta nel keyring, non più usata, finché un nuovo salvataggio non la sostituisce;
  - imposta le chiavi gestite con `remmina --update-profile … --set-option` (G-20). Remmina resta padrone del profilo e conserva ciò che vi salva: nome utente e, se consentita, la password nel keyring. Chiavi: `server`, `domain`, `security`, `cert_ignore`, `viewmode=4`, `multimon`, `disableclipboard`, `sound` (`local` o `off`), `shareprinter`, `disableautoreconnect`, `keyboard_grab`, `disablepasswordstoring`;
  - copia `remmina.pref` e rimuove l'autostart dell'applet (G-22);
  - installa il PEM nell'archivio FreeRDP `~/.config/freerdp/server/<host>_<porta>.pem` (C1.a), oppure lo rimuove se la policy non è "certificato caricato";
  - senza accesso al desktop, preimposta il permesso `shortcuts-inhibitor` (D1.h).
- **Lanciatore**: `remmina --disable-toolbar --no-tray-icon --disable-news --disable-stats -c <profilo>`. Senza accesso al desktop si aggiunge `--enable-extra-hardening` e si imposta `keyboard_grab=1`; i lock dconf (dock, `restore-shortcuts`, `switch-to-session-*`) arrivano con #6.
- **Rilancio e limite** (G-22, G-26): `Restart=always` e `RestartSec=0` mantengono il rilancio immediato. Dopo 4 avvii in 60 s (`StartLimitBurst`) l'unità si ferma e il timer la riavvia dopo 2 minuti. Un client che esce subito apre quindi al massimo 4 connessioni ogni 2–3 minuti, contro le circa 20 in 2 minuti che hanno fatto scattare il blocco del server di laboratorio.
- **Applicazione di una modifica**: un client in esecuzione tiene la configurazione fino al prossimo avvio, per non chiudere la sessione dell'utente; la console lo segnala ("La configurazione applicata vale dal prossimo avvio del client RDP"). Se il client non è in esecuzione, anche in pausa, parte subito. Server vuoto: l'unità viene fermata, file e collegamento rimossi.
- **Password**: per default si chiede a ogni connessione nel prompt di Remmina e non passa mai da argv, log o server.
  - "Ricorda password" vale solo con il login con password dell'operativo: il keyring si sblocca con il login e il plugin Secret Service salva lì la password. Con l'autologin non si salva mai, qualunque sia il profilo (G-06, G-18).
  - Quando la policy si spegne, `disablepasswordstoring=1` fa cancellare a Remmina, al successivo avvio del client, la password salvata.
  - Con credenziali rifiutate Remmina ripropone il prompt all'utente: nessun tentativo automatico con la stessa password.
- **Cambio password Windows**: con `keyboard_grab=1` Ctrl+Alt+Canc arriva al server (D1.2, E8). Ctrl+Alt+Fine si inoltra come un tasto normale. Il percorso RDWeb per la password scaduta non è implementato.
- **Stato della sessione** (`status.rdp`, §12.3): l'agent lo ricava ogni 5 s da evidenze e lo pubblica quando cambia e a ogni connessione. Le evidenze sono:
  - stato e riavvii dell'unità utente;
  - timer di ripresa in attesa (= pausa);
  - connessione TCP stabilita del processo verso la porta del server;
  - file di stato che Remmina scrive dopo un login riuscito, più recente dell'avvio;
  - ultimo codice FreeRDP nel journal dell'unità (G-27). Del journal esce solo il codice (`ERRCONNECT_*`, `ERRINFO_*`, errori del certificato), mai la riga.
- **Limiti**:
  - un solo server, nessun server alternativo;
  - nessuna distribuzione di CA: "CA del sistema" usa l'archivio di Ubuntu;
  - indirizzi IPv6 letterali non ammessi;
  - audio e microfono insieme (`sound=local` di Remmina li attiva entrambi; il microfono si blocca con le policy RDS);
  - con il certificato caricato vale G-16;
  - le chiavette USB arrivano con #8.

### Collaudo slice 05 (VM di laboratorio, 05/12/2026)

VM adottata con agent 0.3.0 (Remmina 1.4.43), operativo in autologin e console di sviluppo. Contro l'RDS di laboratorio è stata aperta una connessione per volta, senza credenziali (G-26).

- **Senza server: PASS.** Stato "Nessun server RDP configurato"; l'agent precedente alla slice, senza i campi RDP, è riconosciuto come tale.
- **Applicazione: PASS.**
  - File e unità scritti, abilitati e avviati subito; preparazione in circa 150 ms.
  - Chiavi del profilo impostate; file `0600` dell'operativo; autostart dell'applet assente; permesso `shortcuts-inhibitor` concesso.
- **Server irraggiungibile: PASS.** Porta chiusa: `ERRCONNECT_CONNECT_FAILED` e stato "Non connessa" in circa 2 s. Dopo 4 avvii in un minuto l'unità si ferma e lo stato passa a "In pausa"; dopo 2 minuti il timer riavvia il client.
- **Modifica a client avviato: PASS.** La console mostra il riavvio in attesa; il nuovo avvio applica la configurazione (accesso al desktop consentito: niente hardening, `keyboard_grab=0`).
- **Certificato caricato: PASS.** Il PEM installato nell'archivio FreeRDP coincide con quello del profilo.
- **RDS di laboratorio: PASS.** Connessione TCP stabilita e prompt di Remmina aperto; stato "In connessione o in attesa delle credenziali", non "Connessa".
  - Una prima versione mostrava "Connessa": la preparazione riscrive il file di stato di Remmina nello stesso secondo dell'avvio. Corretto confrontando i tempi al microsecondo; un test copre il caso.
- **Cambio di server: PASS** (dopo la review). Con un nome utente nel profilo, un riavvio verso lo stesso server lo conserva; il passaggio a un altro server ricrea il profilo senza nome utente.
- **Rimozione: PASS.** Server vuoto: unità fermata, unità, timer e collegamento rimossi, Remmina chiuso, stato "Nessun server RDP configurato". Ripristinato il server, il client riparte subito.
- **Console: PASS** a 1280×720 e 1440×900 (Playwright). Verificati:
  - la sezione Connessione RDP e i suoi menu;
  - il PEM visibile solo con il certificato caricato;
  - i campi nascosti senza server;
  - gli errori inline per porta e PEM mancante;
  - la riga "Sessione RDP" nel dettaglio del dispositivo.
- **Già coperte dal laboratorio §13.0 (DEV-27).** Stessa VM, stesse versioni di Remmina e FreeRDP, stesse opzioni native che l'agent ora genera; non ripetute:
  - login con dominio e utente, fullscreen, avvio dopo il reboot (C1, C2, C3.f);
  - nessun dialogo con il PEM caricato (C2);
  - logoff con rilancio immediato (C3.c, E8);
  - accesso consentito: Ctrl_R+F9 e ritorno alla stessa sessione (D1.b);
  - accesso negato: scorciatoie a Windows (D1.d/e, E8.a), Alt+F4 = logoff (G-41);
  - Ctrl+Alt+Canc apre "Cambia password" (E8, G-42); disconnessione e ripresa (D1.c);
  - password non salvata e cancellazione (C3.b, C5).
- **NOT RUN.**
  - Con un login reale: lo stato "Connessa" ricavato dall'agent e il passaggio al nuovo prompt dopo un logoff. È l'unica verifica del codice della slice che richiede un login.
  - Aperte anche in laboratorio, solo con un account RDS di laboratorio dedicato (G-14): credenziali errate (G-23), cambio password effettivo e Ctrl+Alt+Fine (G-42).
  - Caduta di rete e riconnessione; disconnessione vera da Windows (G-41).
  - "Ricorda password" nel keyring con il login con password (le prove C3 erano con l'autologin).
  - Appunti, audio, microfono, stampanti e due monitor: hardware dedicato (§13.0).
  - RDS 2022 e 2025 come server distinti.

### Client: candidati e selezione (gate TM-02 aperto)

- **FreeRDP.**
  - Motore Apache 2.0 dal 2009, mantenuto. Ultima versione upstream 3.34.0 (30/11/2026); in Ubuntu 26.04 è disponibile la 3.33.1.
  - Un motore maturo non implica un frontend maturo: SDL3 era sperimentale nel 2024.
  - FreeRDP e Remmina stanno in Universe, non hanno la copertura di Main. Valutare Ubuntu Pro/ESM Apps, verificare i security update, testare con un gruppo pilota. Non risulta un ramo LTS upstream.
- **Remmina — prima candidata, l'unica provata.**
  - Versione 1.4.43 (upstream 1.4.44).
  - Funzioni:
    - GUI GTK, profili `.remmina`;
    - `-c`, kiosk `-k`;
    - fullscreen, toolbar e hardening;
    - Secret Service, multimon;
    - `cert_ignore`, `security`, `hotplug,*`;
    - invio di Ctrl+Alt+Canc.
  - Opzioni presenti nella build (C1): `-c`, `-k`, `--enable-fullscreen`, `--disable-toolbar`, `--enable-extra-hardening`, `--no-tray-icon`, `--update-profile`/`--set-option`, `--encrypt-password`.
  - Pacchetti: `remmina` e `remmina-plugin-rdp`, più i Recommends `remmina-plugin-secret` e `-vnc`.
  - Non provato: che `-k` blocchi l'accesso a editor e profili.
- **FreeRDP SDL3 — seconda candidata, non provata.**
  - Funzioni:
    - frontend Wayland/SDL;
    - CLI e GUI per le credenziali;
    - configurazione JSON, fullscreen;
    - `/drive:hotplug,*`, `/cert:`, `/sec:`;
    - auto-reconnect.
  - Da verificare: prompt, clipboard, scorciatoie, errori, salvataggio delle credenziali, multimonitor. Nessun fork.
- **Altri client.**
  - FreeRDP X11 (via XWayland) o FreeRDP Wayland: solo se necessari, verificando la parità di UX.
  - Thincast Client (proprietario basato su FreeRDP, versione 1.1.776): solo benchmark opzionale; licenza e redistribuzione da chiarire con il vendor.
  - GNOME Connections e rdesktop: non prioritari.
- **Regole di selezione.**
  - Un solo client nell'MVP: mai due in produzione se uno supera tutti i test. Il confronto con SDL si fa solo se serve.
  - Nessuna implementazione RDP completa prima della scelta.
- **Pacchetti.**
  - Solo pacchetti APT mantenuti, niente build custom né pin a tempo indefinito (l'hold temporaneo segue §08).
  - Tracciare la versione effettiva di motore e plugin, le regressioni e le CVE.

### Configurazione RDP per profilo/override (baseline proposta)

**Campi del profilo:**
- server (FQDN o IP), porta (default 3389), dominio opzionale;
- modalità di sicurezza: Auto, NLA, TLS o RDP legacy;
- policy certificato:
  - verifica tramite CA;
  - impronta o CA autorizzata, se supportata;
  - "ignora" solo su autorizzazione dell'amministratore, con avviso e audit;
- memorizzazione della password consentita (default: no);
- uscita consentita (§01);
- monitor: principale o tutti;
- riconnessione automatica;
- clipboard, audio/microfono, stampanti, storage USB.

**Endpoint e opzioni:**
- nessuna opzione su codec, GFX o cache, salvo necessità dimostrata;
- un endpoint principale; si propone un elenco di endpoint alternativi autorizzati, ciascuno con la propria policy di trust;
- mai inviare credenziali salvate a una destinazione nuova;
- non prioritari: RD Gateway, RemoteApp, SSO, USB raw.

**Sicurezza:**
- di norma Auto; NLA, TLS o legacy solo quando servono;
- un certificato non verificato non significa traffico in chiaro;
- ignorare il certificato espone a MITM: solo l'amministratore, per profilo o override; preferire CA o pin;
- mai disattivare TLS né ridurre la sicurezza in automatico dopo errori di autenticazione o di certificato;
- TLS legacy solo come eccezione esplicita e collaudata. Un server che impone NLA non accetta TLS-only.

**Redirezioni:**
- clipboard testo obbligatoria e configurabile; immagini e file da verificare;
- storage USB: requisito;
- audio attivo; microfono e stampa configurabili, default da confermare;
- vanno rispettate le GPO del server;
- usare l'FQDN quando il certificato è emesso per il nome (G-13).

### Certificato e fiducia

**Proposta (G-13).** L'amministratore distribuisce la fiducia (impronta o CA) e l'agent la precarica nell'archivio FreeRDP, senza usare "ignora certificato".

**Evidenza laboratorio 13.0:**
- **C1 (PARTIAL).** Verifica attiva:
  - indicando l'IP, `certificate_name_mismatch` più certificato non verificato;
  - indicando l'FQDN, solo certificato non verificato;
  - in fullscreen il dialogo di accettazione è tagliato in alto (G-12).
- **C1.a (PASS).** Fiducia memorizzata per host in `~/.config/freerdp/server/<host>_<porta>.pem` (host in minuscolo, permessi `0600`).
- **C2 (PASS).** Con il PEM precaricato non compare alcun dialogo, anche dopo il reboot. Soddisfa G-15.
- **G-17.** Il certificato autofirmato vale 6 mesi e al rinnovo cambia impronta:
  - sul server RDS è preferibile un certificato emesso da CA;
  - con un autofirmato, ThinMe deve aggiornare la fiducia prima della scadenza.
- **NOT RUN.** CA, certificato scaduto, "ignora" impostato dall'amministratore, TLS-only, RDS 2025.

### Credenziali e "Ricorda password" (baseline proposta)

- **Interruttore e protezione.**
  - L'interruttore è visibile solo se il profilo lo abilita.
  - La password non compare mai in chiaro, negli argv o nei log.
  - Si usa Secret Service/keyring o un'alternativa sicura, da verificare.
- **Autologin GDM.**
  - Con l'autologin il keyring può non sbloccarsi; un keyring senza password non è una scorciatoia accettabile.
  - Decisione del maintainer del 05/12 (#35): con l'autologin il keyring `login` è non cifrato, per la credenziale di GRD (§07.4). "Ricorda password" resta comunque escluso con l'autologin.
  - Da chiarire UX e limiti sulle postazioni condivise.
- **Ciclo di vita del segreto.**
  - Si cancella quando la policy passa a off, e al logout, alla disadozione o al reset, secondo policy.
  - È legato a destinazione e identità: mai condiviso fra dispositivi né inviato alla console.
- **Password non valida.**
  - Nessun retry ripetuto con una password salvata non valida (rischio di blocco dell'account).
  - Dopo un cambio password il segreto va aggiornato o invalidato, con prompt "dimentica/aggiorna".
  - Il login automatico con password salvata è un comportamento esplicito e documentato.
- **Da decidere.** Se l'utente può dimenticare le credenziali direttamente dal prompt.

**Evidenza laboratorio 13.0:**
- **C1 (PASS su questo punto).** Profilo senza password; la password si digita nel prompt e non passa mai negli argv. Remmina però riscrive il profilo (G-20).
- **G-06.** Con l'autologin il keyring non si sblocca e il Secret Service non è raggiungibile.
- **C3.a (PARTIAL).**
  - Remmina salva la password nel `.remmina`, cifrata con la chiave `secret=` di `~/.config/remmina/remmina.pref`, nella stessa home.
  - Funziona con l'autologin, ma chi legge la home (root, accesso al disco) può decifrarla (G-18).
- **C3.b (PASS).** Eliminazione a Remmina fermo, come proprietario: `remmina --update-profile <profilo> --set-option password=`.
- **C5 (PASS).**
  - "Salvataggio vietato" si ottiene con `disablepasswordstoring=1`: nessuna password viene salvata.
  - Una password già presente verrebbe usata comunque, quindi va eliminata insieme.
  - Ripristino: `disablepasswordstoring=` (valore vuoto).
- **G-23 (atteso, NOT RUN).**
  - Con password salvata ogni rilancio è un nuovo login.
  - Una password errata (per esempio dopo un cambio in AD) produce login falliti ripetuti e rischio di blocco.
  - Va provato con un account RDS di laboratorio.
- **G-19.**
  - Con il dominio in forma NetBIOS, NLA tenta Kerberos usando il NetBIOS come realm e fallisce (`Cannot find KDC`).
  - Il login prosegue, verosimilmente con NTLM (non verificato).
  - Valutare dominio DNS, UPN o configurazione Kerberos.

### Storage USB (requisito bloccante)

- **Meccanismo.**
  - Redirezione del filesystem via RDPDR (FreeRDP `/drive:hotplug,*`, Remmina `hotplug,*`); il raw USB/URBDRC non è il primo approccio.
  - Verificare sulla release installata, non sul master.
- **Montaggio.**
  - UDisks/GNOME, o un servizio minimale, monta automaticamente i supporti autorizzati anche con GNOME nascosto e aggiorna la condivisione in sessione.
  - Windows mostra le unità in Esplora file (`\\tsclient`).
- **Perimetro esposto.**
  - Mai esporre `+drives`, la home, la root o mount non autorizzati.
  - Dimostrare il perimetro reale di hotplug; se serve, mount dedicato o share filtrata (§06).
- **Coerenza con le policy.**
  - La policy di §06 (vietato, sola lettura, lettura/scrittura) e la redirezione devono restare coerenti, anche con il desktop locale negato. HID e audio restano integri.
  - Le GPO RDS su drive redirection e clipboard si diagnosticano, non si aggirano.
- **Test.**
  - Inserimento prima e dopo la connessione RDP, estrazione e reinserimento, più unità.
  - Lettura e scrittura, FAT32, exFAT e NTFS, permessi, nomi e percorsi.
  - Reboot e sessione riconnessa.
- **Evidenza laboratorio 13.0:** NOT RUN (l'hotplug fisico richiede hardware reale).

### Cambio password RDS (requisito bloccante)

1. **Password valida, cambio in sessione.**
   - Ctrl+Alt+Fine, oppure l'invio di Ctrl+Alt+Canc dalla funzione nativa (Remmina la implementa), apre la schermata di sicurezza Windows con "Cambia password".
   - Da testare con kiosk e toolbar nascosta, tastiera, multi-monitor, utenti e policy AD.
   - Kiosk e hardening non devono bloccare Ctrl+Alt+Fine né l'invio SAS.
   - La password Ubuntu e quella RDS non vanno confuse.
2. **Password scaduta o cambio obbligatorio prima della sessione.**
   - NLA/CredSSP può respingere la connessione prima di creare la sessione, limite documentato da Microsoft anche per MSTSC: il client non può garantire il cambio dentro RDP.
   - Verificare PASSWORD_EXPIRED, MUST_CHANGE e LOGON_FAILURE (non sempre distinti); nessun retry con credenziali errate.
   - **Percorso minimo proposto.** L'amministratore configura l'URL HTTPS di cambio password di RD Web Access (`PasswordChangeEnabled` in IIS). L'URL si apre nel browser locale, in una finestra limitata anche in kiosk; poi si torna al prompt. ThinMe non raccoglie password. Da testare su 2022/2025 con NLA, password scaduta e password iniziale.
   - TLS senza NLA solo se configurato e autorizzato lato server, mai come fallback.
   - **Senza RDWeb.** Documentare l'alternativa: reset da parte dell'amministratore o self-service aziendale. Il cambio diretto AD/Kerberos è solo un'evolutiva.
   - Nessuna promessa universale senza prerequisiti; nessun login/passthrough AD aggiuntivo nel primo rilascio.

**Evidenza laboratorio 13.0:**
- **NOT RUN.** Da provare solo con un account RDS di laboratorio dedicato (G-14).
- **D1.2.** Con `keyboard_grab=1` Ctrl+Alt+Canc arriva al server (sicurezza Windows).
- **E8 (G-42).** Con uscita vietata e sessione RDS reale, Ctrl+Alt+Canc apre la schermata di sicurezza di Windows con "Cambia password": è il candidato per il caso 1. Il cambio effettivo non è stato eseguito.
- Con uscita consentita Ctrl+Alt+Canc è una scorciatoia GNOME; non provato in sessione.
- Ctrl+Alt+Fine: non provato.

### Avvio, supervisione e uscita dal fullscreen

**Baseline proposta:**
- **Avvio.** Autostart nella sessione grafica da un componente utente, non root. Profilo e lanciatore gestiti, non modificabili dall'utente dove possibile.
- **Interfaccia.** UI native del client (fullscreen, prompt, toolbar, kiosk, exit code, log) e un helper minimo. Non dare per scontato che i dialoghi nativi siano sostituibili o personalizzabili.
- **Test.** Ritorno al prompt dopo il logout da Windows e dopo un crash.
- **Uscita.** Se consentita: scorciatoie standard per uscire, minimizzare e tornare. Se vietata: percorsi di uscita chiusi anche in GNOME/Wayland, ma restano disponibili il cambio password remoto e la manutenzione autorizzata.

**Evidenza laboratorio 13.0 — avvio e rilancio:**
- **C1 e C2 (PASS per l'avvio).**
  - Profilo `.remmina` con `viewmode=4` (viewport fullscreen).
  - Avvio nella sessione Wayland dell'account operativo dal manager systemd utente, senza root; dopo il reboot con autologin non compare alcun dialogo.
  - `--disable-toolbar` sul lanciatore elimina la toolbar anche a sessione aperta (D1.a PASS). Si usa questa opzione, non la preferenza utente `fullscreen_toolbar_visibility`.
- **C3.c (PARTIAL).**
  - Con l'autostart XDG, dopo il logoff RDS Remmina resta attivo e lascia vedere il desktop.
  - Soluzione: unità systemd utente su `graphical-session.target` (`PartOf`, `After`, `WantedBy`) con `Restart=always`, `RestartSec=0`, `StartLimitIntervalSec=0` ed `ExecStart=/usr/bin/remmina <opzioni> --no-tray-icon -c <profilo>`.
  - Senza icona nel tray, Remmina esce alla chiusura dell'ultima connessione e systemd lo rilancia: nuovo processo in 12 ms, tempo di comparsa della finestra non misurato.
  - Con un intervallo di 2 s il desktop restava visibile per circa 2–3 s (G-24).
  - Misura con `RestartSec=0` (E8): dopo un logoff RDS il desktop resta visibile circa 1 s; al boot 5–15 s, perché Remmina mostra la finestra solo dopo aver aperto la connessione (G-31). Nell'intervallo si vedono barra superiore, dock e icona Home. Mitigazione nel system-db: `org.gnome.shell disabled-extensions=['ubuntu-dock@ubuntu.com','ding@rastersoft.com']` con lock; la barra superiore non si nasconde con opzioni native.
- **C3.f (PASS) e G-22.**
  - Remmina è a istanza singola. Con `disable_tray_icon` falso crea `~/.config/autostart/remmina-applet.desktop` (`--no-tray-icon` arriva troppo tardi).
  - Al login l'istanza `remmina -i` intercetta le richieste: il servizio esce subito e parte un loop di riavvii e connessioni concorrenti (`ERRCONNECT_ACTIVATION_TIMEOUT`).
  - Correzione: l'agent imposta `disable_tray_icon=true` in `remmina.pref` e rimuove l'autostart dell'applet (verificato dopo reboot).
  - Rischio residuo: qualsiasi altra istanza di Remmina nella sessione. Va impedita all'account operativo (§05).
- **G-20.**
  - Remmina riscrive il profilo durante l'esecuzione e quando salva la password.
  - Profilo, lanciatore e `remmina.pref` stanno nella home dell'utente, che può modificarli: posizione e permessi gestiti vanno definiti senza toccare il pacchetto.
  - Le chiavi si impostano a Remmina fermo con `--update-profile <profilo> --set-option chiave=valore`.
- **G-03 (NOT RUN).**
  - Dopo un logout locale l'account operativo (password bloccata, autologin) non rientra da GDM senza un reboot.
  - Opzioni: reboot automatico, pulsante di riavvio o riattivazione dell'autologin.

**Evidenza laboratorio 13.0 — flag §01 di uscita (D1.4):**

| Flag | Lanciatore | Profilo | GNOME (account operativo) |
|---|---|---|---|
| Uscita consentita | `remmina --disable-toolbar --no-tray-icon -c <profilo>` | `keyboard_grab` assente | default |
| Uscita vietata | `remmina --enable-extra-hardening --disable-toolbar --no-tray-icon -c <profilo>` | `keyboard_grab=1` | permesso `shortcuts-inhibitor` preimpostato; chiavi mutter vuote |

- **D1.b (PASS) — uscita consentita.**
  - Tasto host `Control_R`: F9 riduci, f fullscreen, F4 disconnetti, t toolbar.
  - Ctrl_R+F9 o Ctrl_R+f portano al desktop locale; Alt+Tab o il dock riportano alla stessa sessione, con lo stesso processo e la stessa connessione TCP.
- **G-30.**
  - Super, Alt+Tab e Ctrl+Alt+T restano a GNOME anche dentro la sessione; Ctrl+Alt+T apre un terminale locale.
  - Il terminale va comunque vietato all'account operativo (§05).
- **D1.d e D1.e (PASS).**
  - `--enable-extra-hardening` disattiva le scorciatoie del tasto host.
  - `keyboard_grab=1` inoltra a Windows Super, Ctrl+Alt+T e Ctrl+Alt+Canc.
  - Al primo grab GNOME chiede "Consenti blocco delle scorciatoie" (G-28).
- **D1.h (PASS).**
  - L'agent preimposta il permesso via D-Bus con `PermissionStore.SetPermission`: tabella `gnome`, voce `shortcuts-inhibitor`, `org.remmina.Remmina.desktop=['GRANTED']`.
  - Nessun dialogo, valido anche dopo il reboot.
  - Lo store sta nella home, quindi l'agent lo verifica e lo reimposta.
- **D1.f (PASS nel system-db con lock, E1 ed E8).**
  - Restano due vie d'uscita: Super+Esc (riattiva le scorciatoie) e Ctrl+Alt+F1–F12 (console di testo).
  - Si chiudono con `org.gnome.mutter.wayland.keybindings`: `restore-shortcuts=[]` e `switch-to-session-1..12=[]`, nel system-db con lock (G-29, §05).
  - La manutenzione passa da GDM (logout o reboot), non dalla console di testo.
- **D1.g (PASS, riferito).** Con il mouse (angolo attivo, bordi) non si esce.
- **D1.c (PASS).** Disconnessione senza logoff (Ctrl_R+F4, reboot) e ripresa della sessione Windows.
- **E8 (sessione RDS reale).**
  - Super, Super+Esc, Ctrl+Alt+F3 e Alt+Tab restano nella sessione Windows (PASS).
  - Alt+F4 va a Windows; nel caso osservato il server ha fatto logoff e Remmina è tornato al prompt (G-41).
  - Start → utente → "Disconnetti" in Windows in italiano è un logoff (G-41).
  - G-40: una sessione ripresa è comparsa una volta a circa 200×200 al centro dello schermo; il login nuovo era a schermo intero. Da riprovare.
- **NOT RUN.**
  - Alt+Tab con più finestre.
  - Disconnessione vera da Windows (pulsante di spegnimento → Disconnetti).
  - Kiosk `-k`.

### Errori, riconnessione e diagnostica

**Baseline proposta:**
- **Riconnessione e messaggi.** Riconnessione nativa automatica, messaggio d'errore comprensibile, nuovo tentativo.
  - Distinguere certificato, autenticazione, rete, timeout, sessione terminata e stato del server ThinMe.
  - Nessun loop con credenziali errate.
- **Server ThinMe fuori dal data path.** Senza connessione al server vale l'ultimo profilo valido.
- **Riavvii.** Rilancio immediato per decisione; per le uscite immediate ripetute (G-22, G-26) vale il limite della slice 05: 4 avvii in un minuto, poi una pausa di 2 minuti.

**Evidenza laboratorio 13.0:**
- **C3.e (PARTIAL).** Se il server rifiuta, il nuovo tentativo parte solo dopo "Chiudi" (G-25).
- **G-26 — rifiuto temporaneo lato server.**
  - Dopo circa 20 connessioni in circa 2 minuti (loop G-22), il server RDS di laboratorio ha chiuso con RST ogni connessione dall'IP della VM per circa 27–44 minuti.
  - Il RST arrivava subito dopo la X.224 Connection Request, prima di TLS/NLA (`ERRCONNECT_CONNECT_TRANSPORT_FAILED`).
  - Altri client erano accettati. Il RST veniva dall'host Windows ed era indipendente dall'account.
  - Componente non identificato, compatibile con una protezione brute force/flood per IP. Registri da controllare: RdpCoreTS/Operational (evento 131), RemoteConnectionManager, System, Firewall/WFP, antivirus/EDR.
  - Per ThinMe: limitare i riavvii, evitare raffiche di connessioni.
- **G-31.**
  - Remmina apre la connessione prima del prompt.
  - Se l'utente attende (circa 100 s), il server la chiude (`NLA begin failed`) e FreeRDP ne apre un'altra all'invio, senza effetti visibili.
  - Osservato una sola volta: riprovare lasciando il prompt aperto a lungo.
- **Codici osservati:**
  - `ERRINFO_LOGOFF_BY_USER`: logoff;
  - `ERRCONNECT_CONNECT_CANCELLED`: "Annulla" o Ctrl_R+F4;
  - `ERRCONNECT_CONNECT_TRANSPORT_FAILED`: chiusura dal server;
  - `ERRCONNECT_ACTIVATION_TIMEOUT`: connessioni concorrenti;
  - `certificate_name_mismatch`;
  - `NEW HOST IDENTIFICATION`.
- **NOT RUN.** Caduta di rete o riavvio del server; credenziali errate.

**Log — C4 (PASS), G-27:**
- **Fonte affidabile: journald dell'unità utente** (stdout/stderr di Remmina e di FreeRDP/WinPR).
  - Da amministratore si filtra con `_SYSTEMD_USER_UNIT=<unità>`.
  - `journalctl --user-unit` lanciato da root restituisce zero righe.
- **`/tmp/remmina_log_file.log`.** Viene svuotato a ogni avvio e non contiene i messaggi di FreeRDP.
- **Output a blocchi.**
  - Le righe arrivano in ritardo e si perdono se il processo viene arrestato, per esempio al reboot.
  - Login e disconnessioni nel journal non sono completi né tempestivi: non vanno usati per la diagnostica in tempo reale.
- **Livello di dettaglio.**
  - FreeRDP: chiavi di profilo `freerdp_log_level` (da `TRACE` a `OFF`, default `INFO`) e `freerdp_log_filters`, impostate a Remmina fermo. `WLOG_LEVEL` non ha effetto.
  - Remmina: `G_MESSAGES_DEBUG=remmina`.
- **Redazione.**
  - Lo username compare sempre nel cookie X.224 (`mstshash=`).
  - `TRACE` può registrare dati della negoziazione: usare `DEBUG` e anonimizzare (§07).

### Server alternativo e assistenza (baseline proposta)

- **Server alternativo.**
  - In caso di errore, se la policy lo abilita, l'utente sceglie fra server preautorizzati (anche un secondario). Non può inserire host né modificare il trust.
  - Un cambio di server arbitrario è riservato all'amministratore autenticato, dalla console o da una GUI locale protetta. Eventuale override temporaneo con audit e ripristino.
  - Mai inoltrare password salvate a un nuovo server.
  - Da confermare: basta l'override dell'amministratore o serve un selettore per l'utente.
- **Schermata di errore e assistenza.**
  - Da valutare una schermata minimale di stato/errore: nome del dispositivo, ultimo errore, contatto help desk, Riprova.
  - L'assistenza non è una funzione RDP: si riusa la GUI diagnostica dell'agent (§07). Online invia una richiesta con ID ed errore; offline mostra i contatti.
  - Niente ticket o chat, nessuna VNC automatica o nascosta.
  - In sessione basta un indicatore o una notifica nativa, se disponibile; nessun obbligo di bordo rosso o overlay. Modalità unattended configurabile.
  - Se la UI nativa basta, nessun wrapper. Un eventuale helper si limita a errore, supporto e server alternativo, e non aggira i limiti accettati (G-25).

### Gate PoC TM-02 e copertura laboratorio

**Condizioni del PoC.** Stesso Ubuntu LTS con GNOME Wayland, due monitor, almeno RDS 2022 e 2025. Si registrano versioni, PASS/FAIL/N/A, prerequisiti e regressioni.

1. **Avvio e uscita.**
   - Requisito: boot automatico in fullscreen; login DOMINIO\utente e UPN; logout e crash; kiosk effettivo con GNOME opzionale e senza accesso tecnico; hotkey standard.
   - Lab: autostart, fullscreen e uscita PASS (C2, C3.f, D1, E8); dominio + username PASS (C1); UPN e crash NOT RUN.
2. **Certificati e sicurezza.**
   - Requisito: RDS 2022/2025 con CA valida, autofirmato, nome errato o scaduto; fiducia o "ignora" decisi dall'amministratore; NLA/TLS; 2019 e legacy se disponibili, nessuna garanzia per il 2012; connessioni dirette.
   - Lab: un solo server RDS; fiducia precaricata PASS; il resto NOT RUN.
3. **USB.**
   - Requisito: prima e dopo il login, rimozione e reinserimento, più drive e filesystem; sola lettura, lettura/scrittura, blocco; nessun altro mount esposto.
   - Lab: storage locale RO/RW/vietato via UDisks2/polkit PASS (§06, E4); redirezione in RDP NOT RUN.
4. **Password Windows.**
   - Requisito: cambio in sessione con Ctrl+Alt+Fine o SAS; password scaduta e primo logon con NLA; RDWeb; aggiornamento delle credenziali memorizzate.
   - Lab: Ctrl+Alt+Canc apre "Cambia password" in kiosk (E8, G-42); cambio effettivo NOT RUN (G-14).
5. **Monitor e media.**
   - Requisito: multi-monitor, DPI e risoluzioni miste; clipboard testo (immagini e file se consentiti); audio; hotplug degli schermi; meeting locale e rientro in RDP.
   - Lab: NOT RUN.
6. **Riconnessione e credenziali.**
   - Requisito: caduta di rete o riavvio del server; comportamento su autenticazione e certificato; nessuna password nei log o negli argv; salvataggio con autologin e con login manuale; revoca.
   - Lab: password non esposta PASS (C1); salvataggio PARTIAL (C3.a); revoca PASS (C3.b, C5); ripresa della sessione PASS (D1.c); rete e credenziali errate NOT RUN.
7. **Gestione e scelta.**
   - Requisito: gestione centralizzata, permessi, server alternativo, UX nativa, funzionamento online e offline; misura del codice aggiuntivo, dei crash e della manutenzione; scelta di UN client.
   - Lab: G-20 aperto; server alternativo NOT RUN.

### Punti aperti e stato

**Punti aperti:**
- Scelta del client.
- Opzioni UI, server alternativi, salvataggio password su account condiviso, percorso NLA per password scaduta.
- G-18: bastano i permessi dei file per "locale e protetta" (§01) o serve altro, per esempio la cifratura del disco?
- G-22: limite ai riavvii implementato nella slice 05 (valori da confermare); `--gapplication-app-id` per un'istanza separata, da provare.
- G-26, G-20, G-03, G-19, G-23, G-31.
- Uscita tramite Windows quando l'uscita è vietata: Alt+F4 e "Disconnetti" del menu utente fanno logoff (G-41); disconnessione vera NOT RUN.
- G-40: risoluzione della sessione ripresa.

**Stato:**
- Requisiti consolidati; selezione del client aperta.
- Remmina provata su VM per avvio, fiducia, rilancio, password e flag di uscita.
- Non provati: RDS 2022 e 2025 distinti, USB, multi-monitor, password Windows, caduta di rete, FreeRDP SDL.

**Riferimenti:** [Opzioni profilo Remmina](https://remmina.gitlab.io/remminadoc.gitlab.io/md__builds__remmina_remmina_ci__remmina_wiki__remmina__config__file__options.html) · [sdl-freerdp](https://manpages.ubuntu.com/manpages/resolute/man1/sdl-freerdp.1.html) · [NLA e password scaduta](https://learn.microsoft.com/en-us/troubleshoot/windows-server/active-directory/error-password-change-expired-password) · [RD Web Access](https://learn.microsoft.com/en-us/troubleshoot/windows-server/remote/remote-desktop-web-access-troubleshooting) · [Policy redirezioni RDS](https://learn.microsoft.com/en-us/windows/client-management/mdm/policy-csp-remotedesktopservices) · [Ubuntu ESM](https://ubuntu.com/security/esm)

---

## 05 — Desktop GNOME, applicazioni locali, browser e periferiche

**Obiettivo.** Rendere disponibili le funzioni locali necessarie (meeting, browser, impostazioni essenziali, periferiche) quando il profilo le autorizza, con Ubuntu Desktop/GNOME standard e il minimo di codice proprietario.

### Decisioni

- **GNOME e Chrome.** GNOME come fornito da Ubuntu e Google Chrome come unico browser principale gestito (confermato il 03/12/2026).
  - Nessun desktop, launcher, centro impostazioni o browser proprietario.
  - Il catalogo che segue è una proposta da collaudare.
- **Natura del dispositivo.** Terminale dedicato e gestito, non un desktop generico; onboarding distruttivo (§02).
- **Avvio RDP.** RDP fullscreen automatico dopo il login dell'account operativo. GNOME è accessibile solo se la configurazione effettiva lo consente (§01, §04).
- **Configurazione e account.** Si configura tramite profilo e override di gruppo, sottogruppo e dispositivo (§03). Account operativo standard senza sudo; amministratore separato.
- **Funzioni locali.** Meeting locali (Teams, Zoom e altri) quando consentiti. Lo storage USB, anche durante la sessione RDP, è obbligatorio (§04, §06) e non deve compromettere HID, webcam e audio.
- **Controlli.** Solo dove applicabili e verificabili con componenti nativi: nascondere un'icona non ne impedisce l'esecuzione. Nessun componente custom (§04).

### Evidenza laboratorio 13.0 (quadro)

- **A0 (PASS).**
  - GNOME Shell, Mutter e GDM 50.1 su Wayland.
  - Estensioni attive di default: `ding`, `snapd-prompting`, `snapd-search-provider`, `tiling-assistant`, `ubuntu-appindicators`, `ubuntu-dock`, `web-search-provider`.
  - Firefox Snap preinstallato, Chrome assente; terminale `ptyxis`; un solo monitor virtuale.
- **NOT RUN.** Meeting, webcam, audio, GPU e doppio monitor: richiedono hardware reale. Permessi polkit di NetworkManager e CUPS.
- **E1 — G-04 e G-29 (PASS).**
  - Profilo `/etc/dconf/profile/thinme` (`user-db:user`, `system-db:thinme`) reso obbligatorio per l'UID dell'operativo con un link di root `/run/dconf/user/<uid>` creato da tmpfiles (`L+`). Il link prevale su `DCONF_PROFILE` e l'utente non può cambiarlo.
  - Valori opposti scritti nell'user-db dell'operativo: dopo il reboot tutte le chiavi gestite hanno il valore del system-db e `writable=false`. L'admin non usa il profilo e mantiene i default.
  - Una modifica del system-db (`dconf update`) si applica a caldo; un cambio di profilo richiede una nuova sessione.
- **E1 — terminale (G-30).** `disable-command-line=true` non impedisce di aprire Ptyxis (FAIL come controllo). `dpkg-statoverride --add root sudo 0750` sul binario lo nega all'operativo, anche via D-Bus activation, e lo lascia all'admin (PASS); l'icona resta visibile e l'avvio fallisce senza messaggio.
- **E1 — G-32 (PASS).** Con uscita vietata, prima della connessione RDP il grab non è attivo; il system-db svuota tutte le scorciatoie `as` di `org.gnome.desktop.wm.keybindings`, `org.gnome.shell.keybindings`, `org.gnome.mutter.keybindings` e le `media-keys` di sessione, con `overlay-key=''` e `enable-hot-corners=false`.
- **E2 — Chrome (PASS)**: vedi 05.7.
- **E5 — dialoghi di sistema nel kiosk (G-34, PASS con mitigazione).** update-notifier gira anche nella sessione dell'operativo e i crash generano il dialogo Apport sopra il kiosk. Mitigazione, solo per l'operativo: `com.ubuntu.update-notifier end-system-uids=2147483647` nel system-db con lock e drop-in `/etc/systemd/user/update-notifier-.path.d/` con `ConditionUser=!<operativo>`.
- **Requisiti emersi da §04.**
  - Terminale vietato anche con uscita consentita (G-30): fatto con `dpkg-statoverride` (E1).
  - Nessun'altra istanza di Remmina (G-22).
  - Desktop limitato, perché può comparire fra due avvii di Remmina (G-24): dock e icone del desktop disattivate nel system-db (E8, §04).
  - Profilo e lanciatore di Remmina non modificabili dall'utente (G-20).
  - Permesso `shortcuts-inhibitor` verificato e reimpostato dall'agent (G-28).

### 05.1 — GNOME e interfaccia (baseline proposta)

- **Interfaccia nativa.**
  - Restano desktop, dock, panoramica, barra superiore, notifiche e impostazioni native di GNOME.
  - Nessuna personalizzazione strutturale.
  - Nessun editor di temi, dock, icone, widget o schermate.
- **Impostazioni dal profilo.**
  - Sfondo aziendale opzionale (default Ubuntu).
  - Preferiti del dock coerenti con le app abilitate.
  - Collegamenti RDP e web.
  - Indicatore ThinMe.
  - Si applicano con dconf/GSettings e file `.desktop` gestiti. Niente fork né estensioni proprietarie, se evitabili.
- **Indicatore ThinMe.**
  - Usa AppIndicator/KStatusNotifierItem di `gnome-shell-ubuntu-extensions`.
  - Verificarne la visibilità, anche in fullscreen.
  - In modalità kiosk vale la schermata di stato/errore/diagnostica (§04, §07).
- **Preferenze e lock.**
  - Distinguere le preferenze iniziali modificabili dai valori imposti con lock.
  - Le limitazioni valgono per l'account operativo, non per l'amministratore.
  - Un nuovo profilo dconf può richiedere logout e login.

### 05.2 — Applicazioni e catalogo minimo (baseline proposta)

- **App obbligatorie e opzionali.**
  - Obbligatorie: RDP, agent e dipendenze; il profilo non può disinstallarle.
  - Opzionali: l'amministratore le installa, abilita, disabilita o rimuove, con versione, stato, esito ed eventuale riavvio.
  - Rimuovere un'app non cancella i dati personali (§06).
- **Chrome.**
  - Unico browser nell'MVP, su amd64: pacchetto ufficiale, aggiornamenti dal canale supportato.
  - Non gestire insieme Chrome, Edge, Firefox e Chromium.
  - Firefox Snap: valutarne la rimozione se non autorizzato, senza togliere dipendenze essenziali.
  - Altre architetture: da verificare.
- **Meeting.**
  - Teams: web/PWA ufficiale, che Microsoft dichiara supportata su Linux. Nessun wrapper Electron non ufficiale.
  - Meet: web app.
  - Zoom Workplace: client Linux del produttore, oppure web app se adeguata.
  - Preferire la web app; evitare client equivalenti installati in parallelo.
- **File e PDF.**
  - File manager GNOME per l'uso autorizzato (§06).
  - PDF nel browser o nel visualizzatore standard, solo se serve.
- **Catalogo.**
  - Catalogo piccolo, con installazione e rimozione centralizzate tramite APT/DEB da fonti attendibili, più gli Snap già presenti.
  - Niente marketplace, gestore AppImage/Flatpak o editor di script.
  - Aggiunta di pacchetti APT da parte dell'amministratore: da valutare, senza promessa di collaudo.
  - L'operatore non installa nulla: verificare store, installazioni user-local e percorsi non protetti dal solo sudo.
- **Stati di un'app.**
  - Distinguere tre stati: installata, visibile in dock/menu, realmente accessibile. dconf non è un'allowlist.
  - Rimuovere le app superflue e usare le restrizioni native; hardening avanzato solo se collaudato.
  - Non rimuovere pacchetti Ubuntu essenziali.

### 05.3 — Browser e servizi web (baseline proposta)

- **Policy machine-wide.**
  - JSON di proprietà di root in `/etc/opt/chrome/policies/managed/`.
  - Gestione on-premise, senza account Google, Google Admin o servizi cloud.
  - Verificare con `chrome://policy`, anche dopo ogni aggiornamento.
- **Modalità di navigazione.**
  - Tre modalità: non disponibile, libera, limitata ai siti autorizzati.
  - Se Teams, Meet o RDWeb richiedono il browser, "disabilitato come app" non significa runtime assente: validare la web app e che i siti non autorizzati restino irraggiungibili.
  - In kiosk, RDWeb serve solo per il cambio password (§04).
- **Opzioni.** Poche:
  - homepage;
  - URL autorizzati;
  - download (coerenti con §06);
  - stampa;
  - gestore password (disattivato di default);
  - estensioni non gestite bloccate;
  - account/sync personali e devtools disattivati.
- **Allowlist.**
  - `URLBlocklist`, `URLAllowlist` e `DownloadRestrictions` sono native; le policy per web app e scorciatoie sono da testare.
  - Includere i domini di SSO, redirect, autenticazione, servizi terzi e meeting; un servizio complesso non si riduce a un solo URL senza prova.
  - L'allowlist non è un filtro di rete, non isola le app e non blocca ogni trasferimento: nessuna promessa di blocco degli upload.
- **Meeting e privacy.**
  - Camera, microfono e condivisione dello schermo passano dai normali controlli del browser e del portal.
  - Nessuna acquisizione delle credenziali SSO.
  - Password del browser, cookie/sessioni e "Ricorda password" RDP restano separati (§04, §06).
  - Non bloccare i cookie necessari; testare login e MFA.
- **Collegamenti web amministrativi.** Nome, URL e icona opzionale; si aprono nel browser gestito o come web app.

### 05.4 — Impostazioni locali e autorizzazioni (baseline proposta)

- **Livelli di autorizzazione.**
  - Consentito / autenticazione amministrativa / vietato, solo per le operazioni polkit supportate.
  - Preferenze GNOME: libere, oppure imposte e bloccate dove supportato.
  - Nessun prompt password custom.
- **Preferenze libere (se il desktop locale è consentito).**
  - Comprendono volume e mute, microfono e dispositivo audio, mouse e touchpad, layout di tastiera, disposizione, risoluzione, scaling e rotazione dei monitor.
  - Sono persistenti e separate dai file effimeri. Il profilo può fissare un default, ma non le sovrascrive a ogni check-in.
  - L'imposizione delle impostazioni display va collaudata; nessuna promessa di controllo completo su Mutter/Wayland.
- **Rete.**
  - Default Ethernet/DHCP.
  - Wi-Fi e scelta di una rete esistente: consentiti o limitati.
  - IP, DNS e profili di rete protetti da amministratore via NetworkManager/polkit; granularità da verificare con `nmcli general permissions`.
  - La rete di management non si interrompe senza un percorso di recovery. Nessun network manager alternativo.
- **Stampanti e Bluetooth.**
  - Stampanti già configurate utilizzabili; aggiunta e modifica con amministratore via CUPS/polkit. Stampa via RDP da testare.
  - Bluetooth: pairing di audio e periferiche, senza gestione avanzata.
- **Alimentazione.**
  - Spegnimento e riavvio da GNOME consentiti (logind).
  - Sospensione disattivata di default; gestione energetica e spegnimento dello schermo per inattività da valutare.
  - Logout e reboot sono azioni distinte. Lo spegnimento fisico non si può impedire.
- **Operazioni tecniche.**
  - Terminale, utenti e servizi, installazioni, estensioni GNOME e configurazione dell'agent: vietati, oppure con autenticazione amministrativa.
  - Disabilitare il terminale non crea una sandbox: verificare scorciatoie, TTY, file manager/URI e percorsi indiretti.
  - Mai limitare l'amministratore di recupero.
- **Lingua, fuso orario, layout.**
  - Lingua, fuso orario e layout predefinito si impostano dal profilo e dagli override.
  - Nessuna risoluzione incompatibile: gestire hotplug ed EDID con un fallback funzionante.
- **Inventario.** Inventario reale di monitor, audio, USB e rete visibile in console.

### 05.5 — Meeting e interazione con RDP (baseline proposta)

- **Esecuzione.** Le app girano nell'account operativo e si collegano ai servizi direttamente dal dispositivo.
- **PoC.**
  - Teams web/PWA, Meet, Zoom (nativo o web) con RDP in background.
  - Webcam, microfono e cuffie USB/Bluetooth, cambio dispositivo, audio RDP in contemporanea.
  - Condivisione della finestra RDP via PipeWire/portal Wayland: la finestra potrebbe dover restare non minimizzata. Verificare con più monitor e senza interruzioni.
- **Limiti.**
  - Nessuna promessa di parità web/desktop né di condivisione audio del desktop Linux.
  - Nessuna media optimization RDS proprietaria; il server ThinMe non trasporta audio né video.
- **Hardware proposto.**
  - x86-64, 8 GB di RAM, SSD, CPU con accelerazione video, doppio monitor.
  - Con 4 GB solo uso RDP, senza meeting garantiti.
  - Misurare CPU, RAM, frame persi e temperatura sull'hardware reale; nessun modello di CPU fissato senza test.
- **Evidenza laboratorio 13.0:** NOT RUN.

### 05.6 — Controlli GNOME (MVP proposto)

**Modello di gestione**
- **Tre stati per ogni controllo:**
  - non gestito (si rimuove solo la policy ThinMe);
  - default modificabile;
  - imposto e bloccato, dove supportato.

  Le preferenze libere non si sovrascrivono a ogni check-in.
- **Operazioni privilegiate:** consentito / `auth_admin` / vietato, solo per azioni polkit supportate. Nessun wrapper generico.
- **UI:** nome comprensibile, valore effettivo, origine, stato pending/unsupported. Le chiavi tecniche non si mostrano.
- **Scheda di ogni controllo:** tipo, default, supporto per versione, validazione, apply/readback, test e impatto (live, logout o reboot).
- **Ambito:** pochi controlli mirati, non una UI generica su GSettings.

**Controlli**
- **Sfondo.**
  - Chiavi: `org.gnome.desktop.background` `picture-uri`, `picture-uri-dark` (schema da verificare), `picture-options`.
  - Immagine locale di proprietà di root, con download verificato e versioni chiara/scura. Il valore è bloccabile.
- **Dock.**
  - `org.gnome.shell favorite-apps`: ID `.desktop` derivati dalle app e dai collegamenti autorizzati; lock proposto.
  - Verificare gli ID reali e l'integrazione con Ubuntu Dock.
  - Non è un'allowlist.
- **Estensioni.**
  - `org.gnome.shell enabled-extensions` e `disable-user-extensions`.
  - Si conservano dock e AppIndicator senza disattivare l'indicatore.
  - Con uscita vietata `disabled-extensions=['ubuntu-dock@ubuntu.com','ding@rastersoft.com']` con lock nasconde dock e icone del desktop fra due avvii di Remmina (E8, G-24).
  - Estensioni proprie solo se un PoC ne dimostra la necessità.
- **Indicatore dell'agent.**
  - Mostra stato, nome del dispositivo, diagnostica, ultima sincronizzazione e accesso alle impostazioni protette (§07).
  - In fullscreen la visibilità non è garantita.
- **Terminale.**
  - `org.gnome.desktop.lockdown disable-command-line=true` e `media-keys terminal=[]`, più rimozione dei launcher gestiti.
  - `disable-command-line` non impedisce di aprire Ptyxis (E1, G-30). Il divieto si applica a livello OS con `dpkg-statoverride --add root sudo 0750` sui binari dei terminali installati (inventario dai `.desktop` con categoria `TerminalEmulator`); dpkg lo mantiene dopo gli aggiornamenti e l'admin, nel gruppo `sudo`, conserva il terminale.
  - Non impedisce shell e binari: collaudare TTY, Wayland, editor, URI, file picker e account tecnico.
  - Mai applicare regole X11 su Wayland.
  - Vietato anche con uscita consentita (G-30).
- **Uscita vietata.** `org.gnome.mutter.wayland.keybindings` `restore-shortcuts=[]` e `switch-to-session-1..12=[]`, con lock solo per l'account operativo (D1.f, G-29). Anche prima della connessione RDP (G-32): tutte le chiavi `as` di `org.gnome.desktop.wm.keybindings`, `org.gnome.shell.keybindings` e `org.gnome.mutter.keybindings` vuote, `media-keys` di sessione vuote, `org.gnome.mutter overlay-key=''`, `org.gnome.desktop.interface enable-hot-corners=false` (E1 PASS).
- **Logout e cambio utente.**
  - Chiavi: `org.gnome.desktop.lockdown disable-log-out` e `disable-user-switching`.
  - Conservare il login dell'amministratore (§01) ed evitare il lockout.
  - Proposta: lasciare logout e cambio utente da GDM dove servono alla manutenzione; default da confermare.
- **Blocco schermo e inattività.**
  - Chiavi: `org.gnome.desktop.session idle-delay` (uint32 in secondi, 0 = mai), `org.gnome.desktop.screensaver lock-enabled` e `lock-delay`.
  - La UI separa spegnimento dello schermo, blocco e sospensione.
  - Il blocco deve potersi sbloccare anche con l'autologin, senza chiedere password che l'utente non conosce.
  - Default da confermare; verificare l'effetto su RDP e assistenza.
  - **Evidenza laboratorio 13.0 — B1.a ed E1 (PASS):**
    - Con `lock-enabled=false` e `org.gnome.desktop.lockdown disable-lock-screen=true` il desktop si riattiva senza password.
    - I default Ubuntu (`lock-enabled=true`, `lock-delay=0`, `idle-delay=300`) chiuderebbero fuori un account senza password (G-04). Nel system-db con lock: `lock-enabled=false`, `ubuntu-lock-on-suspend=false`, `disable-lock-screen=true`, `sleep-inactive-ac-type='nothing'`.
    - Resta `idle-delay=300`, cioè schermo spento dopo 5 minuti; il default per i terminali RDP è da definire (G-05). Con lo schermo spento lo shield è attivo e GNOME Remote Desktop rifiuta la sessione (G-33, §07).
- **Sospensione.**
  - `org.gnome.settings-daemon.plugins.power` `sleep-inactive-ac-type` e `sleep-inactive-battery-type` con i relativi timeout; proposta: `'nothing'` in AC.
  - Verificare lo schema sulla LTS.
  - Azioni manuali via `org.freedesktop.login1.*` e polkit; testare con più sessioni e con inhibit.
  - Nessuna promessa sul pulsante fisico.
- **Tastiera.**
  - `org.gnome.desktop.input-sources sources` (xkb, layout+variante); `xkb-options` solo se serve; locale via `localectl`.
  - Valore libero, oppure bloccato dove verificato.
  - Testare GDM, sessione e RDP, con tastiere internazionali e hotplug.
- **Lingua, fuso orario, hostname.**
  - Si gestiscono con `localectl`, `timedatectl` e `hostnamectl`.
  - Hostname per dispositivo, mai lo stesso per un intero profilo; il nome del dispositivo è distinto dall'hostname.
  - Classificare le modifiche che richiedono una nuova sessione.
- **Monitor.**
  - Fonti: Mutter, `~/.config/monitors.xml`, `/etc/xdg/monitors.xml` e D-Bus `org.gnome.Mutter.DisplayConfig`.
  - Default: l'utente configura gli schermi; ThinMe legge la configurazione e la rende persistente per quel setup hardware.
  - Mai copiare `monitors.xml` fra hardware diversi.
  - Da collaudare: imposizione via sistema o D-Bus e fallback quando un display viene rimosso o l'EDID cambia.
  - Niente `xrandr` su Wayland. La configurazione dei monitor in RDP è separata (§04).
- **Audio, mouse e touchpad, accessibilità.**
  - Restano liberi (GNOME, PipeWire, WirePlumber); si rilevano le periferiche.
  - Nessun controllo centralizzato del volume.
  - Non bloccare webcam e HID per limitare lo storage.
- **Rete (NetworkManager).**
  - Default Ethernet/DHCP; IP statico per singolo PC o tramite override; Wi-Fi da decidere.
  - Azioni polkit: `org.freedesktop.NetworkManager.settings.modify.system`, `.settings.modify.own`, `.settings.modify.global-dns`, `.network-control`, `.enable-disable-wifi`, `.enable-disable-network`.
  - Verificare `nmcli general permissions` nel contesto dell'account operativo.
  - Nessuna regola ampia che blocchi un Wi-Fi autorizzato o disconnetta l'agent.
- **Stampanti.** CUPS/polkit per la configurazione; uso secondo la policy di stampa; verificare la stampa diretta e quella via RDP.
- **Account online, app, servizi e utenti.**
  - Nessun account aggiuntivo né store autonomo.
  - Privilegi standard e polkit, più `org.gnome.desktop.lockdown` e le policy sugli account online se servono.
  - Verificare Snap/PackageKit, installazioni user-local ed eseguibili. Nessuna allowlist degli eseguibili.
- **Stampa e salvataggio.**
  - `disable-printing` e `disable-save-to-disk` valgono solo per le app che li rispettano.
  - La stampa di Chrome ha una policy propria; filesystem e USB sono trattati in §06.
- **Esclusioni.** Nessun editor arbitrario di chiavi dconf, nessun pannello impostazioni alternativo, nessuna promessa di nascondere ogni pannello di Impostazioni.

**Applicazione da parte dell'agent**
- **File e profilo dconf.**
  - Un servizio root genera file separati (es. `/etc/dconf/db/thinme.d/00-policy` e `/etc/dconf/db/thinme.d/locks/00-policy`).
  - Usa un profilo dconf dedicato all'account operativo (es. `/etc/dconf/profile/thinme` con `user-db:user` e `system-db:thinme`), mantenendo le basi Ubuntu, poi esegue `dconf update`.
- **Selezione del profilo.**
  - Profilo obbligatorio per UID: link di root `/run/dconf/user/<uid>` → `/etc/dconf/profile/thinme`, creato a ogni boot da una riga tmpfiles `L+`. Prevale su `DCONF_PROFILE`, non richiede modifiche a GDM o PAM e l'utente non lo può cambiare (E1 PASS).
  - Il profilo dell'amministratore non si tocca: l'amministratore mantiene il terminale.
  - I lock si generano dal keyfile (una riga per chiave) in `locks/`, poi `dconf update`.
  - `DCONF_PROFILE` non è una sandbox contro un utente ostile: le restrizioni di sicurezza vanno applicate a livello di OS e di applicazione.
- **Lock, validazione e readback.**
  - Lock solo sui campi imposti.
  - Validazione con `gsettings list-schemas`, `list-keys`, `range`, `get` e `writable`, eseguiti nella sessione dell'utente (per esempio `systemd-run --user -M <operativo>@`), non con l'ambiente di root.
  - Readback con un componente di sessione su D-Bus.
  - Le modifiche al profilo richiedono una nuova sessione.
- **Scrittura e gerarchia.**
  - Scrittura atomica, rollback, errori espliciti; mai cancellare configurazioni esterne.
  - Nessuna risoluzione locale della gerarchia: il manager invia la configurazione effettiva (§03).

### 05.7 — Chrome (proposta di dettaglio)

**Evidenza laboratorio 13.0 (E2, Chrome 158 stable, PASS):**
- **Policy** in `/etc/opt/chrome/policies/managed/thinme.json`, origine piattaforma, livello obbligatorio. Provate: navigazione limitata, pagine iniziali e preferiti, `WebAppInstallForceList`, download, stampa, password, profili e sync, estensioni, DevTools, Safe Browsing, `SSLErrorOverrideAllowed`, `ClearBrowsingDataOnExitList`.
- **Applicazione a caldo**: una modifica del JSON compare in `chrome://policy` dopo circa 12 s, senza riavvio.
- **Restrizioni verificate dall'operativo**: URL fuori allowlist bloccati; incognito, ospite e nuovo profilo assenti; DevTools disattivati; stampa e "Salva pagina" senza dialogo né file; estensioni bloccate; errore TLS senza "Procedi".
- **Primo avvio (G-43)**: senza preparazione compaiono termini di servizio aggiuntivi, sblocco del portachiavi (autologin, G-06), scelta del motore di ricerca e traduzione. Si evitano con il marcatore `~/.config/google-chrome/First Run`, un portachiavi predefinito non cifrato creato prima del primo avvio, `DefaultSearchProvider*` e `TranslateEnabled=false`.
- **Limiti**:
  - `AutofillAddressEnabled` e `AutofillCreditCardEnabled` risultano obsolete in Chrome 158 (G-44);
  - la nuova scheda richiede `NewTabPageLocation`;
  - la PWA forzata crea il lanciatore in `~/.local/share/applications`, scrivibile dall'utente (G-45);
  - gli aggiornamenti Chrome non rientrano nelle origini di `unattended-upgrades` (G-46, §08).
- **Verifica dall'agent**: `chrome://policy` non si legge senza DevTools; l'agent controlla il file e un esito funzionale (per esempio un URL bloccato).

**Gestione delle policy**
- Chrome stable del produttore, pacchetto APT/DEB amd64.
- Esclusi Google Admin/Workspace, Chrome Enterprise Premium e browser proprietari.
- Policy machine-wide di proprietà di root in `/etc/opt/chrome/policies/managed/thinme.json`. `/recommended/` solo per preferenze; nell'MVP prevale mandatory.
- Validazione:
  - tipo, schema, supporto Linux, versione e livello;
  - niente chiavi duplicate, scrittura atomica;
  - rilevare conflitti e policy non supportate;
  - verificare in `chrome://policy` se si applica a caldo o dopo un riavvio. Scrivere il JSON non dimostra che la policy sia applicata.
- Le policy valgono anche per il Chrome dell'amministratore: va documentato, nessuna esenzione possibile.

**Navigazione e avvio**
- Modalità di navigazione:
  - libera: `URLBlocklist` assente, oppure denylist;
  - limitata: `URLBlocklist=["*"]` più `URLAllowlist`;
  - non disponibile: rimuovere il browser se nulla ne dipende. Se servono PWA o RDWeb, collegamenti più allowlist, senza promettere il blocco dell'interfaccia o l'isolamento della singola PWA.
- L'allowlist non è un firewall né un DLP. Testare redirect, schemi URL, `file://` se richiesto, link esterni e finestre aperte dalle PWA.
- Pagine iniziali e preferiti: `HomepageLocation`, `HomepageIsNewTabPage`, `ShowHomeButton`; `RestoreOnStartup=4` con `RestoreOnStartupURLs`; `ManagedBookmarks`, `BookmarkBarEnabled`. Niente editor della toolbar né motore di ricerca custom.

**Web app**
- `WebAppInstallForceList` con `url`, `default_launch_container="window"` e `create_desktop_shortcut` opzionale. L'installazione è silenziosa; l'app non si può disinstallare finché è forzata.
- Gestire rimozione e stato; verificare ID, menu e dock per Teams PWA, Meet, intranet e RDWeb.
- La web app non è un confine di sicurezza rispetto al browser.
- URL per SSO, MFA e redirect documentati e testati per ogni servizio; nessuna allowlist incompleta cablata nel codice.

**Download, stampa e credenziali**
- Download:
  - `DownloadRestrictions=3` blocca i download gestiti, non ogni scrittura (salvataggio pagina e stampa PDF da verificare);
  - se consentiti: Safe Browsing, `DownloadDirectory` gestita quando §06 richiede una cartella temporanea, `PromptForDownloadLocation=false` se la cartella è imposta;
  - nessun filtro per tipo o dimensione.
- Stampa: `PrintingEnabled`; testare stampa e salvataggio in PDF. Vale solo per Chrome.
- Password: `PasswordManagerEnabled`, proposta `false`.
  - Non cancella le password già salvate (§06); testare dopo un cambio di profilo.
  - Le password Chrome sono distinte da quelle RDP; nessun segreto inviato alla console.
- Autofill: `AutofillAddressEnabled=false` e `AutofillCreditCardEnabled=false` risultano obsolete in Chrome 158 (G-44): l'eventuale sostituzione va verificata nell'elenco ufficiale, a ogni versione.
- Profili e sync, valori fissi proposti: `BrowserSignin=0`, `SyncDisabled=true`, `BrowserAddPersonEnabled=false`, `BrowserGuestModeEnabled=false`, `IncognitoModeAvailability=1`.
  - Login ai siti e SSO Google/Microsoft devono continuare a funzionare.
  - Nessuna policy sull'incognito per profilo, se non richiesta.
- Cookie, cronologia, cache e sessioni: regole in §06; valutare `ClearBrowsingDataOnExitList` e/o `ForceEphemeralProfiles`.
  - Non contare sulla sola chiusura del browser: crash, reboot e processi in background la aggirano.
  - Non cancellare configurazioni, PWA o preferenze.
  - Collaudare la modalità persistente e quella effimera con autologin e meeting.
  - Nessun accesso a profilo, cookie o password per la telemetria.

**Estensioni e hardening**
- Estensioni: `ExtensionSettings {"*":{"installation_mode":"blocked"}}`. Eccezioni o force-installed dall'amministratore solo come evolutiva, verificando le web app.
- Hardening:
  - `DeveloperToolsAvailability=2`;
  - Safe Browsing attivo (candidato `SafeBrowsingProtectionLevel=1`);
  - `SSLErrorOverrideAllowed=false`, indipendente dall'eccezione certificato RDP;
  - CA autorizzata per i siti interni; mai un bypass TLS globale.

**Media e pop-up**
- Camera e microfono:
  - `VideoCaptureAllowed`/`AudioCaptureAllowed`: prompt esplicito di default; blocco ammesso se non servono;
  - `*CaptureAllowedUrls` (accesso senza prompt): rinviate.
- Condivisione schermo: `ScreenCaptureAllowed` e allowlist delle origini da collaudare; condivisione solo con il consenso del portal Wayland, senza acquisizione automatica.
- Pop-up e notifiche: default di Chrome; whitelist pop-up per SSO solo su necessità verificata.

**Fuori dall'MVP**
- Proxy, WebUSB/WebBluetooth, cookie di terze parti, blocco degli upload, DLP, estensioni custom, firewall applicativo.
- Le policy del browser non sostituiscono quelle di filesystem o di rete.

**Test**
- Policy mandatory in `chrome://policy` (stato OK, origine platform/machine, valore):
  - applicazione a caldo o con riavvio;
  - rimozione;
  - cambio di profilo/override;
  - drift;
  - policy non supportate.
- App installate e disinstallate; navigazione libera e limitata; link esterni dalle PWA.
- SSO/MFA con `BrowserSignin` disabilitato.
- Download, salvataggio pagina, stampa PDF, password già memorizzate.
- Crash; profili ed estensioni bloccati; webcam, microfono e condivisione RDP su Wayland.
- Test sia con l'amministratore sia con l'utente. Con un JSON machine-wide non ci sono policy per singolo utente.

### Implementazione (slice 06, #6 — 05/12/2026)

Agent 0.4.0, capability `desktop`. Tutto vale **solo per l'account operativo**: l'amministratore non usa il profilo dconf, mantiene i default di Ubuntu e il terminale.

- **Campi del profilo** (sezione Desktop e autorizzazioni, §12.2): sfondo, layout di tastiera, lingua, fuso orario, spegnimento dello schermo, blocco dello schermo, sospensione, reti Wi-Fi. Il server valida valori e combinazioni; l'agent rivalida tutto, perché i valori finiscono in file e argv.
  - Tre stati solo dove sono reali. Per sfondo, layout e spegnimento dello schermo: "Non gestito" (nessuna chiave ThinMe), default modificabile (chiave nel system-db senza lock), imposto (con "Impedisci di cambiare…", lock). Gli altri campi sono un valore e basta.
  - Lingua e fuso orario sono impostazioni di sistema (`localectl`, `timedatectl`): un utente standard non le cambia comunque (polkit `auth_admin` di Ubuntu). La lingua è il default del sistema: l'utente può sceglierne un'altra per sé dalle Impostazioni.
  - I preferiti del dock sono rinviati a #7: derivano dal catalogo delle applicazioni.
- **File sul dispositivo** (root, scritti in modo atomico, rilevati e verificati rileggendoli):
  - `/etc/dconf/profile/thinme` (`user-db:user`, `system-db:thinme`, più eventuali `system-db:` locali già presenti, sotto);
  - `/etc/tmpfiles.d/thinme-dconf.conf` con `L+ /run/dconf/user/<uid>` verso il profilo, applicato subito con `systemd-tmpfiles --create` e a ogni boot (E1);
  - `/etc/dconf/db/thinme.d/00-thinme` e `locks/00-thinme`, poi `dconf update` solo se cambiano. Le chiavi e gli schemi si verificano prima con `gsettings list-schemas --print-paths`, `list-keys` e `range` (una chiave assente fa fallire l'applicazione, mai una scrittura alla cieca);
  - `/etc/polkit-1/rules.d/50-thinme.rules`, scritto solo se serve una restrizione; altrimenti rimosso;
  - `/usr/share/backgrounds/thinme/<sha256>.png|.jpg`: lo sfondo scaricato da `GET /api/agent/assets/<sha256>` (massimo 5 MB), accettato solo se l'hash coincide e il contenuto è PNG o JPEG. Le immagini di configurazioni precedenti si cancellano.
- **Sempre applicati** (con lock): `disable-command-line=true`, `media-keys terminal=[]`, `disable-user-extensions=true`. Terminale negato con `dpkg-statoverride --update --add root sudo 0750` sui binari dei `.desktop` con categoria `TerminalEmulator`, compreso l'`Exec` del servizio D-Bus (G-30). Lo statoverride resta anche se la policy cambia: il terminale è vietato in ogni caso (§05.4).
- **Uscita vietata** (server RDP configurato e accesso al desktop disattivato), con lock:
  - tutte le chiavi `as` di `org.gnome.desktop.wm.keybindings`, `org.gnome.shell.keybindings`, `org.gnome.mutter.keybindings` e `org.gnome.mutter.wayland.keybindings` vuote (compresi `restore-shortcuts` e `switch-to-session-*`), lette dallo schema installato e non da un elenco fisso;
  - `media-keys` di sessione vuote (logout, impostazioni, home, ricerca, browser, posta, aiuto, calcolatrice, salvaschermo);
  - `overlay-key=''`, `enable-hot-corners=false`, `disabled-extensions=['ubuntu-dock@ubuntu.com', 'ding@rastersoft.com']` (G-24, G-29, G-32).
- **Blocco dello schermo** (G-04): con l'accesso automatico, o con il blocco disattivato, `lock-enabled=false`, `ubuntu-lock-on-suspend=false` e `disable-lock-screen=true`; altrimenti `lock-enabled=true`. Sempre con lock.
- **Sospensione** disattivata (default): `sleep-inactive-ac-type` e `-battery-type` = `'nothing'` con lock, e regola polkit che nega `org.freedesktop.login1.suspend*`/`hibernate*` all'operativo. Spegnimento e riavvio restano consentiti (default di Ubuntu per la sessione attiva).
- **Reti Wi-Fi**: "consentito" (default di Ubuntu) oppure "con la password dell'amministratore": `AUTH_ADMIN` per `enable-disable-wifi`, `network-control`, `settings.modify.own` e `wifi.share.*`. Indirizzi IP, DNS e connessioni di sistema (`settings.modify.system`, `global-dns`) e stampanti (`cups-pk-helper`) richiedono già l'amministratore con i default di Ubuntu: ThinMe non aggiunge regole.
- **Ordine e atomicità.** Lingua e fuso orario si controllano (installati sul dispositivo) prima di scrivere qualunque cosa: una lingua mancante fa fallire il comando senza toccare account, RDP o desktop. Ogni file è sostituito in modo atomico; il readback dopo l'applicazione rilegge file, link del profilo, statoverride e impostazioni di sistema, e le chiavi gestite **come l'operativo** (`runuser`): `gsettings get` e `writable` per quelle bloccate, `dconf read -d` e `writable` per i default.
- **Nuovo accesso richiesto** (`pendingLogout`, §12.3): il profilo dconf, la lingua e l'uscita vietata valgono dalla sessione successiva. L'agent salva quali sessioni dell'operativo erano aperte quando sono cambiati (e la lingua effettiva del sistema, non il campo); finché una di quelle resta aperta nello stesso boot, il dispositivo lo segnala. Il resto (sfondo, layout, spegnimento, Wi-Fi, sospensione) vale a caldo.
- **Aggiornamento da un agent senza la funzione desktop**: finché la policy desktop non è stata applicata da un agent che la conosce, l'hello riporta `appliedRevision` 0 e il server rimanda la configurazione desiderata da solo.
- **Limiti**:
  - recupero dell'amministratore con uscita vietata solo dalla console (§01);
  - "Non gestito" per layout, lingua e fuso orario lascia il valore attuale del sistema, non ripristina quello originale: per tornarci si imposta esplicitamente;
  - una lingua si può scegliere solo se è installata nell'immagine (`locale -a`), con le traduzioni dei language pack;
  - le immagini caricate non si cancellano dal server e sono pubbliche per chi conosce l'hash (`GET /api/agent/assets/<sha256>`, senza autenticazione: l'agent non ha credenziali HTTP);
  - il blocco del terminale non è una sandbox e dconf non è una barriera contro un utente ostile (§05.6);
  - i preferiti del dock arrivano con #7; stampanti e Bluetooth restano ai default di Ubuntu.

### Matrice dei controlli (slice 06)

| Controllo | Classe | Meccanismo |
|---|---|---|
| Sfondo, layout, spegnimento dello schermo (default o imposto) | Nativo | system-db dconf, lock per l'operativo |
| Blocco dello schermo, sospensione per inattività | Nativo | system-db dconf con lock (G-04) |
| Scorciatoie, overview, angoli attivi, TTY (`switch-to-session-*`), uscita dal grab | Nativo | system-db dconf con lock (G-29, G-32) |
| Dock e icone del desktop con uscita vietata | Nativo | `disabled-extensions` con lock (G-24) |
| Estensioni dell'utente | Nativo | `disable-user-extensions` con lock |
| Lingua, fuso orario, layout di sistema | Nativo | `localectl`, `timedatectl` |
| Sospensione manuale, Wi-Fi con password admin | Integrabile | regola polkit per l'operativo |
| IP/DNS/connessioni di sistema, stampanti, installazioni, account | Nativo (default Ubuntu) | polkit `auth_admin` già presente, nessuna regola ThinMe |
| Terminale | Integrabile | `dpkg-statoverride root:sudo 0750` (G-30) |
| Remmina e `shortcuts-inhibitor` | Integrabile | §04, slice 05 |
| Preferiti del dock | Rinviato | #7, dal catalogo delle applicazioni |
| Nessuno | Custom | nessuna estensione GNOME, nessun wrapper o prompt proprio |
| Pulsante fisico di accensione, sandbox contro un utente ostile, nascondere ogni pannello di Impostazioni | Non supportato | — |

### Collaudo slice 06 (VM di laboratorio, 05/12/2026)

VM adottata (Ubuntu 26.04.1, GNOME 50 Wayland), agent 0.4.0, profilo con server RDP, accesso al desktop disattivato e operativo `cassa` in autologin; console di sviluppo.

- **Prima applicazione: PASS.** File dconf, profilo, tmpfiles e regola polkit scritti; `dconf update` accetta il commento in `locks/`; link `/run/dconf/user/1004`; Ptyxis `root:sudo 0750`. Una seconda Sincronizza non riscrive nulla.
- **Lock e readback: PASS.** Come `cassa`: `overlay-key=''`, `disable-command-line=true`, dock e DING disabilitati, `switch-applications=[]`, `sleep-inactive-ac-type='nothing'`, `lock-enabled=false`, tutti `writable=false`; `gsettings set` rifiutato ("La chiave non è scrivibile"). L'amministratore: `overlay-key='Super'`, scrivibile.
- **Nuovo accesso richiesto: PASS.** Con la sessione di `cassa` aperta durante l'applicazione la console mostra "Nuovo accesso richiesto"; dopo il reboot torna "Applicata".
- **Reboot: PASS.** tmpfiles ricrea il link; nella sessione in autologin dock e DING non sono attivi.
- **Desktop consentito: PASS.** Spariscono le chiavi del kiosk e restano riga di comando, scorciatoia del terminale ed estensioni utente. Dopo il reboot: dock e DING attivi, `overlay-key='Super'`, Alt+Tab ripristinato, riga di comando ancora vietata. Ptyxis: `cassa` non lo esegue (`test -x` = 1), l'amministratore sì.
- **Campi del desktop: PASS.** Sfondo caricato (hash verificato, file nel percorso di root), layout svizzero francese bloccato (`localectl`: `ch`/`fr`, `input-sources` bloccato), spegnimento a 10 minuti bloccato, fuso `Europe/Zurich`.
- **Autorizzazioni: PASS** con `pkcheck` sul processo `gnome-shell` di `cassa`. Wi-Fi con password: `enable-disable-wifi`, `network-control` e `settings.modify.system` = autenticazione richiesta. Consentito: `enable-disable-wifi` = sì. Sospensione vietata: `suspend` e `hibernate` = no; spegnimento e riavvio = sì.
- **Errore e atomicità: PASS** (dopo correzione). Lingua tedesca non installata: comando fallito con "lingua de_DE.UTF-8 non installata sul dispositivo". La prima versione aveva già scritto i file e il layout: il controllo ora precede ogni scrittura; nuovo collaudo, file e regole polkit invariati.
- **Rimozione della policy: PASS.** Campi a "Non gestito": tornano i valori GNOME dell'utente (sfondo Adwaita, layout `it`, 300 s), di nuovo scrivibili; l'immagine è cancellata. Layout e fuso di sistema restano gli ultimi impostati (limite documentato).
- **Falso "Nuovo accesso richiesto": corretto.** Impostare la lingua già attiva lo segnalava; ora conta la lingua effettiva del sistema.
- **Aggiornamento da agent senza desktop: PASS** (dopo correzione). La migrazione aumenta la revisione e un agent 0.3.0 la "applica" ignorando il desktop; dopo l'aggiornamento la console mostrava Applicata senza policy. Simulato togliendo lo stato della policy: l'hello riporta revisione 0 e il server rimanda la configurazione da solo.
- **Console: PASS** a 1280×720 e 1440×900 (Playwright): sezione Desktop e autorizzazioni, blocco visibile solo con il valore gestito, elenco IANA dei fusi, file non immagine rifiutato, anteprima e Rimuovi dello sfondo, conferma con "Effetto dal prossimo accesso dell'account operativo", capacità desktop e stato Applicata nel dettaglio; nessun errore in console o HTTP.
- **Già coperte dal laboratorio §13.0 (DEV-27), stessa VM e stesse chiavi:** scorciatoie, Super, Super+Esc, Ctrl+Alt+F3, Alt+Tab prima della connessione e overview con uscita vietata (E1, G-29, G-32); dock fra due avvii di Remmina (E8, G-24); terminale via D-Bus (E1, G-30); sblocco senza password con l'autologin (B1.a, E1).
- **NOT RUN:**
  - prova interattiva alla console della VM delle scorciatoie con le chiavi generate dall'agent (le chiavi sono un sovrainsieme di quelle provate in E1);
  - blocco dello schermo con l'accesso con password (il profilo di laboratorio usa l'autologin);
  - cambio reale di lingua (nessun'altra lingua installata nella VM);
  - Wi-Fi e stampa reali (la VM non ha Wi-Fi; CUPS resta ai default di Ubuntu);
  - accesso dell'amministratore da GDM dopo aver riattivato il desktop (stessa via di E1, non ripetuta).

### Punti aperti

- **05.1:** AppIndicator, dock standard e sfondo opzionale; nessuna estensione propria.
- **05.2:**
  - Teams e Meet come web/PWA, Zoom nativo solo se necessario.
  - Catalogo ristretto oppure aggiunta di pacchetti APT da parte dell'amministratore.
- **05.3:**
  - Modalità del browser e web app autorizzate.
  - Default per download, stampa, password e cookie, coerenti con §06.
- **05.4:**
  - Quali preferenze lasciare libere e quali operazioni proteggere (Wi-Fi, Bluetooth, stampanti, alimentazione).
  - Nessuna promessa di tre livelli per ogni campo.
- **05.5:** scenari di meeting e periferiche indispensabili nel primo rilascio, poi test su hardware rappresentativo.
- **Laboratorio:**
  - default di spegnimento dello schermo (G-05), che con lo shield attivo blocca anche l'assistenza (G-33, §07);
  - divieto di altre istanze di Remmina (G-22);
  - polkit di NetworkManager e CUPS dall'account operativo: NetworkManager verificato con `pkcheck` nella slice 06; Wi-Fi reale e CUPS ancora NOT RUN.

### Criteri di accettazione

- **App e privilegi.**
  - Il profilo installa le app necessarie, ne rileva versioni ed esiti, mostra collegamenti coerenti e non rimuove componenti essenziali.
  - L'operatore senza sudo non cambia la configurazione tecnica né aggiorna pacchetti per le vie normali.
- **Uscita da RDP.**
  - Se GNOME è consentito: uscita da RDP → meeting o browser autorizzato → ritorno alla stessa sessione. Tastiera, audio, webcam, monitor e condivisione RDP funzionano dove supportati.
  - Se GNOME è vietato: il kiosk non si aggira con le scorciatoie normali né con i collegamenti.
- **Browser.**
  - Libero, limitato o assente secondo il profilo.
  - Verificati policy, URL, download, estensioni, SSO/MFA e meeting.
  - Nessun isolamento totale dichiarato; nessuna credenziale nei log.
- **Preferenze.**
  - Le preferenze consentite persistono; i valori imposti rispettano i lock.
  - Variazioni di monitor e audio rilevate senza sovrascrivere le preferenze né perdere l'accesso.
  - L'account tecnico resta utilizzabile.
- **USB.**
  - Storage USB e redirezione RDP superano i test di §04/§06; HID, webcam e audio non sono compromessi.
  - Errori espliciti; stato desiderato e applicato visibili.

### Stato e riferimenti

- **Confermati.** GNOME standard e Chrome come unico browser.
- **Proposte.** Catalogo, default e implementazione: il supporto e l'efficacia di ogni chiave sulla LTS richiedono un PoC (TM-04).
- **Laboratorio.** Provati system-db con lock, terminale, uscita vietata e Chrome dall'account operativo (E1, E2). Slice 06 implementata e collaudata (sopra). Restano NOT RUN Wi-Fi reale e CUPS, meeting e monitor.
- **Dipendenze.** La persistenza dei dati segue §06.

**Riferimenti:** [dconf](https://help.gnome.org/system-admin-guide/dconf.html) · [Profili dconf](https://help.gnome.org/system-admin-guide/dconf-profiles.html) · [dconf lockdown](https://help.gnome.org/system-admin-guide/dconf-lockdown.html) · [Lockdown riga di comando](https://help.gnome.org/system-admin-guide/lockdown-command-line.html) · [Monitor Mutter](https://chromium.googlesource.com/external/gitlab.gnome.org/GNOME/mutter/+/refs/tags/upstream/48.3.1/doc/monitor-configuration.md) · [NetworkManager e polkit](https://networkmanager.pages.freedesktop.org/NetworkManager/NetworkManager/nmcli-examples.html) · [Chrome policy Linux](https://support.google.com/chrome/a/answer/9027408) · [Elenco policy Chrome](https://chromeenterprise.google/policies/) · [WebAppInstallForceList](https://support.google.com/chrome/a/answer/9367354) · [Requisiti Teams](https://learn.microsoft.com/it-it/microsoftteams/teams-client-system-requirements) · [Requisiti Zoom Linux](https://support.zoom.com/hc/en/article?id=zm_kb&sysparm_article=KB0060748)

---

## 06 — Persistenza dei dati, pulizia e storage USB

Stato: nessuna decisione propria approvata. Modalità, default, retention, reset browser e USB sono **baseline proposta**, da confermare e collaudare. OS immutabile fuori MVP. Client RDP (04) gate per la redirezione USB.

### Decisioni e vincoli vigenti

- **Ruolo del thin client**: non è un archivio personale. RDP, browser e meeting devono funzionare senza compromettere configurazione, aggiornamenti e assistenza.
- **Adozione**: distruttiva solo all'inizio (02). Queste policy valgono dopo; un cambio di gruppo/profilo non ripete la pulizia iniziale. Configurazione via profilo/override (03).
- **USB in RDS**: chiavette visibili anche se inserite durante la sessione. Requisito bloccante (04).
- **Persistenza**: blocco dei salvataggi volontari ≠ immutabilità, non promettere zero scritture. Restano persistenti agent, configurazioni, log tecnici e preferenze autorizzate.
- **Pulizia**:
  - solo nei percorsi gestiti, senza seguire link;
  - un cambio profilo non cancella dati preesistenti senza autorizzazione esplicita;
  - gestire spegnimento imprevisto, file aperti, spazio esaurito, percorsi esterni, montaggi.
- **Avviso utente**: configurabile, con regola e tempi di eliminazione chiari.
- **Storage USB**: RW/RO/bloccato, senza compromettere HID, webcam, microfono, cuffie, smart card e periferiche consentite. Montaggio locale distinto dalla redirezione RDP.

### 06.1 — Modello dei dati (baseline)

- **Persistenti**:
  - OS, pacchetti, driver, aggiornamenti (niente root immutabile/OverlayFS nell'MVP);
  - agent, identità TLS, configurazione effettiva, policy, account e log tecnici, protetti, senza segreti o contenuti personali in telemetria;
  - preferenze consentite (monitor, tastiera, audio, accessibilità), collegamenti e app gestiti, non riportati ai default a ogni reboot.
- **Dati personali gestiti**:
  - cartelle XDG dell'account operativo (Desktop, Download, Documenti; Immagini, Video, Musica, Pubblica, Modelli ove presenti) e cestino;
  - percorsi reali risolti anche se localizzati, espliciti e dentro la home operativa;
  - nessun percorso arbitrario dell'admin nell'MVP.
- **Browser e app**: dati del browser (cookie/sessioni, cronologia, cache, password, dati siti/PWA) e delle app hanno policy separate dai documenti (06.4).
- **Credenziali RDP ricordate**:
  - solo locali e protette, solo se autorizzate (04), indipendenti da Chrome;
  - mai cancellare l'intero keyring; invalidazione selettiva a policy disabilitata o su reset autorizzato;
  - verifica con autologin e cambio password.
- **Mai pulito**: storage esterno, file su RDS, share di rete.

### 06.2 — Policy dei documenti locali (baseline)

Quattro modalità mutuamente esclusive, spiegate nella UI:

1. **Salvataggi vietati**:
   - download Chrome disabilitati;
   - cartelle gestite non scrivibili dall'utente operativo (ownership/permessi, directory padre protette da sostituzione o rinomina);
   - mount read-only mirati solo se servono;
   - salvataggio GNOME disabilitato dove le app lo rispettano.
   - Nessuna promessa su home, cache, `/tmp` o processi; se il blocco non è affidabile senza rompere GNOME, mostrarne il limite. Dati sensibili: hardening ulteriore.
2. **Temporanea** (default proposto):
   - scrittura consentita;
   - contenuti cancellati al boot successivo, prima dell'accesso operativo/autologin GDM, anche dopo spegnimento anomalo;
   - restano directory, permessi, configurazioni e app;
   - nessuna pulizia al solo logout RDP; trigger al logout Ubuntu rinviato.
3. **Scadenza**: elimina i file non modificati da N giorni (intero positivo, es. 7).
   - Riferimento `mtime`, non download o accesso; la UI spiega che una modifica riavvia il conteggio.
   - Timer giornaliero e recupero al boot se dovuto.
   - Valutare esecuzione senza sessione attiva o differita per i file in uso: i lock BSD non rilevano tutti i file aperti.
   - Directory vuote eliminabili, radici mai; nessuna regola a età zero su sessioni attive.
   - La UI mostra ultima/prossima pulizia e stato (giorni come tempo trascorso, timezone di visualizzazione).
4. **Persistente**: nessuna pulizia.

**Download Chrome** (permesso definito in 05):

- vietati in modo effettivo con Salvataggi vietati; altrimenti consentiti o vietati dall'admin;
- destinazione gestita: imposta in Temporanea/Scadenza, percorso scelto dall'utente solo se la policy lo consente; nessun fallback silenzioso verso cartelle non gestite;
- USB come destinazione persistente solo se la policy USB lo consente ("vietato in locale" ≠ "vietato su USB"); download diretto su USB con Salvataggi vietati non necessario nell'MVP;
- nessuna cancellazione subito dopo ogni download (file inutilizzabile, race): blocco per i salvataggi non consentiti, cleanup per quelli temporanei.

### 06.3 — Implementazione del cleanup (baseline)

- **Meccanismi**: `systemd-tmpfiles`, regole agent root-owned, service/timer systemd.
  - Retention su `mtime` con semantica selettiva (`age-by` se supportato), verificando directory e timestamp: il default considera anche accesso e ctime.
  - Helper mirato solo se il nativo non basta.
- **Modalità Temporanea**: oneshot ordinato prima della sessione operativa. Se fallisce non blocca all'infinito boot/management: segnala l'errore e non dichiara conformità. Comportamento con policy stretta da definire.
- **Fuori perimetro**: mai la home intera, `~/.config` o `~/.local/share` in blocco, né GNOME Keyring o `monitors.xml`. Cache applicative solo in modo controllato e ad app chiusa.
- **Perimetro**:
  - solo l'UID dell'account operativo adottato, mai admin/root/servizi;
  - percorsi fissi validati, controllo ownership/mount;
  - niente symlink traversal né attraversamento di mount (bind, rimovibili, esterni);
  - test di race e nomi insoliti; niente `rm -rf` generico su input utente.
  - `systemd-tmpfiles` salta un percorso gestito sostituito da un link ma esce con 0 (E3, G-47): l'agent verifica il tipo dei percorsi prima e dopo l'apply.
- **Cambio policy**: nessuna eliminazione immediata senza anteprima/conferma del nuovo cleanup e del trigger; audit.
- **Alternative rinviate**: tmpfs utile per la privacy ma non MVP (RAM/swap da dimensionare, test meeting, nessun secure erase); home effimera e OverlayFS rinviati. Pulizia logica ≠ cancellazione forense.
- **Monitoraggio**: spazio e fallimenti (sola lettura, file aperti, FS assente). Mai chiudere app o forzare reboot per il cleanup.
- **Log**: policy/revisione, orario, stato, file e byte rimossi (stima), errori sintetici; mai nomi di file o contenuti al manager.
- **"Pulisci dati locali"** da console solo se necessaria: conferma esplicita, scope gestito, mai USB/RDS.

### 06.4 — Chrome e applicazioni (baseline)

- **Mantieni sessioni** (postazioni assegnate): cookie, sessioni, preferenze, cronologia secondo policy; cache limitata dal browser; password solo se abilitate; segnalare il rischio se l'account è condiviso.
- **Sessioni temporanee** (default sulle condivise):
  - pulizia di cookie/dati siti, cronologia, cache, autofill/password se previsti; ri-autenticazione su Teams/Meet/intranet;
  - preferire `ClearBrowsingDataOnExitList` (Linux; `download_history` ≠ file scaricati);
  - chiudere le finestre non garantisce uscita con PWA/background né pulizia dopo crash/power loss: testare `BackgroundModeEnabled`, PWA, riavvio.
- **Reset a ogni reboot** (se richiesto):
  - `ForceEphemeralProfiles`, verificando la ricostruzione delle PWA; oppure directory dati Chrome azzerata prima dell'avvio (policy root-owned restano, PWA forzate reinstallate);
  - mai toccare i DB interni di cookie/password né un profilo in uso;
  - verificare PWA, SSO/MFA, keyring RDP.
- **Policy macchina**: valgono anche per l'admin; nessuna eccezione per utente senza meccanismo verificato. La pulizia non è un logout dal provider né revoca i token.
- **Password salvate**:
  - `PasswordManagerEnabled=false` non cancella quelle esistenti: reset selettivo via policy o reset profilo;
  - il browser temporaneo non cancella la password RDP (04/05).
- **Zoom nativo**:
  - verificare dati di sessione e logout del vendor;
  - nessuna promessa sulle app non collaudate;
  - sulle condivise preferire meeting web.
- **Limiti**:
  - nessuna raccolta di cookie, token o credenziali;
  - `BrowsingDataLifetime` evolutiva;
  - la retention file non si applica al DB del browser.

### 06.5 — UX e avvisi (baseline)

- **Profilo → Dati locali**:
  - modalità, N giorni, testo sulla perdita dati;
  - toggle avviso (attivo in Temporanea/Scadenza);
  - policy browser separata.
  - Toggle download solo in 05; incompatibilità derivate automaticamente.
- **Avviso utente**: breve, al login o primo accesso desktop/browser (notifica GNOME/agent o banner).
  - In RDP dedicato non interrompe e non è garantito sopra il fullscreen.
  - Disponibile anche nel menu agent; nessun popup per download.
  - Esempio: «I file salvati su questo computer saranno eliminati al prossimo riavvio. Salva i documenti sul server o su un supporto USB autorizzato.», adattato a USB vietato o retention diversa.
- **Avviso admin**: al passaggio a policy distruttiva e prima di un'azione manuale. Messaggi testati per accessibilità e lingua, senza dati sensibili.
- **Cleanup ≠ reset**: non resetta l'account, non perde impostazioni, non fa logout RDS. Stato e ultimo esito nel dettaglio dispositivo (07).

### 06.6 — Storage USB (baseline)

- **Modalità** per lo storage a blocchi: Vietato / Sola lettura / Lettura-scrittura, default Vietato.
  - USB mai disabilitato globalmente.
  - Nessun effetto su HID, webcam, audio, monitor, adattatori di rete.
- **Redirezione**: in RDP dedicato la chiavetta si monta localmente (se la redirezione è consentita) senza accesso a GNOME; con Vietato nessuna redirezione, né raw né share.
- **Rilevamento e controllo** (UDisks2/udev/polkit):
  - rilevamento per bus/subsystem/FS ed eventi D-Bus; automount GNOME/UDisks in sessione o helper minimo in kiosk;
  - polkit su `filesystem-mount*`, modifica/format/partizionamento, `open-device`, mount non autorizzati;
  - verificare sulla LTS azioni effettive, raw block e device già montati.
  - `UDISKS_IGNORE` o automount off non bastano come controllo di sicurezza.
  - Con i default di Ubuntu l'operativo nella sessione attiva monta **e formatta** un disco rimovibile senza password (E4, G-38): la regola polkit va installata in ogni modalità, anche Lettura-scrittura. Una regola per l'utente operativo nega `modify-device*`, `open-device*`, `filesystem-mount-system`, `filesystem-mount-other-seat`, `filesystem-take-ownership`, `loop-*`, `modify-system-configuration`, `manage-md-raid` e `manage-swapspace`; in Vietato anche `filesystem-mount*`. La modalità si cambia riscrivendo la regola; polkit la ricarica da solo.
  - Verifica con `pkcheck --process <pid di gnome-shell dell'operativo>` e `findmnt`.
- **Esclusioni**:
  - mai dischi di sistema o di boot;
  - MTP/PTP, smart card, USB raw sono classi distinte;
  - nessuna allowlist VID/PID/seriale nell'MVP salvo necessità (falsificabili).
- **Sola lettura** (`mount_options.conf` e udev `UDISKS_MOUNT_OPTIONS_DEFAULTS`/`_ALLOW`, solo su USB storage):
  - `ro` default, `rw` non ammesso, `noexec`/`nodev`/`nosuid` dove supportati (E4: `rw` ed `exec` rifiutati con `OptionNotPermitted` anche da root via UDisks);
  - senza la regola polkit il format riesce anche in sola lettura;
  - verifica con `findmnt`; `noexec` non ferma gli interpreti;
  - le voci `fstab` sfuggono a UDisks: nessun mount alternativo per l'utente;
  - RW non concede format/partizionamento.
- **Uso in sessione**: automount prima/durante RDP anche con GNOME nascosto; espulsione sicura e notifica minima dal menu agent/percorso kiosk. In Vietato GNOME non mostra alcuna notifica e la chiavetta sembra guasta (E4, G-39): il messaggio spetta all'agent.
- **Errori**:
  - mount fallito, FS non supportato/dirty/BitLocker: causa segnalata, mai format o riparazione automatica;
  - FAT32/exFAT/NTFS prioritari, altri best effort;
  - la rimozione in scrittura può perdere dati.
- **Cambio policy con supporto montato**:
  - resta pending finché l'accesso effettivo non cambia; niente remount/umount forzati;
  - proposta: differire a rilascio, login o reboot, con intervento admin;
  - revoca d'emergenza da definire; errore sempre visibile.
- **Retention**: mai sull'USB, neanche via symlink, mount in cartelle gestite o share RDP.

### 06.7 — Redirezione USB in RDP (baseline, PoC 04)

- **Meccanismo**: RDPDR filesystem, non raw. FreeRDP `/drive:hotplug,*` e Remmina `hotplug,*` da qualificare sul pacchetto Ubuntu.
- **Perimetro**: verificare i mount esposti; niente `+drives`, home, root, share, partizioni interne. Montare solo supporti autorizzati e validare il perimetro di enumerazione del client.
- **Fallback da provare** se il filtro nativo non è affidabile: una sola condivisione (es. `USB`) su una directory di mount controllata dall'agent, una sottocartella per supporto.
  - Verifiche: aggiornamenti, mount, isolamento, RO.
  - Proposta, non garanzia: niente nuovo driver/SMB, FS intero o client modificato.
- **Limiti lato server**:
  - le GPO RDS possono vietare redirezione e copia file: distinguerle dagli errori client;
  - clipboard testo requisito (04); clipboard file coordinata con salvataggi/USB.
- **Ruolo del server ThinMe**: nessun transito di file, format, cancellazione o inventario dei contenuti.
- **Test su Windows Server 2022/2025**:
  - inserimento prima/dopo la connessione;
  - più chiavette/partizioni, reinserimento;
  - rimozione a riposo e in scrittura;
  - RO/RW/blocco, fullscreen, reconnect, FS, GPO;
  - nessun altro mount;
  - HID, webcam e microfono insieme.
  - Se il client fallisce, rivalutarlo in 04.

### Punti aperti / gate

- **Da confermare**: le scelte di 06.2 (quattro modalità, default Temporanea, retention N giorni da `mtime` con cleanup giornaliero), 06.4 (temporanee di default sulle condivise; validare reset dopo reboot e PWA), 06.5 (avviso sintetico, niente popup) e 06.6 (Vietato/RO/RW, default Vietato; toggle redirezione RDP subordinato alla policy; mount/smontaggio accessibili in kiosk).
- **Da decidere**: pulizia manuale remota (opzionale); logout Ubuntu come trigger (rinviato).
- **Limiti da definire**: hardening FS e Chrome, cambi policy con sessione/mount attivi, Zoom nativo, cleanup fallito con policy stretta.
- **Gate**: TM-04, TM-12, scelta client RDP (04, TM-02).

### Criteri di accettazione

- **Reboot e cleanup**:
  - dopo provisioning e reboot funzionano agent/identità, preferenze monitor/layout/audio e account;
  - file gestiti rimossi secondo policy; modalità Persistente intatta;
  - reboot dopo power loss esegue il cleanup;
  - la retention non elimina file recenti né aree estranee;
  - test symlink/mount/bind mount, UID, cestino, localizzazioni;
  - nessun file USB, RDS o admin toccato.
- **Aree protette**: download vietati e scritture verificati con Chrome/GNOME. Nessuna conformità se i permessi effettivi divergono; browser e meeting funzionanti (cache necessarie preservate).
- **Chrome**:
  - sessioni persistenti/temporanee, riavvio anomalo, chiusura PWA;
  - reset password manager, MFA, PWA reinstallate;
  - password RDP ricordata (04) mai cancellata per errore.
- **USB**:
  - policy effettiva; RO non aggirabile con mount standard alternativo;
  - hotplug in RDS senza riconnessione;
  - HID/webcam/audio operativi; nessun mount non autorizzato;
  - esito e diagnostica visibili, rimozione sicura.
- **Cambi policy**: mostrano impatto, desiderato/applicato e fallimenti, senza perdite dati impreviste. Offline resta valida la policy locale.

### Evidenza laboratorio 13.0

- **Copertura 13.0**:
  - voce 6 (dati non salvabili, temporanea/retention, reboot, preferenze): **fatto** (E3);
  - voce 7 (USB e redirezione RDP): **parziale** (E4). Redirezione RDP NOT RUN; l'hotplug fisico non è certificabile su VM.
- **E3 — persistenza e pulizia**:
  - Temporanea (PASS): righe `D` in un file tmpfiles; `systemd-tmpfiles --remove --boot` gira prima di `sysinit.target`, quindi prima di GDM. Svuota anche nomi con spazi, newline o trattini iniziali, file nascosti e sottocartelle; non segue i link e non attraversa i bind mount. Lo stato gestito nella home non cambia.
  - Percorso gestito sostituito da un link (PARTIAL): saltato, ma con exit 0 (G-47).
  - Perdita di corrente (PASS): dopo un reset hard le cartelle sono pulite e i file gestiti integri.
  - Retention (PASS): riga `e <cartella> - - - mM:7d`, eseguita da `systemd-tmpfiles --clean` (timer giornaliero). Rimuove i file con mtime oltre 7 giorni anche se letti di recente.
  - Salvataggi vietati (PASS con limite): `chattr +i` sulla cartella nega scrittura, rinomina e rimozione, ma il resto della home resta scrivibile.
- **E4 — storage USB** (disco rimovibile emulato con `scsi_debug`, non USB reale):
  - Lettura-scrittura di default (PASS): automount GNOME `rw,nosuid,nodev`, nessuna finestra con `autorun-never=true`; format consentito senza password (G-38).
  - Sola lettura (PASS): regola udev `UDISKS_MOUNT_OPTIONS_DEFAULTS="ro,nosuid,nodev,noexec"` e `_ALLOW` senza `rw`/`exec`, più la regola polkit.
  - Vietato (PASS): nessun mount automatico; `udisksctl`, `gio mount`, lettura raw e format negati; `eject-media` e `power-off-drive` restano consentiti; nessuna notifica (G-39).
- **Stato gestito nella home operativa** (B1, C1, C3, D1.3):
  - profilo Remmina e password cifrata (`~/.local/share/remmina/`), chiave in `~/.config/remmina/remmina.pref`;
  - trust FreeRDP (`~/.config/freerdp/server/`);
  - unità systemd utente del lanciatore RDP;
  - permesso `shortcuts-inhibitor` (`~/.local/share/flatpak/db/gnome`);
  - marcatori `gnome-initial-setup` in `~/.config`.
  - Conferma il divieto di cleanup in blocco di `~/.config`/`~/.local/share`. Le impostazioni GNOME gestite stanno ora nel system-db con lock (E1, §05).
- **G-06** (B1): con autologin il keyring di login non si sblocca e il Secret Service non è disponibile.
- **G-18** (C3.a, PARTIAL): Remmina cifra la password con una chiave nella stessa home; protezione affidata ai soli permessi dei file. Da decidere se è "locale e protetta".
- **C3.b** (PASS): invalidazione selettiva nativa, senza toccare il keyring, con `remmina --update-profile <profilo> --set-option password=` a Remmina fermo.
- **C5** (PASS): `disablepasswordstoring=1` impedisce il salvataggio (interruttore visibile ma disattivato, accettato).

## 07 — Agent, comunicazione real-time, assistenza integrata e diagnostica

Stato: decisioni funzionali consolidate (03/12/2026), stack approvato (§09). **Baseline da qualificare**: Paho, GTK/AppIndicator, proxy interno, storage log, durate e retention. Backend assistenza: gate PoC.

### Decisioni

- **Installazione**: self-hosted anche su LAN semplici.
  - Nessun obbligo di infrastruttura enterprise, DNS, certificati pubblici, reverse proxy esterno, PKI/mTLS o cloud.
  - Server su IP:porta in HTTP, oppure HTTPS con certificato pubblico, CA privata o autofirmato autorizzato dall'admin.
  - Installazione e adozione funzionano senza certificati pubblici.
- **Comunicazione**: persistente, bidirezionale, event-driven, on demand; il polling REST non è il meccanismo principale.
  - Non sono requisiti l'inventario ogni 6 h, l'heartbeat applicativo a 30 s o l'offline dopo 90 s.
  - Keepalive/watchdog sono controlli del trasporto; riconciliazione a riconnessione, eventi e richieste.
- **Stack** (§09, AGENTS.md):
  - agent Go + systemd;
  - MQTT 5/Mosquitto, MQTT.js nel server NestJS;
  - console REST + SSE, browser mai su MQTT;
  - PostgreSQL unico DB;
  - niente video su MQTT.
- **Sicurezza minima** (00, AGENTS.md):
  - autenticazione console e agent, autorizzazioni server-side, isolamento identità/topic;
  - segreti mai in log/URL/argv/export; audit delle operazioni sensibili;
  - avviso che HTTP non cifra traffico/credenziali (solo LAN fidata);
  - HTTP/MQTT non protetti mai esposti a Internet.
- **Assistenza**: sempre nella console web, senza software o login esterni per il tecnico.
  - Stessa sessione GNOME con utente presente; il profilo impone consenso o autorizza l'unattended senza prompt.
  - VNC o alternativa compatibile, un solo backend qualificato.
  - Bordo rosso non obbligatorio: indicatore nativo o notifica semplice, niente overlay/estensioni custom se non facili; la loro assenza non blocca l'unattended.
  - Audit e rispetto del consenso.
- **WoL**: diretto dal server al segmento raggiungibile, nessun relay via altri thin client. Limiti di rete/hardware dichiarati.
- **Logging centralizzato**:
  - log pertinenti al livello configurato, anche live;
  - DEBUG a caldo per dispositivo;
  - retention e limiti di spazio configurabili;
  - nessuna saturazione di server/agent; niente piattaforma di osservabilità enterprise.
- **Agent**: indipendente dalla sessione utente.
  - GUI locale protetta e diagnostica; riavvio/spegnimento; inventario e profilo effettivo.
  - Offline mantiene l'ultima configurazione.
  - Niente MeshCentral/RMM obbligatorio.
- **RDP**: operativo sempre diretto client↔RDS.

### 07.1 — Agent e componenti (baseline)

- **Pacchetto**: core Go, systemd, unico DEB aggiornabile.
- **Componenti**:
  - `thinme-agent`: privilegiato solo per il necessario. Configurazione in `/etc/thinme`, stato e identità in `/var/lib/thinme`, runtime in `/run/thinme`, log su journald.
  - `thinme-session`: non privilegiato, nella sessione GNOME (GTK/AppIndicator candidati). Supervisione RDP, indicatori, diagnostica, assistenza.
- **IPC locale** (socket Unix o D-Bus):
  - verifica UID e operazioni tipizzate;
  - admin locale via PAM/polkit, senza seconda password;
  - mai shell root arbitraria da utente o rete.
- **Moduli**: detect/validate/apply/verify idempotenti. L'agent non risolve la gerarchia (03).
- **Esposizione**: nessun servizio di gestione in ascolto sul client.
- **Avvio**:
  - bootstrap unico, adozione distruttiva autorizzata (02);
  - configurazione e comandi anche prima del login; GUI solo per le operazioni di sessione;
  - nessun autostart RDP per l'admin.

### 07.2 — Trasporto e sicurezza (baseline)

- **Protocollo**: MQTT 5 (QoS, LWT, session/message expiry) su Mosquitto; agent con Paho Go v5/autopaho (adottato in TM-05); un solo bus.
- **Esposizione e trasporti**:
  - MQTT su WS/WSS, broker e dispatcher nel Compose;
  - proxy interno semplice per UI/API/MQTT su un'unica porta, se fattibile (09);
  - nessun proxy esterno o TLS obbligatorio: HTTP+WS su LAN fidata, HTTPS+WSS se configurato;
  - MQTT/TCP diretto solo se necessario.
  - Implementato (slice 02): Mosquitto ha un listener WebSocket (9001, non pubblicato); l'agent si collega a `<manager>/mqtt` (`http`→`ws`, `https`→`wss`), sulla stessa porta della console. In sviluppo il proxy è quello di Vite; il proxy di produzione si qualifica in TM-12 e deve inoltrare `/mqtt` con upgrade WebSocket. Il server resta su MQTT/TCP interno.
  - HTTP(S) per enrollment, pacchetti/asset grandi, upload bundle, API console.
  - Niente RDP/VNC/video sul broker.
- **URL del server**: da configurazione o bootstrap (es. `http://<IP>:<porta>`, `https://<nome-host>`).
  - HTTP ammesso con avviso: traffico, token, password console e assistenza intercettabili.
  - Autofirmato/CA privata: trust persistente semplice (fingerprint o CA importata, da provare), senza CA per agent.
  - Mai downgrade automatico HTTPS→HTTP; HTTPS consigliato su reti non fidate.
  - Verificare i limiti secure-context del browser in HTTP (clipboard, API del viewer).
- **Autenticazione e autorizzazione**:
  - login console; ruoli admin/operatore/lettura se necessari (10);
  - token di enrollment temporaneo, poi identità/token individuale revocabile;
  - autenticazione broker e ACL per topic (Mosquitto Dynamic Security, adottato in TM-05); niente broker anonimo.
  - Niente mTLS, CA interna, OAuth/OIDC obbligatorio, rotazione complessa, appliance.
- **Credenziali**: password locali gestite cifrate a riposo o hash; su HTTP nessuna promessa di cifratura in transito. Credenziali RDP utente solo locali (04).
- **Topic e messaggi**:
  - topic indicativi `thinme/v1/devices/{id}/status|events|command|result|logs`;
  - envelope JSON versionato: ID messaggio, tipo, job/correlation ID, revisione, scadenza, payload (nomi in §12);
  - identità dalla sessione broker autorizzata, non dal payload;
  - ogni device solo sui propri topic; i gruppi li risolve il manager.
- **Connect/reconnect**: l'agent invia versione, capacità, revisione applicata, boot/session ID, hash inventario.
  - Il server confronta con il desiderato nel DB e invia le differenze senza polling.
  - Presenza da LWT/keepalive (online/offline/sconosciuto, nomi in §12), separata da stato RDP e servizio.
  - Timeout e backoff con jitter da misurare. Valori iniziali (TM-05): keepalive MQTT 30 s; alla caduta un primo tentativo subito, poi attese casuali da 1–5 s con massimo che raddoppia fino a 2 min.
  - Presenza retained ≠ salute: riconciliare dopo restart di broker/consumer.
- **Inventario**: completo ad adozione, richiesta, avvio o differenza; eventi udev/NM/sessione/pacchetti con debounce; nessun invio periodico obbligatorio.
- **Comandi**:
  - QoS1 per comandi/esiti importanti, message expiry, mai comandi retained;
  - UUID job, dedup persistente minima;
  - ACK applicativo accepted/running/succeeded/failed/expired (PUBACK ≠ esecuzione);
  - nessun replay di reboot/shutdown; scadenza controllata da server e agent.
- **Stato e code**:
  - desiderato persistente nel DB;
  - il broker non è il DB di attività/log; code e session expiry limitate;
  - niente coda enterprise se bastano dispatcher + DB.
- **Offline**:
  - profilo, RDP e cleanup continuano; riallineamento al ritorno;
  - cambio indirizzo manager dalla GUI admin, con test di raggiungibilità e trust coerente;
  - re-enrollment verso un nuovo server; mai token verso destinazioni non autorizzate.
- **Prestazioni**: reattività LAN sub-secondo/pochi secondi, da misurare (non SLA); azioni lunghe asincrone.

### 07.3 — Inventario e stato (baseline)

- **Dati raccolti**:
  - identità e hardware: UUID, hostname, modello/seriale DMI se valido, CPU/RAM/dischi/spazio, GPU/driver, monitor (Mutter/`gdctl`), periferiche;
  - rete: IP/MAC/prefisso/gateway/DNS;
  - sistema e software: OS/kernel, uptime, versioni agent/RDP/Chrome/app, aggiornamenti/reboot richiesto;
  - gestione e stato: gruppo/profilo/override/revisioni, stato RDP e ultimo errore, ultimo cleanup.
- **Fonti**: `/etc/os-release`, `/sys`, `lsblk`/`findmnt`, `nmcli`, `dpkg-query`, `snap`, systemd/logind, udev, PipeWire/WirePlumber, Mutter.
- **Esclusioni**: mai contenuti di file, cronologia, dati personali. Inventario su richiesta e variazione, nessuno storico CPU/RAM continuo.
- **Stati distinti**:
  - online vs spento;
  - RDP attivo vs solo processo;
  - desiderato vs verificato.
- **UI**: un'unica vista di dettaglio per attività, configurazione effettiva e log.

### 07.4 — Backend assistenza (PoC obbligatorio)

- **Backend qualificato (#34, prove Q1–Q10): GNOME Remote Desktop Desktop Sharing RDP** (`grdctl`, servizio systemd user) **+ `guacd` 1.6.0**. VNC/noVNC non adottati.
  - Su 26.04 è documentato il backend RDP: non presumere VNC.
  - Condivide la sessione attiva; Remote Login crea un'altra sessione e non è shadowing.
  - Interruzione documentata al lock screen: l'unattended non implica accesso a GDM, pre-login o schermo bloccato. Con lo shield attivo la sessione è rifiutata e una sessione aperta viene chiusa (G-33, Q3, Q4).
  - `guacd` serve ≥ 1.6.0: GRD richiede la Graphics Pipeline (RDPGFX), attiva di default in 1.6.0. Parametri provati: `security=nla`, `ignore-cert=true` (certificato GRD autofirmato), nessun `resize-method` (non ridimensionare il monitor della console).
- **Comandi nativi per l'agent** (root, eseguiti come utente operativo con `XDG_RUNTIME_DIR` e `DBUS_SESSION_BUS_ADDRESS` della sua sessione):
  - certificato: `grdctl rdp set-tls-cert`/`set-tls-key` su una coppia autofirmata nella home dell'operativo;
  - credenziale dedicata per sessione: `grdctl rdp set-credentials` solo tramite pseudo-terminale, password mai in argv (G-35). Con l'autologin non esiste il keyring `login` e il comando fallisce (Q5). Decisione del maintainer (05/12, #35): l'agent crea su disco, con `config.apply`, il keyring `login` non cifrato dell'operativo (formato testuale di GNOME per la password vuota) e lo rende `default`; un keyring cifrato rimasto da un login con password viene sostituito, e tornando al login con password quello non cifrato viene rimosso. Il demone lo apre solo dal login successivo: finché non si sblocca senza prompt (`Unlock` + `Locked=false`) l'apertura fallisce in preflight, senza mostrare nulla all'operativo. Il segreto resta in chiaro nella home, protetto dai permessi (0600), fino a `clear-credentials`. L'alias in memoria non è adottato;
  - apertura: wake con `org.gnome.ScreenSaver.SetActive false`, inibizione dell'idle per tutta la sessione (`gnome-session-inhibit --inhibit idle`), `grdctl rdp enable`, `systemctl --user start gnome-remote-desktop`; porta 3389 su tutte le interfacce finché attivo;
  - riavvio impedito (#35): l'inibitore gira nell'unità utente transitoria `thinme-assist.service` (`systemd-run`), la cui `RuntimeDirectory` fa da marcatore; il drop-in `/etc/systemd/user/gnome-remote-desktop.service.d/thinme.conf` (`ConditionPathExists=%t/thinme-assist`) impedisce a GRD di ripartire dopo logout o reboot anche se una sessione interrotta ha lasciato `enable=true`;
  - modalità: `grdctl rdp enable-view-only`/`disable-view-only`, applicata anche a sessione aperta (Q2);
  - chiusura/revoca: `grdctl rdp disable` + `systemctl --user stop gnome-remote-desktop` chiudono sessione e porta; `clear-credentials` da solo non chiude la sessione aperta (Q6). Fuori dall'assistenza `enable` resta `false`: altrimenti GRD riparte al login e ascolta anche senza credenziali (Q8).
- **Consenso e indicatore**: RDP di GRD non ha un prompt di consenso (metodi `credentials`/`kerberos`) e non passa dal portale (Q9). Decisione del maintainer (05/12, #35): nessuna modalità con consenso; la policy `assist.mode` vale `disabled`, `control` (unattended autorizzato) o `view` (sola visualizzazione). Indicatore GNOME coperto dal fullscreen (G-48, Q10 NOT RUN).
- **Clipboard e audio**: GRD offre i canali CLIPRDR e audio; il viewer deve disattivarli (`disable-copy`, `disable-paste`, `disable-audio` di guacd) finché la policy non li consente.
- **Viewer: Apache Guacamole integrato** (guacd, tunnel server, client JS in ThinMe; il solo JS non collega guacd).
  - Nessun login o UI Guacamole esterni.
- **Test**:
  - sessione fisica con RDP fullscreen, input contemporaneo, multimonitor;
  - autologin/keyring, login manuale, lock/logout/GDM;
  - view-only, unattended;
  - browser HTTP locale, viewer, clipboard se richiesta, nessun software esterno.
  - Limiti lock/pre-login documentati senza workaround inventati; nessuna parità AnyDesk promessa.

### 07.5 — Flusso assistenza (baseline)

1. **Richiesta**: l'operatore clicca Assistenza; il manager verifica autenticazione, autorizzazione, profilo e connessione, crea una sessione temporanea e la invia via MQTT.
2. **Apertura**: l'agent verifica sessione e backend e apre senza prompt (nessuna modalità con consenso, §07.4).
   - Indicatore nativo o notifica se disponibili, nessuna estensione proprietaria; l'unattended non dipende dall'indicatore.
3. **Viewer** nel frontend:
   - credenziale backend individuale per device/sessione dove supportato, mai password RDP utente o admin profilo;
   - backend raggiungibile dal manager su LAN/VPN, mai porta pubblica;
   - credenziali mai al browser; proxy solo verso il device autorizzato;
   - backend avviato/chiuso su richiesta ove possibile; browser secondo l'HTTP(S) configurato, backend RDP con TLS/autofirmato secondo capacità;
   - una sessione operatore per endpoint, timeout semplice, chiusura a revoca/disconnessione;
   - tunnel outbound evolutivo; nessun relay via thin client.
4. **Audit**: operatore, device, modalità, data, durata, esito.
   - Nessuna registrazione video/audio, keylogging o screenshot periodici.
   - Clipboard/file transfer opzionali, inizialmente off.
5. **"Richiedi assistenza"** dall'errore RDP (04): evento diagnostico se online, contatto help desk se offline.
   - Niente ticketing/chat.
   - GUI funzionante in kiosk.

### 07.6 — GUI locale e azioni remote (baseline)

- **GUI** AppIndicator/GTK minima:
  - contenuti: nome/ID, stato manager, indirizzo (IP o DNS e porta), versione, profilo/revisione, IP, stato RDP, ultima sincronizzazione/errore;
  - test di raggiungibilità HTTP/HTTPS secondo modalità, DNS solo se usato;
  - consultazione libera; modifica server, restart agent e diagnostica avanzata protetti dall'admin Ubuntu (PAM/polkit), anche offline;
  - mai token, password o comandi shell.
- **Azioni strutturate**: sync profilo, inventario, diagnostica, restart agent, assistenza, reboot/shutdown, WoL, aggiornamenti (08).
  - Massive per gruppo/selezione, conferma delle disruptive, esito per device.
  - Reboot confermato da nuovo boot ID.
  - Shutdown con richiesta/esito: l'assenza di presenza non prova lo spegnimento.
  - Nessun terminale o file manager remoto nell'MVP.
- **WoL**:
  - magic packet via `ethtool`/NM; verificare NIC, BIOS/UEFI, Ethernet, power state;
  - invio dal server al segmento (attenzione a rete Docker, broadcast, VLAN), nessuna infrastruttura aggiuntiva;
  - pacchetto inviato ≠ acceso: conferma al ritorno dell'agent.

### 07.7 — Logging centralizzato e debug live (baseline)

- **Prima versione (#41), su richiesta**: comando `logs.read` (capability `logs_read`, admin/tecnico, Activity/Target come gli altri comandi senza configurazione). L'agent legge `journalctl --unit=thinme-agent.service --output=json -n 100` (timeout 5 s, output limitato prima del parsing) ed esporta solo i messaggi noti del proprio processo e quelli di systemd sull'unità, scartando quelli con parole o stringhe da segreto e i caratteri di controllo (fail-closed), entro 32 KiB; li invia con `status.logs` legato al `commandId`. Il server conserva solo l'ultimo snapshot per device (`DeviceLogs`), accettato solo per una richiesta `logs.read` di quel device e mai sostituito dalla risposta a una richiesta più vecchia; lo restituisce solo ad admin e tecnico (`GET /devices/:id/logs`), mai in eventi SSE, audit o log del server. Con **Segui** (`logs.follow`, capability `logs_follow`, decisione del maintainer 06/12) l'agent invia la stessa finestra e poi, per 5 minuti, gli eventi nuovi da quel cursore (`journalctl --follow --after-cursor`) a lotti ogni 2 s, filtrati allo stesso modo (`status.logs` con `follow`); il server li aggiunge solo allo snapshot di quella richiesta, entro 100 eventi e 32 KiB, e la console rinnova il follow solo mentre la scheda Log è aperta. Storico, retention, livelli e debug restano #42/#43.

- **Ambito**: log per device, livello, modulo, timestamp, correlation/job ID.
  - Agent, sessione, adozione, configurazione, rete, RDP, pacchetti, Chrome/GNOME, storage/USB, supporto, power.
  - Journal e stdout/stderr dei processi gestiti, non l'intero journal.
  - Redazione anche a DEBUG: niente token, password, cookie/chiavi, clipboard, cronologia, contenuti utente.
- **Livelli**: ERROR/WARN/INFO (default)/DEBUG; TRACE solo se supportato.
  - Go `slog.LevelVar` candidato per cambio soglia senza restart, recepito da moduli e GUI.
  - Processi esterni secondo supporto, dichiarando se serve rilancio (mai interrompere RDP in automatico).
  - Nessun DEBUG retroattivo.
- **Configurazione**: default globale con override profilo/gruppo/device.
- **Debug live**:
  - comando MQTT immediato con livello e durata (15/30/60 min proposti) e ACK del livello effettivo;
  - scadenza locale che ripristina il livello precedente anche offline; stop esplicito;
  - debug scaduto mai accodato.
- **UI**: filtri live, storico paginato, pausa solo UI, export autorizzato, ultimi errori, stato ingestione.
  - Log distinti da attività e audit.
  - Support bundle su richiesta, limitato e redatto.
- **Trasporto**: topic `logs` separato, batch piccoli, priorità a comandi/config/ACK.
  - L'ingestione non satura i comandi; worker/processo separato solo se le misure lo giustificano (09).
  - Limiti di rate/dimensione/coda; in sovraccarico degradare prima DEBUG e contare gap/drop; errori/esiti importanti in spool limitato.
  - QoS1 non garantisce la persistenza: se serve, connessione separata o upload HTTPS batch, mai polling.
  - Buffer locale limitato, drenaggio graduale; i log non bloccano mai RDP o login.
- **Retention**: separata per ordinari/debug/audit, con tetto storage, limite buffer, soglie alert e purge automatico.
  - Valori da misurare: 30 gg ordinari, 7 gg debug, spool 50–100 MB.
  - Tetto valido anche con retention ampia, per preservare DB operativo, controllo agent e audit.
  - UI: occupazione, tasso, errori/drop, retention.
- **Storage**: PostgreSQL, tabelle log dedicate.
  - Insert batch, pochi indici device/time/level, purge, limiti volume/query.
  - Partizionamento solo su misure (09, 12).
  - MQTT non è uno storico.
  - Loki single-binary solo se il carico lo giustifica, mai Grafana/ELK obbligatori; un solo backend log.
- **Stima da misurare**: 400 device × 0,2 eventi/s × 500 B = 3,456 GB/giorno (103,68 GB in 30 gg prima di overhead/compressione). Debug: 20 eventi/s × 500 B × 1800 s = 18 MB/device in 30 min.

### Punti aperti / gate

- **PoC trasporto** (TM-05):
  - restart broker/consumer, reconnect storm, LWT, ACL, revoca;
  - dedup/expiry, ordine revisioni, offline;
  - reverse proxy, IP:porta HTTP/WS e HTTPS/WSS autofirmato;
  - 400+ connessioni come scenario dimensionale, non capacità garantita;
  - timeout/keepalive/backoff da misurare.
- **Trust certificati**: trust persistente di autofirmato/CA privata da provare.
- **Backend assistenza** (TM-03): GRD Desktop Sharing RDP + guacd 1.6.0, qualificato in #34 (07.4, Q1–Q10). Da verificare nell'integrazione: viewer nella console su HTTP IP:porta, multimonitor.
- **Da qualificare**: GTK/AppIndicator, proxy interno, log su PostgreSQL, durate e retention.
- **Firewall locale** gestito dall'agent: da definire (G-10).

### Criteri di accettazione

- **Installazione**:
  - IP:porta HTTP/WS senza DNS/certificati e HTTPS autofirmato autorizzato;
  - server, GUI e agent gestibili; token individuale e ACL essenziali, nessuna PKI;
  - limiti HTTP e non esposizione a Internet documentati.
- **Comunicazione**:
  - push di configurazione e comandi; inventario on demand/eventi;
  - reconnect/desired state, restart broker e replay, nessuna attesa di polling;
  - test carico e latenza.
- **Assistenza**:
  - nella UI ThinMe senza programmi esterni, sulla stessa sessione GNOME con RDP fullscreen;
  - unattended senza prompt se autorizzato, consenso rispettato se richiesto;
  - notifica nativa eventuale, bordo non obbligatorio, limiti lock/pre-login espliciti;
  - audit e fine sessione.
- **Log**:
  - DEBUG a caldo con streaming visibile, timeout/stop, storico, retention/quote;
  - burst e disco quasi pieno non bloccano comandi, agent o RDP;
  - test perdita rete, buffer/drop dichiarati, redazione, isolamento dal DB operativo.
- **Operatività**: inventario, GUI locale anche offline, restart/reboot/shutdown, WoL diretto senza relay.

### Evidenza laboratorio 13.0

- **A0** (PASS): baseline e inventario in sola lettura con soli strumenti nativi (`os-release`, `hostnamectl`, `loginctl`, `dpkg-query`, `apt-cache policy`, `snap list`, `systemctl`, `grdctl`, `gsettings`, `ip`, `nmcli`, `ss`, `ufw`).
- **A1** (PASS): dopo il reboot il boot ID cambia e il sistema è `running`; il boot ID è utilizzabile come conferma del reboot.
- **G-08** (A0/A1): `gnome-remote-desktop` 50.2 preinstallato.
  - La Condivisione desktop (RDP) di sessione funziona solo con l'utente loggato graficamente: al greeter GDM nulla è in ascolto, quindi il pre-login non è coperto.
  - Remote login di sistema disattivato; scelta della modalità in TM-03.
- **G-10** (A0): `ufw` inattivo; con condivisione attiva la porta RDP di GRD è aperta sulla LAN.
- **Pacchetti APT 26.04**: `tigervnc-scraping-server` 1.15.0 (coerente con assenza di `w0vncserver`), `mosquitto-clients` 2.0.22, `golang-go` 1.26.
- **E6 — GNOME Remote Desktop 50.2 sulla sessione console** (voce 9, **PARTIAL**):
  - configurazione nella sessione dell'operativo: certificato TLS autofirmato, `grdctl rdp set-tls-cert`/`set-tls-key`/`enable`, servizio utente `gnome-remote-desktop`; la porta si apre solo con le credenziali impostate;
  - credenziali (G-35): `grdctl rdp set-credentials` legge solo da un terminale. Con stdin da pipe va in segfault e il crash report apre un dialogo Apport nel kiosk; in argv la password sarebbe visibile. Funziona attraverso uno pseudo-terminale (`script -q -e -c "grdctl rdp set-credentials" /dev/null`) con una password generata in memoria;
  - schermo sveglio, Remmina al prompt: il client vede la console (PASS); view-only di default ignora l'input (PASS); `disable-view-only` abilita tastiera e mouse (PASS);
  - con RDP fullscreen connesso: stessa vista, e l'input GRD arriva alla sessione Windows attraverso il grab di Remmina (PASS);
  - schermo spento per inattività: NLA riesce ma GRD chiude con «Session creation inhibited», perché gnome-shell inibisce l'accesso remoto quando lo shield è attivo, anche senza blocco (FAIL, G-33). L'agent deve svegliare la sessione prima dell'assistenza o evitare lo shield sull'operativo;
  - nessuna richiesta di consenso e nessun indicatore visibile all'operativo: la barra di GNOME è coperta dal fullscreen (G-48). Avviso e consenso, se richiesti, spettano all'agent;
  - dopo il reboot GRD riparte da solo circa 8 s dopo l'autologin, con le credenziali conservate nel keyring;
  - NOT RUN: pre-login/GDM (G-08), viewer web (guacd).
- **Qualificazione assistenza #34** (05/12/2026, stessa VM, GRD 50.2, agent 0.4.0, autologin dell'operativo, profilo slice 06, Remmina fullscreen; viewer: `guacd` 1.6.0 e client web Guacamole 1.6.0 temporanei in container, browser headless via HTTP):
  - Q1 (PASS): guacd → GRD con NLA e RDPGFX mostra la console reale (1280×800) con Remmina fullscreen; nessun remote login o desktop separato. Remmina era al prompt credenziali: la sessione RDS reale con input via grab resta coperta da E6 (nessun account RDS di laboratorio);
  - Q2 (PASS): view-only ignora clic e tasti; `disable-view-only` a sessione aperta abilita mouse e tastiera senza riconnessione;
  - Q3 (FAIL, G-33 confermato): con lo shield attivo NLA riesce e GRD chiude con «Session creation inhibited»; dopo `ScreenSaver.SetActive false` da root la connessione riesce (PASS);
  - Q4: sessione aperta senza input per 5 minuti (`idle-delay=300`): lo shield si attiva e GRD chiude la sessione (FAIL); con `gnome-session-inhibit --inhibit idle` nella sessione resta aperta dopo 6 minuti (PASS);
  - Q5: con l'autologin manca il keyring `login` e `set-credentials` fallisce (FAIL); con l'alias `default` sulla collezione `session` in memoria PASS, credenziale persa al logout;
  - Q6 (PASS): `disable` + stop del servizio chiudono sessione e porta; `clear-credentials` lascia aperta la sessione corrente;
  - Q7 (NOT RUN): lock non raggiungibile, il profilo dell'operativo lo vieta («Screen lock is locked down»);
  - Q8 (PASS): al logout la sessione di assistenza si chiude e al greeter nulla ascolta sulla 3389 (G-08); al nuovo login, con `enable=true`, GRD riparte e ascolta senza credenziali, rifiutando le connessioni;
  - Q9 (PASS): nessun dialogo del portale; GRD usa direttamente `org.gnome.Mutter.RemoteDesktop`; nessun consenso nativo;
  - Q10 (NOT RUN): indicatore GNOME (coperto dal fullscreen, G-48, serve l'osservazione a schermo) e multimonitor (VM con un solo monitor).
- **Non eseguite**:
  - prove MQTT (Fase C): non eseguite;
  - WoL: non provato, la VM non lo certifica.
- **C4** (PASS) / **G-27** — log RDP:
  - fonte affidabile: solo journald, filtrato sull'unità utente con il campo `_SYSTEMD_USER_UNIT`. Da root `journalctl --user-unit` filtra per UID e restituisce 0 righe; il journal persistente conserva i boot precedenti;
  - il log Remmina in `/tmp` si azzera a ogni avvio e non contiene FreeRDP: non usarlo;
  - output Remmina bufferizzato: righe in ritardo e perse all'arresto (D1.3, righe di login perse). Gli eventi login/disconnessione nel journal non bastano per lo stato RDP in tempo reale.
- **Livello log RDP**:
  - FreeRDP solo via chiavi di profilo `freerdp_log_level`/`freerdp_log_filters`, a Remmina fermo (riscrive il profilo); `WLOG_LEVEL` senza effetto;
  - `G_MESSAGES_DEBUG=remmina` porta il DEBUG di Remmina nel journal;
  - quindi il cambio livello RDP richiede rilancio (07.7).
- **Redazione**: a TRACE FreeRDP può registrare dati di negoziazione; lo username è comunque nel cookie X.224 (`mstshash`) e va redatto. Usare DEBUG.
- **Diagnosi**: journal, livello FreeRDP e `tcpdump` (presente di default) hanno localizzato un rifiuto lato server (G-26). La diagnostica distingue errori server da errori client.

## 08 — Aggiornamenti, stabilità e ripristino

Stato: poche decisioni acquisite. Policy, default, finestra, pilota e recovery sono **baseline proposta**, da collaudare sulla LTS effettiva. Nessuna suite di patch management, snapshot OS o backup enterprise.

### Obiettivo e vincoli

- **Obiettivo**: Ubuntu LTS, client RDP, browser e agent aggiornabili e stabili, governando i meccanismi nativi; nessun RMM o patch manager completo.
- **Terminale dedicato**: nessuna preservazione del desktop precedente né backup dei dati personali.
- **Rete**: LAN su IP:porta anche in HTTP/WS (07); nessuna PKI o infrastruttura enterprise.

### Decisioni

- **Versioni**: LTS qualificata e componenti mantenuti; l'admin controlla e sospende gli aggiornamenti.
- **Riavvii**: modifiche che richiedono riavvio segnalate; riavvio/spegnimento da console; profilo valido anche a manager offline; nessuna interruzione inattesa.
- **Integrazione**: profilo/override per gruppo e device (03), comunicazione event-driven (07), logging centralizzato con DEBUG a caldo ove supportato, retention e limiti.
- **Adozione**: distruttiva solo all'inizio (02); il ripristino ordinario non ripete la pulizia. Dati locali secondo §06.
- **Requisiti della visione ancora validi**:
  - niente upgrade automatici tra release LTS né freeze indefiniti senza avviso;
  - gestione errori APT/lock, spazio, connettività, pacchetti interrotti, con retry controllato;
  - nessun rollback universale garantito;
  - agent aggiornato con pacchetti firmati e healthcheck;
  - a server offline RDP e app continuano e l'agent si riconnette da solo (management indisponibile ≠ RDP indisponibile);
  - backup/ripristino del server;
  - recupero locale e disinstallazione agent con ripristino delle impostazioni gestite ove possibile;
  - azioni irreversibili e prerequisiti documentati.

### 08.1 — Politiche di aggiornamento (baseline)

- **Modalità**: Automatica (in finestra), Manuale (solo job admin), Sospesa (fino a riattivazione o scadenza opzionale).
  - La policy controlla davvero timer e processi nativi, non è un flag UI.
  - Rilevamento attivo anche se sospesa.
  - Avviso che una sospensione lunga lascia vulnerabilità aperte, senza scadenza imposta.
- **Categorie operative**: OS/kernel; app (Chrome, Snap); client RDP e assistenza (critici); agent.
  - MVP: una modalità e una finestra comuni; hold dei critici (RDP/GRD/agent) ove supportato.
  - Le dipendenze APT attraversano le categorie: verificare il piano, l'aggiornamento isolato non è garantito.
- **Default proposto**: sicurezza Ubuntu automatica in finestra; il resto e i critici sotto controllo admin, soprattutto in qualificazione. Supportare anche manuale e sospesa. Mai upgrade automatico di release (26.04 → altra LTS).
- **APT**:
  - `unattended-upgrades` con drop-in ThinMe in `/etc/apt/apt.conf.d/`, separati dai file Ubuntu;
  - controllare `apt-daily`/`apt-daily-upgrade`, attività concorrenti, periodici GNOME/PackageKit;
  - nessuna modifica incontrollata dei default; mai terminare dpkg/apt;
  - `apt-mark hold` su pacchetti qualificati con dipendenze esplicite; non congelare il repository.
  - Laboratorio (E5): Manuale/Sospesa = drop-in con `APT::Periodic::Unattended-Upgrade "0"` e `Update-Package-Lists "1"` (rilevamento attivo); hold verificato con `unattended-upgrade --dry-run`.
- **Snap**: `refresh.timer`, `refresh --hold`/`--unhold` secondo versione e scope supportati.
  - Auto-refresh ≠ refresh esplicito.
  - Nessuna sospensione universale promessa senza test; nessuno store alternativo.
- **Chrome e altre app**: Chrome dal repository ufficiale DEB/APT; Zoom nativo solo se nel catalogo.
  - Niente gestione CVE, mirror o repository enterprise.
  - Stato: installed/candidate, versione, sorgente, hold, esito, motivazione.
- **Azioni**: Cerca aggiornamenti, Aggiorna selezionati/device/gruppo (se il piano lo consente), Sospendi/Riprendi. Nessuna shell.
- **Preflight**: simulazione, spazio, lock APT, repository raggiungibili, dipendenze e rimozioni; niente `autoremove`/`full-upgrade` indiscriminati.
- **Esecuzione**: nessuna autorizzazione locale nei job agent; errori espliciti, timeout/retry gestiti; dpkg mai interrotto.

### 08.2 — Finestra di manutenzione e riavvio (baseline)

- **Finestra**: giorni, inizio/fine, timezone del profilo/azienda.
  - Validare finestre oltre mezzanotte, ora legale, PC spento.
  - Fuori finestra nessuna nuova installazione automatica; una transazione avviata si completa in sicurezza.
  - Device offline: attende la finestra successiva, niente update/reboot inattesi all'accensione.
  - Fuori finestra solo azione admin esplicita.
- **Impatto sulla sessione**: aggiornamenti che riavviano servizi, chiudono app o interrompono RDP/assistenza vanno differiti se la sessione è attiva (dove rilevabile), mostrando l'impatto.
  - Non promettere aggiornamenti senza restart.
  - Con utente attivo: attesa della finestra/assenza sessione, oppure avviso e azione esplicita; nessun workflow complesso.
- **Riavvio**:
  - automatico disattivato di default; stato da `/run/reboot-required` (e pacchetti correlati), pulsante Riavvia;
  - il file non basta (A1, E5, G-36): servono anche i processi critici (gdm, gnome-shell, client RDP, agent) che usano librerie cancellate;
  - opzione reboot automatico in finestra da confermare, con avviso e differimento a sessione attiva;
  - reboot host ≠ riavvio RDP/Chrome; conferma via nuovo boot ID;
  - job scaduti mai riprodotti dopo l'offline (07).

### 08.3 — Collaudo e rollout (baseline)

- **Pilota**: gruppi/override esistenti, nessun motore a ondate.
  - Gruppo Pilota o pochi device rappresentativi aggiornati a mano.
  - Verifica di agent online, RDP 2022/2025, USB, multimonitor, Chrome/meeting, assistenza, reboot.
  - Poi gruppi di produzione con azione massiva ed esito per device.
- **MVP**:
  - promozione manuale, stop dei nuovi job da admin;
  - niente regole automatiche, rollback generalizzato o percentuali;
  - criterio minimo di successo; errore/timeout/non verificato evidenti.
- **Agent**:
  - DEB dal manager o da sorgente supportata;
  - firma/provenienza verificate anche in HTTP (chiave pubblica nel bootstrap, limiti del trust iniziale chiariti);
  - versione precedente conservata se praticabile;
  - aggiornamento separato dai job; compatibilità API/schema N/N-1 da verificare.
  - Test: restart, riconnessione MQTT, healthcheck.
  - Ritorno automatico alla versione precedente solo se implementato e collaudato.
  - Un difetto dell'updater non deve rendere l'agent non aggiornabile.

### 08.4 — Ripristino (baseline)

- **Configurazione**:
  - ultima revisione valida locale, desiderato/applicato;
  - ripristino dei file gestiti se l'apply fallisce (transazioni semplici, backup temporanei);
  - da valutare: storico revisioni server e ripristino profilo esplicito, senza promesse su operazioni irreversibili;
  - preferenze locali consentite non sovrascritte; modifiche rete/manager con rollback o recovery locale.
- **App**:
  - downgrade solo se la versione precedente esiste ed è compatibile; `snap revert` ove supportato;
  - APT non è rollback universale: nessun rollback OS/kernel né snapshot automatico su Ubuntu standard;
  - APT/dpkg interrotto, spazio insufficiente, reboot richiesto: diagnostica e percorso admin locale, niente riparazioni distruttive indiscriminate.
- **Agent irraggiungibile**:
  - verifica servizio/GUI con admin locale (07);
  - reinstallazione idempotente che preserva l'identità valida, altrimenti re-enrollment controllato.
- **OS non avviabile**: reinstallazione Ubuntu LTS e nuova adozione (02). Nessun backup home né imaging.
- **Server**: Compose documentato, volumi persistenti.
  - Backup coerente di PostgreSQL (`pg_dump` o equivalente), asset/manifest, configurazione, chiavi dei segreti, impostazioni/identità broker.
  - Comando o script semplice documentato, schedulabile con strumenti standard.
  - Destinazione esterna al volume/server, retention, test di restore; nessuna piattaforma proprietaria.
  - Log voluminosi separati da DB operativo e audit (07), eventualmente esclusi dal backup.
  - Backup prima di aggiornamenti/migrazioni; compatibilità agent; rollback server quando compatibile.
  - HTTP su IP locale non impedisce il deploy; limiti documentati.
- **Restore**: device riconnessi con identità e configurazioni preservate, senza riadozione distruttiva; altrimenti procedura di recupero esplicita.

### Punti aperti / gate

- **Da confermare**: modalità e default di 08.1, finestra e default di reboot manuale di 08.2, pilota senza update ring di 08.3, rollback limitato dell'agent di 08.3–08.4, backup semplice di 08.4.
- **Da decidere**:
  - comportamento con RDP attivo fuori finestra;
  - durata opzionale della sospensione;
  - retention log/audit;
  - recovery/re-enrollment.
- **Dal laboratorio**:
  - criterio di reboot oltre `reboot-required` (A1, G-36);
  - finestre che cadono nel cambio dell'ora legale (G-37);
  - aggiornamenti Chrome fuori da `unattended-upgrades` (G-46);
  - hold Remmina/FreeRDP non provato in modo specifico (stesso meccanismo di E5);
  - firewall locale (G-10).
- **Gate**: TM-04, TM-15, TM-17.

### Criteri di accettazione

- **Policy**:
  - manuale/sospesa bloccano davvero le installazioni automatiche;
  - candidati visibili;
  - test APT/Snap/Chrome, hold critici e dipendenze;
  - nessuna release Ubuntu nuova senza procedura esplicita.
- **Job**:
  - inviati in tempo reale, esiti e log dettagliati;
  - il retry non interrompe dpkg; incompleto/fallito distinto da successo;
  - test offline, lock concorrente, spazio basso, repository irraggiungibile, reboot richiesto.
- **Pilota**: riuscito e fallito, compatibilità RDP/USB/browser/assistenza, stop prima della produzione; nessun reboot inatteso o azione scaduta.
- **Agent**: aggiornato e riconnesso; recupero da profilo non valido; ultima configurazione funzionante offline; limiti di downgrade documentati.
- **Server**: restore senza perdita di configurazioni/identità; i log non saturano lo storage operativo.
- **Validazione**: sulla LTS effettiva.

### Evidenza laboratorio 13.0

- **A1** (PASS) — aggiornamento OS non interattivo e reboot:
  - meccanismo: `apt-get full-upgrade` in un'unità systemd transitoria (`systemd-run`) indipendente da SSH, con `DEBIAN_FRONTEND=noninteractive`, timeout sul lock dpkg, conffile espliciti (`--force-confdef`/`--force-confold`), log su file;
  - esito: 131 aggiornati, 2 nuovi, 0 rimossi, `dpkg --audit` pulito; dopo il reboot nuovo boot ID, sistema `running`, nessuna unità fallita;
  - procedura raccomandata per l'agent: unità separata (non figlia dell'agent), lock timeout, conffile espliciti, log su file;
  - **limite**: `/run/reboot-required` non creato benché logind, polkitd e la sessione GNOME usassero librerie sostituite. Il criterio di reboot non può basarsi solo su quel file;
  - 4 pacchetti trattenuti dal phased update (30%): comportamento normale, né errore né hold;
  - il `full-upgrade` è servito solo ad allineare la baseline e non sostituisce il preflight di 08.1.
- **G-09** (A0): `unattended-upgrades` attivo di default (`Update-Package-Lists 1`, `Unattended-Upgrade 1`), 135 aggiornamenti dopo l'installazione: la policy dell'agent deve governarlo.
- **D1.c** (PASS): il reboot dell'host disconnette la sessione RDS senza logoff; ripresa al login successivo (riferito dall'utente).
- **Recovery** (B1, E7, PASS):
  - admin selezionabile in GDM con autologin attivo (B1.d PASS);
  - login admin da GDM con la rete scollegata, `sudo` e cambio password (E7 PASS);
  - con uscita vietata la manutenzione passa da GDM, non dalla console testuale (G-29); per raggiungerlo è stato usato il login a tempo (§01).
- **E5 — aggiornamenti APT/Snap (PASS, con limiti)**:
  - baseline: `unattended-upgrades` usa le origini della release e `-security` (più ESM); `-updates` e Chrome esclusi; timer `apt-daily-upgrade` alle 6:00 con `Persistent=true`;
  - hold: `apt-mark hold gdm3` ferma anche `libgdm1` e `gir1.2-gdm-1.0` (dipendenze esatte), il resto passa (PASS);
  - aggiornamento di sicurezza reale con il kiosk attivo: gdm3 fa solo reload, sessione e Remmina restano attivi; `/run/reboot-required` non viene creato, ma gdm e gnome-shell continuano a usare librerie cancellate (G-36);
  - Manuale (PASS): `Unattended-Upgrade "0"`, `unattended-upgrade` non parte, il rilevamento resta;
  - finestra (PASS): drop-in del timer con `OnCalendar=` vuoto, `OnCalendar=Mon..Fri 02:00`, `RandomizedDelaySec`, `Persistent=false` (nessun recupero all'accensione). Un orario nell'ora che salta per l'ora legale non viene eseguito (G-37): validare con `systemd-analyze calendar`;
  - Snap (PASS): `snap refresh --hold`, `--hold=<durata> <snap>`, `--unhold`, `refresh.timer`;
  - dialoghi di update-notifier e Apport nel kiosk evitati per il solo operativo (G-34, §05).
- **Voce 10** (update/hold, logging, offline): **fatto salvo voci** (A1, C4, E5, E7).
  - **NOT RUN**: hold Remmina/FreeRDP in modo specifico; avvio senza rete del kiosk (provato solo l'accesso admin offline).
  - Non provati (nessun server/agent ThinMe nel laboratorio): aggiornamento agent, backup/restore server.

---

## 09 — Architettura server, stack e distribuzione

Stato: lo stack base è **deciso**. Architettura minima, librerie candidate e rinvio delle dipendenze opzionali sono **baseline proposta**: versioni, integrazioni e layout Compose sono da qualificare. I divieti architetturali valgono anche tramite `AGENTS.md` §4. Nessun benchmark o deployment eseguito.

### Decisioni

- **Stack** (03/12/2026): NestJS/TypeScript, React/TypeScript + shadcn/ui (Tailwind, Lucide), Vite, Prisma/PostgreSQL, MQTT 5 con Mosquitto e MQTT.js, agent Go, Docker Compose. shadcn/ui è l'unico design system.
- **Sviluppo**: interamente tramite agent. Le modifiche sono visibili in dev senza rebuild Docker manuali; le build di produzione sono automatizzate.
- **Contro l'overengineering**: monolite modulare, un repository, un database, un backend, un design system. Il framework completo serve a ridurre codice proprietario, non a giustificare strati in più. Nuove dipendenze o astrazioni solo per un requisito concreto o un limite misurato.
- **Rete**: LAN via IP:porta HTTP/WS, senza DNS, certificati o reverse proxy esterno obbligatori; HTTPS/WSS opzionale.
- **RDP e assistenza**: RDP diretto dal thin client al server RDS, mai attraverso il manager. Assistenza web integrata obbligatoria; backend scelto dopo TM-03.
- **Versioni base** (TM-01, 04/12/2026): Node.js **26 LTS** (decisione utente), TypeScript 6.0, NestJS 12 (ESM), Prisma 7 con adapter `pg`, React 19, Vite 8, Tailwind 4, PostgreSQL 18, Mosquitto 2.1, Go ≥ 1.26 (toolchain CI 1.27). Versioni esatte in `package-lock.json`, `deploy/compose.dev.yaml` e `agent/go.mod`. TypeScript 7.0 verificato e non adottato: `@nestjs/cli` 12 richiede l'API di compilazione (prevista in 7.1) e `tsc --watch` 7.0.2 non rileva le modifiche sui bind mount; da rivalutare con TS 7.1.
- **Librerie qualificate** (TM-05, 04/12/2026): Mosquitto Dynamic Security per identità e ACL dei device; `paho.golang` autopaho nell'agent; Ajv (JSON Schema 2020-12) nel server e `santhosh-tekuri/jsonschema` nei test Go, sullo stesso schema in `protocol/`.
- **Fondamenta applicative** (decisione 05/12/2026, TM-06): **Better Auth** con plugin Admin e adapter Prisma per account, sessioni e gestione utenti (10); **Refine** (core, router React Router, data provider `simple-rest`, React Hook Form, TanStack Table) con i blocchi shadcn ufficiali del registry Refine per la console (09.3); `@nestjs/swagger` per OpenAPI e `class-validator` con `ValidationPipe` per i DTO (12.4). Niente Passport né doppio sistema auth. **Regola di riuso** (`AGENTS.md` §4): prima di implementare una funzionalità comune si verificano framework, plugin ufficiali, blocchi e librerie mantenute. Nest Extended e pg-boss restano candidati da qualificare quando servono, non installati in anticipo. Versioni esatte nel lockfile.

### 09.1 — Architettura minima

- **`thinme-server`**: unica app NestJS. Gestisce REST, auth, profili, dispositivi, inventario, attività, aggiornamenti, log, SSE, client MQTT e manutenzione; in produzione serve anche gli asset React. Nessun secondo backend, gateway Go o runtime Node per il frontend.
- **`postgres`**: unica fonte autorevole (config, inventario, utenti, attività, audit, log). Prisma per ORM e migrazioni; SQL parametrizzato solo per batch e retention; nessun secondo ORM.
- **`mosquitto`**: MQTT 5 con QoS, LWT, ACL ed expiry (12). MQTT.js gira direttamente in NestJS; nessun broker custom.
- **Assistenza**: Guacamole + `guacd` ≥ 1.6.0 per GNOME Remote Desktop (qualificato in #34, §07.4). Una sola soluzione, nessuna implementazione proprietaria del protocollo.
- **Routing**: web, MQTT su WS/WSS e viewer su un unico endpoint/porta, se fattibile. Reverse proxy interno (Nginx/Caddy candidati) solo se semplifica routing, WebSocket, assistenza o TLS. Il numero di container dipende da backend di assistenza e routing. DB e porte admin di broker/`guacd` non esposti.

### 09.2 — Dipendenze e limiti

- **Server**: Node.js 26 LTS (deciso, vedi Versioni base), NestJS stable, TypeScript strict, adapter Express, moduli/controller/service/guard ordinari. Vietati NestJS microservices, CQRS/event sourcing, DDD stratificato, repository generici sopra Prisma, DI aggiuntiva, plugin framework.
- **Contratti**: REST con OpenAPI e DTO validati a runtime (12.4); client frontend generato se evita divergenze. Un solo meccanismo di validazione per contratto, senza duplicare a mano DTO, schema o tipi. Payload MQTT versionati e verificati in Go e TS (12).
- **Auth**: un solo sistema locale, Better Auth (10). Nessun SSO, OIDC o Keycloak obbligatorio.
- **Real-time**: SSE nativo NestJS verso il browser, REST per le azioni. Il browser non usa MQTT; nessun server WebSocket generale oltre al viewer. Riconnessione con resync dal DB, stream log a buffer limitato.
- **Operazioni sui device**: record di attività con transizioni, ACK e scadenze nel DB (12), senza motore job/workflow. Scheduler semplice in-process per manutenzione/retention, a concorrenza limitata; stato persistito per il recovery, mai azioni critiche affidate solo a timer in RAM. Niente pg-boss, BullMQ, Redis o worker separato finché carico o affidabilità non ne dimostrano il bisogno. Idempotenza e anti-replay dei comandi disruptive obbligatori.
- **Log**: strutturati (Pino candidato), ingest dagli agent a batch con quote e retention (07), in PostgreSQL. Elasticsearch, Loki e Grafana non obbligatori; partizionamento o worker separato solo su misure. L'ingest non deve saturare il controllo dei device.
- **Agent**: Go + systemd, separato dalla sessione utente; GUI GTK/AppIndicator da qualificare (07). DEB con dipendenze native, niente Node sul thin client. Una codebase server e una agent; logica di gerarchia/policy non duplicata.

### 09.3 — Frontend

- **Librerie**: Refine come base della console: `authProvider` sul client Better Auth, `dataProvider` `simple-rest` sull'API REST, `routerProvider` React Router (unico router), `accessControlProvider` che rispecchia i ruoli (il server resta l'autorità), TanStack Query solo tramite Refine, React Hook Form tramite `@refinedev/react-hook-form`, TanStack Table tramite `@refinedev/react-table`. Layout, login, tabelle, form e notifiche partono dai blocchi shadcn del registry Refine, adattati (italiano, solo tema chiaro). I flussi non CRUD (adozione, assistenza, MQTT) non si forzano nelle astrazioni Refine. Esclusi Redux o altri store globali non necessari, Next.js/SSR, librerie UI concorrenti o enterprise a pagamento non richieste.
- **Tabelle e albero**: una DataTable riutilizzabile su TanStack Table (guida shadcn) per ricerca, filtri, ordinamento, paginazione, selezione e azioni necessarie. Albero dei gruppi semplice e accessibile; drag-and-drop e virtualizzazione solo se servono.
- **Layout**: unico, con design token comuni; componenti condivisi solo con riuso reale. Vietati componenti ipergenerici, editor di layout, dashboard configurabili, grafici decorativi, temi multipli. Regole UX in 11 e `docs/UI.md`; shadcn da solo non garantisce la qualità estetica.

### 09.4 — Sviluppo e rilascio

- **Repository**: `server/`, `web/`, `agent/`, `protocol/` (solo contratti comuni), `deploy/`, `docs/`, `tests/`. Un package manager con lockfile; niente Nx o Turborepo.
- **Dev**: avvio con un comando (Compose dev). Vite HMR via bind mount o Compose Watch; NestJS watch (SWC se compatibile) con typecheck. Modifiche TS/TSX/CSS senza rebuild dei container. Agent Go ricompilato automaticamente in VM dedicata, mai in produzione. Dipendenze, client Prisma e migrazioni restano passi espliciti.
- **Produzione**: immagini prebuild versionate con gli asset, `compose` + `.env`, `docker compose up -d`. Setup iniziale idempotente (admin, azienda, endpoint), DB e broker configurati senza passaggi manuali complessi; nessun dev server. CI con build, lint/typecheck, test e artifact; nessuna pipeline sofisticata.
- **Test** su rischi e contratti: resolver profili/override, adozione distruttiva solo su VM disposable, job/ACK/reconnect/expiry, ACL MQTT, migrazioni, retention log, UI principale con Playwright e verifica visiva. RDP, Wayland, USB e assistenza richiedono test pratici.
- **Esercizio**: backup e aggiornamento secondo 08 (volumi DB, asset, config, identità del broker), restore senza riadozione. Dimensionamento preliminare 4 vCPU / 8 GB, disco secondo i log: stima, non requisito. Prima di scalare, test con 400 agent simulati, reconnect, burst DEBUG, viewer e spazio disco.

### 09.5 — Regole per gli agent

Recepite in `AGENTS.md` alla radice del repository, che fa fede.

### Esclusi dall'MVP

- **Esclusi**: microservizi, Kubernetes, HA, multi-tenancy, gateway Go separato, Redis, broker di job aggiuntivo, Laravel Reverb, runtime Node frontend separato, S3/ELK/Grafana obbligatori, CQRS/event sourcing, motore workflow, plugin framework, design system da zero, modalità alternative dello stesso componente.
- **Mai tagliati per ridurre codice**: auth essenziale, validazione, tracciabilità, gestione errori, test dei requisiti bloccanti.

### Gate e punti aperti

- **Vertical slice minimo** (confluisce nel Gate B, 13.2): avvio dev, login locale IP:porta HTTP, adozione simulata e lista/albero dispositivi, profilo/override, comando MQTT con ACK e reconnect, log live via SSE, migrazione DB, modifiche frontend/backend senza rebuild manuale. In più un PoC di assistenza integrata e i test 04/06/07.
- Da qualificare: layout Compose e reverse proxy di produzione (TM-12), backend di assistenza (TM-03).
- Nessun confronto con altri stack, salvo incompatibilità concreta.

## 10 — Utenti, ruoli e autorizzazioni della console

Stato: ruoli fissi Amministratore/Tecnico/Sola lettura confermati come baseline (05/12/2026); la matrice di dettaglio resta proposta. Setup, login, sessioni, utenti e ruoli sono implementati e testati in TM-06 (vedi Implementazione); i permessi delle funzioni future si applicano nelle rispettive slice.

Vincoli (decisioni 00/07/09):

- auth locale, una sola azienda per istanza, nessuna multi-tenancy;
- console usabile in LAN via IP:porta HTTP/WS, senza DNS, certificati o identity provider esterni; HTTPS opzionale;
- account della console separati da account Ubuntu, credenziali RDP e identità degli agent.

### Accesso

- **Account** (decisione 05/12/2026): email univoca e obbligatoria (un indirizzo reale, niente email fittizie) + password, nome visualizzato, ruolo. Creati dall'admin, nessuna registrazione pubblica. SMTP facoltativo: setup, login e reset da admin funzionano senza; il recupero via email richiede SMTP configurato (non ancora previsto).
- **Primo admin**: creato nel setup iniziale, protetto da inizializzazione locale o token monouso. Nessuna password di default; il setup non si riapre dopo un restart. Recovery/reset admin documentato, dall'host Docker autorizzato.
- **Gestione**: cambio password personale, cambio iniziale su richiesta admin (da confermare), reset da admin, attivazione/disattivazione. Disattivazione, reset e cambio ruolo revocano le sessioni. Vietato rimuovere, disattivare o declassare l'ultimo admin attivo. Attribuzione storica conservata; password mai visualizzabili.
- **Sessioni**: server-side in PostgreSQL, cookie `HttpOnly`/`SameSite` (`Secure` con HTTPS), Origin/CSRF sulle mutazioni, throttling del login, hash della libreria. Niente JWT custom, Redis o servizi auth separati. Su HTTP solo un avviso breve, nessun blocco. Permessi sempre verificati lato server.

### Ruoli fissi

| Ruolo | Può | Non può |
|---|---|---|
| Amministratore | Istanza, utenti, gruppi, profili, override, segreti gestiti; adottare, rifiutare, disadottare; software e aggiornamenti; assistenza e diagnostica; audit e retention | — |
| Tecnico | Vedere tutto senza segreti (device, gruppi, profili, inventario, stato, attività, log diagnostici); assistenza secondo policy del device; sync, inventario, diagnostica; DEBUG live temporaneo; restart agent/PC; shutdown; WoL; aggiornamenti già consentiti dalla policy | Modificare profili, gruppi, override permanenti, policy unattended, sorgenti/policy software e aggiornamenti, utenti, impostazioni globali; adozione distruttiva; rimozione/revoca device; pulizia manuale dati |
| Sola lettura | Dashboard, gruppi, device, inventario, config effettiva non sensibile, aggiornamenti, esiti delle attività | Comandi, assistenza, modifiche, debug, log tecnici dettagliati, export bundle, segreti, audit |

- **Operazioni disruptive**: conferma e audit, anche su selezioni e gruppi.
- **Assegnazione**: un ruolo per utente. Nell'MVP niente ruoli custom, permessi per device, gruppi di utenti o ACL per ramo.
- **Gruppi**: organizzano device e profili, non autorizzano la console. Tecnici limitati a gruppi: da rivalutare a parte.

### Assistenza, debug e audit

- **Viewer**: stessa sessione GNOME, solo se la policy effettiva del device lo consente (07). Con consenso si attende la risposta; con unattended si accede senza richiesta. Solo l'admin modifica la policy. Ruolo console, admin Ubuntu e account RDS restano distinti.
- **Debug live**: per singolo device, con durata e ripristino automatico, tracciato. Livello di default e retention solo dall'admin.
- **Revoca o disattivazione**: blocca nuovi comandi e chiude viewer e stream dove possibile (da verificare con test).
- **Audit**: utente, azione, target, data ed esito per profili, utenti, adozione, aggiornamenti, power, debug, assistenza, reset e revoche. Non è un SIEM; mai contenuto dello schermo, password o file personali. Lo consulta l'admin; lo storico attività è visibile ai ruoli autorizzati.

### Implementazione

- **Libreria** (decisione 05/12/2026, TM-06): Better Auth con plugin Admin e adapter Prisma sul PostgreSQL esistente, montato direttamente su `/api/auth/*` (handler Node prima del body parser di Nest). La libreria gestisce hash delle password, sessioni, cookie, controllo Origin, rate limit, creazione utenti, reset/cambio password, disattivazione (`ban`) e revoca delle sessioni. ThinMe aggiunge solo le regole mancanti:
  - guard globale Nest: sessione Better Auth su ogni rotta salvo quelle pubbliche, ruoli con `@Roles`, `Origin` uguale a `Host` sulle mutazioni (un reverse proxy deve conservare `Host`);
  - `/api/users` con le regole ThinMe al posto delle rotte HTTP del plugin Admin, disabilitate insieme a `/update-user` (impersonation e gestione diretta non esposte; il server usa le stesse API lato server): ultimo amministratore attivo protetto anche con richieste concorrenti (lock transazionale `pg_advisory_xact_lock`), revoca delle sessioni dopo cambio ruolo, reset e disattivazione, audit di ogni modifica;
  - lo stream SSE ricontrolla la sessione a ogni keepalive (10 s) e si chiude quando la sessione è terminata (logout, scadenza, revoca).
- **Configurazione**: `BETTER_AUTH_SECRET` obbligatorio (firma dei cookie; cambiarlo chiude tutte le sessioni); `SECURE_COOKIES` obbligatorio, `true` quando i browser arrivano in HTTPS (cookie `__Secure-thinme.session_token`), `false` per HTTP in LAN (`thinme.session_token`); cookie `HttpOnly`, `SameSite=Strict`, sessione di 12 h rinnovata ogni ora. `baseURL` non è impostato perché la console si raggiunge per IP o per nome: l'origine si ricava dalla richiesta (Better Auth lo segnala con un warning all'avvio) e sono fidate solo `http://` e `https://` sull'Host della richiesta. Rate limit di Better Auth per indirizzo client: 3 tentativi di accesso ogni 10 s. L'indirizzo è il peer TCP; dietro un reverse proxy `TRUST_PROXY` (sintassi Express) indica gli hop fidati per `X-Forwarded-For`, da impostare solo se il server è raggiungibile esclusivamente attraverso il proxy.
- **Setup** (TM-06): `setup-token` dall'host stampa un token monouso valido un'ora (nel DB solo lo SHA-256); la pagina di setup chiede token, nome azienda, indirizzo del server (`http://IP:porta` ammesso) e primo amministratore. Il completamento è atomico e non si riapre dopo un restart.
- **Recovery** (TM-06): `admin <email>` dall'host imposta una nuova password casuale mostrata una volta, ruolo amministratore, account riattivato e sessioni chiuse (API interne di Better Auth); audit `user.recover`.
- **Migrazione da TM-05**: l'auth custom (username, `scrypt`, sessioni proprie) è rimossa senza fallback. Gli account TM-05 non avevano email e usavano un hash incompatibile: la migrazione li elimina con le loro sessioni (nessun dato li referenziava), le identità dei dispositivi restano intatte e il setup si riapre per creare il primo amministratore.
- **Audit**: tabella `AuditEvent` (attore, azione, target, data) per setup, impostazioni e utenti (`user.create`, `user.update`, `user.role`, `user.deactivate`, `user.activate`, `user.password_reset`, `user.recover`); consultazione in TM-16.
- **Esclusi**: organization/impersonation, self-signup, social login, OAuth/LDAP/AD/SAML, MFA obbligatoria, API key utente, gestore ruoli generico. Token degli agent distinti (07, 12).
- **UI Impostazioni > Utenti**: tabella nome/email/ruolo/stato con ricerca e ordinamento; crea, modifica, reimposta password e disattiva/riattiva in dialog; profilo personale (cambio password, che chiude le altre sessioni) e logout nel menu utente; menu per ruolo, nessun pannello permessi complesso.

### Criteri di accettazione

- **Setup**: IP:porta HTTP (HTTPS opzionale) senza servizi esterni; il restart non riapre il setup; login e logout funzionano.
- **Matrice**: verificata via API dirette e UI. Nessuna auto-elevazione né rimozione dell'ultimo admin. Cambio, reset e disattivazione invalidano le sessioni.
- **Permessi**: il tecnico esegue diagnostica, debug e assistenza secondo profilo, senza modificare policy né leggere segreti. La sola lettura non esegue comandi. L'unattended è configurabile solo dall'admin ed è tracciato.
- **Test**: non autenticato, ruolo errato, revoca di SSE e viewer, restart, password errata, HTTP LAN, recovery. Nessun esito positivo senza test reale.

### Punti aperti

- Matrice di dettaglio dei ruoli per le funzioni delle slice successive.
- Cambio password iniziale su richiesta admin da confermare.
- Recupero password via email: richiede SMTP, non previsto nell'MVP.
- Revoca: lo stream SSE si chiude entro un keepalive (10 s) dalla fine della sessione; il viewer di assistenza si verifica nella sua slice (TM-14).

## 12 — Modello dati, API e comunicazione agent-server

Stato: **baseline tecnica proposta**, base di TM-05/07/08. Nomi, endpoint, TTL, campi e stati sono indicativi e si congelano nel vertical slice, con test. Restano valide le regole 03 e i vincoli 01–11; gli esempi non sono configurazioni di produzione. Nessun test eseguito in fase di progettazione.

Vincoli:

- PostgreSQL unica fonte autorevole (Prisma);
- NestJS REST + SSE per la console; MQTT 5/Mosquitto per gli agent (MQTT.js nel server, Paho Go candidato);
- nessun gateway di business, framework di persistenza/workflow, CQRS o secondo backend;
- HTTP/WS in LAN, HTTPS/WSS opzionale;
- RDP diretto; assistenza tramite viewer dedicato, **mai video su MQTT**.

### 12.1 — Modello dati logico

- **Relazioni e vincoli SQL** per identità, appartenenze, stati, filtri e storico operativo.
- **JSONB validato** per impostazioni di profili/override, snapshot di config, inventario e dettagli variabili.
- **Vietati**: EAV generico, tabella per impostazione, copia dei profili sui gruppi, ORM aggiuntivi.

Entità minime (nomi indicativi):

- **Settings**: singleton con nome azienda, URL manager, timezone, logging/retention globali, default previsti (TM-06: nome azienda, URL manager, stato del setup). La radice aziendale è l'unico `Group` root, che prende il nome da Settings: non due gerarchie né tenant.
- **User** (TM-06, modello Better Auth): email univoca, nome, ruolo fisso, `banned` per la disattivazione; password in `Account` e sessioni in `Session` secondo la libreria (10). Storico attribuito anche dopo la disattivazione (`AuditEvent`).
- **Group**: UUID, `parentId`, nome, `policyMode` `INHERIT`/`ASSIGN`/`NONE`, `profileId` solo con `ASSIGN`, `overrides` JSONB sparsi, revisione, date.
  - Un solo root, non cancellabile, solo `ASSIGN` o `NONE`; `parentId` obbligatorio per gli altri.
  - Vietati cicli, orfani, self-parent ed eliminazione di gruppi/profili in uso senza riassegnazione.
  - Nome unico tra fratelli (proposta). Spostamenti validati in transazione, concorrenza inclusa.
- **Profile**: UUID, nome, descrizione, `schemaVersion`, `revision`, config completa in JSONB tipizzato, riferimenti ad applicazioni/asset/credenziali gestite. Mai password in chiaro. Riferimenti controllati; catalogo e asset in uso non cancellabili. Revisione profilo ≠ revisione device.
- **Device**: UUID stabile, nome, hostname, `groupId` (obbligatorio dopo l'adozione), `overrides` JSONB sparsi, lifecycle, ultima presenza/contatto, versioni agent/OS, boot/session ID, capability, riepilogo RDP e conformità.
  - IP/MAC sono inventario, non identità.
  - Credenziale individuale e revoca in record dedicato se serve; token e password broker mai in API o log.
  - Device disattivato o rimosso: storico conservato, nessuna riadozione automatica.
- **Enrollment**: `pending`/approvata/rifiutata/scaduta, credenziale temporanea revocabile, fingerprint/ID di installazione, hardware minimo, ultimo contatto, `deviceId` dopo l'associazione.
  - Approvazione ≠ esito dell'adozione.
  - Implementato (slice 02) senza tabella separata: la richiesta è un `Device` con `enrollment = pending` (l'UUID dell'installazione è l'ID del device); `EnrollmentToken` conserva solo hash e scadenza dei token.
  - Nessuna credenziale di profilo prima dell'approvazione e della config validata.
  - Un retry non crea duplicati né ripete il wipe.
- **Application**: catalogo (05), pacchetto o web app, nome, sorgente attendibile/URL, metadati; asset locali con riferimenti, versioni, checksum. Assegnata dal profilo, senza sistema di policy parallelo.
- **DeviceInventory**: ultimo snapshot con `collectedAt`/`receivedAt`, versione/hash, categorie JSONB (HW, rete, monitor, audio/periferiche, software, aggiornamenti).
  - Campi ricercabili nel Device o con indici mirati; nessuna copia per eventi invariati.
  - Dato mancante = stato esplicito "non disponibile", mai valori inventati.
  - Niente telemetria continua né storico (salvo richiesta futura).
- **DeviceConfiguration**: config effettiva desiderata con **revisione monotona**; provenienza dei campi dal resolver.
  - Stato: validazione, `receivedRevision`, `appliedRevision`, esito globale e per sezione, pending restart/logout/reboot, ultima config valida.
  - Snapshot redatto in UI; credenziali per riferimento/revisione.
  - L'agent riceve solo i valori necessari su canale autorizzato e conserva l'ultima config valida con permessi root.
  - Niente storico illimitato o diff engine: si conserva solo quanto serve a retry, diagnostica e rollback esplicito (08).
  - Nessuna revisione senza variazione effettiva; rilevare revisioni obsolete e risultati tardivi.
- **Activity**: richiesta persistente con tipo enumerato (adozione, apply config, inventario, diagnostica, install/update, restart agent, reboot/shutdown/WoL, debug…), parametri tipizzati e redatti, `userId` o origine sistema, `createdAt`, ambito congelato, stato aggregato dai target, correlation ID.
- **ActivityTarget**: una riga per device, `unique(activityId, deviceId)`; `commandId` stabile, revisione se pertinente, expiry, attempt/dispatch, timestamp accepted/started/finished, stato, risultato o error code, dati di verifica.
  - Destinatari fissati alla conferma bulk, mai ricalcolati in esecuzione.
  - WoL: "pacchetto inviato" ≠ "accensione confermata".
  - Expiry del debug locale.
  - Bulk a concorrenza limitata, con esiti indipendenti.
- **RemoteSession**: `deviceId`, `operatorId`, modalità, policy consenso/unattended effettiva, richiesta/consenso/avvio/fine, esito/motivo. Ticket breve, dati del backend protetti. Mai video o input registrati; accessi in audit.
- **Log**: timestamp di origine e di ricezione, ID/cursor, sorgente (server/agent/session), `deviceId`, livello, modulo, `correlationId`/`jobId`, messaggio, metadata redatti, batch ID.
  - Indici device/tempo/livello, query paginate, retention/quote (07).
  - Niente partizioni o DB separato senza misure.
  - Log ≠ audit ≠ stato dei job.
- **AuditLog**: attore, azione, target, data, esito, diff sintetico redatto. Retention propria, append-only a livello applicativo, accesso admin.
- **Tabelle tecniche**: auth, sessioni, token e asset secondo i componenti scelti.
  - Credenziali Ubuntu comuni come valori protetti (hash, oppure cifratura a riposo se recuperabili), con revisioni esplicite.
  - Mai salvare password RDP dell'utente, cambi password locali, cookie o dati personali.
  - Nessun segreto in SSE, API di lista, audit, diff, log dei job o MQTT retained.
  - Il backup include il materiale per il restore (08).

### 12.2 — Schema di configurazione e resolver

- **Sezioni**: `session/accounts`, `rdp`, `desktop`, `applications/browser`, `data/peripherals`, `support/updates` (11). Ogni campo è definito **una sola volta** in uno schema condiviso versionato: tipo, default, valori ammessi, combinazioni, supporto, impatto.
- **Profili e override**: profili con valori completi e validi; override con i soli campi personalizzati, per foglie tipizzate (nessun editor JSON libero). Liste e oggetti atomici dove previsto.
- **Ereditarietà**: **chiave assente = eredita**. `false`, `0`, `""` e `[]` sono override espliciti se ammessi. `null` solo dove il campo ne prevede la semantica, mai come "eredita". Reset = rimozione della chiave; niente uso ambiguo di `DbNull`/`JsonNull`.

- **Implementato (slice 03)**: schema in `server/src/config/config-schema.ts` (`FIELDS`), importato anche dall'editor della console. Chiavi piatte `sezione.campo` in JSONB, valori booleani o stringa. Campi presenti, tutti della sezione Sessione e account, utili a #4:
  - `session.autologin` (default `true`);
  - `session.requirePasswordChange` (default `false`; ha effetto solo senza accesso automatico, e l'editor lo mostra solo allora);
  - `session.userName` (default `utente`) e `session.adminName` (default `thinme-admin`, confermato il 05/12/2026): da 1 a 31 caratteri, lettere minuscole, cifre e trattini, lettera iniziale; devono essere diversi tra loro.
  - Dalla slice 05 la sezione Connessione RDP (§04): `rdp.host` (default vuoto = nessuna sessione; nome DNS o IPv4), `rdp.port` (`3389`), `rdp.domain`, `rdp.security` (`auto`, `nla`, `tls`, `rdp`), `rdp.certificate` (`system`, `pinned`, `ignore`) con `rdp.certificatePem` (un solo certificato PEM, obbligatorio con `pinned`), `rdp.allMonitors` (`false`), `rdp.clipboard` (`true`), `rdp.audio` (`true`, comprende il microfono), `rdp.printers` (`false`), `rdp.reconnect` (`true`), `rdp.desktopAccess` (`false`), `rdp.rememberPassword` (`false`, mostrato solo senza accesso automatico). Gli altri campi RDP compaiono solo con un server. Un campo può avere valori ammessi (`options`, reso come menu) o testo su più righe (`multiline`). La migrazione dà i default ai profili e alle configurazioni desiderate esistenti senza nuove revisioni: la configurazione cambia quando un salvataggio la ricalcola.
  - Dalla slice 06 la sezione Desktop e autorizzazioni (§05): `desktop.wallpaper` (SHA-256 di un'immagine caricata, vuoto = sfondo di Ubuntu) con `desktop.wallpaperLocked`, `desktop.keyboard` (`unmanaged` o layout xkb, anche `ch+fr`) con `desktop.keyboardLocked`, `desktop.language` (`unmanaged` o locale `xx_XX.UTF-8`), `desktop.timezone` (`unmanaged` o zona IANA), `desktop.screenOff` (`unmanaged`, `0`, `60`, `300`, `600`, `900`, `1800` secondi) con `desktop.screenOffLocked`, `desktop.screenLock` (`true`, solo senza accesso automatico), `desktop.suspend` (`false`), `desktop.wifi` (`allowed`, `admin`). I campi `…Locked` compaiono solo con il valore gestito. Un campo può essere un'immagine (`image`) e dichiarare l'impatto (`impact`: `session` per `rdp.desktopAccess` e la lingua, `reboot` per l'accesso automatico). Questi default cambiano il dispositivo (sospensione, terminale, lock dell'uscita vietata): la migrazione aumenta la revisione desiderata dei dispositivi.
  - **Aggiungere un campo**: una voce in `FIELDS` (chiave, sezione, etichetta, default, eventuale controllo e condizione di applicabilità) e una migrazione che dà il default ai profili esistenti; le regole tra campi stanno in `validateConfig`. L'editor lo mostra senza altro codice finché il tipo è booleano o stringa. Nessun framework di policy: un nuovo tipo di valore si aggiunge quando un campo lo richiede. `schemaVersion` sul profilo non è stato introdotto: serve quando esisterà una seconda versione.
  - **Credenziali**: non sono campi dello schema e non entrano nei JSON di profili, override o configurazione desiderata, che quindi non contengono segreti. La conservazione protetta delle password degli account locali arriva con #4, in un record separato con revisione propria; la password RDP dell'utente non passa mai dal server.

Resolver unico lato server:

1. **Ricerca della base**: dal gruppo del device risale fino al primo `ASSIGN` o `NONE`, radice inclusa.
2. **Senza base**: con `NONE` o senza assegnazione valida non c'è profilo effettivo.
   - Niente override senza base, config vuota o fallback.
   - Device nuovo: resta pending, non convertito.
   - Device adottato: mantiene l'ultima config valida e la UI segnala "senza profilo" (03).
3. **Composizione**: profilo base → override del nodo che assegna → override dei discendenti fino al gruppo del device → override del device.
   - Una nuova assegnazione apre una nuova catena; `NONE` la interrompe.
   - Gli override dormienti si conservano e si rivalidano quando torna una base.
4. **Validazione**: config, riferimenti, combinazioni e capability. Restituisce config effettiva, origine per campo, differenze e impatto (live / restart app / logout / reboot / destructive), senza segreti. Stessa API per preview e save; nessuna reimplementazione in React o Go.
5. **Salvataggio**:
   - In transazione aggiorna fonte e revisioni (o registra un ricalcolo durevole), solo se cambiano config o credenziale desiderate.
   - Le revisioni di editing (profilo/override) restano separate dalla revisione effettiva monotona del device.
   - Preview e conferma verificano le versioni originali: in caso di conflitto `409` e nuova anteprima.
   - Il desired state si persiste prima del publish; il broker non è un database.
6. **Invio**: la config effettiva **completa** (non patch) viaggia con `config.apply`, revisione e job.
   - L'agent valida schema e capability, applica in modo idempotente, verifica col readback, salva l'ultima config valida.
   - Campi non supportati o falliti sono espliciti.
   - `appliedRevision` avanza solo se tutti i campi obbligatori sono applicati e verificati.
   - Pending restart/logout/reboot ≠ errore.
   - Le password locali cambiate non si ripristinano a ogni modifica (01): revisione credenziale separata, reset esplicito.
   - Mai adozione o wipe in un apply ordinario.
7. **Offline**:
   - Il salvataggio non richiede il device connesso; al reconnect parte solo la revisione desiderata corrente.
   - Mai una vecchia revisione a un device senza profilo o invalido.
   - Revisioni e risultati tardivi sono ignorati senza sovrascrivere lo stato corrente, ma restano nello storico del job.
   - La stessa revisione è idempotente; reapply esplicito solo per drift o diagnostica.
   - Nessun rollback automatico a una config meno restrittiva.

**Esempio** (nomi non congelati):

- Profilo "Uffici": `rdp.host=rds-1`, `usb.storageMode=blocked`, `desktop.allowed=false`.
- Gruppo "Tecnici": override `usb.storageMode=rw`.
- Device TC-002: override `rdp.host=rds-2`.
- Effettivo per TC-002: `rds-2`, `rw`, `desktop.allowed=false`. Senza l'override host torna `rds-1`.
- Un nuovo profilo su "Tecnici" esclude gli override degli antenati.
- Blocco dell'ereditarietà senza profilo: nessuna config applicabile.

Test anche su `false`/`0`/vuoto, cambio gruppo, concorrenza e override incompatibili.

### 12.3 — Stati separati (nessun `status` universale)

- **Adozione**: `pending`, `approved`/`adopting`, `adopted`, `rejected`, `failed`, `revoked` (nomi finali in TM-05/TM-09).
  - Implementato (slice 02): `Device.enrollment` = `pending`, `registered` (registrazione approvata, nessuna conversione), `rejected`, `revoked`. Dalla slice 04 anche `adopting`, `adopted` e `failed` (adozione non riuscita, ripetibile), §02. `Device.lastSeenAt` è l'ultimo contatto noto (hello o will ricevuti, client trovato connesso alla riconciliazione).
  - Approvato ≠ completato: identità, reboot e verifica finale secondo 02.
  - Il retry non ripete fasi irreversibili; lifecycle indipendente dalla connessione.
- **Presenza**: `online`, `offline`, `unknown`, da connect/hello, LWT, disconnessione pulita, keepalive tecnico e timestamp server.
  - Offline ≠ spento.
  - Con manager o broker irraggiungibili: stato sconosciuto o ultimo noto, mai tutti online da retained obsoleti.
  - Nuovo `bootId` = reboot confermato, non semplice reconnect.
  - Implementato (TM-05): `online` da hello live; `offline` da LWT, anche alla disconnessione pulita (l'agent chiude con reason code 0x04 e il broker pubblica il will). Hello retained aggiorna solo i dettagli. A ogni connessione del server al broker la presenza si riallinea ai client connessi secondo Dynamic Security (`listClients`); se il server perde il broker, tutti i device passano a `unknown`. Se una scrittura di presenza fallisce (es. DB in riavvio), dopo 5 s il server si riallinea di nuovo al broker, finché non riesce.
- **Configurazione**: `no_profile`/`invalid`, `pending_connection`, `pending`/`applying`, `applied`, `pending_restart`, `error`, `unsupported`/`not_verified`; revisioni desired/received/applied e stato per sezione. Ricevuto ≠ applicato.
  - Implementato (slice 06): `Device.pendingLogout` accanto a `pendingReboot`, da hello ed esito (`pendingLogout` nei due schemi). La console mostra Riavvio richiesto, poi Nuovo accesso richiesto, poi "Agent da aggiornare" se l'agent non annuncia la capability `desktop`, altrimenti Applicata.
- **ActivityTarget**: `queued`, `dispatched`, `accepted`, `running`, `succeeded`, `failed`, `expired`, `skipped`/`cancelled` (solo se reali), `unknown`/`interrupted` (esito non verificabile).
  - Transizioni esplicite; nessuna regressione da stato terminale per messaggi duplicati o tardivi.
  - Scadenza prima dell'avvio ≠ timeout dopo l'avvio.
  - L'aggregato mostra i conteggi per target: "completata con errori" se gli esiti sono misti, mai successo con target non verificati.
- **RDP/sessione**: stato separato, basato su evidenze effettive (04/07) e non sul solo processo.
  - Implementato (slice 05): messaggio `status.rdp` (non retained) con `state`, `since`, `restarts` (riavvii del client dall'accesso), `pendingRestart` (configurazione applicata ma client avviato prima) e `lastError` (solo il codice FreeRDP, con l'ora). Stati: `not_configured`, `stopped` (nessun accesso dell'operativo o unità ferma), `connecting` (client avviato, connessione o prompt delle credenziali), `connected` (login riuscito e connessione TCP attiva), `disconnected` (errore o connessione persa dopo il login), `paused` (troppi avvii, timer di ripresa in attesa), `unknown` (verifica non riuscita, causa nel log dell'agent). Il server salva l'ultimo stato in `Device.rdp` con l'ora di ricezione, senza toccare la presenza; offline la console lo mostra come ultimo noto. Le evidenze sono in §04, "Implementazione (slice 05)".
- **Assistenza**: stato e motivo di disconnessione propri.
- **Debug**: stato richiesto/effettivo e scadenza.

### 12.4 — API HTTP(S) REST

- **Convenzioni**: prefisso `/api/v1` (proposto), controller per dominio, DTO con validazione runtime. **OpenAPI autorevole**; tipi/client generati, mai duplicati a mano.
- **Accesso**: cookie di sessione per la console (10); identità distinta per enrollment e agent. Autorizzazione server-side su ogni endpoint e risorsa: la UI non decide i permessi.
- **Errori**: `code` stabile, `message`, `fieldErrors` se utili, `correlationId`. Codici: `400` validazione, `401`/`403` accesso, `404` assenza, `409` conflitto di revisione o operazione incompatibile, `5xx` errore effettivo. Mai `200` con errore nascosto.
- **Liste**: paginazione coerente, filtri dichiarati, sorting in whitelist, limiti, cursor per i log.
- **Contratto implementato** (TM-06): prefisso `/api`; OpenAPI generato da `@nestjs/swagger` (plugin del Nest CLI su `*.dto.ts` e `*.types.ts`), consultabile su `/api/docs` e `/api/openapi.json`. Liste nel formato del data provider `simple-rest` di Refine: `_start`/`_end` (massimo 100 righe), `_sort`/`_order` su una colonna in whitelist, ricerca libera `q`, totale nell'header `X-Total-Count`. `ValidationPipe` globale con whitelist dei campi (campi non previsti rifiutati). Errori `{ statusCode, message, errors? }`: `message` in italiano mostrabile all'utente, `errors` per campo nei `400`, `code` stabile per gli errori di autenticazione. `correlationId` non ancora introdotto.

Famiglie indicative (nessun endpoint vuoto solo perché elencato):

- **Setup e auth** (TM-06): `/setup` (one-time), `/auth/*` di Better Auth (`sign-in/email`, `sign-out`, `get-session`, `change-password`), `/users`, `/settings/general`; `/server/status` in TM-16; recovery come in 10.
- **Configurazione**: `/groups`, `/profiles`, `/devices`, `/applications`, `/assets` con CRUD tipizzati, assegnazioni, move, override/reset e vincoli di eliminazione.
  - `GET /devices/:id/configuration` restituisce valore effettivo redatto, origine, revisioni e stato.
  - Preview e save per gruppo/profilo/device passano dal resolver; mai accettare config effettiva calcolata nel browser.
  - Filtri con "includi discendenti" esplicito.
- **`/enrollments`**: la console genera l'autorizzazione di bootstrap (token breve), l'agent registra la richiesta pending, l'admin adotta o rifiuta.
  - Attesa dell'approvazione con **un solo flusso, scelto dopo il PoC**: credenziale temporanea limitata ai propri eventi, oppure wait HTTP bounded. Nessun polling permanente.
  - All'approvazione: identità e ACL definitive, conferma esplicita del wipe, config solo dopo validazione.
  - Rifiuto o scadenza revocano l'accesso. Idempotente, nessuna identità condivisa, segreti mai in query string o log.
  - **Implementato (slice 02)**: `POST /enrollment-tokens` (admin) → `{ command, expiresAt, managerUrl }`; `POST /enrollments` (pubblico, autorizzato dal token nel body) con `deviceId`, `hostname`, `osName`, `addresses`, `agentVersion` → `201 { password }` una sola volta, `401` token non valido o scaduto, `409` se l'installazione è già stata approvata, rifiutata, revocata o rimossa; `hardware` facoltativo (#97); un retry di una richiesta pending riceve una nuova password. `PATCH /devices/:id { enrollment }` (admin): `pending`→`registered`/`rejected`, `registered`→`revoked`, altrimenti `409`; audit `device.registered`/`device.rejected`/`device.revoked`/`device.enrollment_token`. `GET /devices` esclude i rifiutati e i rimossi (#97); `GET /devices/:id`. `GET /agent/install.sh` e `/agent/thinme-agent.deb` pubblici (da `AGENT_DIST_DIR`). Flusso di attesa: credenziale temporanea limitata al proprio `status` (§02). Le richieste usano lo stesso evento SSE `device.changed` dei dispositivi.
- **Implementato (slice 03)**: lettura per tutti i ruoli, modifiche solo admin; audit `group.*`, `profile.*`, `device.configure`.
  - `GET /groups` (albero piatto con profilo effettivo), `POST /groups { name, parentId }`, `PATCH /groups/:id { name?, parentId?, policyMode?, profileId?, overrides?, revision? }`, `DELETE /groups/:id`, `GET /groups/:id/configuration` (con `policyMode`/`profileId` in query: valori ereditati con quella policy, prima di salvarla).
  - `GET /profiles`, `GET /profiles/:id` (con numero di gruppi che lo assegnano e di dispositivi che lo usano), `POST /profiles { name, description?, config }`, `PATCH /profiles/:id { name?, description?, config?, revision? }`, `DELETE /profiles/:id`.
  - `GET /devices/:id/configuration`, `PATCH /devices/:id/configuration { groupId?, overrides?, revision? }`; `GET /devices` e `GET /devices/:id` riportano `groupId`, profilo effettivo e `desiredRevision`.
  - Anteprima: `POST /groups/:id/preview`, `/profiles/:id/preview`, `/devices/:id/configuration/preview` con lo stesso body del rispettivo `PATCH` → `{ revision, devices: [{ id, name, presence, changes: [{ key, from, to }] }] }` (`null` = senza profilo). `revision` è obbligatoria nei `PATCH` che possono cambiare configurazioni; non serve per rinominare.
  - `overrides` sostituisce per intero gli override del nodo: il reset di un campo è l'assenza della chiave. Evento SSE `config.changed` a ogni modifica.
- **Attività**: `/devices/:id/inventory`, `/updates`, `/activities`, `/activities/:id` (risultati, target, log collegati).
  - `POST /activities` con tipo enumerato, target espliciti o gruppo confermato, payload validato. **Nessun endpoint di exec shell.**
  - Asincrono → `202` + `activityId`, mai "completata".
  - Validati ruolo, profilo/capability, presenza e scadenza; target offline mostrati, mai saltati in silenzio.
- **`/remote-sessions`**: creazione e terminazione autorizzate, stato, viewer integrato. Ticket limitato al device, mai proxy TCP generico; consenso/unattended secondo 07.
- **Log ed eventi**: `/logs`, `/audit`, `/events` (SSE); `/devices/:id/debug` (o activity `debug.set`) con livello, durata e stato effettivo.
- **Pacchetti**: `/agent/packages` e asset/bundle grandi via HTTP autenticato con checksum e versione. Nessun upload arbitrario di file utente.
  - Implementato (slice 06): `POST /assets` (admin, corpo `image/png` o `image/jpeg` fino a 5 MB, tipo verificato dai magic byte) → `{ sha256 }`; tabella `Asset` indirizzata per hash. `GET /agent/assets/:sha256` pubblico e cache immutabile: l'agent non ha credenziali HTTP, l'hash fa da riferimento non indovinabile. Un override che cita un hash non caricato è rifiutato (`400` sul campo).

Canali:

- REST per azioni e query, MQTT per gli agent, SSE per le notifiche UI.
- Niente API duplicate in WebSocket, tRPC, GraphQL o RPC generico; un solo percorso per le mutazioni.
- La UI riceve ID/correlation e attende lo stato reale via SSE o query.
- Nessun segreto negli URL; HTTP LAN dichiarato non cifrato (07).

### 12.5 — MQTT 5: topic, ACL, QoS, envelope e versioning

**Topic e ACL**:

- **Namespace**: `thinme/v1/devices/{deviceId}/` con `status`, `events`, `command`, `result`, `logs`.
- **ACL per identità individuale** (07; Mosquitto Dynamic Security candidato):
  - il manager pubblica su `command` e sottoscrive gli altri topic;
  - l'agent sottoscrive solo il proprio `command` e pubblica solo nei propri topic;
  - nessuna wildcard su altri device.
- **Identità**: verificata da autenticazione e topic, non dal `deviceId` nel JSON.
- **Isolamento**: broker interno; il browser non ha credenziali MQTT.
- **Implementato (TM-05)**:
  - ruolo Dynamic Security `thinme-device` con ACL su `%u`: publish su `status`/`events`/`result`/`logs`, subscribe su `command`, solo del proprio ID;
  - un client per device (username e client ID vincolati al `deviceId`, password casuale), creato dall'enrollment (slice 02) con il ruolo `thinme-pending` (solo publish sul proprio `status`) e passato a `thinme-device` all'approvazione: un device non può subentrare alla sessione di un altro. I ruoli mancanti si creano a ogni connessione del server al broker. Il comando host `cli device` di TM-05 è rimosso;
  - il server usa l'account admin del plugin: da separare prima della produzione. Il ruolo admin del plugin non può pubblicare sui topic dei dispositivi: dalla slice 04 l'account riceve anche il ruolo `thinme-manager` (publish su `thinme/v1/devices/+/command`), che il server si assegna se manca. Mosquitto applica l'assegnazione chiudendo la connessione: il server non prosegue la sincronizzazione su quella connessione e la riprende alla riconnessione (una sola volta, su un broker nuovo).

**Contenuto dei topic**:

- **`status`**: hello, online/offline (LWT), stato sintetico.
  - Retained solo per presenza non sensibile, mai autorevole senza riconciliazione.
  - Session/connection ID e `bootId` per scartare stati obsoleti; dopo un restart del broker si gestisce `unknown`.
  - Timestamp di ricezione dal server.
  - Niente heartbeat applicativo 30/90 s come meccanismo primario.
  - Implementato (TM-05): schema `protocol/v1/status.schema.json` con fixture valide e non valide. `status.hello` porta `agentVersion`, `bootId`, `sessionId` e, dalla slice 02, `hostname`, `osName`, `addresses` (IP unicast globali, inventario e mai identità) e `capabilities` (vuota finché una slice non aggiunge funzioni opzionali); `status.offline` porta `sessionId`. Dalla slice 04 l'hello porta anche `adopted`, `appliedRevision` e `pendingReboot`, considerati solo se live, e la capability `adoption`; dalla slice 05 c'è anche `status.rdp` (§12.3), QoS 1 e non retained; dalla slice 06 l'hello porta `pendingLogout` e la capability `desktop`, e riporta `appliedRevision` 0 finché la policy desktop non è stata applicata da un agent che la conosce (§05); l'hash inventario arriva con la slice che lo usa. Hello e will sono retained QoS 1, con un nuovo `sessionId` a ogni connessione. Il server scarta, con log, payload oltre 16 KiB, non validi o da device non registrati.
- **`events`**: cambi hardware/rete/sessione/RDP/pacchetti, `inventory.snapshot` o categorie su richiesta, policy drift, richiesta di supporto. Debounce/coalescenza; nessuna promessa su eventi che le API native non espongono.
- **`command`**: comandi tipizzati verso un solo device: `config.apply`, `inventory.refresh`, `diagnostics.collect`, `agent.restart`, `power.reboot`/`power.shutdown`, `package.update` (scope 08), `support.start`/`support.stop`, `debug.set`/`debug.stop`, ecc.
  - **Nessuna shell arbitraria.**
  - WoL inviato dal server, non relay via agent.
- **`result`**: `accepted`/`running`/`succeeded`/`failed`/`expired` con `commandId`/job/target/revisione, risultato o error code, verifica, timestamp.
  - Mai password o file personali.
  - Esito config per sezione; conferma del reboot dopo il ritorno.
- **`logs`**: batch bounded su topic separato, record strutturati con `batchId`, limiti di dimensione/rate/retention (07). Non deve saturare `command`/`result`.

**QoS**: QoS 1 per comandi, esiti ed eventi importanti. DEBUG best-effort (QoS 0) o a batch con backpressure, con drop segnalati. Nessuna promessa di zero perdita dei log durante la disconnessione.

**Envelope JSON comune** (proposto):

- **Campi base**: `schemaVersion`, `messageId` (UUID), `type` (enum), `timestamp` (UTC ISO 8601), `payload` tipizzato.
- **Quando pertinenti**: `commandId`/`correlationId`, `revision`; `expiresAt` per i comandi.
- **Disambiguazione**: boot/connection ID su `status` e, dove serve, su `events`/`result`.
- **Validazione**: campi opzionali non obbligatori su ogni messaggio; controllo di dimensione massima, enum e versione supportata.

```json
{ "schemaVersion": 1, "messageId": "uuid-messaggio", "type": "power.reboot",
  "commandId": "uuid-comando", "correlationId": "uuid-attivita",
  "timestamp": "2026-12-03T18:00:00Z", "expiresAt": "2026-12-03T18:02:00Z", "payload": {} }
```

```json
{ "schemaVersion": 1, "messageId": "uuid-esito", "type": "command.result",
  "commandId": "uuid-comando", "timestamp": "2026-12-03T18:00:01Z",
  "payload": { "state": "accepted" } }
```

Gli UUID sono segnaposto, non fixture.

**Versioning**:

- Una sola definizione: JSON Schema + fixture versionate + validazione runtime in TS e Go; generazione di codice solo se riduce duplicazioni.
- Versione incompatibile: stato esplicito e percorso di upgrade, mai interpretazione silenziosa.
- Compatibilità N/N-1 agent/server quando possibile, testata (08).

### 12.6 — Consegna, ACK, expiry, dedup e riconnessione

**Consegna**:

- QoS 1 è almeno-una-volta: arrivano duplicati. **PUBACK è un ACK di trasporto**, non prova esecuzione né scrittura nel DB.
- Activity/Target si persistono **prima** del publish. Il DB fa da registro di dispatch e recovery: nessun outbox framework o coda dedicata.
- `commandId` stabile, dedup persistente minima sul device, risultati idempotenti sul server, message expiry MQTT 5 e controllo locale della scadenza prima di iniziare.
- Mai comandi, configurazioni o segreti retained.

**Device offline** (proposta):

- I comandi operativi distruttivi non si accodano: diventano non eseguiti/`expired` e serve una nuova azione admin.
- La config desiderata resta e si riallinea al ritorno.
- Session expiry, clean start e keepalive si qualificano nel PoC; sessioni e code bounded; mai inviare l'arretrato al reconnect.

**Flusso**: UI `POST` → il manager valida e crea i target → publish → l'agent verifica identità/revisione/scadenza/dedup → `accepted` → esecuzione → `result` con verifica → commit DB → SSE.

**Interruzioni**:

- Se publish, DB o agent si interrompono, distinguere `queued`/`dispatched`/`unknown`.
- Retry solo con lo stesso `commandId` e se la semantica lo consente; mai nuovo ID automatico.
- Un'azione non reversibile forse già eseguita non si ripete alla cieca: si verifica `bootId` o marker persistente, altrimenti `unknown` e intervento.
- **Reboot/shutdown**: marker e `accepted` persistiti prima. Un nuovo `bootId` verifica il reboot; l'assenza di heartbeat non prova lo shutdown.
- **Adozione**: fase per fase con marker (02), senza replay del wipe.
- Implementato (slice 04): comandi `device.adopt` e `config.apply`, esiti `command.result`, dedup e outbox persistenti sull'agent, `interrupted` dopo un'interruzione, riallineamento all'hello e Sincronizza; dettagli in §02.
- Implementato (#45): `device.reboot` su un solo dispositivo adottato, online, con capability `reboot` e senza comandi in corso (`POST /api/devices/{id}/reboot`, admin e tecnico, audit `device.reboot`). Il comando non porta revisione né configurazione: revisioni, errore di configurazione e lifecycle restano invariati. L'agent salva il `bootId` corrente, risponde `accepted` e `running`/`reboot`, esegue `systemctl reboot`; al boot successivo riporta `succeeded` solo se il `bootId` è cambiato, altrimenti `failed`/`interrupted`. Il server salva il `bootId` del dispositivo alla richiesta e accetta il `succeeded` solo se l'hello della riconnessione, applicato prima del risultato, ne porta un altro. Offline e PUBACK non provano nulla; come per l'adozione, dopo `accepted` non c'è timeout.
- Implementato (#63): `device.shutdown` e `agent.restart` sullo stesso percorso e con le stesse condizioni (`POST /api/devices/{id}/shutdown` e `/agent-restart`, capability `shutdown` e `agent_restart`, audit con il tipo del messaggio). Spegnimento: `accepted` = ricevuta; `running`/`shutdown` prima di `systemctl poweroff`; `succeeded` = eseguita, cioè systemd ha accettato lo spegnimento, inviato prima di spegnersi oppure al boot successivo. Se il dispositivo va offline prima dell'esito il target resta aperto con la nota "esito non confermabile": l'assenza non prova nulla. Restart dell'agent: `running`/`restart`, `systemctl --no-block restart thinme-agent.service`; il nuovo processo riporta `succeeded` e il server lo accetta solo se l'hello è di un'altra sessione MQTT (`sessionId` salvato alla richiesta). Credenziali e stato restano sul disco; il comando non si ripete.
- Implementato (#35): `assist.open` e `assist.close` sullo stesso percorso (`POST /api/devices/{id}/assist` e `/assist/close`, admin e tecnico, capability `assist`, audit con il tipo del messaggio). L'apertura richiede inoltre `assist.mode` diverso da `disabled` nella configurazione desiderata del dispositivo e nessuna sessione aperta; crea una `RemoteSession` e invia, una sola volta e senza revisione, `viewOnly`, il nome utente `thinme` e una password casuale generata per la sessione. La password resta solo nella riga della sessione (mai in API, attività, audit o log) e si azzera alla fine: apertura fallita o scaduta, chiusura riuscita, hello con un altro `bootId`. L'agent riporta `succeeded` solo con GRD in ascolto sulla 3389 e, se qualcosa fallisce, chiude di nuovo. Un'apertura fallita dopo il preflight, o interrotta da un riavvio dell'agent, passa in chiusura come le altre (#37): GRD può essere rimasto in ascolto, quindi segue un `assist.close`. Viewer, revoca e timeout: #36.
- Implementato (#36): viewer nella console. Il browser apre il WebSocket `GET /api/devices/{id}/assist/tunnel?width&height&dpi` (sottoprotocollo `guacamole`, stessa origine, sessione Better Auth admin o tecnico, solo l'operatore della sessione `active`); il server apre la connessione a `guacd` (`GUACD_HOST`/`GUACD_PORT`, servizio Compose senza porta pubblicata) e inietta indirizzo IPv4 riportato dal dispositivo, utente, password della sessione, sola visione, clipboard e audio disattivati: il browser non riceve mai credenziale né indirizzo. `assist/close` risponde 204 e chiude subito l'accesso. La fine della sessione si registra in `RemoteSession.endReason` (`closed`, `disconnected`, `remote_closed`, `signed_out`, `policy`, `timeout`, `offline`, `rebooted`, `failed`, `server_restart`): il tunnel si chiude e la password si azzera subito, l'`assist.close` parte appena il dispositivo può riceverlo (`endedAt` al suo esito). Casi: Termina; pagina chiusa o rete del browser persa (10 s di tolleranza); logout, sessione console scaduta o revocata, ruolo cambiato (verifica ogni 5 s); viewer non connesso entro 60 s; durata massima 60 min; `assist.mode` diverso dalla modalità della sessione; dispositivo offline; nuovo `bootId`; GRD o `guacd` chiudono la connessione; riavvio del server. Una chiusura fallita non si ripete da sola (nemmeno all'hello): la reinvia `assist/close` («Riprova chiusura» nel dettaglio).
- Nessuna garanzia exactly-once sugli effetti esterni dopo un crash; le ambiguità vanno testate.
- Implementato (#75, fase 1 — esiti affidabili e riconciliazione):
  - **Sessione del manager**: client ID stabile per installazione (`MQTT_CLIENT_ID`), `clean: false`, Session Expiry 3600 s. I messaggi che arrivano mentre il server riavvia restano nella sessione sul broker. Il server non usa una seconda connessione. Mosquitto: persistenza su volume salvata in uscita e ogni 60 s (un crash del broker perde al massimo quell'intervallo), code per client limitate (5000 messaggi, 50 MiB, oltre i limiti il broker scarta in silenzio).
  - **PUBACK dopo il commit**: MQTT.js invia il PUBACK di un `result` solo quando `handleMessage` richiama, cioè dopo il salvataggio dell'esito e dei suoi effetti (revisioni, lifecycle, sessione di assistenza). Se il salvataggio fallisce non c'è PUBACK: dopo 5 s il server chiude la connessione e il broker riconsegna il messaggio nella stessa sessione. Il loop di ricezione è sequenziale, quindi il trattamento di un esito non attende mai risposte MQTT (PUBACK, dynsec). Sincronizzazione e invii partono fuori dalla coda; la presenza dal broker non sovrascrive un cambio più recente della fotografia `listClients`. I messaggi non validi si scartano con PUBACK e log, senza ciclo di riconsegna.
  - **Conferma applicativa** `result.ack` (topic `command`, controllo e non comando, TTL 60 s): inviata dopo il commit per ogni esito finale, anche duplicato o di un comando che il server non conosce più, purché di un proprio dispositivo. L'agent conserva gli esiti finali e li reinvia identici a ogni connessione e dopo ogni comando finché non arriva l'ack. Il PUBACK del broker non conta. Tiene gli ultimi 50 esiti confermati per i duplicati; i non confermati non si scartano mai, e con 100 in attesa l'agent non avvia nuovi comandi (`failed`/`busy`, non registrato). Gli stati degli agent precedenti (`sent`) si migrano come non confermati e si reinviano una volta.
  - **Interrogazione** `command.query` → `command.status` (topic `result`, stesso `commandId` della query, al massimo 50 comandi): risponde subito fuori dalla coda dei comandi con `unknown`/`running`/esito conservato e `bootId`. Non esegue né rinvia nulla. Il server interroga a ogni connessione al broker (anche se gli agent restano collegati), all'hello live, alla scadenza di un comando prima di dichiararlo `expired`, e con timer per comando accettato e non concluso (2 min, raddoppio fino a 30, mai sulla flotta). Al massimo una query per dispositivo ogni 10 s.
  - **Esiti**: un esito finale riportato dalla query si salva come un `result`. `unknown` non vuol dire mai "non eseguito". Per un comando inviato e scaduto vuol dire che non partirà più (l'agent controlla la scadenza), quindi diventa `expired`. Per uno accettato vuol dire che l'agent ha perso il proprio stato (registra prima di accettare), quindi diventa il nuovo stato `unconfirmed` («Esito non confermabile»), che non blocca nuovi comandi. Un'adozione in quello stato va in errore, un'apertura di assistenza si chiude; un esito tardivo dell'agent lo sostituisce. Nessun replay automatico di reboot, spegnimento, restart o adozione.
  - **Compatibilità**: ack e query solo verso agent con la capability `command_query` (agent 0.11.0). Gli agent precedenti mantengono il comportamento attuale; un loro comando rimasto aperto si sblocca aggiornando l'agent, che reinvia gli esiti conservati. Si aggiorna prima il server, poi gli agent. Un agent 0.11 con un server precedente non riceve ack: dopo 100 esiti smette di avviare comandi.
- Implementato (#75, fase 2 — esecuzione concorrente per corsie):
  - **Corsie** (`protocol/v1/lanes.json`, unica fonte: il server la legge, i test dell'agent confrontano la sua copia): diagnostica (`logs.read`, `logs.follow`, `inventory.refresh`), modifica (`config.apply`, `assist.open`, `assist.close`), esclusiva (`device.adopt`, `device.reboot`, `device.shutdown`, `agent.restart`, `agent.update`). Due comandi sono incompatibili se stanno nella stessa corsia o uno dei due è esclusivo. `result.ack` e `command.query` non hanno corsia e non si bloccano mai. Esempi: log e inventario durante una configurazione o un'assistenza sì; due configurazioni, riavvio durante una configurazione o una lettura log, log durante un'adozione no.
  - **Server**: un comando si crea solo se il dispositivo non ha target aperti in una corsia incompatibile (stesse condizioni per azioni singole, azioni massive, Sincronizza, riallineamento e chiusure di assistenza). Controllo e creazione restano nella coda seriale del server e nella stessa transazione, quindi due richieste simultanee non passano entrambe; dispositivi diversi non si bloccano a vicenda. Il `409` nomina il comando che blocca (`message`) e ne riporta l'attività (`activityId`).
  - **Agent** (0.12.0): due worker, uno per la diagnostica e uno per modifiche ed esclusivi, ciascuno seriale con coda di 8. Prima di partire un comando si registra (`running`+`runningType` o `diagnostic` nello stato) con il controllo di compatibilità sotto lo stesso lock: se incompatibile risponde `failed`/`busy` senza avviare nulla. Un comando diagnostico interrotto da un crash si riporta `interrupted`; la query lo riporta `running`. `logs.follow` termina dopo la prima finestra: il flusso continua in background e non occupa la corsia.
  - **Compatibilità**: un agent precedente a 0.12 ha un solo worker. Un comando diagnostico inviato durante una modifica attende in coda e, se nel frattempo scade, risponde `expired`; nessun conflitto fisico.
- Implementato (#50 — aggiornamento remoto dell'agent, capability `agent_update`, agent 0.13.0):
  - **Pacchetto offerto**: `agent/package.sh` scrive accanto a `thinme-agent.deb` il file `thinme-agent.json` con versione (letta dal DEB) e SHA-256. Il server offre la versione (`GET /api/agent-package`, ogni ruolo) solo se l'hash del file servito in quel momento coincide; altrimenti 404 e nessun aggiornamento. Ogni attività `agent_update` fissa versione e hash (`Activity.packageVersion`/`packageSha256`): un pacchetto ricostruito durante il rollout non cambia ciò che è stato chiesto e fa fallire la verifica sull'agent, mai l'installazione di un altro pacchetto.
  - **Richiesta**: Aggiorna agent, solo amministratori (`POST /api/devices/{id}/agent-update` oppure `POST /api/activities` con `agent_update`, al massimo 50 dispositivi per richiesta, audit `agent.update`). Esclusi con motivo: non adottato, offline, agent senza capability (aggiornamento manuale), già alla versione, più recente o non confrontabile, assistenza aperta, comando incompatibile in corso (corsia esclusiva). Nessuna azione automatica.
  - **Comando** `agent.update` `{version, sha256}` senza URL. L'agent, adottato, verifica con `dpkg --compare-versions` che la versione sia più recente della propria (stessa versione o downgrade: `failed`/`preflight`, il recupero e il downgrade si fanno con l'installer), almeno 500 MB liberi, scarica `/api/agent/thinme-agent.deb` dal proprio manager in `/var/cache/thinme/` (fase `download`), controlla SHA-256 e `Package`/`Version`/`Architecture` del DEB (fase `verify`, codice `integrity`: nulla installato). Poi salva nello stato `updateTo` e avvia `systemd-run --unit thinme-agent-update-<commandId> thinme-agent -install-update <commandId>` (fase `install`): un'unità transitoria propria, non nel cgroup del servizio, che il riavvio dell'agent non interrompe e che un secondo avvio per lo stesso comando trova già presente. L'helper esegue `apt-get -y --no-remove -o DPkg::Lock::Timeout=120 install <deb>` (dipendenze dai repository Ubuntu se servono, nessun `upgrade`, nessuna rimozione, nessun downgrade, nessun riavvio del sistema, `apt-get update` escluso: se serve un repository non raggiungibile APT fallisce in modo esplicito), salva l'output in `<commandId>.log`, esegue `daemon-reload` e riavvia `thinme-agent.service` in ogni caso.
  - **Esito**: lo riporta l'agent che parte dopo. `succeeded` solo se la sua versione compilata è quella richiesta; altrimenti `failed`/`install` con la fine dell'output di APT. Se l'agent riparte mentre l'helper lavora ancora, resta `running`/`install` e attende l'helper. Il server accetta `succeeded` solo con un hello di una nuova sessione MQTT che annuncia la versione richiesta (`failed`/`verify` altrimenti). Il pacchetto non ha script di manutenzione e non tocca `/etc/thinme/agent.env` né `/var/lib/thinme/`: UUID, credenziali MQTT, manager, gruppo, profilo, account, configurazione e revisione applicata restano. Lo stato dell'aggiornamento e l'esito seguono il ciclo di #75 (persistiti prima del riavvio, reinviati fino a `result.ack`, interrogabili).
  - **Limiti**: SHA-256 garantisce che il pacchetto sia quello servito dal manager, non chi l'ha costruito: niente firma, chiavi o PKI (LAN fidata, HTTPS opzionale). Nessun rollback automatico: se il nuovo agent non riparte (dispositivo offline, attività ferma su installazione) o APT lascia il pacchetto a metà, il recupero è manuale con il comando di Aggiungi dispositivo eseguito sul PC, che reinstalla l'agent offerto dal server con la stessa identità. Gli agent precedenti a 0.13.0 non hanno la capability: il primo aggiornamento si fa una volta con lo stesso comando. Si aggiorna prima il server, poi gli agent.

**Riconnessione**:

- **Hello dell'agent**: versione/capability, `bootId`, `sessionId`, `appliedRevision`, hash inventario, risultati pendenti.
- **Risposta del manager**: aggiorna la presenza, confronta `desiredRevision`, invia solo la config valida corrente se serve, richiede l'inventario se assente/cambiato o su richiesta.
- **Restart di server/broker**: stato recuperato dal DB, dispatch e presenza ricalcolati, riconciliazione via hello/sync con retry bounded, senza storm.
- **Niente scansioni o polling periodici della flotta**: keepalive e timeout sono parametri tecnici misurati.
- **Agent offline**: continua RDP, ultima config, cleanup e scadenza del debug.

### 12.7 — Real-time console e log

- **SSE**: un flusso autorizzato per sessione browser, più uno per il live log se serve al backpressure. REST resta autorevole.
- **Eventi**: `device.changed`, `activity.changed`, `enrollment.changed`, `config.changed`, `support.changed`, `log.batch`. Solo ID e dati minimi redatti, per l'invalidazione selettiva (TanStack Query).
- **Riconnessione SSE**: snapshot e storico con cursor. `Last-Event-ID` solo con buffer valido, altrimenti refetch dichiarato. Niente event store, replay infinito, reload o polling; selezione e filtri preservati.
- **Revoca**: la revoca di sessione o ruolo chiude stream e viewer (10). Implementato per lo stream (TM-06): la sessione è ricontrollata a ogni keepalive e lo stream chiuso se non è più valida; la console ricontrolla allora la sessione e torna al login.
- **Keepalive del flusso** (TM-05): evento `keepalive` ogni 10 s, solo di trasporto e non legato alla presenza dei device. Se per 25 s non arriva nulla, la console riapre il flusso e ricarica i dati, perché un proxy o una rete caduta possono lasciare aperta una connessione morta (verificato con il proxy di sviluppo Vite). Un reverse proxy non deve bufferizzare `/api/events`.
- **Storage**: log in PostgreSQL a batch con retention/quote e indici misurati.
- **Ingest indisponibile**: buffer bounded sull'agent, limiti di rate, DEBUG a priorità bassa, gap/drop segnalati. Comandi e RDP non si bloccano.
- **Debug**: `debug.set`/`debug.stop` immediati; ACK con livello effettivo e scadenza locale; nessun riavvio implicito di RDP.
- **Filtri e file**: filtri di visualizzazione distinti dal livello di generazione. File grandi/bundle mai su MQTT o SSE.

### 12.8 — Sicurezza, timestamp e gate

- **Tempo**: UTC in DB e protocollo; UI nella timezone aziendale. Timestamp server per ricezione e scadenze; clock del device distinto, skew controllato prima delle azioni pericolose.
- **Database**: indici, unique e FK essenziali, transazioni Prisma, migrazioni esplicite, seed solo dev/test. Nessuna cancellazione del DB al restart.
- **Sicurezza**: auth console e token device distinti, ACL sui topic, nessun broker anonimo, segreti redatti, pacchetti firmati, riferimenti asset validi. Nessuna PKI o sistema enterprise.
- **Gate**: schema Prisma, OpenAPI, schema MQTT e fixture nel repository, senza duplicati. Il vertical slice con device simulati copre:
  - gerarchia, override, blocco ereditarietà, move, `false`/`0`/vuoto, conflitti, adozione mock;
  - ACK duplicato, risultato tardivo, scadenza/offline, reconnect/restart, ambiguità del reboot;
  - DEBUG live, retention, disco pieno;
  - reconnect SSE, RBAC, HTTP IP:porta;
  - payload malformati, versione incompatibile, ACL cross-device.
- **PoC reali**: RDP/Wayland/USB/adozione solo su VM disposable e hardware dedicato (04/06/07). Documentare capacità effettive e limiti.
- **Punti aperti**: nomi finali, generazione dei client, unicità dei nomi tra fratelli. Parametri di sessione MQTT: §12.6 (#75).

## 13 — PoC, roadmap e piano di implementazione

Il piano porta dalle sezioni 01–12 all'implementazione tramite agent. Principi:

- pacchetti di lavoro circoscritti, con dipendenze esplicite e collaudi riproducibili;
- nessuna piattaforma completa prima di aver verificato le integrazioni critiche;
- niente stime arbitrarie, processi enterprise o issue per singolo campo.

**TM-01…TM-18** sono identificativi logici di un piano proposto (03/12/2026), non issue esistenti. Ogni attività richiama le sezioni pertinenti di questa specifica.

### 13.0 — Laboratorio VMware prima del repository

**Decisione** (utente, 03/12/2026): prima di repository, server e implementazione completa si svolge un laboratorio pratico su VM VMware, guidato dall'agent AI. Questa sequenza sostituisce l'avvio parallelo di repository e PoC:

- TM-02/03/04 si anticipano il più possibile in laboratorio, riusando le evidenze senza ripeterle;
- TM-01 parte dopo il report iniziale e la revisione delle decisioni;
- TM-05 integra il protocollo nello stack definitivo.

**Regole del laboratorio** (baseline, valide anche per le prove residue):

- **Ambiente**: VM dedicata Ubuntu Desktop 26.04 LTS, GNOME standard, rete controllata; preinstallati solo SSH e `open-vm-tools`. Credenziali via canale protetto, evidenze fuori dalla VM.
- **Strumenti**: `govc` con ruolo limitato alla sola VM (stato, console, screenshot, tastiera, power, snapshot). Console necessaria per prove grafiche e recovery, perché SSH non prova la grafica. Nessun RMM o desktop remoto aggiuntivo come prerequisito.
- **Scope**: identità della VM verificata prima di ogni operazione. Nessuna operazione su host ESXi, altre VM, datastore/reti condivisi, vCenter o account RDS di produzione. Reboot, snapshot e test distruttivi solo sulla VM di laboratorio; il resto richiede approvazione separata.
- **Snapshot**: temporanei, al massimo 72 ore, mai come backup; baseline durature con template. Evidenze esportate prima del revert.
- **Metodo**:
  - Fase A: comandi nativi via SSH, una configurazione alla volta, distinguendo root/utente operativo, file/readback, reale/dichiarato; con screenshot, reboot, persistenza, idempotenza, test negativo e ripristino.
  - Fase B (opzionale): CLI Go `probe`/`apply`/`verify` con JSON, senza exec arbitrario. Persistenza e reboot si provano anche senza SSH o manager; la rimozione dell'account di bootstrap è un test separato, con console di recupero. Non è il prodotto.
  - Fase C (facoltativa): Mosquitto e harness di laboratorio per ACK, restart, scadenze e duplicati; nessun contratto finale, fixture riusabili in TM-05.
- **Vincoli**: adozione distruttiva solo dopo snapshot e piano di recovery; password Windows solo con account RDS di laboratorio. La VM non certifica hotplug USB fisico, GPU, doppio monitor, WoL e periferiche: restano NOT RUN fino all'hardware dedicato.
- **Report**: per ogni prova versioni, comandi e diff senza segreti, atteso/osservato, esito PASS/FAIL/PARTIAL/NOT RUN, ripristino, limiti, procedura per l'agent Go; tentativi falliti inclusi. Matrice funzionalità → meccanismo nativo → supporto → evidenza. Il report completo non è anonimizzato e non entra nel repository (`AGENTS.md` §3); risultati e blocchi si rivedono con l'utente prima di repository e server.

**Decisioni dell'utente durante il laboratorio** (03/12/2026, valide per tutto il progetto):

- Solo pacchetti della distribuzione, opzioni ufficiali e meccanismi nativi. Niente sorgenti modificati, pacchetti ricompilati o componenti custom per aggirare limiti: un limite non configurabile si accetta e si documenta. Il sorgente si legge solo per verificare le opzioni.
- Nessun dialogo tecnico all'utente (es. certificato RDS): decide la configurazione del server, applicata dall'agent.
- Limiti RDP accettati e rilancio con `Restart=always`, `RestartSec=0`: vedi 04 (G-16, G-21, G-25, C5).

**Evidenza laboratorio 13.0 — stato al 03/12/2026**:

- **Ambiente**: Ubuntu 26.04.1 LTS, GNOME 50.1 su Wayland, Remmina 1.4.43 / FreeRDP 3.33.1 da APT, server RDS di laboratorio (versione Windows non verificata).
- **Fasi**: il report copre la Fase A; le Fasi B e C non risultano eseguite.
- **Matrice (27 prove)**:
  - 20 PASS;
  - 5 PARTIAL: B1, C1, C3.a, C3.c, C3.e;
  - 1 FAIL accettato: C3.d, G-25;
  - 1 NOT RUN: B1.e.
- **VM**: lasciata nella configurazione D1 "uscita vietata".

**Prove residue — stato al 04/12/2026** (DEV-27, sezioni E1–E8 del report):

- **Versioni**: gdm3 50.3 dopo gli aggiornamenti di sicurezza; GNOME Remote Desktop 50.2, UDisks2 2.10.91, polkitd 127, systemd 259, Chrome 158 stable.
- **Matrice (33 prove)**:
  - 27 PASS, alcune con limite;
  - 1 PARTIAL: E3.b, G-47;
  - 1 FAIL: E1.c (`disable-command-line`), sostituito da E1.d;
  - 1 PASS/FAIL: E6.a, FAIL con lo shield attivo (G-33);
  - 3 NOT RUN: hotplug USB fisico, GRD pre-login e viewer web, disconnessione vera da Windows.
- **VM**: lasciata con la baseline provata: uscita vietata, system-db con lock, terminale negato all'operativo, Chrome gestito, USB vietato, aggiornamenti di sicurezza in finestra. Strumenti di laboratorio rimossi (G-11).

Copertura, nell'ordine di priorità della sequenza prove:

| Voce | Stato | Da completare |
|---|---|---|
| Installazione e inventario | Fatto (A0, A1) | — |
| Account, autologin, recovery admin | Fatto (B1, E7) | Rientro dell'operativo dopo logout senza password (G-03); scelta del percorso admin con uscita vietata (§01) |
| Autostart RDP fullscreen dopo reboot | Fatto (C1, C2, C3.f) | — |
| Credenziali e uscita/ritorno | Fatto salvo voci (C3, C5, D1, E1, E8) | Disconnessione vera da Windows (G-41); riconnessione dopo caduta rete; credenziali salvate errate (G-23) e cambio password (G-42) solo con account RDS di laboratorio |
| Blocchi GNOME/Chrome (utente operativo) | Fatto (E1, E2) | polkit NetworkManager/CUPS |
| Dati, temporanei/retention, preferenze | Fatto (E3) | Limite di "Salvataggi vietati" (home scrivibile) |
| USB e redirezione RDP | Parziale (E4) | Redirezione in sessione; hotplug fisico NOT RUN in VM |
| Meeting locali e monitor | Non iniziato | Hardware dedicato |
| Assistenza stessa sessione/unattended | Qualificato con limiti (E6, Q1–Q10) | Shield e idle gestiti dall'agent (Q3, Q4); credenziale con autologin (Q5); indicatore e multimonitor NOT RUN |
| Update/hold, logging, offline | Fatto salvo voci (A1, C4, E5, E7) | Hold Remmina/FreeRDP specifico; avvio senza rete del kiosk |
| Password Windows | NOT RUN | Solo con account RDS di laboratorio (G-14) |

Residui di fine laboratorio:

- **Pulizia degli strumenti (G-11)**: sudoers NOPASSWD e chiave SSH dell'agent rimossi il 04/12/2026; l'account vCenter personale resta da sostituire con un ruolo limitato alla sola VM.
- **Snapshot**: temporanei, da consolidare o rimuovere entro 72 ore dalla creazione, oppure sostituire con un template.

### 13.1 — Regole di avvio

Valgono le regole di `AGENTS.md` (scope, workflow Git, divieti, verifica). In più:

- **Stack** (09): server, DB e broker più un solo backend di assistenza dopo il PoC. Cambi di framework solo per incompatibilità concreta e con decisione esplicita.
- **Prima del codice**: specifica in `docs/`, `docs/UI.md`, `protocol/` e `AGENTS.md` (già presente, recepisce 09.5).
  - Decisioni, baseline e gate restano distinti.
  - Le contraddizioni della descrizione originaria si risolvono con le decisioni aggiornate, senza fonti divergenti.
  - I blocchi critici si risolvono prima delle feature dipendenti.
- **Organizzazione**: non presupporre repository o ambiente già pronti. Un'attività per gruppo coerente di funzionalità; modifiche concorrenti a schema, contratti e componenti condivisi coordinate.
- **Dev**: come in 09.4. Immagine di produzione e DEB automatici; versioni fissate dopo test di compatibilità; mai demo o mock come implementazione.
- **Ogni task** riporta: obiettivo, scope e fuori scope, sezioni, prerequisiti, risultato atteso, criteri, test realmente eseguiti, limiti.
- **Ogni PoC** riporta: ambiente/versioni, procedura, matrice PASS/FAIL/NOT RUN, evidenze redatte, limiti.
  - Conclude con **una** scelta raccomandata, da approvare se cambia i requisiti.
  - Nessuna implementazione multipla in produzione per alternative non necessarie.

### 13.2 — Ambiente di collaudo e gate

**Ambiente** (da predisporre e verificare, non dichiarato disponibile):

- host Linux con Docker Compose;
- VM Ubuntu Desktop LTS disposable: 26.04, oppure 24.04 solo per incompatibilità concreta;
- rete di laboratorio;
- server RDS 2022/2025 con account di test, più 2012 R2/2016/2019 best effort;
- postazione fisica x86-64 con due monitor;
- chiavette FAT32/exFAT/NTFS, webcam/microfono, hardware WoL.

**Regole d'uso**:

- Credenziali mai nei ticket.
- Test distruttivi solo su VM o hardware di laboratorio ripristinabili. Mai reboot, shutdown, pulizia, update o accesso unattended su sistemi di produzione durante lo sviluppo.
- Il simulatore di agent vale per protocollo e UI, non per collaudare GNOME, RDP, USB o WoL.

**Gate**:

- **Gate A — PoC tecnici**: qualificati LTS, client RDP, backend di assistenza, account/lockdown/persistenza/USB e flusso MQTT.
  - Se un requisito obbligatorio fallisce: BLOCKED/NOT RUN e decisione esplicita tra adattare la soluzione, rinviare il requisito (con approvazione dell'utente) o fermare la feature.
  - Mai fallback legacy o desktop custom automatici.
  - Le fondamenta web non dipendenti proseguono.
- **Gate B — Vertical slice core**:
  - dev senza rebuild, login locale HTTP IP:porta, device simulato e reale dove disponibile;
  - enrollment/approvazione, root/gruppi/profili/override, config desired/received/applied, comando con ACK + risultato, SSE, log live;
  - verificati riconnessione, restart, duplicati/expiry, accessi e config senza profilo;
  - nessun secondo backend e nessuna operazione distruttiva in simulazione.
- **Gate C — MVP integrato**:
  - requisiti 01–12 in scope funzionanti su ambiente qualificato;
  - collaudati adozione reale, RDP, USB, desktop/meeting, assistenza, logging/debug, update e recovery;
  - nessuna feature presentata come funzionante se non supportata.
- **Gate D — Rilascio/pilota**:
  - installazione da zero, restore di server e agent, migrazioni, carico, compatibilità, documentazione;
  - verifica su dispositivi pilota autorizzati e approvazione esplicita prima della produzione;
  - date e numero di agent paralleli solo dopo i risultati.

### 13.3 — Fase 1: fondamenta e PoC

#### TM-01 — Repository, ambiente dev e regole comuni

- **Dipende da**: laboratorio 13.0 concluso e revisionato; repository e accessi da confermare.
- **Scope**:
  - struttura 09.4 e `AGENTS.md`; specifica consolidata con le decisioni aperte; `docs/UI.md` da 11;
  - stack approvato con TS strict, modulo Go, lockfile, Compose dev con PostgreSQL/Mosquitto, setup riproducibile, lint/typecheck/test, CI essenziale;
  - Vite HMR e NestJS watch verificati: TSX/CSS/backend senza rebuild, proxy, HTTP IP:porta;
  - configurazioni dev separate, seed demo solo dev/test; nessuna feature completa o dipendenza enterprise.
- **Accettazione**: avvio documentato da clone pulito; DB/broker persistenti; pagina shell e health; test di base riproducibili; produzione non alterata; `AGENTS.md` presente con 09.5 (già soddisfatto).

#### TM-02 — PoC client RDP, USB dinamiche e password Windows

- **Dipende da**: laboratorio Ubuntu/RDS e periferiche; dopo il laboratorio, solo prove residue (13.8).
- **Scope (04/06)**:
  - **Client e server**: Remmina prima candidata, FreeRDP SDL seconda, confronto solo se serve. RDS 2022 e 2025 obbligatori, legacy best effort.
  - **Connessione**: NLA/TLS con CA, autofirmato o ignore autorizzato, senza downgrade automatico. Fullscreen in autostart, uscita e ritorno sulla stessa sessione, multimonitor, clipboard testo, audio/microfono, stampanti dove previste, riconnessione, host alternativo se supportato.
  - **USB**: redirezione del filesystem prima e durante la sessione, rimozione/reinserimento, più chiavette, RO/RW, GPO; nessuna esposizione di home o root. Directory USB controllata solo se provata.
  - **Password**: cambio (Ctrl+Alt+End o nativo), password scaduta/must-change prima della NLA, RDWeb se disponibile. Ricorda password locale opzionale con autologin/keyring, mai in argv, log o server; verificare policy off e revoca. Nessuna garanzia di cambio password senza i prerequisiti RDS.
- **Accettazione**: report con versioni, test e limiti; scelta di **un** client e della sua modalità di configurazione e gestione; incompatibilità con requisiti obbligatori esplicite. L'implementazione RDP completa parte solo dopo la scelta.
- **Evidenza laboratorio 13.0**:
  - PASS: autostart fullscreen senza dialogo certificato con fiducia precaricata (C1.a, C2); nessun loop al reboot con `disable_tray_icon=true` (C3.f, G-22); `disablepasswordstoring` (C5); log via journald (C4); flag uscita (D1; G-28, G-29).
  - PARTIAL: C1, C3.a (G-18), C3.c, C3.e. FAIL accettato: C3.d (G-25).
  - Una raffica di connessioni ha fatto rifiutare l'IP della VM dal server RDS per circa 27–44 minuti (G-26): limitare i riavvii.
  - E8: uscita vietata con sessione RDS reale PASS; Alt+F4 e "Disconnetti" del menu utente fanno logoff (G-41); Ctrl+Alt+Canc apre "Cambia password" (G-42).
  - Restano: versione RDS 2022/2025, multimonitor, audio, clipboard, redirezione USB, caduta di rete, password Windows (G-14, G-23).

#### TM-03 — PoC assistenza remota sulla stessa sessione GNOME

- **Dipende da**: laboratorio Ubuntu/Wayland, preferibilmente con la sessione RDP fullscreen di TM-02.
- **Scope (07)**:
  - **Backend**: GNOME Remote Desktop (Desktop Sharing) + Guacamole integrato come primo candidato; VNC/noVNC solo con un backend Wayland qualificato. Remote login o sessioni virtuali non sono sostituti ammessi.
  - **Prove**: autologin e login manuale, sessione con RDP fullscreen, monitor, input, controllo o sola visualizzazione se previsti, consenso e unattended senza prompt, lock/logout/pre-login.
  - **Indicatore**: nativo o notifica se disponibile; bordo rosso non obbligatorio; nessuna estensione proprietaria solo per l'overlay.
  - **Viewer**: nel frontend, senza programmi o login esterni, su HTTP IP:porta e HTTPS opzionale. Sessione autorizzata con fine e revoca, credenziali del backend protette, porte non pubbliche, raggiungibilità LAN/VPN. Nessun tunnel o relay se non necessario; RDP sempre diretto.
- **Accettazione**: prova visibile sulla sessione console effettiva, con report; **un** backend scelto; configurazione minima riproducibile; limiti di lock, pre-login e HTTP documentati. Se il risultato non è ottenibile, decisione prima dello sviluppo.
- **Evidenza laboratorio 13.0** (E6, PARTIAL): GRD sulla sessione console con RDP fullscreen, view-only e input PASS; FAIL con lo shield attivo (G-33); credenziali solo da terminale (G-35); nessun consenso né indicatore (G-48). Pre-login (G-08) e viewer web NOT RUN.
- **Esito #34**: GRD Desktop Sharing RDP + guacd 1.6.0 qualificato con i limiti di §07.4 (Q1–Q10, §07 Evidenza laboratorio).

#### TM-04 — PoC adozione, GNOME, Chrome, persistenza e periferiche

- **Dipende da**: VM disposable con l'Ubuntu candidata e hardware di laboratorio per monitor e periferiche; in parallelo con TM-02/03.
- **Scope (01/02/05/06)**:
  - **Account e adozione**: account operativo e admin, autologin GDM e login con password, cambio iniziale grafico, accesso e recovery admin. Preflight dell'adozione e collisione dei nomi; nuovo admin verificato prima di rimuovere vecchi account e home; conferma esplicita, nessuna pulizia prima dell'approvazione, retry dopo guasto. Mai cancellare root, account di sistema o mount estranei; perimetro definito, nessun wipe forense promesso.
  - **Desktop e browser**: dconf con profilo e lock per utente, GNOME standard; polkit/NM/CUPS nativi; monitor/PipeWire; policy gestite di Chrome, PWA Teams/Meet, Zoom se serve; download, sessioni browser, autorizzazioni effettive, preferenze persistenti. Test kiosk e recovery admin; GNOME non va trattato come sandbox.
  - **Dati e periferiche**: cleanup via tmpfiles o helper limitato ai path autorizzati; reboot/power loss, retention su mtime, symlink/mount; keyring, agent e preferenze intatti; browser effimero. USB blocked/RO/RW via UDisks con HID, webcam e audio funzionanti; hotplug con TM-02. APT/Snap e WoL diretto dove possibile. Capacità definite sulla LTS scelta, nessuna distribuzione custom.
- **Accettazione**: matrice dei controlli (supportato/non supportato/limite/restart necessario) provata su VM e hardware; modalità definitive e problemi aperti definiti. Nessun editor per policy inesistenti.
- **Evidenza laboratorio 13.0**: B1 ed E7 PASS (account, autologin, admin offline con sudo, cambio password obbligatorio). Servono i marcatori `gnome-initial-setup` per ogni account gestito, anche per l'admin (G-01). E1 system-db con lock e terminale negato PASS; E2 Chrome PASS; E3 dati PASS salvo G-47; E4 USB su disco emulato PASS (G-38, G-39); E5 APT/Snap PASS con limiti. NOT RUN: polkit NetworkManager/CUPS, monitor, periferiche e hotplug reali.

#### TM-05 — PoC protocollo e vertical slice

- **Dipende da**: TM-01; in parallelo con le prove Ubuntu/RDP residue.
- **Scope (07/09/12)**:
  - **Stack e trasporto**: NestJS/MQTT.js, Mosquitto MQTT 5, agent Go/Paho candidato; WS/HTTP IP:porta senza certificato e HTTPS/WSS autofirmato autorizzato.
  - **Protocollo**: identità/ACL per device, hello/LWT, command/result QoS 1, scadenze e dedup, riconciliazione DB, restart/reconnect. Schema versionato comune TS/Go con fixture; nessun polling REST come trasporto principale.
  - **Slice**: login/setup locale (libreria auth da qualificare), agent simulato, root/gruppi/profilo/override minimi con revisione config, attività con ACK ed esito, lista dispositivi React/shadcn, SSE, log DEBUG live.
  - **Verifiche**: validazione schema/Prisma/OpenAPI, migrazioni, latenza misurata, watch verificato. Disconnect, duplicati e messaggi tardivi simulati; un flood di log non blocca i comandi.
- **Accettazione**: demo reale e riproducibile con DB e broker, senza mock del trasporto. Contratti, auth/ACL, routing Compose e recovery documentati. Codice valido riusato, spike rimossi, nessuna infrastruttura non motivata.
- **Stato** (04/12/2026): tre PR (DEV-26).
  - Slice 1: presenza, schema `status`, Dynamic Security, agent simulato, login e lista live.
  - Slice 2: comandi QoS 1 con scadenza e dedup.
  - Slice 3: config gerarchica e log DEBUG.
  - Prove di laboratorio residue: DEV-27.
  - Latenze slice 1 (stack dev su un solo host, console in browser):
    - stop o kill dell'agent → Offline in 125–160 ms;
    - avvio dell'agent → Online in 0,35–1 s (compresa la build dell'agent nel container);
    - restart del broker → `unknown` in 130–180 ms, di nuovo Online 1,5–4,4 s dopo il comando;
    - restart del server → la console se ne accorge entro 25 s (keepalive, 12.7) e ricarica la lista.
  - Restano aperti: OpenAPI e formato errori (12.4), 400 agent simulati, WS/HTTPS.

**Gate A**: consolidare gli esiti di TM-02…05; decidere LTS, client RDP, backend di assistenza e capacità native; aggiornare la specifica. TM-06/07/08 partono quando le rispettive fondamenta sono qualificate, senza attendere hardware non pertinente.

### 13.4 — Fase 2: core server e console

#### TM-06 — Setup, autenticazione, ruoli e AppShell

- **Dipende da**: TM-01, TM-05 (auth e slice).
- **Scope (09/10/11)**:
  - **Auth**: Better Auth + plugin Admin (decisione 05/12/2026); email/password, primo admin, azienda/URL, sessioni PostgreSQL, ruoli fissi (10), reset e revoca, ultimo admin protetto, migrazione dell'auth custom di TM-05. HTTP LAN supportato; nessun SMTP/SSO/PKI obbligatorio.
  - **UI**: Refine + blocchi shadcn del registry Refine; AppShell, sidebar/menu, login/setup, utenti e profilo, Impostazioni › Generali, Panoramica senza contatori inventati; componenti comuni DataTable/Form/Status/Error/Empty secondo `docs/UI.md`; nessuna UI alternativa.
  - **API**: OpenAPI, `ValidationPipe`, contratto unico per liste ed errori compatibile con Refine (12.4).
- **Stato**: implementato nell'issue GitHub #1 (evidenze nella PR).
- **Accettazione**: setup da zero e dopo restart; RBAC su API/UI e revoca; ruoli e stati; layout a 1280×720 e 1440×900; hot reload. La matrice dei ruoli va confermata prima del freeze.

#### TM-07 — Gruppi, profili, resolver ed editor riutilizzabile

- **Dipende da**: TM-05, TM-06; capability dei campi da TM-02/04 per i moduli specifici.
- **Scope (03/11/12)**:
  - schema Prisma e resolver unico (12.2): radice aziendale, gruppi annidati, assign/inherit/none, override di gruppo e device, origine per campo;
  - validazione delle combinazioni, preview d'impatto e revisioni, lista/albero, un solo editor di profili;
  - senza profilo valido l'adozione è bloccata; un device adottato mantiene l'ultima config valida;
  - resolver mai duplicato in frontend o agent.
- **Accettazione**: test di cascata, interruzione, nuova assegnazione, `false`/`0`/vuoto, reset singolo, conflitti, spostamento, gruppi/profili in uso, cicli, nessun wipe. UI con valore effettivo e origine, stati e permessi reali; nessun editor arbitrario GSettings/JSON.

- **Stato**: implementato nell'issue GitHub #3 (evidenze nella PR); dettagli in §03 e §12.2.

#### TM-08 — Attività, dispatch MQTT, sincronizzazione e SSE

- **Dipende da**: TM-05, TM-06, TM-07 (integrazione config).
- **Scope (07/12)**:
  - persistenza Activity/Target, tipi di comando, scadenza, snapshot dei destinatari;
  - ACK applicativo, esiti, dedup e late result, desired/received/applied, reconnect e retry controllato;
  - ACL MQTT e provisioning delle identità, schema/API comuni, SSE;
  - lifecycle, presenza, config, RDP e assistenza separati; nessun workflow engine o broker di job.
- **Accettazione**: con simulatori riproducibili, comandi bulk e singoli; restart di DB, broker e server; riconciliazione offline solo con la revisione valida corrente; replay e scadenza. Nessun successo basato su PUBACK. UI Attività con esiti per device, correlation ed errori.

**Gate B**: flusso core integrato e testato prima dell'adozione completa e delle feature estese.

### 13.5 — Fase 3: gestione reale degli endpoint

#### TM-09 — Agent di sistema, bootstrap e adozione reale

- **Dipende da**: TM-04, TM-05, TM-06/07/08.
- **Scope (01/02/07)**:
  - **Installazione**: DEB firmato e verificato con il meccanismo qualificato; comando di bootstrap unico; enrollment pending, approvazione o rifiuto, profilo valido.
  - **Agent**: identità individuale revocabile, servizio systemd indipendente dalla GUI, MQTT, stato persistente, applicazione della config con readback, IPC con il session helper, recovery admin.
  - **Adozione distruttiva**: solo se esplicitamente autorizzata. Rimuove gli account precedenti secondo il perimetro del PoC e lascia account finali puliti e verificati; reboot ed esito.
- **Accettazione**: su VM pulita il rifiuto non modifica dati e nessun segreto arriva prima dell'approvazione. Adozione e collisioni gestite; crash/retry senza ripetere la pulizia; manager offline e ritorno; reboot con account finali funzionanti. Nessun test in produzione.

#### TM-10 — Sessione locale e connessioni RDP

- **Dipende da**: TM-02, TM-07, TM-09.
- **Scope (01/04)**:
  - modalità di login, account e policy RDP dal profilo;
  - autostart fullscreen, uscita verso GNOME se consentita, sessione persistente, reconnect, monitor/clipboard;
  - gestione di password e certificati, expired/must-change secondo il PoC;
  - un client qualificato, wrapper minimo solo se necessario, errori diagnostici con contatto dell'assistenza, nessun launcher custom.
- **Accettazione**: RDS 2022/2025, due monitor, connessione diretta e indipendente dal manager, policy password e recovery admin, sessione kiosk/ibrida, errori e riconnessione verificati. L'integrazione USB è in TM-12.

#### TM-11 — Desktop GNOME, applicazioni e Chrome

- **Dipende da**: TM-04, TM-07, TM-09/10 (integrazione con la sessione).
- **Scope (05)**:
  - dconf/GSettings e polkit supportati, preferenze locali, rete/monitor/audio/layout, GNOME standard;
  - catalogo applicazioni con install/remove via APT/Snap;
  - policy JSON di Chrome, PWA e meeting, allowlist/download/stampa/autofill/SSO secondo i campi qualificati;
  - editor e catalogo condivisi, con installata/visibile/autorizzata distinte;
  - nessuna promessa di sandbox o di policy inesistenti.
- **Accettazione**: applicazione e readback nativi, override/revoca, utente e admin; navigazione, PWA, camera/microfono, condivisione schermo; policy visibili in `chrome://policy`; aggiornamento live o restart dichiarato; nessuna interruzione RDP non autorizzata.

#### TM-12 — Persistenza dati, sessioni browser e USB

- **Dipende da**: TM-02, TM-04, TM-07, TM-09/10/11.
- **Scope (06)**:
  - **Dati**: quattro modalità secondo la scelta finale, retention/cleanup e avvisi, sessione browser separata; identità, agent, preferenze e keyring RDP preservati.
  - **USB**: blocked/RO/RW via UDisks, polkit e mount policy; hotplug con RDPDR o percorso controllato qualificato. Nessun mount estraneo esposto; HID, audio e webcam funzionanti; rimozione sicura.
  - **UI**: stati effettivi. Nessun cleanup fuori scope e nessuna riadozione.
- **Accettazione**: reboot/power loss, retention su mtime, symlink/bind/mount, dati persistenti, crash del browser e PWA, cambio di policy con mount attivo, hotplug RDS senza reconnect, RO/RW/blocked, tastiera/webcam/audio funzionanti. Il limite "nessun salvataggio" resta distinto dall'immutabilità.

### 13.6 — Fase 4: operatività e manutenzione

#### TM-13 — Inventario, GUI locale, diagnostica e log live

- **Dipende da**: TM-08/09; integra man mano le fonti di TM-10/11/12.
- **Scope (07/11/12)**:
  - **Inventario**: HW/SW/rete/monitor e capability, refresh su richiesta o evento.
  - **GUI locale**: AppIndicator/GTK minimo con impostazioni protette dall'admin locale; diagnostica offline; support bundle limitato.
  - **Log**: strutturati in PostgreSQL, con filtri e live. Debug per device a caldo con ACK/expiry e ripristino anche offline; quote e retention; buffer, rate e drop visibili. Per i processi esterni solo i livelli supportati.
- **Accettazione**: inventario reale con dati non disponibili espliciti; DEBUG immediato senza restart dell'agent; log live e storico; stop/scadenza; reconnect e saturazione controllata; nessun segreto e nessun blocco RDP. UI di dettaglio e log comune, senza SIEM né polling continuo.
- **Evidenza laboratorio 13.0** (C4 PASS, G-27): per Remmina/FreeRDP è affidabile solo journald, ma le righe arrivano in ritardo e si perdono all'arresto; non basta per la diagnostica in tempo reale.

#### TM-14 — Assistenza remota integrata

- **Dipende da**: TM-03, TM-06, TM-08/09/10/13.
- **Scope (07/11)**:
  - **un** backend scelto con il suo viewer in console;
  - policy consenso/unattended dal profilo, sessione autorizzata, stessa sessione fisica con controllo;
  - indicatore nativo o notifica se supportato;
  - fine, revoca e audit; richiesta di assistenza essenziale;
  - HTTP locale e HTTPS opzionale, senza login o app esterne; niente chat, registrazione o overlay non necessari.
- **Accettazione**: Wayland reale con RDP fullscreen e unattended; consenso negato; perdita di rete e chiusura; autorizzazioni per ruolo e device; viewer e audit; limiti di lock/pre-login documentati. Nessun traffico RDS operativo sul manager.

#### TM-15 — Operazioni remote, WoL e aggiornamenti

- **Dipende da**: TM-08/09/13 e meccanismi verificati in TM-04; integra TM-10/11/14.
- **Scope (07/08)**:
  - **Azioni** singole e bulk (sync, inventario, diagnostica, restart, reboot, shutdown, WoL diretto) con conferme, scope ed esiti. Niente relay WoL, shell arbitraria o file manager remoto.
  - **Aggiornamenti** APT/Snap/Chrome/agent con policy automatica, manuale o sospesa; finestre e hold se supportati; check/update; reboot richiesto segnalato, mai inatteso.
  - **Rilascio**: gruppo pilota ordinario, nessun motore di update ring.
- **Accettazione**: expiry/dedup e boot ID; WoL su hardware e segmento reali, con "pacchetto inviato" distinto da online; modalità di update effettive; errori di lock, spazio e repository; upgrade e recovery di RDP, Chrome e agent; nessuna promessa di rollback APT universale. Test solo in laboratorio.
- **Evidenza laboratorio 13.0**: A1 PASS; `unattended-upgrades` attivo di default, da gestire dall'agent (G-09).

#### TM-16 — Completamento console, impostazioni e audit

- **Dipende da**: TM-06/07/08; integra TM-09…15 effettivamente disponibili.
- **Scope (11)**:
  - panoramica operativa sui problemi reali, dettaglio device, applicazioni, aggiornamenti, attività, log, impostazioni generali, utenti, stato server, audit;
  - riuso dei componenti già realizzati senza riscrivere schermate; integrazioni mancanti e coerenza UX;
  - filtri, paginazione e scope bulk; stati stale/error/empty; selezione e live preservati;
  - niente grafici decorativi o azioni fittizie.
- **Accettazione**: screenshot reali e verifica visiva della UI comune; Playwright su flussi principali e permessi; nessuna duplicazione di menu, editor o log; nessun placeholder demo presentato come produzione.

**Gate C**: requisiti MVP verificati end-to-end, con esiti espliciti e limiti approvati.

### 13.7 — Fase 5: rilascio, ripristino, collaudo integrato

#### TM-17 — Packaging e distribuzione riproducibile

- **Dipende da**: TM-01, TM-05, TM-09; si completa dopo TM-14/15.
- **Scope (02/08/09)**:
  - **Artefatti**: immagini prebuild versionate di server e backend di assistenza qualificato, DEB dell'agent, `compose`/`.env.example`.
  - **Installazione**: setup idempotente, porta unica HTTP/WS IP:porta preferita, HTTPS opzionale, volumi persistenti per chiavi, asset, DB e broker.
  - **Documentazione**: installazione, aggiornamento, backup/restore e recovery dell'agent.
  - **Aggiornamenti**: migrazioni controllate, compatibilità del protocollo durante il rollout, nessun upgrade automatico indiscriminato.
- **Accettazione**: installazione su host pulito con immagini pronte, senza build locale, DNS o certificati obbligatori; restart; backup/restore su nuovo host con identità e configurazioni preservate, senza riadozione distruttiva; upgrade di test e limiti del downgrade. Nessun deploy reale senza approvazione.

#### TM-18 — Collaudo integrato, carico, pilota e release candidate

- **Dipende da**: TM-01…17 e Gate C.
- **Scope**:
  - **Verifica**: matrice requisiti 01–12 → test ed evidenze; VM e hardware reale per adozione, RDP, USB, Wayland, meeting, WoL e recovery. E2E su UI/API, ruoli, override, attività e log; errori, offline, reboot, upgrade, restart di broker e server, log flood, retention e spazio disco.
  - **Carico**: circa 400 agent simulati come scenario di dimensionamento, non requisito garantito. Misure di CPU, RAM, disco, latenza e sessioni viewer; servizi aggiuntivi solo se i risultati lo richiedono; capacità e limiti documentati.
  - **Report di release**: PASS/FAIL/NOT RUN, versioni, riproducibilità, regressioni, problemi aperti, manuale minimo di installazione, operatore e recovery.
  - **Pilota**: poche postazioni rappresentative, selezione e finestra da concordare, verifica prima di estendere. Nessuna produzione, azione distruttiva o rollout senza autorizzazione esplicita.
- **Accettazione**: nessun requisito obbligatorio dichiarato superato senza prova; blocker risolti o eccezioni approvate esplicitamente; backup/restore e pacchetti verificati; release candidate pronta per l'approvazione. Nessuna garanzia di compatibilità universale.

### 13.8 — Coordinamento e Definition of Done

- **Avvio**: il laboratorio 13.0 precede TM-01, repository e server. Dopo la revisione si completano solo le prove mancanti di TM-02/03/04 (hardware, RDS). TM-05 segue TM-01; il parallelismo con TM-01 vale solo per le prove residue. Le decisioni tecniche si documentano prima delle feature dipendenti.
- **Sequenza**:
  - core TM-06 → TM-07 → TM-08, con sottoattività parallele e contratti/schema coordinati;
  - TM-09 dopo il core e il PoC di adozione; TM-10/11/12 secondo le dipendenze; TM-13/14/15 integrano;
  - TM-16 completa i pattern UI senza rifacimenti;
  - TM-17 avvia il packaging in parallelo e chiude dopo l'integrazione;
  - TM-18 per ultimo.
- **Pianificazione**: nessuna data, stima o assegnatario senza capacità e ambiente reali. Le issue si creano dopo l'approvazione della roadmap, collegando dipendenze e sezioni di specifica; nessuna issue duplicata o per singolo campo.
- **Definition of Done comune** (in aggiunta a `AGENTS.md` §7):
  - requisito e scope verificati;
  - lint, typecheck e test pertinenti eseguiti, con output;
  - UI verificata in dev dove rilevante;
  - migrazioni e compatibilità gestite;
  - log ed errori reali;
  - documentazione aggiornata;
  - nessuna feature o fallback non previsti;
  - rischi e test mancanti dichiarati;
  - modifica revisionabile e riproducibile.

  PoC e implementazione non equivalgono al collaudo in produzione.
- **Fuori MVP** (salvo richiesta esplicita): distro/ISO/PXE custom, directory/SSO enterprise, multitenancy/HA, snapshot del sistema operativo, RMM generico, shell o file manager remoti, relay WoL, motore workflow/update ring, catalogo applicazioni universale, metriche avanzate, redesign del desktop GNOME.

### Punti aperti

- **Ambiente**: disponibilità di repository, server RDS 2022/2025, account RDS di laboratorio, hardware fisico e accessi da verificare.
- **Gate A aperto**: LTS definitiva, client RDP, backend di assistenza e capacità native.
- **Da confermare**: matrice dei ruoli (10) e default.
