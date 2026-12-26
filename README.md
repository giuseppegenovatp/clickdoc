# ClickDoc Recorder v1.3 (Manifest V3)

Estensione Chrome **100% locale** (nessun server, nessuna libreria esterna) per registrare guide passo-passo, oscurare dati sensibili in modo definitivo, correggere screenshot/percorsi ed esportare in JSON (`clickdoc-v1`), HTML autonomo, PDF/Stampa e Markdown.

## Cosa risolve la v1.2
1. **Fine registrazione chiara:** cliccando **Stop & Modifica** (dal popup o dalla barra flottante sulla pagina) si apre subito l'Editor completo con tutti i passaggi pronti per modifica, censura ed esportazione.
2. **Separazione netta tra "Riprendi" e "Nuova guida":**
   - **Avvia nuova registrazione / Nuova da zero** crea una nuova guida pulita da 0 passaggi senza mai accodarsi alla vecchia sessione. La vecchia guida resta al sicuro nella **Libreria locale**.
   - **Riprendi questa** continua ad aggiungere passaggi alla guida attuale.
3. **Editor completo integrato (`editor.html`) su Canvas HTML5:**
   - **Oscura (`R`)**: rettangolo nero opaco distruttivo.
   - **Pixelizza (`B`)**: mosaico pixel distruttivo (intensità regolabile 6–36 px).
   - **Sposta clic (`C`)**: riposiziona il marker arancione numerato (anche via coordinate X%/Y% o stile Cerchio/Anello/Solo punto).
   - **Evidenzia (`H`)**, **Freccia (`A`)**, **Etichetta testo (`T`)**.
   - **Annulla / Ripristina** (`Ctrl+Z` / `Ctrl+Y`), **Riordina passaggi** (drag & drop o frecce ↑/↓), **Aggiungi immagini dal PC**, **Importa JSON `clickdoc-v1`** (compatibile anche con v1.0).
   - **Privacy reale:** all'esportazione (o subito col tasto *Applica oscuramenti permanentemente*) le coperture nere e la pixelatura vengono impresse direttamente nei pixel dell'immagine esportata, senza lasciare i dati originali sotto.
   - **Auto-oscuramento campi password:** quando clicchi un `<input type="password">`, la registrazione non legge mai il valore e applica automaticamente un rettangolo nero sopra il campo (disattivabile nel popup).
4. **Storage su IndexedDB + `unlimitedStorage`:** niente più limite di 10 MB di `chrome.storage.local` quando registri tante schermate.
5. **Barra HUD isolata in Shadow DOM:** si nasconde automaticamente durante lo scatto per non sporcare gli screenshot, è trascinabile, ha i tasti **Scatta**, **Annulla**, **Pausa/Riprendi** e **Stop & Modifica**.

## Installazione / Aggiornamento in Chrome
1. Estrai lo zip `clickdoc-v1.3.zip` in una cartella fissa (es. `Documenti/clickdoc-v1.3`).
2. Apri `chrome://extensions/` in Chrome.
3. Attiva **Modalità sviluppatore** (in alto a destra).
4. Rimuovi o disattiva eventuali vecchie copie v1.0 caricate da un'altra cartella per evitare conflitti.
5. Clicca **Carica estensione non pacchettizzata** e seleziona la cartella `clickdoc-v1.3`.
6. Ricarica le schede web già aperte se vuoi registrare subito su di esse.

## Scorciatoie nell'Editor
- `V`: Seleziona / Sposta / Ridimensiona
- `C`: Riposiziona marker del clic
- `R`: Rettangolo nero (oscura dati)
- `B`: Pixelizza (blur a blocchi)
- `H`: Evidenzia area
- `A`: Freccia / percorso
- `T`: Etichetta di testo
- `Ctrl+Z` / `Ctrl+Y`: Annulla / Ripristina
- `Canc` / `Backspace`: Elimina annotazione selezionata
