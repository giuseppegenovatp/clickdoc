// ClickDoc 1.3 - Manifest V3 Background Service Worker

import {
  getSessionState,
  setSessionState,
  createGuide,
  getGuide,
  updateGuide,
  deleteGuide,
  getStepsForGuide,
  addStep,
  deleteLastStep
} from "./shared/db.js";
import { isRestrictedUrl, blobToDataUrl } from "./shared/utils.js";

let captureInFlight = false;
let lastCaptureTs = 0;

async function updateBadge(state) {
  try {
    if (state.status === "recording") {
      await chrome.action.setBadgeBackgroundColor({ color: "#dc2626" });
      await chrome.action.setBadgeText({ text: String(state.stepCount || 0) });
      await chrome.action.setTitle({ title: `ClickDoc REC (${state.stepCount || 0} passaggi)` });
    } else if (state.status === "paused") {
      await chrome.action.setBadgeBackgroundColor({ color: "#d97706" });
      await chrome.action.setBadgeText({ text: "II" });
      await chrome.action.setTitle({ title: `ClickDoc in pausa (${state.stepCount || 0} passaggi)` });
    } else {
      await chrome.action.setBadgeText({ text: "" });
      await chrome.action.setTitle({ title: "ClickDoc Recorder 1.3" });
    }
  } catch {
    // Ignore badge errors during lifecycle events
  }
}

async function broadcastToExtensionPages(state) {
  try {
    await chrome.runtime.sendMessage({ type: "STATE_CHANGED", state });
  } catch {
    // No popup/editor open — normal
  }
}

async function sendStateToTab(tabId, state) {
  if (!tabId) return;
  try {
    await chrome.tabs.sendMessage(tabId, { type: "SYNC_HUD", state });
  } catch {
    // Content script not injected or restricted page
  }
}

async function broadcastStateToHttpTabs(state) {
  const tabs = await chrome.tabs.query({ url: ["http://*/*", "https://*/*"] });
  await Promise.allSettled(tabs.map((t) => sendStateToTab(t.id, state)));
}

async function ensureContentScript(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || isRestrictedUrl(tab.url)) {
      return { ok: false, error: "Su questa pagina Chrome blocca le estensioni (apri un sito http:// o https://)." };
    }
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content.js"]
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `Impossibile collegarsi alla pagina: ${err?.message || "pagina protetta"}` };
  }
}

async function compressDataUrl(dataUrl, maxWidth = 1600, quality = 0.82) {
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    const scale = maxWidth && bitmap.width > maxWidth ? maxWidth / bitmap.width : 1;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const outBlob = await canvas.convertToBlob({ type: "image/jpeg", quality });
    return await blobToDataUrl(outBlob);
  } catch {
    // Fallback to raw capture if OffscreenCanvas fails
    return dataUrl;
  }
}

async function openEditorTab(guideId = null) {
  const query = guideId ? `?guideId=${encodeURIComponent(guideId)}` : "";
  const url = chrome.runtime.getURL(`editor.html${query}`);
  const baseEditorUrl = chrome.runtime.getURL("editor.html");

  const tabs = await chrome.tabs.query({});
  const existing = tabs.find((t) => t.url && t.url.startsWith(baseEditorUrl));
  if (existing && existing.id !== undefined) {
    await chrome.tabs.update(existing.id, { url, active: true });
    if (existing.windowId !== undefined) {
      await chrome.windows.update(existing.windowId, { focused: true });
    }
    return existing;
  }
  return await chrome.tabs.create({ url });
}

async function cleanupEmptyPreviousGuide(prevGuideId) {
  if (!prevGuideId) return;
  try {
    const steps = await getStepsForGuide(prevGuideId);
    if (steps.length === 0) {
      await deleteGuide(prevGuideId);
    }
  } catch {
    // ignore cleanup failures
  }
}

async function handleStartNewSession(msg) {
  const prevState = await getSessionState();
  // Keep previous guide safely in Library if it had steps; clean up only if empty
  await cleanupEmptyPreviousGuide(prevState.activeGuideId);

  const title = String(msg.title || "Nuova Guida ClickDoc").trim() || "Nuova Guida ClickDoc";
  const quality = Number(msg.captureQuality) || prevState.captureQuality || 0.82;
  const maxWidth = Number(msg.captureMaxWidth) || prevState.captureMaxWidth || 1600;
  const autoOpenEditorOnStop =
    typeof msg.autoOpenEditorOnStop === "boolean" ? msg.autoOpenEditorOnStop : prevState.autoOpenEditorOnStop;
  const autoRedactPasswords =
    typeof msg.autoRedactPasswords === "boolean" ? msg.autoRedactPasswords : prevState.autoRedactPasswords;

  const guide = await createGuide(title, "");
  const nextState = await setSessionState({
    status: "recording",
    activeGuideId: guide.id,
    title: guide.title,
    stepCount: 0,
    startedAt: new Date().toISOString(),
    captureQuality: quality,
    captureMaxWidth: maxWidth,
    autoOpenEditorOnStop,
    autoRedactPasswords,
    lastError: null,
    lastStepTitle: ""
  });

  let injectWarning = null;
  if (msg.tabId) {
    const inj = await ensureContentScript(msg.tabId);
    if (!inj.ok) {
      injectWarning = inj.error;
      await setSessionState({ lastError: inj.error });
    } else {
      await sendStateToTab(msg.tabId, nextState);
    }
  }

  await updateBadge(nextState);
  await broadcastToExtensionPages(nextState);
  return { ok: true, state: nextState, warning: injectWarning };
}

async function handleResumeSession(msg) {
  const current = await getSessionState();
  let guideId = msg.guideId || current.activeGuideId;
  let guide = guideId ? await getGuide(guideId) : null;

  if (!guide) {
    return await handleStartNewSession(msg);
  }

  const steps = await getStepsForGuide(guide.id);
  const nextState = await setSessionState({
    status: "recording",
    activeGuideId: guide.id,
    title: guide.title,
    stepCount: steps.length,
    lastError: null
  });

  let tabId = msg.tabId;
  if (!tabId) {
    // Pick most recent active normal web tab
    const tabs = await chrome.tabs.query({ currentWindow: true, url: ["http://*/*", "https://*/*"] });
    const webTab = tabs
      .filter((t) => !isRestrictedUrl(t.url))
      .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
    if (webTab) {
      tabId = webTab.id;
      if (msg.focusTab) {
        await chrome.tabs.update(webTab.id, { active: true });
      }
    }
  }

  let injectWarning = null;
  if (tabId) {
    const inj = await ensureContentScript(tabId);
    if (!inj.ok) {
      injectWarning = inj.error;
    } else {
      await sendStateToTab(tabId, nextState);
    }
  } else {
    injectWarning = "Apri un sito web (http/https) per continuare a registrare.";
  }

  await updateBadge(nextState);
  await broadcastStateToHttpTabs(nextState);
  await broadcastToExtensionPages(nextState);
  return { ok: true, state: nextState, warning: injectWarning };
}

async function handlePauseSession() {
  const nextState = await setSessionState({ status: "paused", lastError: null });
  await updateBadge(nextState);
  await broadcastStateToHttpTabs(nextState);
  await broadcastToExtensionPages(nextState);
  return { ok: true, state: nextState };
}

async function handleStopSession(msg) {
  const current = await getSessionState();
  const guideId = current.activeGuideId;
  const shouldOpen =
    typeof msg.openEditor === "boolean" ? msg.openEditor : current.autoOpenEditorOnStop !== false;

  const steps = guideId ? await getStepsForGuide(guideId) : [];
  const nextState = await setSessionState({
    status: "paused",
    stepCount: steps.length,
    lastError: null
  });

  await updateBadge(nextState);
  await broadcastStateToHttpTabs(nextState);
  await broadcastToExtensionPages(nextState);

  if (shouldOpen) {
    await openEditorTab(guideId);
  }
  return { ok: true, state: nextState, guideId };
}

async function handleDiscardSession() {
  const current = await getSessionState();
  if (current.activeGuideId) {
    await deleteGuide(current.activeGuideId);
  }
  const nextState = await setSessionState({
    status: "idle",
    activeGuideId: null,
    title: "Nuova Guida ClickDoc",
    stepCount: 0,
    startedAt: null,
    lastError: null,
    lastStepTitle: ""
  });
  await updateBadge(nextState);
  await broadcastStateToHttpTabs(nextState);
  await broadcastToExtensionPages(nextState);
  return { ok: true, state: nextState };
}

async function handleCaptureStep(msg, sender) {
  const state = await getSessionState();
  if (state.status !== "recording" || !state.activeGuideId) {
    return { ok: false, error: "Nessuna registrazione attiva." };
  }

  const now = Date.now();
  if (captureInFlight || (!msg.manual && now - lastCaptureTs < 240)) {
    return { ok: false, skipped: true };
  }

  let tab = sender?.tab;
  if (!tab && msg.tabId) {
    try { tab = await chrome.tabs.get(msg.tabId); } catch { tab = null; }
  }
  if (!tab || isRestrictedUrl(tab.url)) {
    const errText = "Impossibile catturare questa pagina di sistema.";
    await setSessionState({ lastError: errText });
    return { ok: false, error: errText };
  }

  captureInFlight = true;
  lastCaptureTs = now;

  try {
    const rawDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "jpeg",
      quality: Math.round((state.captureQuality || 0.82) * 100)
    });

    const image = await compressDataUrl(
      rawDataUrl,
      state.captureMaxWidth || 1600,
      state.captureQuality || 0.82
    );

    const payload = msg.payload || {};
    const autoAnnotations = [];
    if (state.autoRedactPasswords && payload.autoRedactRect) {
      autoAnnotations.push({
        id: `ann_${Date.now()}_pwd`,
        type: "redact",
        x: payload.autoRedactRect.x,
        y: payload.autoRedactRect.y,
        w: payload.autoRedactRect.w,
        h: payload.autoRedactRect.h,
        color: "#090909"
      });
    }

    const { step, stepCount } = await addStep(state.activeGuideId, {
      title: payload.title || (msg.manual ? "Istantanea schermo" : "Azione registrata"),
      description: payload.description || "",
      url: payload.url || tab.url || "",
      pageTitle: payload.pageTitle || tab.title || "",
      timestamp: new Date().toISOString(),
      element: payload.element || {},
      viewport: payload.viewport || { width: tab.width || 0, height: tab.height || 0 },
      click: payload.click || { x: 0.5, y: 0.5, visible: !msg.manual, style: "pulse" },
      annotations: autoAnnotations,
      originalImage: image
    });

    const nextState = await setSessionState({
      stepCount,
      lastStepTitle: step.title,
      lastError: null
    });

    await updateBadge(nextState);
    await broadcastStateToHttpTabs(nextState);
    await broadcastToExtensionPages(nextState);
    return { ok: true, stepCount, stepId: step.id, state: nextState };
  } catch (err) {
    const errText = `Errore acquisizione: ${err?.message || "sconosciuto"}`;
    await setSessionState({ lastError: errText });
    return { ok: false, error: errText };
  } finally {
    captureInFlight = false;
  }
}

async function handleUndoLastStep() {
  const state = await getSessionState();
  if (!state.activeGuideId) return { ok: false, error: "Nessuna sessione attiva." };
  const { removed, stepCount } = await deleteLastStep(state.activeGuideId);
  const steps = await getStepsForGuide(state.activeGuideId);
  const nextState = await setSessionState({
    stepCount,
    lastStepTitle: steps[steps.length - 1]?.title || ""
  });
  await updateBadge(nextState);
  await broadcastStateToHttpTabs(nextState);
  await broadcastToExtensionPages(nextState);
  return { ok: true, removed: Boolean(removed), stepCount, state: nextState };
}

chrome.runtime.onInstalled.addListener(async () => {
  const state = await getSessionState();
  await updateBadge(state);
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getSessionState();
  await updateBadge(state);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (changeInfo.status !== "complete" || !tab?.url || isRestrictedUrl(tab.url)) return;
  const state = await getSessionState();
  if (state.status === "recording") {
    await sendStateToTab(tabId, state);
  }
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  const state = await getSessionState();
  if (state.status === "recording" || state.status === "paused") {
    await sendStateToTab(tabId, state);
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    switch (msg?.type) {
      case "GET_STATE": {
        const state = await getSessionState();
        // Sync stepCount with IndexedDB reality
        if (state.activeGuideId) {
          const steps = await getStepsForGuide(state.activeGuideId);
          if (steps.length !== state.stepCount) {
            const fixed = await setSessionState({
              stepCount: steps.length,
              lastStepTitle: steps[steps.length - 1]?.title || ""
            });
            await updateBadge(fixed);
            return { ok: true, state: fixed };
          }
        }
        return { ok: true, state };
      }
      case "UPDATE_SETTINGS": {
        const allowed = {};
        if (typeof msg.title === "string") {
          allowed.title = msg.title.trim() || "Nuova Guida ClickDoc";
          const st = await getSessionState();
          if (st.activeGuideId) {
            await updateGuide(st.activeGuideId, { title: allowed.title });
          }
        }
        if (typeof msg.captureQuality === "number") allowed.captureQuality = msg.captureQuality;
        if (typeof msg.captureMaxWidth === "number") allowed.captureMaxWidth = msg.captureMaxWidth;
        if (typeof msg.autoOpenEditorOnStop === "boolean") allowed.autoOpenEditorOnStop = msg.autoOpenEditorOnStop;
        if (typeof msg.autoRedactPasswords === "boolean") allowed.autoRedactPasswords = msg.autoRedactPasswords;
        const nextState = await setSessionState(allowed);
        await broadcastToExtensionPages(nextState);
        return { ok: true, state: nextState };
      }
      case "START_NEW_SESSION":
        return await handleStartNewSession(msg);
      case "RESUME_SESSION":
        return await handleResumeSession(msg);
      case "PAUSE_SESSION":
        return await handlePauseSession();
      case "STOP_SESSION":
        return await handleStopSession(msg);
      case "DISCARD_SESSION":
        return await handleDiscardSession();
      case "CAPTURE_STEP":
        return await handleCaptureStep(msg, sender);
      case "UNDO_LAST_STEP":
        return await handleUndoLastStep();
      case "OPEN_EDITOR": {
        const st = await getSessionState();
        await openEditorTab(msg.guideId || st.activeGuideId);
        return { ok: true };
      }
      case "SET_ACTIVE_GUIDE": {
        const guide = msg.guideId ? await getGuide(msg.guideId) : null;
        if (!guide) return { ok: false, error: "Guida non trovata." };
        const steps = await getStepsForGuide(guide.id);
        const nextState = await setSessionState({
          activeGuideId: guide.id,
          title: guide.title,
          stepCount: steps.length,
          status: "paused",
          lastStepTitle: steps[steps.length - 1]?.title || ""
        });
        await updateBadge(nextState);
        await broadcastToExtensionPages(nextState);
        return { ok: true, state: nextState };
      }
      default:
        return { ok: false, error: "Comando sconosciuto." };
    }
  })()
    .then(sendResponse)
    .catch((err) => sendResponse({ ok: false, error: err?.message || "Errore interno" }));

  return true; // keep async response channel open
});
