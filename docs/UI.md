# ThinMe — UI/UX

Regole UI/UX della console web: dettaglio della sezione 11 della specifica (UI/UX, navigazione, schermate) e di 09.3 (frontend), con rimandi a 02, 03, 06, 07, 08, 10, 12 e alla roadmap 13. `AGENTS.md` §6 resta vincolante ed è richiamato, non sostituito. Fonte unica delle regole UI: un pattern comune si cambia qui una volta, senza copie discordanti.

Legenda: **Decisione** = regola vigente. Le sezioni 1–4, 6–7 e i target di §5 costituiscono la direzione UI premium concordata il 06/12/2026, da implementare per #80–#83. Le voci «Stato (slice ...)» in §5 descrivono implementazioni storiche, non un vincolo estetico né prova che siano ancora identiche. Le regole nuove prevalgono su quelle proposte in precedenza. Non cambiano i requisiti funzionali, i ruoli e i contratti di SPEC.md.

Ruoli fissi (10, confermati in TM-06): **A** Amministratore, **T** Tecnico, **L** Sola lettura. La UI adatta menu e azioni al ruolo; l'autorizzazione è sempre verificata dal server, mai solo dalla visibilità dei menu.

## 1 — Principi e vincoli

### 1.1 Stack (Decisione)

- React + TypeScript strict + Vite; shadcn/ui + Tailwind + Lucide, **unico design system**; React Router (un solo router), TanStack Query per i dati server, TanStack Table per le tabelle complesse, React Hook Form dove utile.
- **Refine** (decisione 05/12/2026, TM-06): `@refinedev/core` con `authProvider` (client Better Auth), `dataProvider` `simple-rest`, `routerProvider` React Router, `accessControlProvider`, `i18nProvider` italiano; TanStack Query, React Hook Form e TanStack Table solo tramite Refine (`@refinedev/react-hook-form`, `@refinedev/react-table`). Layout, login, tabelle, viste e notifiche partono dai blocchi shadcn del registry Refine (`npx shadcn add https://ui.refine.dev/r/<blocco>.json`), adattati in `web/src/components/refine-ui/` (italiano, solo tema chiaro). Versioni esatte nel lockfile.
- Vietati: secondo design system o libreria UI concorrente o proprietaria, Redux o altro store globale non necessario, Next.js/SSR, librerie enterprise a pagamento senza richiesta, componenti ipergenerici, editor di layout, dashboard configurabili, temi multipli.
- Una sola variante di primitive (quella scelta al bootstrap shadcn). Versioni puntuali fissate in TM-01 dopo verifica di compatibilità, con lockfile.
- **Fissato in TM-01** (`web/package.json`, `web/components.json`): Tailwind 4 CSS-first (`@theme`), shadcn/ui con primitive **Radix** e preset **Nova** (`style: radix-nova`, `baseColor: neutral`, icone Lucide), font Geist Variable da `@fontsource-variable/geist` incluso nel bundle. Componenti aggiunti con `npx shadcn add <componente>` e poi `npm run format`.
- Il browser non si collega a MQTT: REST per azioni e query, SSE per il live (09.2, 12.4).

### 1.2 Riferimenti visivi — qualità premium

Prendere riferimento soprattutto dalle composizioni complete premium, non da demo di primitive. Prima di progettare una schermata, guardare il blocco pertinente e adattare la gerarchia, la densità, le superfici, gli stati e le interazioni al caso d'uso reale. Non importare template completi.

| Riferimento | Applicazione |
|---|---|
| [Shadcn Studio Dashboard Shell Pro](https://shadcnstudio.com/blocks/dashboard-and-application/dashboard-shell) (catalogo: Shell 5/08/4, anche 10/12) e [Application Shell Pro](https://shadcnstudio.com/blocks/dashboard-and-application/application-shell) (5/4) | Shell, navigazione, pannelli e metriche. |
| [Shadcnblocks Admin Kit](https://www.shadcnblocks.com/admin-dashboard) | Composizione liste, toolbar, dettagli amministrativi. |
| [Shadcn Studio Datatable](https://shadcnstudio.com/blocks/datatable/datatable-component) e [ReUI Data Grid](https://reui.io/components/data-grid) | Tabelle e filtri avanzati; conservare Refine/TanStack Table già presenti. |
| [Shadcn Studio Account Settings Pro](https://shadcnstudio.com/blocks/dashboard-and-application/account-settings) (12/13/08) | Form, categorie, impostazioni, editor profili. |
| [Shadcn Studio catalogo](https://shadcnstudio.com/blocks) (Dashboard Dialog, Empty State, Widgets, Login) e [ReUI](https://reui.io/) (Frame, Tree, Filters, Timeline) | Dialog, pannelli composti, albero, stati vuoti e attività. |
| [Shadcn Studio Animated Tabs](https://shadcnstudio.com/docs/components/tabs) | Microinterazioni, indicatore selezione e feedback. |

I cataloghi cambiano; gli ID sono riferimenti da verificare nelle preview pubbliche, non dipendenze vincolanti. Blocchi premium come ispirazione; codice solo con licenza che consenta il repo pubblico, verificata per l'elemento e l'accesso effettivo. [Shadcn Studio license](https://shadcnstudio.com/license) contempla prodotti open source con Pro; [Shadcnblocks license](https://www.shadcnblocks.com/license) limita la pubblicazione di componenti/derivati. Nessun acquisto o accesso premium presupposto. Preferire primitive shadcn e componenti/esempi open source compatibili Radix/Tailwind 4; implementare markup originale se non autorizzato al riuso.

### 1.3 Principi (Decisione, `AGENTS.md` §6)

- Console di amministrazione IT compatta, densa ma leggibile, coerente; non un gestionale generico, una dashboard marketing o schermate disegnate indipendentemente. Interfaccia in italiano.
- Le funzionalità 01–10 prevalgono sugli esempi grafici: nessuna funzione implicita da mockup, nessuna UI alternativa inventata, nessuna opzione non implementata mostrata come funzionante.
- La prima slice UI (TM-06, **Aperto** §8) fissa e documenta qui AppShell, sidebar, PageHeader, token, tipografia, spaziature, form, tabelle, dialog, stati, feedback e responsive. Le schermate successive riusano questi pattern, previo confronto con le pagine esistenti e la specifica; un pattern comune cambiato va verificato su tutte le schermate interessate.
- Componenti condivisi solo con riuso effettivo, non ipotetico.
- Installazione LAN: nessuna dipendenza runtime da CDN; font e asset nel bundle.
- Vite HMR senza rebuild manuali; fixture demo solo in dev/test e riconoscibili; nessun mockup separato né Figma obbligatorio.

### 1.4 Viewport e responsive

- Desktop-first, layout fluido: liste e dettagli sfruttano lo spazio disponibile. Solo form semplici/letture beneficiano di larghezza contenuta. Sotto larghezza utile, pannello gruppi in Sheet/collapsible e tabelle con scroll interno, mai overflow orizzontale globale.
- 1280×720, 1440×900 e 1920×1080 come riferimenti di progetto, non matrice obbligatoria di test. Verifica UI proporzionata secondo AGENTS.md; viewer ed editing completo da smartphone non sono requisito.

## 2 — Design tokens

**Decisione** (`AGENTS.md` §6): palette neutra con un solo accento, bordi sottili, contrasto adeguato, gerarchia chiara; niente gradienti, ombre pesanti, glassmorphism, animazioni decorative, titoli giganteschi. **Proposta** (11.1): valori come target visivi, non pixel da imporre ovunque. Dove la fonte non fissa un valore: *da fissare in TM-06*, baseline proposta il default shadcn con base color `neutral`.

### 2.1 Colori

| Token | Uso | Valore |
|---|---|---|
| `workspace`, `background`, `foreground` | area di lavoro, superfici, testo | **#80**: `workspace` grigio neutro (#F4F5F7) sotto pagine e pannelli; `background`/`card`/`popover` bianchi; testo scuro |
| `muted`, `muted-foreground` | superfici secondarie, metadata | default shadcn `neutral` |
| `border`, `input` | bordi sottili, campi | default shadcn `neutral` |
| `ring` | focus visibile | default shadcn `neutral` |
| `primary`, `primary-foreground` | accento unico: azione primaria, voce di menu selezionata, ordinamento attivo | **TM-06**: indaco `oklch(0.511 0.262 276.966)` (indigo-600) su testo `oklch(0.985 0 0)`, contrasto ≥ 4.5:1 |
| `destructive` | errore, azioni distruttive | default shadcn |
| `success`, `warning` | stati semantici (token aggiunti, assenti nel default shadcn) | **TM-06**: `success` `oklch(0.527 0.154 150.069)` (green-700), `warning` `oklch(0.555 0.163 48.998)` (amber-700), leggibili anche come testo su bianco |

- Palette semantica successo/avviso/errore/neutro; il colore non è mai l'unico veicolo, c'è sempre un'etichetta testuale.
- L'accento ThinMe è `primary`; il token shadcn `accent` resta superficie neutra di hover. `card`, `popover`, `secondary`, `accent`, `sidebar-*` sulla stessa palette neutra; `sidebar-primary` = `primary`. Token dei grafici rimossi finché non esistono grafici.

### 2.2 Tipografia (Proposta, 11.1)

| Ruolo | Dimensione | Tailwind (scala default) |
|---|---|---|
| Testo e controlli | 14 px | `text-sm` |
| Metadata | 12–13 px | `text-xs` (12 px); 13 px solo se fissato in TM-06 |
| Titolo di sezione | 16 px | `text-base` |
| Titolo di pagina | 24 px | `text-2xl` |

Geist Variable incluso nel bundle (`--font-sans`, preset Nova), mai da CDN: **confermato in TM-06**. Metadata a 12 px (`text-xs`). Monospace solo per log e codici.

### 2.3 Spaziature, dimensioni, raggi

- Scala 4/8/12/16/24 px; margine main 16–24 px, gap 12–16 px fra pannelli, titolo pagina 24 px, sezione 16 px, testo 14 px, metadata 12 px. Riga tabella ~40–44 px, maggiore solo per celle su due righe. Font Geist già incluso.
- Sidebar aperta ~224–240 px, collassata a icone; pannello gruppi indipendente 240–280 px. Header 48–56 px. Un solo radius di base, 0.625rem, varianti semantiche esistenti.
- Target palette chiara: workspace #F4F5F7, superfici #FFFFFF, bordi #E2E5E9, testo #18181B, indaco esistente (circa #4F46E5); tradurre in token CSS, non hardcode nelle pagine. Colori semantici success/warning/error/neutral con contrasto adeguato. Selezione sidebar/albero con tint indaco e testo accent, non pulsante pieno. Riservare il pieno all'azione primaria.
- Pannelli leggibili per raggruppare informazioni, non card per ogni dato; un livello di bordo, ombre leggere solo per overlay o separazione reale. Nessun gradiente decorativo, glow, glassmorphism o colori arbitrari. Non imporre una larghezza massima globale al main.

### 2.4 Tema

Solo tema chiaro (TM-06: blocco `.dark`, theme provider e toggle del registry rimossi). Dark mode non requisito MVP: ammessa in futuro solo con gli stessi token ridefiniti in `.dark`, senza duplicare stili o test (11.1; 09.3 esclude temi multipli).

### 2.5 CSS variables (Proposta)

Token in un unico file CSS di ingresso, `web/src/index.css`, generato in TM-01 da `shadcn init` (Radix, Nova, `neutral`) e adattato in TM-06 (valori in §2.1–2.3): variabili in `:root`, esposte a Tailwind con `@theme inline`. I componenti usano solo utility semantiche (`bg-background`, `text-muted-foreground`, `border-border`, `bg-primary`, `text-destructive`), mai esadecimali o colori della palette Tailwind (es. `blue-600`).

```css
@import "tailwindcss";

:root {
  /* default shadcn `neutral`; accento, success/warning e radius fissati in TM-06 (§2.1–2.3) */
  --background: …; --foreground: …;
  --muted: …; --muted-foreground: …;
  --border: …; --input: …; --ring: …;
  --primary: …; --primary-foreground: …;   /* accento unico */
  --destructive: …;
  --success: …; --warning: …;              /* aggiunte ThinMe */
  --radius: …;
  /* + card, popover, secondary, accent, sidebar-* generati da shadcn */
}

@theme inline {
  --color-background: var(--background);
  --color-primary: var(--primary);
  --color-success: var(--success);
  /* … una voce --color-<token> per ogni token di :root */
}
```

## 3 — Layout applicativo

### 3.1 AppShell — target #80

- Evolvere Layout, Sidebar, Header e ListView del registry Refine già adattati. Sidebar richiudibile, brand ThinMe in alto, gruppi Operatività (Panoramica, Dispositivi, Attività), Configurazione (Profili), Amministrazione (Impostazioni), account in fondo. Solo route realmente disponibili e autorizzate.
- Header desktop e mobile con breadcrumb contestuale e toggle se utile; niente seconda navigazione, ricerca globale o notifiche complesse non implementate. Titolo e azioni nel PageHeader senza duplicazione. Sfondo workspace distinto da pannelli, contenitore main w-full/min-w-0, senza max-w-7xl globale. Form semplici con limite locale.
- Dispositivi a un click; back, deep link, filtri, gruppo e pagina conservati. Viewer su pagina dedicata.
- **Implementato (#80)**: `Layout` (main fluido su `bg-workspace`, padding 16/24 px), `Header` 56 px con toggle sidebar e breadcrumb di Refine (`useBreadcrumb`, etichette `actions.*` in `providers.ts`), `Sidebar` sulle primitive shadcn: sezioni = risorse Refine con `meta.group` (Operatività, Configurazione, Amministrazione) e voci con `meta.parent`, selezione con tint indaco, nome azienda sotto il brand, menu utente in fondo, collassata a icone con tooltip.

### 3.2 Voci della sidebar (Proposta, 11.3)

| Voce | Spec | Introdotta da (roadmap 13) |
|---|---|---|
| Panoramica | 11.4 | TM-16 |
| Dispositivi (albero + lista, tab In attesa di adozione, dettaglio) | 11.5–11.6 | TM-05 lista; TM-07 albero/gruppi; TM-09 adozione reale; TM-16 dettaglio completo |
| Profili | 11.7–11.8 | TM-07; sezioni da TM-10/11/12/14/15 |
| Applicazioni | 11.9 | TM-11 |
| Aggiornamenti | 11.10 | TM-15, TM-16 |
| Attività | 11.11 | TM-08 |
| Log | 11.12 | TM-13 (log live minimo già in TM-05) |
| Impostazioni › Generali | 11.13 | TM-06 (azienda/URL nel setup), TM-16 |
| Impostazioni › Utenti | 11.13 | TM-06 |
| Impostazioni › Stato del server | 11.13 | TM-16 |
| Impostazioni › Audit | 11.13 | TM-16 |

- TM-16 completa integrazioni e coerenza UX di tutte le schermate riusando i componenti già realizzati, senza riscriverle.
- Fuori sidebar: Login e Setup, menu utente (TM-06); viewer di assistenza su pagina dedicata (TM-14).
- Non sono voci di menu: gruppi (albero in Dispositivi); RDP, Chrome, GNOME, USB, persistenza, assistenza, policy aggiornamenti (sezioni dell'editor profilo); assistenza come seconda console (parte dal dispositivo); editor permessi.
- Una voce compare solo se la schermata esiste e funziona (niente pagine fittizie, `AGENTS.md` §2, §6) e se il ruolo può usarla.

### 3.3 PageHeader e azioni (Vincolante 11.2)

- Ordine: breadcrumb (solo se utile, es. gruppo del dispositivo), titolo, azione primaria, contenuto. Titolo non ripetuto in header, card e sottotitoli.
- **Implementato (TM-06)**: `ListView` + `ListViewHeader` (`refine-ui/views/list-view.tsx`): titolo `text-2xl` a sinistra, azioni a destra (primaria per ultima), contenuto a 24 px.
- Una sola azione primaria per contesto (es. Aggiungi, Crea, Salva, Adotta); secondarie esplicite; menu `…` (`DropdownMenu`) solo per azioni infrequenti, mai per le principali; azioni pericolose separate.
- Icon-only solo se riconoscibile, con accessible name e tooltip. Link per navigare, button per agire. Nessun controllo finto o inattivo; se disabilitato, motivo visibile quando utile.

### 3.4 Mappa delle route (TM-06)

| Route | Schermata | Ruoli |
|---|---|---|
| `/setup` | Setup iniziale (solo finché non è completato) | pubblica, con token |
| `/login` | Accesso | pubblica |
| `/` | Panoramica | A/T/L |
| `/devices` | Dispositivi: lista unica, in attesa di adozione compresi (#96) | A/T/L; Aggiungi, adotta, rifiuta, riassocia, configura postazione, sposta, rimuovi solo A |
| `/devices/:id` | Dettaglio dispositivo: tab Riepilogo, Configurazione, Attività (`?tab=configuration`, `?tab=activities`) | A/T/L; Sposta e override solo A |
| `/profiles` | Profili | A/T/L; Nuovo ed Elimina solo A |
| `/profiles/new`, `/profiles/:id` | Editor profilo | modifica A; T/L in sola lettura |
| `/settings` | Impostazioni › Generali (modifica solo A) | A/T/L |
| `/settings/users` | Impostazioni › Utenti | A |

- Le route protette passano da `Authenticated` di Refine: senza sessione si va a `/login`, o a `/setup` se il setup non è completato. Paginazione, ordinamento e ricerca delle tabelle sono nei query params (`syncWithLocation`), quindi deep link e back del browser li conservano.

## 4 — Componenti condivisi e pattern

### 4.1 Componenti e riuso

- Primitive in components/ui: evolvere Button, Tabs, Badge, Field, Card, Dialog, Sheet, DropdownMenu, Skeleton, Tooltip e gli altri componenti già presenti; usare stati Radix, token semantici e class variants. Una modifica a un pattern comune deve propagarsi a tutti i suoi utilizzatori, non essere copiata in ogni pagina.
- Blocchi condivisi già esistenti in components/refine-ui: Layout/Sidebar/Header, ListView/ListViewHeader, DataTable/Pagination/Sorter, UserMenu/Avatar, SignInForm/InputPassword, notification provider. Migliorarli in place, mantenendo API/behavior quando possibile. Non creare una seconda DataTable o AppShell.
- Composizioni ThinMe: riusare GroupTree/GroupSelect, FormField, FormDialog, ConfigFields, ImpactDialog, hook useConfiguration/useConfigSave/useLiveDevices e lib/presence. Estrarre piccoli componenti con riuso reale o previsto in issue già definite: header/sezione di pannello, riga label/valore, metriche, stato con punto/icona+label, toolbar/filtri, EmptyState/ErrorState. Nomi indicativi: non un obbligo di creare un file per pattern.
- Dati, autorizzazioni e semantica restano in hook/controller/colonne specifiche; il componente composto riceve contenuto, props e callback, non incorpora regole di dominio non condivise. Non introdurre DSL di colonne/form, wrapper per un solo utilizzo, design-system package, Storybook o framework interno.
- Almeno due utilizzi effettivi per i pattern condivisi (o migrazione di un componente comune già riusato). Preferire pochi slot composabili a molte prop booleane. Design coerente anche nelle nuove pagine, senza necessità di un nuovo refactor globale.

### 4.2 DataTable (Vincolante 11.2; 09.3)

- Una `DataTable` condivisa su TanStack Table, mai una grid per pagina. Toolbar ricerca/filtri/azione primaria; colonne esplicite per schermata; ordinamento dove sensato (whitelist server, 12.4); paginazione proposta 25/50/100, cursor per i log.
- **Implementato (TM-06)**: `useTable` di `@refinedev/react-table` + `DataTable` del registry. Paginazione server 25/50/100 con numero di risultati; ordinamento su una colonna alla volta (icona nell'intestazione, etichetta accessibile "Ordina per …"); ricerca libera `q`; skeleton durante il caricamento, riga di errore con dettaglio e Riprova, stato vuoto passato dalla pagina (`empty`), distinto da "nessun risultato" della ricerca. Risorse elencate per intero (Dispositivi, finché non c'è la paginazione server) con `paginated={false}`: solo il conteggio. Le colonne devono avere identità stabile (`useMemo` senza dipendenze, azioni di riga via `meta`): l'adapter Refine riallinea i filtri quando cambiano.
- Mostra numero di risultati e selezionati; filtri, gruppo e pagina conservati al ritorno dal dettaglio (query params).
- Selezione solo per azioni massive autorizzate, sempre esplicita: mai record nascosti da paginazione o filtri, mai selezione globale implicita. Azione su un intero gruppo: ambito, numero destinatari, sottogruppi inclusi/esclusi, conferma; destinatari congelati alla conferma (12.1).
- Niente drag/drop, virtualizzazione, export o column builder generico se non necessari.

**Target #81:** una sola superficie DataTable con toolbar componibile, ricerca, filtri contestuali, chip rimovibili se utili, reset, eventuale visibilità colonne, header neutro, righe con hover/focus discreto, footer allineato e conteggio/paginazione. Nome con link e metadata secondaria, date/numeri allineati, stato con icona/punto e testo; menu azioni stabile. Non obbligare tutti i controlli in ogni lista; niente selezione bulk senza azioni reali. Skeleton proporzionati al viewport solo sul primo caricamento, mantenere righe/scroll/filtri durante refetch SSE. Applicare lo stesso componente a dispositivi, profili, utenti e attività; colonne e filtri restano specifici. Nessun nuovo motore tabella.

**Implementato (#81)**: `DataTable` è un pannello unico con slot `toolbar` (sopra le righe), intestazione neutra ordinabile per intero (`aria-sort`), righe ~44 px, skeleton solo al primo caricamento, footer con conteggio e paginazione. In `data-table-toolbar.tsx`: `DataTableSearch`, `DataTableFilters` (un solo pulsante Filtri con un sottomenu per filtro, conteggi, filtri attivi come chip rimovibili) e `DataTableReset`. Menu Colonne nell'intestazione (`data-table-columns.tsx`): mostra/nasconde e riordina (trascinamento o frecce sulla maniglia), scelta salvata per lista nel browser. Stati con `Status` (`components/status.tsx`, punto + etichetta, toni in `lib/presence.ts`) in Dispositivi, Utenti, Attività, Panoramica e dettaglio.

### 4.3 Form e validazione (Vincolante 11.2)

- Label persistenti sopra o accanto; placeholder solo esempio; switch per booleani, select/radio per alternative; sezioni coerenti; campi condizionali solo se applicabili; niente configurazioni irrilevanti o input tecnici non supportati; aiuto solo per conseguenze, limiti o formato non ovvio.
- Validazione di campo e form; valori preservati su errore, focus sul primo errore. Validazione backend obbligatoria: errori strutturati (`code`, `message`, `fieldErrors`, `correlationId`, 12.4) mostrati inline, non solo in toast.
- Salva/Annulla sempre riconoscibili, avviso modifiche non salvate; niente autosave implicito per policy o operazioni irreversibili; submit disabilitato durante la richiesta (no doppio invio).
- **Implementato (TM-06)**: `useForm`/`useModalForm` di `@refinedev/react-hook-form`; errori per campo del server mostrati inline dall'adapter, errori non di campo (es. `409` ultimo amministratore, token di setup non valido) in un messaggio `role="alert"` nel form, senza toast. Avviso modifiche non salvate sulle pagine (Impostazioni › Generali) e non nei dialog, che si chiudono solo con Annulla o dopo il salvataggio. I dialog di modifica inviano solo i campi modificabili.
- Segreti mascherati, modifica/reset esplicito, mai placeholder inviati come password; nessun segreto in liste, diff o SSE (12.1). Conflitto di revisione (409) → nuova anteprima (12.2).

### 4.4 Dialog, Sheet o pagina (`AGENTS.md` §6)

- **Pagina**: form complessi a sezioni (editor profilo, Impostazioni › Generali), dettaglio dispositivo, dettaglio job massivo, viewer di assistenza (mai modal piccolo).
- **`Dialog`**: azioni brevi (spostamento, Debug live, web app del catalogo, utenti).
- **`Sheet`**: Aggiungi dispositivo (`Dialog` o `Sheet`), dettaglio attività, sidebar/albero su schermi stretti.
- **`AlertDialog`/`ConfirmDialog`**: conferme (§4.5).

### 4.5 Conferme (Vincolante 11.2; `AGENTS.md` §5–6)

- Azioni irreversibili o disruptive: ambito verificato, un solo passaggio di conferma proporzionato all'impatto, con ambito, numero destinatari, gruppo/sottogruppi, online/offline, impatto (restart, logout, reboot, rischi distruttivi).
- Casi: adozione (una tantum), bulk disruptive, Aggiorna/Riavvia selezionati, reset di tutti gli override, salvataggio profilo con impatto rilevante.
- Mai azioni stale verso offline; mai ripetere automaticamente operazioni distruttive o scadute; retry solo per operazioni safe/esplicite, come nuovo job identificato.

### 4.6 Stati della vista (Vincolante 11.2)

| Stato | Regola |
|---|---|
| Loading | skeleton coerente |
| Empty | CTA pertinente (Nessun dispositivo → Aggiungi dispositivo) |
| Nessun risultato | distinto da nessun dato |
| Error | messaggio comprensibile, dettagli tecnici espandibili, Riprova |
| Offline (dispositivo) | neutro, né errore né spento; dati marcati come ultimi noti |
| Stale / riconnessione | indicazione esplicita |
| Non disponibile | `—`, tooltip se serve; mai valori inventati |
| Senza profilo | stato esplicito, nessun fallback (03) |

### 4.7 Azioni asincrone (Vincolante 11.2; 12.4)

- Richiesta asincrona → `202 Accepted` + `activityId`: la UI dice "richiesta inviata", con link all'attività, mai "completata"; il successo arriva solo con l'esito reale (SSE o query).
- Distinguere: ACK di trasporto e applicazione; ricevuto e applicato; pacchetto WoL inviato e dispositivo acceso (12.1, 12.3).
- Target offline visibili, non saltati; esiti per dispositivo in Attività. Progresso numerico solo se misurabile (es. 12/20). Toast (`sonner`) per esiti brevi, mai unico canale di errore.

### 4.8 Live via SSE (Vincolante 11.2; 12.7)

- Un flusso SSE autorizzato per sessione browser (più eventuale stream separato per i log); REST resta autorevole. Eventi leggeri e redatti (`device.changed`, `activity.changed`, `enrollment.changed`, `config.changed`, `support.changed`, `log.batch`; nomi indicativi) invalidano selettivamente le query TanStack Query.
- Niente reload né polling generalizzato. Filtri, selezione, scroll e input preservati; righe non riordinate durante selezione o lettura.
- Riconnessione: ricaricare lo snapshot pertinente, stato stale/riconnessione esplicito. Revoca di sessione o ruolo chiude stream e viewer, dove supportato (10).
- **Implementato (TM-06)**: `useLiveDevices` apre `/api/events` sulle pagine che mostrano dispositivi, invalida la risorsa `devices` di Refine (lista e dettaglio) a ogni `device.changed` e alla riapertura, mostra un avviso di stato non aggiornato se lo stream cade o tace per 25 s. Quando il server rifiuta lo stream ricontrolla la sessione: se è terminata la console torna al login (verificato: disattivazione di un utente con la console aperta → login entro ~12 s).

### 4.9 Accessibilità (Vincolante 11.2)

Focus visibile, tastiera per tabelle e form, label/aria, contrasto adeguato; focus di Dialog e Sheet gestito dalle primitive; mai solo toast per errori né solo colore per lo stato; niente controlli finti.

### 4.10 Motion system — microinterazioni comuni (#80)

Animare solo per dare continuità, feedback o chiarire un cambiamento di stato. Motion è parte del componente, non un effetto aggiunto nelle singole pagine.

| Interazione | Durata target | Effetto |
|---|---:|---|
| Hover/focus/active | 120 ms | colore, bordo, ombra leggera; risposta immediata |
| Switch/checkbox/chevron | 150 ms | movimento del controllo, rotazione chevron, colori |
| Dropdown/popover | 150 ms | fade + spostamento 4–6 px, uscita breve |
| Tabs/accordion | 180 ms | indicatore o variazione colore, apertura locale; contenuto senza animazioni pesanti |
| Dialog | 200 ms | fade + scala 0.98→1, uscita 150 ms; overlay coerente |
| Sheet/sidebar | 240 ms | slide locale, uscita 180 ms; no bounce |
| Toast | 180 ms | fade/slide discreti, feedback reale |
| Stato live | 120–180 ms | eventuale cambio colore/label, non animare layout o numeri a ogni SSE |

- Durate target centralizzate in token CSS (fast/control/normal/panel) in index.css e applicate alle primitive; curva ingresso ease-out (es. cubic-bezier(0.2,0.8,0.2,1)), uscita ease-in breve, cambio di stato ease-in-out. Usare transition mirata, non transition-all indiscriminato. Riutilizzare tw-animate-css e Radix data-state/data-open/data-closed già presenti; CSS transform/opacity dove appropriato. Nessuna nuova libreria Motion per ora; proporla solo per un'interazione concreta non risolvibile in modo semplice.
- Rispettare prefers-reduced-motion (motion-reduce): eliminare slide/scale/height animation e loop decorativi; stato finale immediato, focus e funzionalità invariati. Skeleton e spinner solo quando c'è attesa effettiva, con alternativa statica. Nessun pulsante ritardato da animazioni, nessuna perdita di focus/bozza o scroll.
- Evitare animazioni al mount di ogni pagina, stagger di tutte le righe, rimbalzi, glow, confetti, parallax, animazione continua dello stato online, auto count-up, animazione o remount del viewer RDP. Non riavviare animazioni su refetch/SSE. Durate e easing non duplicati pagina per pagina.
- Riferimenti: [Animated Tabs](https://shadcnstudio.com/docs/components/tabs), [reduced motion](https://motion.dev/docs/react-accessibility) (principio, non dipendenza).
- **Implementato (#80)**: durate `duration-fast|control|normal|dialog|panel` e curve `ease-enter|exit|move` in `@theme` di `index.css`, transizione predefinita 120 ms; primitive (Button, Input, Select, Switch, Checkbox, Tabs, DropdownMenu, Tooltip, Dialog, Sheet, Collapsible, Sidebar) le usano direttamente. Tabs default con indicatore unico che scorre fra le schede. `prefers-reduced-motion`: regola globale in `index.css` che azzera animazioni e transizioni.

## 5 — Schermate (Proposta, 11.4–11.13)

Tutte usano AppShell, PageHeader e gli stati di §4.6; ruoli secondo la matrice proposta in 10.

### Target di composizione (#81–#83)

| Schermata | Target premium |
|---|---|
| Panoramica | Metriche cliccabili (gestiti, online/offline/sconosciuto, problemi), barra presenza segmentata, richieste/configurazioni fallite, attività recenti. Conteggi lifecycle corretti, non sommare stati sovrapposti; filtri reali. |
| Dispositivi | Pannello gruppi autonomo con ricerca, cartelle, linee gerarchiche, conteggi e menu; scope/profilo in header, tab Dispositivi/Richieste, toolbar e tabella condivise. |
| Dettaglio | Header nome/icona/presenza, gruppo e profilo, azioni reali; tab Riepilogo, Hardware e rete, Software, Configurazione, Attività, Log se implementate. RDP/config/agent in evidenza, identità e attività in pannelli; UUID/capability/revisioni in sezione tecnica espandibile. |
| Profili/override | Stesso editor su profilo, gruppo e dispositivo: categorie con icone, sezioni, righe label/controllo, origine comune in header e eccezioni/override per campo; Personalizza/Ripristina riconoscibili, footer Salva/Annulla. Non duplicare descrizioni, non cambiare semantica, segreti o draft. |
| Profili/Utenti | DataTable condivisa, nome+metadata (avatar iniziali e nome/email per utenti), gruppi/ruolo/stato, azioni reali. |
| Impostazioni | Form raccolto con sezioni Azienda e Connettività, azione Salva chiara. |
| Attività/Log | Filtri reali e Sheet con esito/destinatario/origine/fasi/timestamp realmente registrati, dettagli tecnici espandibili. Log distinto, monospace, refresh/copia solo se implementati. |
| Aggiungi/Adotta | Dialog con istruzioni brevi, comando copiabile/scadenza, destinazione/profilo, conferma distruttiva esplicita. |
| Viewer | Pagina dedicata, toolbar essenziale dispositivo/stato/modalità/Termina, nessuna animazione video. |
| Login/setup | Form curato con brand e feedback, nessun marketing o nuovo metodo auth. |

I requisiti delle schermate di seguito integrano questi target; le descrizioni storiche non impongono più layout o componenti grafici precedenti.

### 5.1 Login e setup (11.13, 10) — TM-06

- **Login**: logo/nome ThinMe, email, password, submit, errori comprensibili; niente social login, registrazione pubblica, promesse commerciali; in HTTP avviso breve (traffico e credenziali non cifrati), non blocco.
- **Setup one-time**: azienda, indirizzo server, account admin; schermata unica se possibile, niente wizard marketing; procedura protetta (inizializzazione locale o token monouso, 10), nessuna password di default, non si riapre dopo restart.
- **Stato (TM-06)**: login = `SignInForm` del registry (email e password, errori in italiano come notifica, avviso HTTP). Setup su schermata unica: token generato dall'host, sezioni Azienda (nome, indirizzo del server precompilato con l'indirizzo corrente) e Primo amministratore (nome, email, password); errori inline; al termine si va al login.

### 5.2 Panoramica (11.4) — TM-16 · A/T/L

- Dashboard operativa, non analytics. In alto 3–4 contatori cliccabili verso la lista filtrata: Online; Offline/Sconosciuti distinguibili; Da adottare; Configurazioni con problemi/riavvio richiesto. Stati sovrapposti mai sommati in un totale.
- **Stato (TM-06)**: landing con i soli contatori che il server già sostiene (Online, Offline, Sconosciuto, aggiornati via SSE, senza totale); portano alla lista Dispositivi, non ancora filtrata. Senza dispositivi uno stato vuoto rimanda al README. Da adottare, configurazioni e coda dei problemi arrivano con le loro slice.
- **Stato (#81)**: metriche cliccabili Dispositivi gestiti (registrati, in adozione, adottati, adozione non riuscita), Da adottare, Richieste, Configurazioni con errore; presenza come barra nella metrica Dispositivi gestiti; Richiede attenzione a tutta larghezza (adozioni non riuscite, configurazioni con errore o azioni richieste, richieste di registrazione); ultime 6 attività come timeline, ognuna apre il dettaglio. Supera la riga TM-06. Con #96: Da configurare (adottati con profilo effettivo da preparare e preparazioni non riuscite, `config=unprepared,prepare_failed`) e Da adottare (`enrollment=pending`) al posto di Da adottare e Richieste.
- Coda dei problemi che richiedono intervento, ultimi job falliti/in corso, richieste di assistenza, aggiornamenti/riavvii da gestire; righe con dispositivo, motivo, data/ora, link a filtro o dettaglio.
- Niente grafici decorativi, storico CPU/RAM continuo, trend fittizi, percentuali di salute non definite. Dati live con indicazione di stale; vuota, aiuta l'adozione iniziale.

### 5.3 Dispositivi: albero e lista (11.5, 03) — TM-05, TM-07, TM-08, TM-15

- **Albero** (pannello sinistro): radice con nome azienda; espandi/comprimi; conteggi coerenti con lo scope; selezione evidenziata. Menu gruppo: Crea sottogruppo, Rinomina, Sposta, Configura profilo, Elimina quando consentito; radice non cancellabile. Niente drag-drop: spostamento via dialog con Tree/Select, validato (no cicli, no orfani, no cascata implicita; gruppi con discendenti o profili in uso eliminabili solo dopo destinazione esplicita, 03/12.1). Gruppi e profili indipendenti.
- **Gruppo selezionato**: filtra la lista, default proposto con discendenti e controllo "Includi sottogruppi" quando pertinente; mostra breadcrumb, profilo effettivo e provenienza sintetici, "Configura gruppo" (A); senza profilo, stato chiaro. Cambiare gruppo non ripete l'adozione.
- **Lista**: toolbar con ricerca nome/hostname/IP/MAC, filtri online/offline, profilo, conformità/adozione, azione primaria Aggiungi dispositivo. Colonne: Nome (link, hostname secondario solo se diverso), Stato, IP, Gruppo (quando utile), Profilo effettivo, Configurazione, Ultimo contatto, azioni. Hardware solo nel dettaglio. Stato live; ora locale con valore assoluto accessibile; IP non aggiornati marcati ultimi noti; mai password o token.
- **Bulk**: checkbox e barra con Sincronizza, Inventario, Aggiornamenti autorizzati, Riavvio, Spegni, WoL, Sposta; anteprima destinatari (online/offline) e impatto, conferma §4.5, esiti in Attività. Mai tutto il gruppo senza selezione o comando esplicito.
- **Stato (slice 02, #2)**: azione primaria Aggiungi dispositivo (A). Tab **Dispositivi** (registrati e revocati) con colonne Nome (link al dettaglio, hostname sotto se diverso), Stato, IP (primo indirizzo riportato, ultimo noto), Adozione ("In attesa di adozione" o badge "Revocato"), Ultimo contatto ("Adesso" se online), Versione agent, menu Revoca (A). Tab **Richieste (N)** con Nome/hostname, Stato, IP, Sistema · agent, Identificativo, Richiesta e menu Approva registrazione / Rifiuta (A). Le due tab leggono la stessa risposta di `/api/devices` (filtro lato client); live via SSE, stati loading, empty, error e stale. **Albero non ancora presente**: senza gruppi avrebbe la sola radice e non filtrerebbe nulla; arriva con #3. Online con icona `success`, Offline e Sconosciuto neutri. La Panoramica conta solo i dispositivi registrati.
- **Stato (slice 03, #3)**: albero a sinistra (224 px) con radice azienda, espandi/comprimi, conteggio dei dispositivi compresi i sottogruppi e, per A, menu Nuovo sottogruppo, Configura, Rinomina, Sposta, Elimina (solo Nuovo sottogruppo e Configura sulla radice). Sopra la lista: percorso del gruppo, profilo effettivo con provenienza ("assegnato a questo gruppo", "ereditato", "Senza profilo", "ereditarietà interrotta") e numero di campi personalizzati, interruttore "Includi sottogruppi" (attivo di default, solo se il gruppo ne ha), Configura gruppo (A). Ricerca per nome, hostname o IP. Gruppo, sottogruppi e ricerca sono nei query params (`group`, `sub=0`, `q`) e restano al ritorno dal dettaglio; il filtro vale per la tab Dispositivi. Colonne a 1280 px: Nome, Stato (ultimo contatto sotto, se non online), IP, Adozione, Gruppo e profilo (profilo sotto il gruppo), menu con Sposta e Revoca (A; sui revocati solo Sposta, per poter svuotare un gruppo). Versione agent solo nel dettaglio. Stati vuoti distinti: nessun dispositivo, nessuno nel gruppo, nessun risultato.
- **Stato (slice 04, #4)**: la colonna Adozione mostra anche Adozione in corso, Adottato e Adozione non riuscita (in rosso); sotto Adottato, in piccolo, lo stato della configurazione (Applicata, In corso, In attesa di connessione, Riavvio richiesto, Errore, Senza profilo). Menu di riga (A): Adotta per i registrati e le adozioni non riuscite, Sposta, Revoca per tutti i non revocati.
- **Stato (slice 06, #6)**: lo stato della configurazione comprende anche Nuovo accesso richiesto e Agent da aggiornare (agent senza la funzione desktop).
- **Stato (#81)**: pannello gruppi 256 px con ricerca, icone cartella, linee e menu al passaggio; intestazione del gruppo con percorso e profilo effettivo; tab Dispositivi/Richieste con conteggi (`tab=requests`); colonna Stato per prima con l'ultimo contatto nel tooltip, colonne ordinabili; toolbar con ricerca e pulsante Filtri (Stato, Adozione, Configurazione, Profilo) nei query params (`presence`, `enrollment`, `config`, `profile`), Reimposta. Nessuna selezione massiva.
- **Stato (#96)**: una sola lista, senza tab Richieste: i dispositivi in attesa di adozione compaiono via SSE nella radice (anche con i sottogruppi inclusi) con le altre righe; `?tab=requests` diventa `?enrollment=pending`. Colonna Adozione: In attesa di adozione con il pulsante Adotta (A) nella cella, poi In adozione con spinner finché il server non risponde, poi Adottato; sotto, lo stato della configurazione (Da configurare, Senza profilo, Configurazione postazione in corso o non riuscita, poi gli stati di configurazione). Ogni cambio di stato reale entra con una dissolvenza (`duration-normal`), ferma con reduced motion; un errore resta nella riga con Riprova; nessuna navigazione. Filtri: Adozione (In attesa, Adottato, Rifiutato, Revocato) e Configurazione con i nuovi valori. Colonna Sistema · agent nascosta di default. Menu di riga (A): Rifiuta per i dispositivi in attesa; Configura postazione (con profilo effettivo), Sposta in…, Revoca per gli altri. **Trascinamento**: maniglia accanto al nome (A, non per i dispositivi in attesa), il gruppo valido sotto il puntatore si evidenzia, il gruppo attuale non accetta il rilascio, Esc annulla; il rilascio usa lo stesso salvataggio di Sposta in… (anteprima, conferma dell'impatto, errore sopra la lista). Gruppi non trascinabili, nessuna selezione multipla. Supera "Niente drag-drop" dell'albero per i soli dispositivi.
- **Stato (#97)**: una reinstallazione riconosciuta dall'hardware (§02) non ha una riga propria: nella riga del dispositivo offline la colonna Adozione dice "Nuova installazione in attesa · online|offline" (la presenza della riga resta quella della vecchia installazione) con il pulsante Riassocia (A); conta come In attesa nei filtri e nella Panoramica, e la ricerca trova anche hostname e IP della nuova. Menu di riga: Riassocia nuova installazione…, Adotta come nuovo dispositivo, Rifiuta nuova installazione; Rimuovi dispositivo al posto di Revoca (anche sui revocati); sulle richieste separate Riassocia a un dispositivo…. Il dialog Riassocia confronta vecchia e nuova installazione (stato, hostname, IP, seriale, agent, identificativo) e dice cosa passa alla nuova; da una richiesta separata si sceglie il dispositivo offline. Rimuovi chiede conferma con le conseguenze e le istruzioni per tornare in gestione; nel dettaglio è nel menu `…`, e un dispositivo rimosso resta consultabile come Rimosso, senza azioni.
- **Stato (#101)**: menu di riga e del dettaglio per stato e ruolo (A), con le regole di SPEC §02 "Operazioni per stato": Rinomina…, Sposta in… (organizzazione), Configura postazione o i comandi, poi separatore e Rimuovi dispositivo in stile distruttivo; sui revocati solo Rimuovi; durante la configurazione della postazione nessun menu né maniglia di trascinamento, e nel dettaglio la Configurazione è in sola lettura. Rinomina è un dialog breve (nome attuale, Salva/Annulla, errore inline). Rimuovi, singolo e multiplo, vale anche per i dispositivi online e la conferma dice cosa succede davvero (gestione e assistenza perse, PC, sessione e ultima configurazione restano). Nel dialog multiplo Sposta e Rimuovi escludono con il motivo gli stessi stati della riga; la rimozione mostra l'esito confermato per ogni dispositivo ("Rimosso" o "Non rimosso: motivo"), notifica solo i rimossi e il pulsante riprova i soli falliti. Aggiungi dispositivo ricorda `--nuova-registrazione` per un PC rimosso.
- **Stato (#64)**: colonna di selezione (A, T) per le righe elencate, esclusi i dispositivi in attesa di adozione; la casella nell'intestazione seleziona solo le righe visibili e una selezione nascosta da gruppo, ricerca o filtri non viene mai usata. Con una selezione la toolbar mostra "N selezionati", Deseleziona e Azioni…. Il dialog elenca i dispositivi selezionati con ciò che riceveranno (presenza o gruppo attuale; barrati con il motivo se esclusi: da configurare, offline, online, agent da aggiornare, già nel gruppo), l'azione come schede radio — solo quelle che il ruolo consente e che almeno un selezionato può ricevere ora (Sposta in un gruppo e Rimuovi solo A; Sincronizza, Aggiorna inventario, Riavvia agent, Riavvia, Spegni per adottati online con l'agent che li supporta; Rimuovi solo per dispositivi non collegati) — e, per Sposta, il gruppo di destinazione; Riavvia, Spegni e Rimuovi hanno l'avviso e il pulsante distruttivo; senza azioni possibili il dialog lo dice. Il pulsante dice quanti dispositivi riceveranno l'azione. I comandi creano una sola attività con un esito per dispositivo (`POST /api/activities`); il server ricontrolla ogni dispositivo e segnala nella notifica quelli esclusi all'invio. Sposta è un'unica modifica con anteprima e conferma dell'impatto (`groups/:id/devices`). Rimuovi invia la stessa richiesta della riga per ogni dispositivo. Adotta resta per riga.
  - **Dialog** (A): nome per nuovo gruppo e rinomina; Sposta con selettore ad albero (per un gruppo non offre sé stesso né i suoi sottogruppi); Configura con la scelta Eredita / Assegna un profilo / Nessun profilo e, sotto, l'editor condiviso in modalità override con i valori che il server calcola per la scelta in corso; Elimina con conferma. Errori del server nel dialog.
- **Ruoli**: tutti consultano. T: sincronizzazione, inventario, diagnostica, riavvio agent/PC, spegnimento, WoL, aggiornamenti già consentiti dalla policy. A: anche gruppi, spostamenti, profili, adozione, rimozione/revoca.

### 5.4 Adozione e Aggiungi dispositivo (11.5, 02) — TM-09 (simulata in TM-05) · A

- **Stato (slice 02, #2)**: Aggiungi dispositivo è un `Dialog`. All'apertura crea un nuovo token (24 h, più dispositivi) e mostra: istruzione breve (Ubuntu Desktop 26.04 LTS, account con sudo, nulla viene cancellato prima dell'adozione), comando in un campo di sola lettura con Copia (Clipboard API in HTTPS, selezione + `execCommand('copy')` in HTTP dove l'API non esiste), scadenza, avviso se l'indirizzo del server è `http://`; errori del server nel dialog con Riprova. La richiesta compare in Richieste senza ricaricare. Approva registrazione non chiede conferma e non tocca il dispositivo (toast: "Resta in attesa di adozione"); Rifiuta e Revoca chiedono conferma con l'impatto (disconnessione, nessuna cancellazione sul dispositivo). Adotta con nome, destinazione e conferma distruttiva arriva con #4.

- **Tab "In attesa di adozione (N)"** in Dispositivi: pending separati dagli adottati e dalla connettività. Colonne: hostname, IP/MAC, modello se noto, versione OS/agent, identificativo, richiesta/ultimo contatto. Azioni Adotta, Rifiuta.
- **Aggiungi dispositivo** (`Dialog`/`Sheet`): URL effettivo del manager, comando bootstrap generato con Copia, breve istruzione standard Ubuntu/sudo, stato di attesa; token a scadenza, mai nei log. Nessun download di ISO (02).
- **Adotta**: nome, destinazione (radice o gruppo), profilo effettivo e anteprima essenziale; avviso esplicito che account e dati locali precedenti saranno eliminati e non recuperabili tramite ThinMe; conferma distruttiva una tantum. Nessuna pulizia prima di approvazione e validazione del profilo; senza profilo valido niente conversione distruttiva (03). Poi avanzamento e risultato; retry sicuro, senza ripetere fasi distruttive (02). Un dispositivo solo registrato non è "aggiunto".
- **Stato (#96)**: Adotta è la presa in carico dalla riga (§5.3); il dialog descritto sotto si chiama **Configura postazione** (menu di riga per i dispositivi con profilo effettivo, azione primaria nel dettaglio) e dopo l'invio resta sulla pagina: l'avanzamento compare nello stato del dispositivo. Aggiungi dispositivo dice che il dispositivo compare nella lista.
- **Stato (slice 04, #4)**: Adotta è un `Dialog` aperto dal menu di riga o dal dettaglio. Contiene Nome, Destinazione (`GroupSelect`), l'anteprima del profilo effettivo per la destinazione scelta (nome, gruppo che lo assegna, password impostate o no, campi in sola lettura con l'origine), i motivi che impediscono l'adozione (offline, agent senza la funzione, destinazione senza profilo, password mancanti), l'avviso distruttivo e la casella "Ho capito: account e dati locali saranno eliminati". Il pulsante Adotta (stile distruttivo) si attiva solo senza impedimenti e con la casella spuntata. Dopo l'invio, toast "Adozione richiesta" e apertura del dettaglio, dove l'avanzamento reale arriva via SSE; un errore del server resta nel dialog.

### 5.5 Dettaglio dispositivo (11.6) — TM-16; tab da TM-07/08/11/13/15

- **Stato (slice 03, #3)**: al riepilogo si aggiungono Gruppo (percorso), Profilo e Configurazione desiderata (revisione; "ultima valida, senza profilo" quando il ramo non ha profilo). Azione Sposta (A); per i dispositivi registrati, sezione Configurazione con l'editor condiviso in modalità override; Salva e Annulla compaiono alla prima modifica, con avviso di modifiche non salvate. T e L vedono valori e origini senza controlli di modifica.
- **Stato (slice 04, #4)**: azioni nell'header: Adotta (A, primaria, per registrati e adozioni non riuscite), Sincronizza (A e T, dispositivi adottati; toast "Sincronizzazione richiesta", errore con il motivo), Sposta (A). Riepilogo: Adozione (Adozione non riuscita in rosso), "Sul dispositivo" per gli adottati (stato della configurazione con revisione ricevuta e applicata), Ultimo errore se presente; le funzioni dell'agent hanno un nome italiano. Sezione Attività recenti (ultime 5: operazione, data, origine, revisione, stato con fase o errore) con link "Tutte le attività". La sezione Configurazione vale per registrati, in adozione, adottati e adozioni non riuscite; i nomi degli account sono rifiutati dal server dopo l'adozione.
- **Stato (slice 05, #5)**: per gli adottati, riga "Sessione RDP" nel riepilogo, dopo "Sul dispositivo". Mostra:
  - lo stato con la data da cui vale; "Non connessa" e "In pausa" in colore errore; "Ultimo stato noto:" se il dispositivo è offline;
  - una nota se la configurazione vale dal prossimo avvio del client;
  - l'ultimo errore, con il codice FreeRDP tradotto in italiano (codice originale se sconosciuto) e la data;
  - i riavvii del client, se ce ne sono stati.

  Senza dati: "Nessuno stato ricevuto".

- **Stato (slice 06, #6)**: fra le funzioni dell'agent "Desktop e autorizzazioni". "Sul dispositivo" mostra Nuovo accesso richiesto quando una parte della configurazione vale dal prossimo accesso dell'operativo, con una frase che lo spiega (con l'accesso automatico: dopo il riavvio), e Agent da aggiornare se l'agent non conosce la sezione desktop.

- **Stato (#61)**: sotto il titolo una riga con stato live, percorso del gruppo (link alla lista filtrata), profilo (link all'editor) e versione dell'agent. Azioni nell'header: Sincronizza (A e T, adottati), menu `…` "Altre azioni" con Sposta (A), Adotta (A, primaria, per ultima). Assistenza arriverà come primaria al posto di Adotta, i comandi di alimentazione nel menu. `Tabs` con la scheda nella query (`?tab=`, una voce di cronologia per scheda, attivazione manuale da tastiera): **Riepilogo** con tre pannelli (Stato e identità con sessione RDP e, sotto un separatore, funzioni dell'agent, identificativo e data di richiesta; Configurazione con revisioni, stato sul dispositivo ed errore; Attività recenti), **Configurazione** (solo con configurazione, come slice 03–06) e **Attività** (la tabella di Attività filtrata sul dispositivo). Cambiare scheda con modifiche non salvate chiede conferma; gli aggiornamenti SSE non cambiano scheda né bozza. Hardware e rete, Software e Log arrivano con #38, #39, #41.
- **Stato (#41)**: scheda **Log** solo per admin e tecnico e per agent con capability `logs_read`. Toolbar con interruttore **Segui** (agent con `logs_follow`, attivo all'apertura della scheda), Copia e Aggiorna (solo senza Segui); errore dell'ultima lettura in evidenza, con l'ultimo snapshot mantenuto e dichiarato precedente. Pannello unico con righe monospace in ordine cronologico, dal più vecchio in alto al più recente in basso: data e ora con millisecondi, badge di livello (ERRORE/CRITICO destructive, AVVISO warning, altri outline), sorgente, messaggio; con Segui la lista resta sull'ultimo evento, spento la vista si ferma ("In pausa"). Piè di pagina con punto di stato, numero di eventi, ora di aggiornamento ed eventuali eventi esclusi o non esportati. Nessun filtro o grafico.

- **Stato (#45)**: nel menu "Altre azioni" Riavvia (A e T, adottati). Dialog di conferma del solo dispositivo con l'avviso che sessione dell'operativo e RDP si interrompono; offline o agent senza la funzione bloccano il pulsante. Toast "Riavvio richiesto"; l'esito reale (Ricevuta, In esecuzione · riavvio, Completata dopo il nuovo avvio) arriva nelle attività via SSE.

- **Stato (#63)**: nello stesso menu e con lo stesso dialog Spegni (avviso che si riaccende solo sul posto) e Riavvia agent (azione non distruttiva: sessione e RDP continuano). Attività "Spegnimento" (Ricevuta, In esecuzione · spegnimento, Completata quando l'agent conferma; offline senza conferma: nota "esito non confermabile") e "Riavvio dell'agent" (Completata dalla nuova sessione).

- **Header**: nome, breadcrumb gruppo, stato connessione, ultima comunicazione. Azione primaria Assistenza (se abilitata dalla policy e consentita al ruolo); menu azioni strutturate: sincronizza, inventario, diagnostica, riavvia agent, power (riavvia/spegni/WoL), update, Debug live, sposta, rimuovi/revoca (A). Niente remote terminal o file manager; solo dati e permessi effettivi, nessuna icona inattiva.
- **Riepilogo** (key-value, non mini-card): identità/OS/agent, IP e rete essenziali, profilo/origine/revisione, stato RDP, conformità, ultimo errore, ultimo reboot/cleanup, update/reboot richiesto, attività recenti.
- **Hardware e rete**: CPU, RAM, storage/spazio, GPU/driver, NIC/IP/MAC/prefix/gateway/DNS, monitor/risoluzioni, periferiche; data ultimo inventario, Aggiorna inventario, Diagnostica; nessun controllo remoto complesso non supportato.
- **Software**: applicazioni gestite e versioni, stato installazione (installata/visibile/autorizzata distinti), pacchetti rilevati ricercabili, aggiornamenti pertinenti con link ad Aggiornamenti filtrata; nessuna duplicazione della configurazione applicazioni.
- **Configurazione**: editor condiviso in modalità effettiva/override (§5.9); default sola consultazione, modifica A; valore/origine, revisione desired/received/applied, stato, errori. "Reset override" → eredita, mai reset totale o cancellazione.
- **Attività**: tabella globale filtrata. **Log**: visualizzatore comune filtrato (tab o deep link), nessuna seconda pagina.
- **Ruoli**: A/T/L consultano (L solo configurazione non sensibile); azioni come §5.3.

### 5.6 Viewer di assistenza (11.6, 07, 10) — TM-14 · A/T secondo policy del dispositivo

- Pagina dedicata in-app (non modal piccolo, non app esterna), massimo spazio; barra sottile con nome dispositivo, stato, sola visualizzazione/controllo, fullscreen, Termina sessione, ritorno al dettaglio.
- Solo controlli realmente supportati dal backend; nessun secondo login; messaggi per offline, sessione bloccata. Mai interrompere l'RDP operativo.
- Unattended secondo policy, senza modalità con consenso (decisione del 05/12, #35); l'operatore non può cambiare la policy. Niente chat, registrazione, file transfer. L escluso.
- **Stato (#36)**: nel dettaglio dispositivo «Assistenza remota» è l'azione primaria (A/T) solo se adottato, online, con capability e policy attiva; altrimenti un testo dice perché (offline, agent da aggiornare, disattivata dalla configurazione, in corso con altro operatore, in chiusura, con «Riprova chiusura» se il dispositivo è online); per V nessuna azione. Viewer a pagina intera fuori dal layout: indietro, nome, stato (Connessione…/Connesso/Disconnesso), Controllo o Sola visione, schermo intero, Termina; errori in italiano sullo schermo con ritorno al dettaglio. Su HTTP (IP:porta) funzionano tastiera, mouse e schermo intero; clipboard non usata, Keyboard Lock non richiesto: le scorciatoie di sistema del browser (es. Alt+Tab) restano al client.

### 5.7 Profili: lista (11.7) — TM-07

- Tabella: nome, descrizione breve opzionale, assegnazioni (gruppi), dispositivi che ereditano/usano, ultimo aggiornamento/revisione, azioni. Crea (primaria), Modifica; eliminazione solo se non assegnato o dopo riassegnazione esplicita (03).
- Profilo = configurazione riusabile, non gruppo né elenco connessioni. Duplicazione solo se confermata utile; niente template marketplace. Modifica A; T consulta senza segreti.

- **Stato (slice 03, #3)**: colonne Nome (link all'editor), Descrizione, Gruppi, Dispositivi, Ultima modifica; Nuovo profilo (A) e menu Elimina (A), rifiutato con messaggio se un gruppo lo assegna. Duplicazione non introdotta.

### 5.8 Editor profilo (11.7, 05, 06, 08) — TM-07; sezioni da TM-10/11/12/14/15 · A

Pagina a larghezza leggibile, navigazione per sezioni verticali o `Tabs`, mai form monolitico; in testa nome/descrizione, assegnazioni, stato. Sezioni secondo lo schema di configurazione (12.2). Campi con supporto non qualificato non mostrati come funzionanti; nessun editor per policy inesistenti (TM-04).

1. **Sessione e account**: accesso automatico o con password, utente locale, admin separato, cambio obbligatorio iniziale quando previsto, accesso GNOME dopo RDP. Credenziali mascherate, modifica/reset esplicito.
2. **RDP**: server/porta/dominio, modalità sicurezza e certificato, alternativa autorizzata se supportata, fullscreen/monitor/clipboard/audio/mic/stampanti/USB, ricorda password locale, riconnessione e gestione errore. Campi condizionali, avvisi per modalità legacy e "ignora certificato". Niente codec o editor hotkey generico.
3. **Desktop**: sfondo, preferiti, lingua/layout/timezone, autorizzazioni native rete/stampa/alimentazione e preferenze supportate; controllo libero/imposto solo dove reale (05: non gestita / default modificabile / imposto); monitor: preferenze locali e limiti. Non ogni chiave GSettings.
4. **Applicazioni e Chrome**: catalogo gestito, web app selezionate, modalità di navigazione, URL consentiti/bloccati, homepage/preferiti ove supportati, download/stampa/password, webcam/mic/screen share; hardening base senza decine di toggle.
5. **Dati e periferiche**: modalità di persistenza mutuamente esclusive con descrizione esplicita (06), N giorni se previsto, testo esplicito sulla perdita dati, toggle avviso all'utente; sessioni browser; USB storage vietato/sola lettura/lettura-scrittura con redirezione RDP subordinata; avvisi mirati su pulizia e cambio policy. Toggle download non duplicato: rimanda alla policy browser (06).
6. **Assistenza e aggiornamenti**: assistenza remota disattivata, controllo o sola visualizzazione (#35, categoria «Assistenza remota» anche in gruppo e dispositivo); update automatico/manuale/sospeso, finestra, eventuale reboot; logging default se previsto. Nessuna duplicazione di retention globale o ruoli.

**Salva e applica**: validazione → anteprima impatto solo per modifiche rilevanti (numero dispositivi, online/offline, campi cambiati, restart/logout/reboot, rischi distruttivi) → conferma → nuova revisione → propagazione event-driven. Nessuna promessa di applicazione istantanea agli offline; stato per dispositivo in Attività/Dispositivi. Nessun motore draft/publish salvo esigenza; Annulla e avviso dirty.

- **Stato (slice 03, #3)**: pagina con Nome, Descrizione e la sola sezione Sessione e account (campi in SPEC §12.2); per un profilo esistente, in testa il numero di gruppi e dispositivi. Salva è attivo solo con modifiche; Annulla torna alla lista; avviso di modifiche non salvate. Salvando: anteprima dal server e, se cambia la configurazione di almeno un dispositivo, conferma con elenco dei dispositivi (quanti online) e dei campi "da → a"; altrimenti salva subito. Se nel frattempo l'albero è cambiato, la conferma mostra la nuova anteprima. Il testo parla di configurazione desiderata, mai di applicazione.
- **Stato (slice 04, #4)**: dopo i campi, Password dell'amministratore locale e Password dell'account operativo (obbligatoria solo se il profilo disattiva l'accesso automatico; serve anche quando lo disattiva un gruppo o un dispositivo). Un profilo nuovo o senza password mostra il campo (con Mostra/Nascondi, `autocomplete=new-password`); una password già salvata mostra "Impostata" e Cambia, che apre un campo vuoto con "Non cambiare". La password non viene mai letta né rimandata dal server; obbligatoria se manca (12 caratteri per l'admin, 8 per l'operativo), errori inline. La conferma d'impatto aggiunge per dispositivo "Password degli account locali: impostate di nuovo". T e L vedono solo Impostata/Non impostata.
- **Stato (slice 05, #5)**: sezione Connessione RDP (campi in SPEC §12.2), con lo stesso editor anche per gruppi e dispositivi.
  - Sicurezza e Certificato del server sono menu (`Select`); il certificato attendibile è un'area di testo monospazio per il PEM, visibile solo con "Attendibile se uguale al certificato caricato".
  - Senza Server RDS resta solo quel campo. Ricorda password compare solo senza accesso automatico.
  - Le descrizioni dicono i limiti reali: audio e microfono insieme, 20 tentativi di riconnessione, Ctrl destro + F9 con l'accesso al desktop.
  - Errori inline dal server. I valori non validi si segnalano per primi (porta, formato del PEM), poi le combinazioni (certificato caricato mancante).
  - Nei riepiloghi d'impatto il PEM compare come "caricato", non per esteso.
- **Stato (slice 06, #6)**: sezione Desktop e autorizzazioni (campi in SPEC §12.2), con lo stesso editor anche per gruppi e dispositivi.
  - Sfondo: anteprima, selettore di file (PNG o JPEG, 5 MB, controllati anche nel browser), Rimuovi, stato "Caricamento dell'immagine…" ed errori inline. L'immagine si carica subito; il profilo ne salva l'hash.
  - Layout, lingua, fuso orario e spegnimento sono menu con "Non gestito" in testa; il fuso usa l'elenco IANA del browser. "Impedisci di cambiare…" compare solo con un valore gestito; Blocco dello schermo solo senza accesso automatico.
  - Le descrizioni dicono i limiti reali: lingua solo se installata, spegnimento e riavvio sempre consentiti, rete e stampanti già protette dalla password dell'amministratore.
  - La conferma d'impatto aggiunge per dispositivo "Effetto dal prossimo accesso dell'account operativo (con l'accesso automatico: dopo il riavvio)" o "Effetto dopo il riavvio". Nei riepiloghi lo sfondo compare come "immagine caricata" o "nessuna immagine".
  - I preferiti del dock non ci sono: arrivano con il catalogo delle applicazioni (#7).
- **Stato (#62)**: categorie in `Tabs` verticali a sinistra (Generale, Sessione e account con le credenziali, Connessione RDP, Desktop e autorizzazioni), sottogruppi con `FieldSet`, righe `Field` orizzontali con il controllo a destra. In testa nome, descrizione e uso del profilo. Salva/Annulla in una barra fissata in basso con "Modifiche non salvate"; tutte le categorie restano montate, quindi bozze e password digitate non si perdono. Un errore in un'altra categoria la segna e la apre con il focus sul campo.

### 5.9 Ereditarietà e override: stesso editor (11.8, 03, 12.2) — TM-07

- L'editor profilo è l'unica definizione di campi, validazioni e componenti, usata in modalità profilo, gruppo e dispositivo; nessun campo duplicato in due schermate.
- **Gruppo**: scelta mutuamente esclusiva Eredita dal padre / Assegna profilo / Nessun profilo (blocca ereditarietà). Dettaglio con modalità, origine profilo, override, anteprima configurazione effettiva e dispositivi interessati.
- **Dispositivo**: profilo risultante, override dei soli campi consentiti.
- **Campo**: valore effettivo distinto dall'origine (es. "Profilo Uffici", "Gruppo Tecnici", "Override dispositivo"). Controllo Modifica/Override (o switch "Personalizza"): spento, valore ereditato in sola lettura con origine neutra; acceso, campo modificabile e "Ripristina ereditarietà". `false`, `0`, vuoto sono override espliciti; `null` non ne è sinonimo; liste sostituite come unità se previsto.
- Mai modificare il profilo condiviso dall'editor override. Modificati evidenziati, filtro "Solo override" se utile, reset per campo; reset di tutti solo con conferma e scope. Valore sorgente e valore effettivo visibili; segreti mai esposti; nessun editor JSON generico.
- Cambio gruppo/profilo: nuova configurazione effettiva, impatto su discendenti/dispositivi, conflitti, override dormienti se previsti, nessun wipe implicito. Salvataggio invalido bloccato; adottati senza profilo mantengono l'ultima configurazione valida con anomalia.
- Il server calcola l'ereditarietà con la stessa API per anteprima e salvataggio; nessun resolver nel frontend; validazione backend obbligatoria.
- **Stato (#62)**: stesso editor a categorie nel dialog largo Configura gruppo (Generale = scelta del profilo), nella scheda Configurazione del dispositivo e, in sola lettura, nell'anteprima di Adotta. Ogni campo mostra il valore effettivo bloccato e la provenienza ("Profilo X", "Gruppo X") o "Personalizzato su questo gruppo/dispositivo" con bordo d'accento; Personalizza e Ripristina (tooltip col valore ereditato) per riga; numero di personalizzazioni per categoria e filtro "Solo personalizzazioni". Il footer dei dialog di form resta visibile scorrendo.

### 5.10 Applicazioni (11.9, 05) — TM-11 · modifica A

- Tabella: nome, tipo (pacchetto/web app), sorgente/versione se nota, profili che la usano, stato. Web app in dettaglio o dialog (nome, URL, icona opzionale).
- Niente marketplace, app store, script arbitrari, packaging universale; core agent/RDP protetti. Assegnazioni solo nei profili; modifiche del catalogo in uso mostrano l'impatto.
- Stato per dispositivo in Software/Attività (installata/visibile/autorizzata). Rimozione pacchetto ≠ eliminazione dati. Campi non supportati non mostrati come funzionanti.

### 5.11 Aggiornamenti (11.10, 08) — TM-15, TM-16

- Vista globale: dispositivi con aggiornamenti disponibili, numero pacchetti o categoria, versione installata/candidata dove rilevata, policy effettiva, sospeso/hold, ultimo controllo, riavvio richiesto, esito. Filtri gruppo/profilo/stato, ricerca, selezione.
- Azioni: Cerca aggiornamenti, Aggiorna selezionati, Riavvia selezionati (conferma e ambito); sospensione/ripresa tramite policy o override autorizzati, mai seconda fonte di configurazione.
- Dettaglio: piano pacchetti ed errori, nessuna falsa garanzia di rollback; finestra e avvisi secondo 08 (sospensione prolungata = vulnerabilità non corrette). Niente update ring: gruppi pilota normali e azioni massive. Storico non duplicato: link all'attività.
- Ruoli: L consulta; T avvia aggiornamenti consentiti dalla policy e riavvii; A gestisce policy e sospensioni.

### 5.12 Attività (11.11, 12.3) — TM-08 · A/T/L in consultazione

- Unica tabella per job di adozione, applicazione configurazione, installazione, update, inventario, diagnostica, power e altre azioni strutturate. Colonne: operazione, target/gruppo, origine (utente/sistema), avvio, stato, esito sintetico, durata se disponibile. Filtri tipo/stato/dispositivo/gruppo/data.
- Dettaglio in `Sheet` o pagina (job massivo): ID, revisione, risultati per dispositivo, fasi realmente riportate, timestamp, errore espandibile, link ai log per correlation/job ID.
- Progress numerico solo se misurabile; aggregato con conteggi per target, "completata con errori" se esiti misti (12.3). Retry solo safe/esplicito come nuovo job; mai ripetere distruttive o scadute. Nessuna cancellazione nascosta di job o audit; annullamento solo se supportato.
- **Stato (slice 04, #4)**: voce Attività nella sidebar (icona `History`), tabella paginata dal server (25 righe) con Operazione (Adozione, Applicazione configurazione), Dispositivi (nome o conteggio), Origine (utente o Sistema), Avvio, Stato (In attesa, Inviata, Ricevuta, In esecuzione · fase, Completata, Fallita · fase con errore, Scaduta; per più dispositivi aggregato con conteggi e "Completata con errori"). L'operazione apre uno `Sheet` con ID e, per dispositivo, stato, revisione, ora di ricezione e conclusione. `?device=<id>` filtra un dispositivo (link dal dettaglio) con "Mostra tutte". Aggiornata via SSE `activity.changed`. Filtri per tipo, stato, gruppo e data non introdotti: due tipi di operazione finora.

### 5.13 Log (11.12, 07.7) — TM-13 · A/T; L senza log tecnici dettagliati

- Vista unica dal menu Log e dal dettaglio dispositivo. Filtri: sorgente (server/agent/sessione/dispositivo), livello, modulo, intervallo, ricerca, correlation ID.
- Live attivabile, pausa dello scorrimento solo UI, storico paginato a cursor senza perdita al cambio di scroll; nessun auto-scroll durante la lettura dello storico, indicatore nuovi eventi e "torna in coda".
- Colonne: timestamp, livello, dispositivo/sorgente, modulo, messaggio breve; dettaglio espandibile con dati strutturati redatti; monospace solo log e codici; copia se autorizzata.
- Filtro di visualizzazione ≠ livello di generazione: filtrare DEBUG non alza il logging.
- **Debug live** (dialog dal dispositivo): livello e durata (proposta 15/30/60 min); mostra richiesta, ACK, livello effettivo, scadenza e Stop; ripristino automatico anche offline. Processi esterni: limite e restart richiesto indicati, RDP mai interrotto automaticamente.
- Consultabili stato ingestione, dropped/backlog, retention e spazio. Export solo autorizzato e limitato (07). Niente grafici inutili, contenuti utente o segreti. Retention globale in Impostazioni, non qui.

### 5.14 Impostazioni (11.13, 10) — TM-06, TM-16

- **Generali** (A): nome azienda/radice, URL manager e informazioni deployment, logging/retention/quote globali e default previsti, timezone. Cambio endpoint con verifica e avviso (07); niente PKI o cert manager obbligatorio; form raggruppati, Salva, messaggi brevi; mai modificare lo stack Compose dalla UI.
- **Utenti** (A): tabella nome/email/ruolo/stato, ricerca; Crea (primaria), Modifica, Reset password, Disattiva in dialoghi essenziali. Ultimo admin attivo non rimovibile, disattivabile o declassabile. Ruoli fissi Amministratore/Tecnico/Sola lettura, uno per utente, nessun editor ACL; password mai visualizzabili.
- **Stato (TM-06)**: Generali con nome azienda e indirizzo del server, in sola lettura per T/L. Utenti come sopra, più data di creazione e Riattiva; azioni di riga nel menu `…` (Modifica, Reimposta password, Disattiva/Riattiva; nessuna disattivazione del proprio account); conferma solo per Disattiva. Profilo personale nel menu utente: Cambia password (chiude le altre sessioni) ed Esci.
- **Stato del server**: versione, DB, MQTT, viewer, ingestione/attività, spazio/retention, ultima comunicazione/errore, azioni diagnostiche realmente supportate, backup/ripristino e aggiornamento se disponibili. Non una dashboard infrastrutturale/Grafana; nessun segreto Docker/env; nessuna UI di backup obbligatoria (08).
- **Audit** (A, sola lettura): tabella utente, azione, target, data, esito; filtri e dettaglio; non duplica i log tecnici.
- **Profilo personale** (menu utente, tutti): cambio password personale, logout.

- **Stato (slice 03, #3)**: `ConfigFields` è l'unico editor, generato da `FIELDS` del server, usato per profilo, gruppo e dispositivo. In modalità override ogni campo mostra il valore ereditato con l'origine ("Sì · dal profilo Uffici", "No · dal gruppo Tecnici") e il comando Personalizza; personalizzato, diventa modificabile, è evidenziato ("Personalizzato su questo gruppo · valore ereditato: …") e offre Ripristina ereditarietà, che toglie l'override al salvataggio. Un campo non applicabile ai valori correnti è nascosto, salvo sia personalizzato. Senza profilo: avviso esplicito, valori "Nessun valore", override conservati ma non applicati. Non introdotti perché non ancora utili con quattro campi: filtro "Solo override" e reset di tutti gli override.

## 6 — Testi, microcopy, badge, card e grafici

### 6.1 Testi (Vincolante 11.2; `AGENTS.md` §6)

- Italiano senza stringhe inglesi mescolate; termini tecnici (RDP, MQTT, DEBUG) col loro significato. Etichette brevi e uniformi.
- Vietati: testi di circostanza, welcome, "gestisci facilmente…", spiegazioni banali, descrizioni ripetute, placeholder promozionali, testo che ripete ciò che il controllo fa.
- Errori comprensibili con dettagli tecnici espandibili (code, correlation ID). Messaggi e label centralizzati, senza framework i18n complesso finché la lingua è una.
- Lessico: un dispositivo registrato e non ancora adottato è "In attesa di adozione", non "aggiunto"; "Adottato" vuol dire preso in carico, non configurato (#96); una richiesta accodata non è "completata"; Offline non è "Errore" né "Spento".
- Avviso HTTP breve e solo dove pertinente (es. login, setup, endpoint). Data/ora nella timezone azienda o locale con valore assoluto accessibile; UTC in DB e protocollo (12.8).

### 6.2 Etichette di stato (Vincolante 11.2)

Stati separati per dominio, nessun campo di stato universale; management distinto da RDP, conformità, assistenza e debug.

| Dominio | Etichette UI | Stati tecnici (12.3, indicativi) |
|---|---|---|
| Presenza | Online (verde), Offline (neutro), Sconosciuto (neutro) | `online`, `offline`, `unknown` |
| Adozione (#96, #97) | In attesa di adozione; Adottato; Rifiutato, Revocato, Rimosso | `pending`; `registered`, `adopting`, `adopted`, `failed`; `rejected`, `revoked`, `removed` |
| Preparazione (#96, nella colonna Configurazione) | Da configurare (o Senza profilo), Configurazione postazione in corso, Configurazione postazione non riuscita | `registered`, `adopting`, `failed` |
| Configurazione | Applicata, In corso, In attesa di connessione, Riavvio richiesto, Nuovo accesso richiesto (06), Agent da aggiornare (06), Errore, Non supportata/Non verificata; Senza profilo (03) | `applied`, `pending/applying`, `pending_connection`, `pending_restart` (`pendingReboot`, `pendingLogout`), `error`, `unsupported/not_verified`, `no_profile/invalid` |
| Attività | In attesa, In esecuzione, Completata, Fallita, Scaduta/Annullata se supportato | `queued`, `dispatched`, `accepted`, `running`, `succeeded`, `failed`, `expired`, `skipped/cancelled`, `unknown/interrupted` |

"In attesa di adozione" è lifecycle, non connettività. Offline mai come errore o spento; ACK mai come applicazione riuscita. Corrispondenza puntuale etichette/stati e colori degli stati diversi da Online/Offline/Sconosciuto da congelare con i contratti (TM-06/07/08, §8).

### 6.3 Badge, card, grafici (Vincolante 11.2; `AGENTS.md` §6)

- Badge/dot discreti solo per stati, non ovunque; mai colorare intere righe; sempre colore + testo.
- Card solo per sintesi o blocchi realmente distinti (es. contatori Panoramica); dati in tabelle, liste, separatori, key-value.
- Nessun grafico decorativo, storico CPU/RAM continuo, trend fittizio, percentuale di salute non definita, grafico nei log; progresso solo se misurabile.
- Solo icone Lucide; niente emoji, icone custom superflue, animazioni decorative.

## 7 — Verifica UI

- Seguire AGENTS.md: CI e controlli pertinenti, smoke browser del percorso modificato se funzionale; nessuna matrice risoluzioni/screenshot/Playwright obbligatoria per un refactor grafico. Verificare pattern condivisi su un paio di contesti reali, focus, reduced motion e assenza di overflow, preservare ruolo, routing, query params, SSE, bozze e contratti. Screenshot redatti solo se utili.
- Non simulare dati o esiti; test non eseguiti dichiarati. Dopo integrazione autorizzata, rendere la funzionalità disponibile sullo stack dev. Feedback utente determina rifiniture successive; nessuna review finale automatica.
- Sequenza: #80 shell/token/motion, #81 panoramica/lista/DataTable, #82 dettaglio/editor, #83 attività/dialog/utenti/login. #80 prima delle altre; #81 base DataTable per #82/#83. Coordinare modifiche comuni, non toccare il dettaglio mentre #38/#39 sono in lavorazione. Non assegnare questa revisione insieme ad attività che editano gli stessi file.

## 8 — Punti aperti

1. Direzione UI premium definita in §§1–7 e issue #80–#83; validazione estetica e UX del maintainer sullo stack dev dopo implementazione.
2. Fissati in TM-06 (§2): accento indaco, `success`/`warning`, `--radius`, Geist, sidebar 256 px, metadata 12 px. Restano da fissare i colori degli stati diversi da Online/Offline/Sconosciuto (TM-07/08).
3. Versioni di React Router, Refine, TanStack Table e React Hook Form fissate in TM-06 (lockfile).
4. Il sistema UI è fissato in TM-06 (AppShell, token, componenti comuni); la lista dispositivi di TM-05 è stata portata su questi componenti.
5. Ruoli fissi confermati (TM-06); non specificata la visibilità per T/L di Applicazioni e Stato del server, per L della lista Profili e della voce Log.
6. Panoramica minima in TM-06 (§5.2), completata in TM-16; contatori da collegare alla lista filtrata quando la lista avrà i filtri. Paginazione 25/50/100 adottata.
7. Etichette UI mancanti per stati di 12.3: adozione `failed`, attività `unknown/interrupted`, aggregato "completata con errori", conformità.
8. Viewer di assistenza: GNOME Remote Desktop + guacd già integrati (#34–#37); limiti e prove residue in STATUS.md/#78. Nessuna riqualificazione del backend nella revisione UI.
9. Enrollment (02, 12.4): deciso nella slice 02 (credenziale temporanea limitata, token riusabile 24 h); lo "stato di attesa" è la riga In attesa di adozione della lista, aggiornata via SSE (#96).
10. Bozze/pubblicazione e rollback di configurazione (03.4) non introdotti salvo esigenza; duplicazione profili solo se confermata utile.
11. Proposte da confermare: azione "Pulisci dati locali" da console (06, solo A); UI e permessi del server RDS alternativo (04); cambio password iniziale degli utenti console su richiesta admin (10).
12. Mappa delle route: in §3.4, da estendere a ogni nuova schermata.
13. Fuori MVP: dark mode; tecnici limitati a gruppi di dispositivi (da rivalutare, 10).
