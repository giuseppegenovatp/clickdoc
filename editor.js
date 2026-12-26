// ClickDoc 1.3 - Full Local Screenshot & Guide Editor

import {
  getSessionState,
  createGuide,
  getGuide,
  updateGuide,
  listGuides,
  deleteGuide,
  duplicateGuide,
  getStepsForGuide,
  updateStep,
  replaceStepsOrder,
  importGuideObject
} from "./shared/db.js";
import {
  loadImageElement,
  renderStepOnCanvas,
  renderStepToDataUrl,
  flattenPrivacyRedactions,
  measureLabel,
  ACCENT
} from "./shared/render.js";
import {
  exportGuideJson,
  exportStandaloneHtml,
  exportMarkdown,
  makeFilename,
  triggerDownload
} from "./shared/exporters.js";
import { uid, clamp, formatDateIT, escapeHtml } from "./shared/utils.js";

const $ = (id) => document.getElementById(id);

const TOOL_LABELS = {
  redact: "Oscura nero",
  blur: "Pixelizza",
  highlight: "Evidenzia",
  arrow: "Freccia",
  label: "Etichetta"
};

let currentGuide = null;
let steps = [];
let currentStepIndex = 0;
let activeTool = "select"; // select | click | redact | blur | highlight | arrow | label
let selectedAnnId = null; // null | "__click__" | ann.id
let zoomMode = "fit"; // "fit" | number (0.25 .. 2.5)
let imgCache = new Map(); // step.id -> { src, img }

// Per-step undo/redo history
let undoStacks = new Map(); // step.id -> [{ annotations, click }]
let redoStacks = new Map();

// Canvas interaction state
let dragState = null;
let dragStepSourceIdx = null;
let currentDecodedImg = null;
let confirmAction = null;

const canvas = $("editorCanvas");
const ctx = canvas.getContext("2d");

function showToast(text, duration = 2200) {
  const t = $("toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.remove("show"), duration);
}

function setSaveStatus(text, isSaving = false) {
  const el = $("saveStatus");
  el.textContent = text;
  el.style.color = isSaving ? "#fcd34d" : "#4ade80";
}

function currentStep() {
  return steps[currentStepIndex] || null;
}

function openModal(id) {
  $(id).classList.remove("hidden");
}
function closeModal(id) {
  $(id).classList.add("hidden");
}

function askConfirm(title, text, onYes) {
  $("confirmModalTitle").textContent = title;
  $("confirmModalText").textContent = text;
  confirmAction = onYes;
  openModal("confirmModal");
}

// --- History ---
function pushHistory(step) {
  if (!step) return;
  const stack = undoStacks.get(step.id) || [];
  stack.push(structuredClone({ annotations: step.annotations || [], click: step.click }));
  if (stack.length > 35) stack.shift();
  undoStacks.set(step.id, stack);
  redoStacks.set(step.id, []);
  updateUndoButtons();
}

function updateUndoButtons() {
  const s = currentStep();
  const u = s ? (undoStacks.get(s.id) || []).length : 0;
  const r = s ? (redoStacks.get(s.id) || []).length : 0;
  $("btnUndo").disabled = u === 0;
  $("btnRedo").disabled = r === 0;
}

async function doUndo() {
  const s = currentStep();
  if (!s) return;
  const u = undoStacks.get(s.id) || [];
  if (u.length === 0) return;
  const r = redoStacks.get(s.id) || [];
  r.push(structuredClone({ annotations: s.annotations || [], click: s.click }));
  redoStacks.set(s.id, r);
  const prev = u.pop();
  s.annotations = prev.annotations;
  s.click = prev.click;
  selectedAnnId = null;
  await persistCurrentStep();
  refreshAllForCurrentStep();
}

async function doRedo() {
  const s = currentStep();
  if (!s) return;
  const r = redoStacks.get(s.id) || [];
  if (r.length === 0) return;
  const u = undoStacks.get(s.id) || [];
  u.push(structuredClone({ annotations: s.annotations || [], click: s.click }));
  undoStacks.set(s.id, u);
  const next = r.pop();
  s.annotations = next.annotations;
  s.click = next.click;
  selectedAnnId = null;
  await persistCurrentStep();
  refreshAllForCurrentStep();
}

// --- Persistence ---
async function persistCurrentStep() {
  const s = currentStep();
  if (!s) return;
  setSaveStatus("Salvataggio...", true);
  await updateStep(s);
  setSaveStatus("Salvato in locale");
}

async function persistGuideMeta(patch) {
  if (!currentGuide) return;
  setSaveStatus("Salvataggio...", true);
  currentGuide = await updateGuide(currentGuide.id, patch);
  setSaveStatus("Salvato in locale");
}

// --- Image cache ---
async function getStepImage(step) {
  if (!step || !step.originalImage) return null;
  const cached = imgCache.get(step.id);
  if (cached && cached.src === step.originalImage) return cached.img;
  const img = await loadImageElement(step.originalImage);
  imgCache.set(step.id, { src: step.originalImage, img });
  return img;
}

// --- Guide loading ---
async function loadGuide(guideId, preferStepIndex = 0) {
  let g = guideId ? await getGuide(guideId) : null;
  if (!g) {
    const all = await listGuides();
    if (all.length > 0) g = all[0];
    else g = await createGuide("Nuova Guida ClickDoc", "");
  }
  currentGuide = g;
  steps = await getStepsForGuide(g.id);
  currentStepIndex = Math.max(0, Math.min(steps.length - 1, preferStepIndex));
  selectedAnnId = null;

  $("guideTitleInput").value = g.title || "Nuova Guida ClickDoc";
  $("guideDescInput").value = g.description || "";
  document.title = `ClickDoc Editor — ${g.title || "Guida"}`;

  // Sync URL & active state quietly
  const url = new URL(location.href);
  url.searchParams.set("guideId", g.id);
  history.replaceState(null, "", url.toString());
  chrome.runtime.sendMessage({ type: "SET_ACTIVE_GUIDE", guideId: g.id }).catch(() => {});

  renderStepsList();
  await refreshAllForCurrentStep();
}

// --- Render Sidebar Left ---
function renderStepsList() {
  $("stepsTotal").textContent = String(steps.length);
  const list = $("stepsList");
  list.innerHTML = "";

  steps.forEach((s, idx) => {
    const privacyCount = (s.annotations || []).filter((a) => a.type === "blur" || a.type === "redact").length;
    const card = document.createElement("div");
    card.className = `step-item${idx === currentStepIndex ? " active" : ""}`;
    card.draggable = true;
    card.dataset.idx = String(idx);

    const thumbHtml = s.originalImage
      ? `<img class="step-thumb" src="${s.originalImage}" alt="" />`
      : `<div class="step-thumb"></div>`;

    card.innerHTML = `
      <div class="step-thumb-row">
        <span class="step-num-badge">${idx + 1}</span>
        ${thumbHtml}
        <div class="step-item-info">
          <div class="step-item-title">${escapeHtml(s.title)}</div>
          <div class="step-item-meta">
            <span>${(s.annotations || []).length} ann.</span>
            ${privacyCount > 0 ? `<span class="priv-dot">· ${privacyCount} osc.</span>` : ""}
            ${s.flattened ? `<span style="color:#86efac">· protetta</span>` : ""}
          </div>
        </div>
      </div>
      <div class="step-item-controls">
        <button class="mini-ctrl" data-act="up" type="button" title="Sposta su" ${idx === 0 ? "disabled" : ""}>↑</button>
        <button class="mini-ctrl" data-act="down" type="button" title="Sposta giù" ${idx === steps.length - 1 ? "disabled" : ""}>↓</button>
        <button class="mini-ctrl" data-act="dup" type="button" title="Duplica">Copia</button>
        <button class="mini-ctrl danger" data-act="del" type="button" title="Elimina">✕</button>
      </div>
    `;

    card.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-act]");
      if (btn) {
        e.stopPropagation();
        handleStepControl(idx, btn.dataset.act);
        return;
      }
      selectStep(idx);
    });

    card.addEventListener("dragstart", (e) => {
      dragStepSourceIdx = idx;
      e.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragover", (e) => {
      e.preventDefault();
      card.classList.add("drag-over");
    });
    card.addEventListener("dragleave", () => card.classList.remove("drag-over"));
    card.addEventListener("drop", async (e) => {
      e.preventDefault();
      card.classList.remove("drag-over");
      if (dragStepSourceIdx === null || dragStepSourceIdx === idx) return;
      const [moved] = steps.splice(dragStepSourceIdx, 1);
      steps.splice(idx, 0, moved);
      dragStepSourceIdx = null;
      currentStepIndex = idx;
      await replaceStepsOrder(currentGuide.id, steps);
      renderStepsList();
      await refreshAllForCurrentStep();
      showToast("Ordine passaggi aggiornato");
    });

    list.appendChild(card);
  });
}

async function selectStep(idx) {
  currentStepIndex = Math.max(0, Math.min(steps.length - 1, idx));
  selectedAnnId = null;
  renderStepsList();
  await refreshAllForCurrentStep();
}

async function handleStepControl(idx, act) {
  if (act === "up" && idx > 0) {
    [steps[idx - 1], steps[idx]] = [steps[idx], steps[idx - 1]];
    currentStepIndex = idx - 1;
  } else if (act === "down" && idx < steps.length - 1) {
    [steps[idx + 1], steps[idx]] = [steps[idx], steps[idx + 1]];
    currentStepIndex = idx + 1;
  } else if (act === "dup") {
    const copy = structuredClone(steps[idx]);
    copy.id = uid("step");
    copy.title = `${copy.title} (copia)`;
    steps.splice(idx + 1, 0, copy);
    currentStepIndex = idx + 1;
  } else if (act === "del") {
    steps.splice(idx, 1);
    currentStepIndex = Math.max(0, Math.min(currentStepIndex, steps.length - 1));
    showToast("Passaggio rimosso");
  }
  await replaceStepsOrder(currentGuide.id, steps);
  renderStepsList();
  await refreshAllForCurrentStep();
}

// --- Canvas Rendering & Zoom ---
function applyZoomSizing(img) {
  const viewport = $("canvasViewport");
  const availW = Math.max(200, viewport.clientWidth - 44);
  const availH = Math.max(200, viewport.clientHeight - 44);

  let cssW, cssH;
  if (zoomMode === "fit") {
    const scale = Math.min(availW / img.naturalWidth, availH / img.naturalHeight, 1.0);
    cssW = Math.round(img.naturalWidth * scale);
    cssH = Math.round(img.naturalHeight * scale);
    $("zoomLabel").textContent = `Adatta (${Math.round(scale * 100)}%)`;
  } else {
    cssW = Math.round(img.naturalWidth * zoomMode);
    cssH = Math.round(img.naturalHeight * zoomMode);
    $("zoomLabel").textContent = `${Math.round(zoomMode * 100)}%`;
  }
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;
}

async function renderCanvas() {
  const s = currentStep();
  if (!s || !s.originalImage) {
    $("canvasWrap").classList.add("hidden");
    $("emptyState").classList.remove("hidden");
    $("privacyHint").classList.add("hidden");
    return;
  }
  $("emptyState").classList.add("hidden");
  $("canvasWrap").classList.remove("hidden");

  try {
    const img = await getStepImage(s);
    if (!img) return;
    currentDecodedImg = img;
    renderStepOnCanvas(canvas, img, s, currentStepIndex + 1, {
      includeRedactions: true,
      includeVisualAnnotations: true,
      selectedId: selectedAnnId,
      showEditorChrome: true
    });
    applyZoomSizing(img);

    const hasPrivacy = (s.annotations || []).some((a) => a.type === "blur" || a.type === "redact");
    $("privacyHint").classList.toggle("hidden", !hasPrivacy);
  } catch (err) {
    showToast(err?.message || "Errore nel caricamento dell'immagine");
  }
}


function renderCanvasSync() {
  const s = currentStep();
  if (!s || !currentDecodedImg) return;
  renderStepOnCanvas(canvas, currentDecodedImg, s, currentStepIndex + 1, {
    includeRedactions: true,
    includeVisualAnnotations: true,
    selectedId: selectedAnnId,
    showEditorChrome: true
  });
}

async function refreshAllForCurrentStep() {
  const s = currentStep();
  updateUndoButtons();
  renderInspector(s);
  await renderCanvas();
}

// --- Inspector ---
function renderInspector(s) {
  const hasStep = Boolean(s);
  $("inspectorBody").classList.toggle("hidden", !hasStep);
  $("btnDeleteStep").disabled = !hasStep;
  if (!hasStep) {
    $("inspectorHeader").textContent = "Nessun passaggio";
    return;
  }
  $("inspectorHeader").textContent = `Passaggio #${currentStepIndex + 1}`;
  if (document.activeElement !== $("stepTitleInput")) $("stepTitleInput").value = s.title || "";
  if (document.activeElement !== $("stepDescInput")) $("stepDescInput").value = s.description || "";
  if (document.activeElement !== $("stepUrlInput")) $("stepUrlInput").value = s.url || "";

  $("chkClickVisible").checked = s.click?.visible !== false;
  $("clickStyleSelect").value = s.click?.style || "pulse";
  if (document.activeElement !== $("clickXInput")) $("clickXInput").value = ((s.click?.x ?? 0.5) * 100).toFixed(1);
  if (document.activeElement !== $("clickYInput")) $("clickYInput").value = ((s.click?.y ?? 0.5) * 100).toFixed(1);

  $("elTagInput").value = s.element?.tag || "";
  if (document.activeElement !== $("elSelectorInput")) $("elSelectorInput").value = s.element?.selector || "";

  // Annotations list
  const anns = s.annotations || [];
  $("annCountBadge").textContent = String(anns.length);
  const annList = $("annList");
  annList.innerHTML = "";
  anns.forEach((a) => {
    const row = document.createElement("div");
    row.className = `ann-row${a.id === selectedAnnId ? " active" : ""}`;
    const desc = a.type === "label" ? `Testo: ${a.text || "Nota"}` : TOOL_LABELS[a.type] || a.type;
    row.innerHTML = `<span>${escapeHtml(desc)}</span><button type="button" title="Elimina">×</button>`;
    row.addEventListener("click", (e) => {
      if (e.target.tagName === "BUTTON") {
        deleteAnnotationById(a.id);
        return;
      }
      selectedAnnId = a.id;
      renderInspector(currentStep());
      renderCanvas();
    });
    annList.appendChild(row);
  });

  const privacyCount = anns.filter((a) => a.type === "blur" || a.type === "redact").length;
  $("btnFlattenNow").classList.toggle("hidden", privacyCount === 0);
  $("flattenedBadge").classList.toggle("hidden", !s.flattened || privacyCount > 0);

  // Selected annotation inspector
  const selAnn = selectedAnnId && selectedAnnId !== "__click__" ? anns.find((a) => a.id === selectedAnnId) : null;
  $("annInspector").classList.toggle("hidden", !selAnn);
  if (selAnn) {
    $("annTypeLabel").textContent = TOOL_LABELS[selAnn.type] || selAnn.type;
    $("annLabelField").classList.toggle("hidden", selAnn.type !== "label");
    $("annBlurField").classList.toggle("hidden", selAnn.type !== "blur");
    $("annColorField").classList.toggle("hidden", selAnn.type === "blur");
    if (selAnn.type === "label" && document.activeElement !== $("annTextInput")) {
      $("annTextInput").value = selAnn.text || "";
    }
    if (selAnn.type === "blur") {
      const val = selAnn.intensity || 14;
      $("annIntensityInput").value = String(val);
      $("annIntensityVal").textContent = String(val);
    }
    document.querySelectorAll("#annSwatches .swatch").forEach((sw) => {
      sw.classList.toggle("active", sw.dataset.color === (selAnn.color || (selAnn.type === "redact" ? "#090909" : ACCENT)));
    });
  }
}

async function deleteAnnotationById(id) {
  const s = currentStep();
  if (!s) return;
  pushHistory(s);
  s.annotations = (s.annotations || []).filter((a) => a.id !== id);
  if (selectedAnnId === id) selectedAnnId = null;
  await persistCurrentStep();
  renderStepsList();
  refreshAllForCurrentStep();
}

// --- Canvas Pointer Geometry & Hit Testing ---
function getNormPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1),
    y: clamp((e.clientY - rect.top) / Math.max(1, rect.height), 0, 1)
  };
}

function hitTestHandle(ann, pt) {
  const tolX = 16 / Math.max(1, canvas.clientWidth);
  const tolY = 16 / Math.max(1, canvas.clientHeight);
  const near = (ax, ay) => Math.abs(pt.x - ax) <= tolX && Math.abs(pt.y - ay) <= tolY;

  if (ann.type === "arrow") {
    if (near(ann.x1, ann.y1)) return "p1";
    if (near(ann.x2, ann.y2)) return "p2";
    return null;
  }
  if (ann.type === "blur" || ann.type === "redact" || ann.type === "highlight") {
    if (near(ann.x, ann.y)) return "nw";
    if (near(ann.x + ann.w, ann.y)) return "ne";
    if (near(ann.x, ann.y + ann.h)) return "sw";
    if (near(ann.x + ann.w, ann.y + ann.h)) return "se";
  }
  return null;
}

function hitTestBody(step, pt) {
  const w = canvas.width || 1;
  const h = canvas.height || 1;
  const scale = Math.max(0.75, Math.min(2.2, w / 1200));

  // Check click marker first
  if (step.click && step.click.visible !== false) {
    const dx = (pt.x - step.click.x) * w;
    const dy = (pt.y - step.click.y) * h;
    if (Math.hypot(dx, dy) <= Math.max(22, 26 * scale)) return "__click__";
  }

  // Reverse order (top-most first)
  const anns = step.annotations || [];
  for (let i = anns.length - 1; i >= 0; i--) {
    const a = anns[i];
    if (a.type === "label") {
      const m = measureLabel(ctx, a.x * w, a.y * h, a.text || "Nota", scale);
      if (pt.x * w >= m.x && pt.x * w <= m.x + m.w && pt.y * h >= m.y && pt.y * h <= m.y + m.h) {
        return a.id;
      }
    } else if (a.type === "arrow") {
      const x1 = a.x1 * w, y1 = a.y1 * h, x2 = a.x2 * w, y2 = a.y2 * h;
      const px = pt.x * w, py = pt.y * h;
      const lenSq = (x2 - x1) ** 2 + (y2 - y1) ** 2 || 1;
      const t = Math.max(0, Math.min(1, ((px - x1) * (x2 - x1) + (py - y1) * (y2 - y1)) / lenSq));
      const dist = Math.hypot(px - (x1 + t * (x2 - x1)), py - (y1 + t * (y2 - y1)));
      if (dist <= 16 * scale) return a.id;
    } else {
      if (pt.x >= a.x && pt.x <= a.x + a.w && pt.y >= a.y && pt.y <= a.y + a.h) return a.id;
    }
  }
  return null;
}

function setActiveTool(tool) {
  activeTool = tool;
  document.querySelectorAll(".tool-btn[data-tool]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tool === tool);
  });
  canvas.style.cursor = tool === "select" ? "default" : "crosshair";
}

// --- Canvas Pointer Events ---
canvas.addEventListener("pointerdown", (e) => {
  const s = currentStep();
  if (!s || !s.originalImage || e.button !== 0) return;
  const pt = getNormPoint(e);

  if (activeTool === "click") {
    pushHistory(s);
    s.click = { ...(s.click || {}), x: Number(pt.x.toFixed(4)), y: Number(pt.y.toFixed(4)), visible: true };
    selectedAnnId = "__click__";
    persistCurrentStep();
    refreshAllForCurrentStep();
    return;
  }

  if (activeTool === "label") {
    pushHistory(s);
    const ann = { id: uid("ann"), type: "label", x: pt.x, y: pt.y, text: "Nota", color: ACCENT };
    s.annotations = [...(s.annotations || []), ann];
    selectedAnnId = ann.id;
    setActiveTool("select");
    persistCurrentStep();
    renderStepsList();
    refreshAllForCurrentStep().then(() => {
      $("annTextInput").focus();
      $("annTextInput").select();
    });
    return;
  }

  if (activeTool === "select") {
    // Handle resize first if something selected
    if (selectedAnnId && selectedAnnId !== "__click__") {
      const sel = (s.annotations || []).find((a) => a.id === selectedAnnId);
      if (sel) {
        const handle = hitTestHandle(sel, pt);
        if (handle) {
          pushHistory(s);
          dragState = { mode: "resize", annId: sel.id, handle, startPt: pt, orig: structuredClone(sel) };
          canvas.setPointerCapture(e.pointerId);
          return;
        }
      }
    }

    const hitId = hitTestBody(s, pt);
    selectedAnnId = hitId;
    if (hitId === "__click__") {
      pushHistory(s);
      dragState = { mode: "moveClick", startPt: pt, origClick: structuredClone(s.click) };
      canvas.setPointerCapture(e.pointerId);
    } else if (hitId) {
      const ann = (s.annotations || []).find((a) => a.id === hitId);
      pushHistory(s);
      dragState = { mode: "moveAnn", annId: hitId, startPt: pt, orig: structuredClone(ann) };
      canvas.setPointerCapture(e.pointerId);
    }
    renderInspector(s);
    renderCanvas();
    return;
  }

  // Drawing tools: redact | blur | highlight | arrow
  pushHistory(s);
  const id = uid("ann");
  let ann;
  if (activeTool === "arrow") {
    ann = { id, type: "arrow", x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, color: ACCENT };
  } else if (activeTool === "redact") {
    ann = { id, type: "redact", x: pt.x, y: pt.y, w: 0.001, h: 0.001, color: "#090909" };
  } else if (activeTool === "blur") {
    ann = { id, type: "blur", x: pt.x, y: pt.y, w: 0.001, h: 0.001, intensity: 14 };
  } else {
    ann = { id, type: "highlight", x: pt.x, y: pt.y, w: 0.001, h: 0.001, color: ACCENT };
  }
  s.annotations = [...(s.annotations || []), ann];
  selectedAnnId = id;
  dragState = { mode: "draw", annId: id, type: activeTool, startPt: pt };
  canvas.setPointerCapture(e.pointerId);
  renderCanvas();
});

canvas.addEventListener("pointermove", (e) => {
  if (!dragState) return;
  const s = currentStep();
  if (!s) return;
  const pt = getNormPoint(e);

  if (dragState.mode === "moveClick") {
    s.click.x = Number(clamp(pt.x, 0, 1).toFixed(4));
    s.click.y = Number(clamp(pt.y, 0, 1).toFixed(4));
    renderCanvasSync();
    return;
  }

  const ann = (s.annotations || []).find((a) => a.id === dragState.annId);
  if (!ann) return;

  if (dragState.mode === "draw") {
    if (dragState.type === "arrow") {
      ann.x2 = pt.x;
      ann.y2 = pt.y;
    } else {
      ann.x = Math.min(dragState.startPt.x, pt.x);
      ann.y = Math.min(dragState.startPt.y, pt.y);
      ann.w = Math.max(0.004, Math.abs(pt.x - dragState.startPt.x));
      ann.h = Math.max(0.004, Math.abs(pt.y - dragState.startPt.y));
    }
  } else if (dragState.mode === "moveAnn") {
    const dx = pt.x - dragState.startPt.x;
    const dy = pt.y - dragState.startPt.y;
    const o = dragState.orig;
    if (ann.type === "arrow") {
      ann.x1 = clamp(o.x1 + dx, 0, 1);
      ann.y1 = clamp(o.y1 + dy, 0, 1);
      ann.x2 = clamp(o.x2 + dx, 0, 1);
      ann.y2 = clamp(o.y2 + dy, 0, 1);
    } else if (ann.type === "label") {
      ann.x = clamp(o.x + dx, 0, 0.96);
      ann.y = clamp(o.y + dy, 0, 0.96);
    } else {
      ann.x = clamp(o.x + dx, 0, 1 - o.w);
      ann.y = clamp(o.y + dy, 0, 1 - o.h);
    }
  } else if (dragState.mode === "resize") {
    const o = dragState.orig;
    if (ann.type === "arrow") {
      if (dragState.handle === "p1") { ann.x1 = pt.x; ann.y1 = pt.y; }
      else { ann.x2 = pt.x; ann.y2 = pt.y; }
    } else {
      let x1 = o.x, y1 = o.y, x2 = o.x + o.w, y2 = o.y + o.h;
      if (dragState.handle.includes("w")) x1 = pt.x;
      if (dragState.handle.includes("e")) x2 = pt.x;
      if (dragState.handle.includes("n")) y1 = pt.y;
      if (dragState.handle.includes("s")) y2 = pt.y;
      ann.x = Math.min(x1, x2);
      ann.y = Math.min(y1, y2);
      ann.w = Math.max(0.01, Math.abs(x2 - x1));
      ann.h = Math.max(0.01, Math.abs(y2 - y1));
    }
  }

  renderCanvasSync();
});

canvas.addEventListener("pointerup", async () => {
  if (!dragState) return;
  const s = currentStep();
  const mode = dragState.mode;
  const annId = dragState.annId;
  dragState = null;
  if (!s) return;

  // Discard accidental tiny click-draw boxes/arrows
  if (mode === "draw") {
    const ann = (s.annotations || []).find((a) => a.id === annId);
    if (ann) {
      const tiny = ann.type === "arrow"
        ? Math.hypot(ann.x2 - ann.x1, ann.y2 - ann.y1) < 0.018
        : ann.w < 0.012 && ann.h < 0.012;
      if (tiny) {
        s.annotations = s.annotations.filter((a) => a.id !== annId);
        const u = undoStacks.get(s.id) || [];
        u.pop();
        selectedAnnId = null;
      }
    }
  }

  await persistCurrentStep();
  renderStepsList();
  renderInspector(s);
  renderCanvas();
});

// --- Inspector event bindings ---
$("stepTitleInput").addEventListener("input", async () => {
  const s = currentStep();
  if (!s) return;
  s.title = $("stepTitleInput").value;
  renderStepsList();
  await persistCurrentStep();
});
$("stepDescInput").addEventListener("input", async () => {
  const s = currentStep();
  if (!s) return;
  s.description = $("stepDescInput").value;
  await persistCurrentStep();
});
$("stepUrlInput").addEventListener("input", async () => {
  const s = currentStep();
  if (!s) return;
  s.url = $("stepUrlInput").value;
  await persistCurrentStep();
});
$("elSelectorInput").addEventListener("input", async () => {
  const s = currentStep();
  if (!s) return;
  s.element = { ...(s.element || {}), selector: $("elSelectorInput").value };
  await persistCurrentStep();
});
$("chkClickVisible").addEventListener("change", async () => {
  const s = currentStep();
  if (!s) return;
  pushHistory(s);
  s.click = { ...(s.click || {}), visible: $("chkClickVisible").checked };
  await persistCurrentStep();
  renderCanvas();
});
$("clickStyleSelect").addEventListener("change", async () => {
  const s = currentStep();
  if (!s) return;
  pushHistory(s);
  s.click = { ...(s.click || {}), style: $("clickStyleSelect").value };
  await persistCurrentStep();
  renderCanvas();
});
$("clickXInput").addEventListener("change", async () => {
  const s = currentStep();
  if (!s) return;
  pushHistory(s);
  s.click = { ...(s.click || {}), x: clamp(Number($("clickXInput").value) / 100, 0, 1) };
  await persistCurrentStep();
  renderCanvas();
});
$("clickYInput").addEventListener("change", async () => {
  const s = currentStep();
  if (!s) return;
  pushHistory(s);
  s.click = { ...(s.click || {}), y: clamp(Number($("clickYInput").value) / 100, 0, 1) };
  await persistCurrentStep();
  renderCanvas();
});

$("btnDeleteAnn").addEventListener("click", () => {
  if (selectedAnnId && selectedAnnId !== "__click__") deleteAnnotationById(selectedAnnId);
});
$("annTextInput").addEventListener("input", async () => {
  const s = currentStep();
  const ann = s?.annotations?.find((a) => a.id === selectedAnnId);
  if (!ann) return;
  ann.text = $("annTextInput").value;
  await persistCurrentStep();
  renderCanvas();
});
$("annIntensityInput").addEventListener("input", async () => {
  const s = currentStep();
  const ann = s?.annotations?.find((a) => a.id === selectedAnnId);
  if (!ann) return;
  ann.intensity = Number($("annIntensityInput").value) || 14;
  $("annIntensityVal").textContent = String(ann.intensity);
  renderCanvas();
});
$("annIntensityInput").addEventListener("change", persistCurrentStep);

document.querySelectorAll("#annSwatches .swatch").forEach((sw) => {
  sw.addEventListener("click", async () => {
    const s = currentStep();
    const ann = s?.annotations?.find((a) => a.id === selectedAnnId);
    if (!ann) return;
    pushHistory(s);
    ann.color = sw.dataset.color;
    await persistCurrentStep();
    renderInspector(s);
    renderCanvas();
  });
});

$("btnFlattenNow").addEventListener("click", () => {
  const s = currentStep();
  if (!s) return;
  askConfirm(
    "Applica oscuramenti permanentemente",
    "Questa operazione rimuove in modo irreversibile i pixel originali sotto le coperture nere/pixelate di questo passaggio. Procedere?",
    async () => {
      const updated = await flattenPrivacyRedactions(s, currentStepIndex + 1);
      steps[currentStepIndex] = updated;
      imgCache.delete(updated.id);
      undoStacks.delete(updated.id);
      redoStacks.delete(updated.id);
      selectedAnnId = null;
      await persistCurrentStep();
      renderStepsList();
      await refreshAllForCurrentStep();
      showToast("Dati sensibili rimossi definitivamente dall'immagine!");
    }
  );
});

$("btnDeleteStep").addEventListener("click", () => {
  if (!currentStep()) return;
  handleStepControl(currentStepIndex, "del");
});

// --- Top Bar & Toolbar ---
let guideTitleTimer = null;
$("guideTitleInput").addEventListener("input", () => {
  clearTimeout(guideTitleTimer);
  guideTitleTimer = setTimeout(async () => {
    const title = $("guideTitleInput").value.trim() || "Nuova Guida ClickDoc";
    await persistGuideMeta({ title });
    chrome.runtime.sendMessage({ type: "UPDATE_SETTINGS", title }).catch(() => {});
    document.title = `ClickDoc Editor — ${title}`;
  }, 300);
});

$("btnEditGuideDesc").addEventListener("click", () => {
  $("guideDescInput").value = currentGuide?.description || "";
  openModal("descModal");
});
$("btnSaveDesc").addEventListener("click", async () => {
  await persistGuideMeta({ description: $("guideDescInput").value });
  closeModal("descModal");
  showToast("Descrizione guida salvata");
});

$("btnResumeTop").addEventListener("click", async () => {
  const res = await chrome.runtime.sendMessage({
    type: "RESUME_SESSION",
    guideId: currentGuide?.id,
    focusTab: true
  });
  if (res?.warning) showToast(res.warning, 3500);
});

$("btnNewGuideTop").addEventListener("click", () => {
  askConfirm(
    "Nuova guida",
    "La guida attuale resta salvata in locale nella Libreria. Vuoi creare una nuova guida vuota?",
    async () => {
      const fresh = await createGuide("Nuova Guida ClickDoc", "");
      await loadGuide(fresh.id);
      showToast("Nuova guida creata");
    }
  );
});

document.querySelectorAll(".tool-btn[data-tool]").forEach((b) => {
  b.addEventListener("click", () => setActiveTool(b.dataset.tool));
});
$("btnUndo").addEventListener("click", doUndo);
$("btnRedo").addEventListener("click", doRedo);

$("btnZoomFit").addEventListener("click", () => { zoomMode = "fit"; renderCanvas(); });
$("btnZoomIn").addEventListener("click", () => {
  const base = zoomMode === "fit" ? 1 : zoomMode;
  zoomMode = Math.min(2.5, Number((base + 0.25).toFixed(2)));
  renderCanvas();
});
$("btnZoomOut").addEventListener("click", () => {
  const base = zoomMode === "fit" ? 1 : zoomMode;
  zoomMode = Math.max(0.25, Number((base - 0.25).toFixed(2)));
  renderCanvas();
});

// Add external image(s)
$("btnAddImage").addEventListener("click", () => $("fileAddImage").click());
$("btnEmptyAddImg").addEventListener("click", () => $("fileAddImage").click());
$("fileAddImage").addEventListener("change", async (e) => {
  const files = Array.from(e.target.files || []);
  e.target.value = "";
  if (!files.length || !currentGuide) return;

  for (const file of files) {
    const dataUrl = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.readAsDataURL(file);
    });
    // Normalize to JPEG to keep storage light
    const img = await loadImageElement(dataUrl);
    const scale = img.naturalWidth > 1600 ? 1600 / img.naturalWidth : 1;
    const c = document.createElement("canvas");
    c.width = Math.round(img.naturalWidth * scale);
    c.height = Math.round(img.naturalHeight * scale);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const jpegUrl = c.toDataURL("image/jpeg", 0.85);

    steps.push({
      id: uid("step"),
      guideId: currentGuide.id,
      order: steps.length,
      timestamp: new Date().toISOString(),
      title: file.name.replace(/\.[^.]+$/, "") || `Immagine ${steps.length + 1}`,
      description: "",
      url: "",
      pageTitle: "",
      element: { tag: "img", text: "", label: "", selector: "", role: "" },
      viewport: { width: c.width, height: c.height },
      click: { x: 0.5, y: 0.5, visible: false, style: "pulse" },
      annotations: [],
      originalImage: jpegUrl,
      flattened: false,
      redactionCount: 0
    });
  }
  await replaceStepsOrder(currentGuide.id, steps);
  currentStepIndex = steps.length - 1;
  renderStepsList();
  await refreshAllForCurrentStep();
  showToast(`${files.length} immagine/i aggiunta/e`);
});

// --- Library Modal ---
async function refreshLibraryList() {
  const all = await listGuides();
  const container = $("libraryList");
  container.innerHTML = "";
  if (all.length === 0) {
    container.innerHTML = `<p class="modal-note">Nessuna guida salvata in locale.</p>`;
    return;
  }
  all.forEach((g) => {
    const card = document.createElement("div");
    card.className = `lib-card${g.id === currentGuide?.id ? " active" : ""}`;
    const thumb = g.thumbnail
      ? `<img class="lib-thumb" src="${g.thumbnail}" alt="" />`
      : `<div class="lib-thumb"></div>`;
    card.innerHTML = `
      ${thumb}
      <div class="lib-info">
        <div class="lib-title">${escapeHtml(g.title)}</div>
        <div class="lib-meta">${g.stepCount || 0} passi · Aggiornata: ${escapeHtml(formatDateIT(g.updatedAt))}</div>
      </div>
      <div class="lib-actions">
        <button class="btn btn-secondary" data-lib="open" type="button">Apri</button>
        <button class="btn btn-ghost" data-lib="dup" type="button">Copia</button>
        <button class="btn btn-ghost" data-lib="del" type="button" style="color:#fca5a5">Elimina</button>
      </div>
    `;
    card.querySelector('[data-lib="open"]').addEventListener("click", async () => {
      await loadGuide(g.id);
      closeModal("libraryModal");
    });
    card.querySelector('[data-lib="dup"]').addEventListener("click", async () => {
      await duplicateGuide(g.id);
      refreshLibraryList();
      showToast("Guida duplicata");
    });
    card.querySelector('[data-lib="del"]').addEventListener("click", () => {
      askConfirm("Elimina guida", `Eliminare definitivamente «${g.title}» dalla Libreria locale?`, async () => {
        await deleteGuide(g.id);
        if (currentGuide?.id === g.id) {
          await loadGuide(null);
        }
        refreshLibraryList();
        showToast("Guida eliminata");
      });
    });
    container.appendChild(card);
  });
}

$("btnOpenLibrary").addEventListener("click", async () => {
  await refreshLibraryList();
  openModal("libraryModal");
});
$("btnEmptyImport").addEventListener("click", () => $("fileImportJson").click());
$("btnImportJson").addEventListener("click", () => $("fileImportJson").click());

$("fileImportJson").addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  e.target.value = "";
  if (!file) return;
  try {
    const text = await file.text();
    const obj = JSON.parse(text);
    const imported = await importGuideObject(obj);
    closeModal("libraryModal");
    await loadGuide(imported.id);
    showToast(`Importata «${imported.title}» (${imported.stepCount} passi)`);
  } catch (err) {
    showToast(`Errore importazione JSON: ${err?.message || "file non valido"}`, 3500);
  }
});

$("btnCreateBlankGuide").addEventListener("click", async () => {
  const g = await createGuide("Nuova Guida ClickDoc", "");
  closeModal("libraryModal");
  await loadGuide(g.id);
  showToast("Nuova guida vuota creata");
});

// --- Export Modal ---
function getExportSettings() {
  const [q, mw] = String($("expQuality").value || "0.84|1600").split("|");
  return {
    quality: Number(q) || 0.84,
    maxWidth: Number(mw) || 1600,
    bakeVisualAnnotations: $("expBakeVisual").checked,
    includeToc: $("expHtmlToc").checked,
    includeUrls: $("expIncludeUrls").checked,
    theme: $("expHtmlTheme").value || "dark"
  };
}

function setExportProgress(text) {
  const el = $("exportProgress");
  if (!text) {
    el.classList.add("hidden");
    el.textContent = "";
    return;
  }
  el.textContent = text;
  el.classList.remove("hidden");
}

$("btnOpenExport").addEventListener("click", () => {
  setExportProgress("");
  openModal("exportModal");
});

$("btnDoExportJson").addEventListener("click", async () => {
  if (!currentGuide || steps.length === 0) return showToast("Aggiungi almeno un passaggio prima di esportare.");
  const cfg = getExportSettings();
  setExportProgress("Elaborazione e applicazione oscuramenti...");
  try {
    const data = await exportGuideJson(currentGuide, steps, {
      ...cfg,
      onProgress: (i, t) => setExportProgress(`Rendering immagine ${i}/${t}...`)
    });
    triggerDownload(JSON.stringify(data, null, 2), makeFilename(currentGuide.title, "json"), "application/json");
    setExportProgress("JSON esportato con successo!");
    showToast("File JSON esportato");
  } catch (err) {
    setExportProgress(`Errore: ${err?.message}`);
  }
});

$("btnDoExportHtml").addEventListener("click", async () => {
  if (!currentGuide || steps.length === 0) return showToast("Aggiungi almeno un passaggio prima di esportare.");
  const cfg = getExportSettings();
  setExportProgress("Generazione HTML autonomo...");
  try {
    const html = await exportStandaloneHtml(currentGuide, steps, {
      ...cfg,
      onProgress: (i, t) => setExportProgress(`Rendering immagine ${i}/${t}...`)
    });
    triggerDownload(html, makeFilename(currentGuide.title, "html"), "text/html;charset=utf-8");
    setExportProgress("HTML autonomo scaricato!");
    showToast("File HTML esportato");
  } catch (err) {
    setExportProgress(`Errore: ${err?.message}`);
  }
});

$("btnDoExportPdf").addEventListener("click", async () => {
  if (!currentGuide || steps.length === 0) return showToast("Aggiungi almeno un passaggio prima di stampare.");
  const url = chrome.runtime.getURL(`print.html?guideId=${encodeURIComponent(currentGuide.id)}&urls=none&toc=${$("expHtmlToc").checked ? "1" : "0"}&date=0&footer=0&layout=2`);
  await chrome.tabs.create({ url });
  closeModal("exportModal");
});

$("btnDoExportMd").addEventListener("click", () => {
  if (!currentGuide || steps.length === 0) return showToast("Aggiungi almeno un passaggio prima di esportare.");
  const md = exportMarkdown(currentGuide, steps);
  triggerDownload(md, makeFilename(currentGuide.title, "md"), "text/markdown;charset=utf-8");
  setExportProgress("Markdown scaricato!");
  showToast("File Markdown esportato");
});

$("btnDoExportPng").addEventListener("click", async () => {
  const s = currentStep();
  if (!s || !s.originalImage) return showToast("Nessuno screenshot nel passaggio corrente.");
  const dataUrl = await renderStepToDataUrl(s, currentStepIndex + 1, {
    mimeType: "image/png",
    quality: 1,
    maxWidth: 2400,
    includeVisualAnnotations: true
  });
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  triggerDownload(blob, makeFilename(`${currentGuide.title}-passo-${currentStepIndex + 1}`, "png"), "image/png");
  setExportProgress("PNG del passaggio scaricato!");
});

$("btnDoCopyText").addEventListener("click", async () => {
  const txt = steps
    .map((s, i) => `${i + 1}. ${s.title}${s.description ? `\n   ${s.description}` : ""}${s.url ? `\n   (${s.url})` : ""}`)
    .join("\n\n");
  await navigator.clipboard.writeText(txt || currentGuide?.title || "");
  setExportProgress("Elenco passaggi copiato negli appunti!");
  showToast("Copiato negli appunti");
});

// --- Modals close & confirm ---
document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.close));
});
$("btnConfirmModalYes").addEventListener("click", async () => {
  const fn = confirmAction;
  confirmAction = null;
  closeModal("confirmModal");
  if (fn) await fn();
});

// --- Keyboard shortcuts ---
document.addEventListener("keydown", (e) => {
  const tag = (document.activeElement?.tagName || "").toLowerCase();
  const isTyping = tag === "input" || tag === "textarea" || tag === "select";

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !isTyping) {
    e.preventDefault();
    if (e.shiftKey) doRedo();
    else doUndo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y" && !isTyping) {
    e.preventDefault();
    doRedo();
    return;
  }
  if (isTyping) return;

  if (e.key === "Delete" || e.key === "Backspace") {
    if (selectedAnnId && selectedAnnId !== "__click__") {
      e.preventDefault();
      deleteAnnotationById(selectedAnnId);
    }
    return;
  }
  const map = { v: "select", c: "click", r: "redact", b: "blur", h: "highlight", a: "arrow", t: "label" };
  const tool = map[e.key.toLowerCase()];
  if (tool) setActiveTool(tool);
});

window.addEventListener("resize", () => {
  if (zoomMode === "fit") renderCanvas();
});

// --- Init ---
(async () => {
  const params = new URLSearchParams(location.search);
  let targetId = params.get("guideId");
  if (!targetId) {
    const st = await getSessionState();
    targetId = st.activeGuideId;
  }
  await loadGuide(targetId);
})();
