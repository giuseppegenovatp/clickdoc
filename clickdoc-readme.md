# ClickDoc

> Trasforma una sessione di navigazione nel browser in una guida strutturata con indice numerato, etichette in italiano e mascheratura automatica delle pagine sensibili.

[![Manifest](https://img.shields.io/badge/Manifest-V3-orange.svg)](https://developer.chrome.com/docs/extensions/mv3/) [![Version](https://img.shields.io/badge/Version-0.1.0-blue.svg)](#roadmap) [![License](https://img.shields.io/badge/License-MIT-green.svg)](#licenza)

---

## Panoramica

**ClickDoc** è un'estensione browser basata su **Manifest V3** progettata per registrare i passaggi principali di un percorso web (link, pulsanti, invii di form) e raccoglierli in un documento ordinato. L'obiettivo è ridurre gli errori tipici delle guide generate automaticamente — come indici incompleti, etichette miste in inglese/italiano e dati sensibili esposti negli screenshot.

### Funzionalità principali

* **Indice sempre coerente**: rinumerazione automatica dei passaggi in fase di esportazione, senza buchi o duplicati.
* **Normalizzazione delle etichette**: traduzione e pulizia delle azioni più comuni (es. *Proceed to checkout* → *Procedi all'ordine*).
* **Privacy by default**: toggle attivo di fabbrica per omettere schermate e mascherare URL su pagine sensibili (`checkout`, `payment`, `billing`, `signin`, `login`, `account`, `wallet`).
* **Permessi essenziali**: richiede unicamente `activeTab`, `tabs`, `storage` e `downloads`.
* **Controllo dal popup**: avvio/arresto registrazione, contatore passaggi, anteprima dell'indice, svuotamento rapido ed esportazione.

---

## Installazione (Modalità sviluppatore)

1. Scarica l'archivio `clickdoc-extension-v1.zip` dalla sezione **Releases** di questo repository ed estrailo in una cartella locale.
2. Apri il browser e raggiungi la pagina delle estensioni:
   * Google Chrome: `chrome://extensions`
   * Microsoft Edge: `edge://extensions`
3. Attiva **Modalità sviluppatore** (in alto a destra).
4. Clicca su **Carica estensione non pacchettizzata** e seleziona la cartella `clickdoc-extension`.

---

## Utilizzo

1. Clicca sull'icona di **ClickDoc** nella barra del browser.
2. Verifica che l'opzione **Maschera pagine sensibili (checkout/login)** sia attiva se intendi condividere il risultato.
3. Premi **Avvia** e naviga sul flusso da documentare.
4. Premi **Ferma** al termine della sessione.
5. Controlla l'anteprima dell'indice nel popup e clicca su **Esporta guida** per salvare `clickdoc-guida.json`.

---

## Struttura del progetto

```text
clickdoc-extension/
├── manifest.json     # Configurazione Manifest V3, permessi e content script
├── background.js     # Service worker: stato, normalizzazione, privacy, export
├── content.js        # Intercettazione dei click su elementi interattivi
├── popup.html        # Interfaccia del popup
├── popup.css         # Stili del popup
├── popup.js          # Logica di controllo e anteprima dell'indice
└── README.md         # Documentazione del pacchetto
```

---

## Sicurezza e privacy

* **Elaborazione locale**: lo stato della sessione e i passaggi registrati vengono salvati tramite `chrome.storage.local`.
* **Revisione pre-condivisione**: anche con la mascheratura automatica attiva, è consigliato ispezionare il file esportato prima della pubblicazione per verificare l'assenza di dati personali, riferimenti d'ordine o codici promozionali.
* **Formato di esportazione attuale**: la versione `0.1.0` genera `clickdoc-guida.json` (indice, timestamp, URL e schermate in base64 ove consentito).

---

## Roadmap

* \[ \] Esportazione diretta in **PDF** impaginato con indice cliccabile e copertina.
* \[ \] Mascheratura selettiva di campi/regioni DOM prima della cattura.
* \[ \] Dizionario estendibile per la traduzione delle etichette UI.
* \[ \] Pubblicazione pacchettizzata sugli store ufficiali previa revisione delle informative privacy.

---

## Contributi e segnalazioni

Segnalazioni di bug, suggerimenti sulle regole di traduzione o miglioramenti all'esportazione sono benvenuti tramite **Issues** o **Pull Request**.

## Licenza

Distribuito sotto licenza **MIT**.