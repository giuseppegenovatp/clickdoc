// ClickDoc 1.3 - Popup Controller (NO window.confirm/alert!)

import { getGuide, getStepsForGuide } from "./shared/db.js";
import { exportGuideJson, makeFilename, triggerDownload } from "./shared/exporters.js";
import { isRestrictedUrl } from "./shared/utils.js";

const $ = (id) => document.getElementById(id);

let currentState = null;
let currentTab = null;
let pendingConfirmAction = null;

function showAlert(text, kind = "warn") {
  const box = $("alertBox");
  if (!text) {
    box.classList.add("hidden");
    box.textContent = "";
    return;
  }
  box.textContent = text;
  box.className = `alert ${kind === "error" ? "error" : kind === "ok" ? "ok" : ""}`;
}

function showInlineConfirm(text, onConfirm) {
  pendingConfirmAction = onConfirm;
  $("confirmText").textContent = text;
  $("confirmBox").classList.remove("hidden");
}

function hideInlineConfirm() {
  pendingConfirmAction = null;
  $("confirmBox").classList.add("hidden");
}

function parseQualityValue() {
  const [q, mw] = String($("qualitySelect").value || "0.82|1600").split("|");
  return { captureQuality: Number(q) || 0.82, captureMaxWidth: Number(mw) || 1600 };
}

function renderState(state) {
  currentState = state || { status: "idle", stepCount: 0 };
  const pill = $("statusPill");
  pill.className = "status-pill";

  $("viewIdle").classList.add("hidden");
  $("viewRecording").classList.add("hidden");
  $("viewPaused").classList.add("hidden");
  hideInlineConfirm();

  if (currentState.status === "recording") {
    pill.textContent = "REC";
    pill.classList.add("recording");
    $("viewRecording").classList.remove("hidden");
    $("recCount").textContent = String(currentState.stepCount || 0);
    $("recTitle").textContent = currentState.title || "Nuova Guida ClickDoc";
    $("recLastStep").textContent = currentState.lastStepTitle
      ? `Ultimo: ${currentState.lastStepTitle}`
      : "Fai clic sugli elementi della pagina per catturare il primo passaggio.";
  } else if (currentState.status === "paused") {
    pill.textContent = "In pausa";
    pill.classList.add("paused");
    $("viewPaused").classList.remove("hidden");
    $("pausedCount").textContent = String(currentState.stepCount || 0);
    if (document.activeElement !== $("pausedTitleInput")) {
      $("pausedTitleInput").value = currentState.title || "Nuova Guida ClickDoc";
    }
    $("pausedLastStep").textContent = currentState.stepCount > 0
      ? `Ultimo passo: ${currentState.lastStepTitle || "—"} · Salvata in locale nella Libreria.`
      : "Nessun passaggio salvato in questa bozza.";
  } else {
    pill.textContent = "Pronto";
    $("viewIdle").classList.remove("hidden");
    $("chkAutoEditor").checked = currentState.autoOpenEditorOnStop !== false;
    $("chkAutoRedactPwd").checked = currentState.autoRedactPasswords !== false;
    const matchVal = `${currentState.captureQuality || 0.82}|${currentState.captureMaxWidth || 1600}`;
    const opt = Array.from($("qualitySelect").options).find((o) => o.value === matchVal);
    if (opt) $("qualitySelect").value = matchVal;
  }

  if (currentState.lastError) {
    showAlert(currentState.lastError, "error");
  } else if (currentTab && isRestrictedUrl(currentTab.url) && currentState.status !== "paused") {
    showAlert("Questa è una pagina di sistema di Chrome: apri un sito http:// o https:// per registrare i clic.", "warn");
  }
}

async function sendMsg(msg) {
  return await chrome.runtime.sendMessage(msg);
}

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  currentTab = tab || null;

  const res = await sendMsg({ type: "GET_STATE" });
  if (res?.ok) renderState(res.state);

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "STATE_CHANGED" && msg.state) {
      renderState(msg.state);
    }
  });
}

// --- Idle actions ---
$("btnStartNew").addEventListener("click", async () => {
  showAlert("");
  if (currentTab && isRestrictedUrl(currentTab.url)) {
    showAlert("Non posso registrare su questa scheda di Chrome. Vai prima su un normale sito web (http/https).", "error");
    return;
  }
  const { captureQuality, captureMaxWidth } = parseQualityValue();
  const res = await sendMsg({
    type: "START_NEW_SESSION",
    title: $("newTitleInput").value.trim() || "Nuova Guida ClickDoc",
    tabId: currentTab?.id,
    captureQuality,
    captureMaxWidth,
    autoOpenEditorOnStop: $("chkAutoEditor").checked,
    autoRedactPasswords: $("chkAutoRedactPwd").checked
  });
  if (res?.ok) {
    renderState(res.state);
    if (res.warning) showAlert(res.warning, "warn");
    else window.close();
  } else {
    showAlert(res?.error || "Impossibile avviare la registrazione.", "error");
  }
});

$("qualitySelect").addEventListener("change", () => {
  sendMsg({ type: "UPDATE_SETTINGS", ...parseQualityValue() });
});
$("chkAutoEditor").addEventListener("change", () => {
  sendMsg({ type: "UPDATE_SETTINGS", autoOpenEditorOnStop: $("chkAutoEditor").checked });
});
$("chkAutoRedactPwd").addEventListener("change", () => {
  sendMsg({ type: "UPDATE_SETTINGS", autoRedactPasswords: $("chkAutoRedactPwd").checked });
});

$("btnOpenLibraryIdle").addEventListener("click", async () => {
  await sendMsg({ type: "OPEN_EDITOR" });
  window.close();
});

// --- Recording actions ---
$("btnStopAndEdit").addEventListener("click", async () => {
  await sendMsg({ type: "STOP_SESSION", openEditor: true });
  window.close();
});

$("btnPause").addEventListener("click", async () => {
  const res = await sendMsg({ type: "PAUSE_SESSION" });
  if (res?.state) renderState(res.state);
});

$("btnManualSnap").addEventListener("click", async () => {
  if (!currentTab || isRestrictedUrl(currentTab.url)) {
    showAlert("Apri una pagina web normale per scattare un'istantanea.", "error");
    return;
  }
  $("btnManualSnap").disabled = true;
  const res = await sendMsg({
    type: "CAPTURE_STEP",
    manual: true,
    tabId: currentTab.id,
    payload: {
      title: `Istantanea: ${currentTab.title || "Pagina web"}`.slice(0, 80),
      url: currentTab.url || "",
      pageTitle: currentTab.title || "",
      element: { tag: "page", text: "", label: currentTab.title || "", selector: "", role: "" },
      viewport: { width: currentTab.width || 0, height: currentTab.height || 0 },
      click: { x: 0.5, y: 0.5, visible: false, style: "pulse" }
    }
  });
  $("btnManualSnap").disabled = false;
  if (res?.ok) {
    renderState(res.state);
    showAlert(`Passaggio #${res.stepCount} salvato!`, "ok");
  } else {
    showAlert(res?.error || "Impossibile catturare la pagina in questo momento.", "error");
  }
});

$("btnUndoRec").addEventListener("click", async () => {
  const res = await sendMsg({ type: "UNDO_LAST_STEP" });
  if (res?.ok) {
    renderState(res.state);
    showAlert(res.removed ? "Ultimo passaggio rimosso." : "Nessun passaggio da annullare.", "ok");
  }
});

$("btnDiscardAskRec").addEventListener("click", () => {
  showInlineConfirm("Eliminare tutti i passaggi della registrazione corrente?", async () => {
    const res = await sendMsg({ type: "DISCARD_SESSION" });
    if (res?.ok) renderState(res.state);
  });
  // Switch confirm box visibility inside paused view workaround? Move confirmBox dynamically
  $("viewRecording").appendChild($("confirmBox"));
});

// --- Paused actions ---
let titleTimer = null;
$("pausedTitleInput").addEventListener("input", () => {
  clearTimeout(titleTimer);
  titleTimer = setTimeout(() => {
    sendMsg({ type: "UPDATE_SETTINGS", title: $("pausedTitleInput").value });
  }, 250);
});

$("btnOpenEditorPaused").addEventListener("click", async () => {
  await sendMsg({ type: "OPEN_EDITOR", guideId: currentState?.activeGuideId });
  window.close();
});

$("btnResume").addEventListener("click", async () => {
  showAlert("");
  if (currentTab && isRestrictedUrl(currentTab.url)) {
    showAlert("Apri prima un sito web (http/https) per riprendere la registrazione.", "error");
    return;
  }
  const res = await sendMsg({
    type: "RESUME_SESSION",
    guideId: currentState?.activeGuideId,
    tabId: currentTab?.id
  });
  if (res?.ok) {
    renderState(res.state);
    if (res.warning) showAlert(res.warning, "warn");
    else window.close();
  }
});

$("btnNewFromPaused").addEventListener("click", () => {
  const count = currentState?.stepCount || 0;
  if (count > 0) {
    $("viewPaused").appendChild($("confirmBox"));
    showInlineConfirm(
      `La guida attuale (${count} passi) resterà salvata in Libreria. Vuoi iniziare una nuova registrazione da zero?`,
      async () => {
        if (currentTab && isRestrictedUrl(currentTab.url)) {
          hideInlineConfirm();
          showAlert("Apri prima un sito web (http/https) per avviare la nuova registrazione.", "error");
          return;
        }
        const res = await sendMsg({
          type: "START_NEW_SESSION",
          title: "Nuova Guida ClickDoc",
          tabId: currentTab?.id
        });
        if (res?.ok) {
          renderState(res.state);
          if (!res.warning) window.close();
        }
      }
    );
  } else {
    sendMsg({ type: "START_NEW_SESSION", title: "Nuova Guida ClickDoc", tabId: currentTab?.id }).then((res) => {
      if (res?.ok && !res.warning) window.close();
    });
  }
});

$("btnQuickJson").addEventListener("click", async () => {
  if (!currentState?.activeGuideId) return;
  const guide = await getGuide(currentState.activeGuideId);
  const steps = await getStepsForGuide(currentState.activeGuideId);
  if (!guide || steps.length === 0) {
    showAlert("Non ci sono passaggi da esportare.", "warn");
    return;
  }
  $("btnQuickJson").disabled = true;
  $("btnQuickJson").textContent = "Esporto...";
  try {
    const jsonObj = await exportGuideJson(guide, steps, {
      quality: currentState.captureQuality || 0.84,
      maxWidth: currentState.captureMaxWidth || 1600,
      bakeVisualAnnotations: true
    });
    triggerDownload(
      JSON.stringify(jsonObj, null, 2),
      makeFilename(guide.title, "json"),
      "application/json"
    );
    showAlert("JSON esportato in locale!", "ok");
  } catch (err) {
    showAlert(err?.message || "Errore durante l'esportazione.", "error");
  } finally {
    $("btnQuickJson").disabled = false;
    $("btnQuickJson").textContent = "Esporta JSON rapido";
  }
});

$("btnDiscardAskPaused").addEventListener("click", () => {
  $("viewPaused").appendChild($("confirmBox"));
  showInlineConfirm("Eliminare definitivamente questa bozza e i suoi screenshot?", async () => {
    const res = await sendMsg({ type: "DISCARD_SESSION" });
    if (res?.ok) renderState(res.state);
  });
});

$("confirmCancel").addEventListener("click", hideInlineConfirm);
$("confirmYes").addEventListener("click", async () => {
  const fn = pendingConfirmAction;
  hideInlineConfirm();
  if (fn) await fn();
});

init();
