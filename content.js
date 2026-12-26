// ClickDoc 1.3 - Content Script (Shadow DOM HUD & Click Capture)
(() => {
  if (window.__clickdocInjectedV12) {
    // Ask background for current state on re-injection
    chrome.runtime.sendMessage({ type: "GET_STATE" }, (res) => {
      if (res?.ok && res.state && window.__clickdocSyncHud) {
        window.__clickdocSyncHud(res.state);
      }
    });
    return;
  }
  window.__clickdocInjectedV12 = true;

  let currentState = { status: "idle", stepCount: 0 };
  let hostEl = null;
  let shadow = null;
  let hudEl = null;
  let isCapturing = false;
  let hudOffset = null; // draggable position { right, bottom }

  function buildHud() {
    if (hostEl && document.documentElement.contains(hostEl)) return;

    hostEl = document.createElement("div");
    hostEl.id = "clickdoc-hud-root";
    hostEl.style.cssText = "all: initial; position: fixed; z-index: 2147483647; right: 20px; bottom: 20px; pointer-events: none;";
    shadow = hostEl.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
      .hud {
        pointer-events: auto;
        display: flex;
        align-items: center;
        gap: 8px;
        background: rgba(20, 20, 20, 0.94);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(237, 109, 12, 0.45);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
        color: #f5f5f5;
        padding: 8px 10px;
        border-radius: 14px;
        font-size: 12px;
        user-select: none;
        transition: opacity 0.15s ease;
      }
      .drag {
        cursor: grab;
        display: flex;
        align-items: center;
        gap: 7px;
        padding-right: 4px;
      }
      .drag:active { cursor: grabbing; }
      .dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #ef4444;
        box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.25);
        flex-shrink: 0;
      }
      .hud.paused .dot {
        background: #f59e0b;
        box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.25);
      }
      .status {
        font-weight: 800;
        letter-spacing: 0.04em;
        font-size: 11px;
        color: #ffffff;
      }
      .count {
        background: rgba(237, 109, 12, 0.18);
        color: #fdba74;
        border: 1px solid rgba(237, 109, 12, 0.35);
        padding: 2px 7px;
        border-radius: 99px;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      .btn {
        appearance: none;
        border: 1px solid #333333;
        background: #262626;
        color: #f3f3f3;
        padding: 6px 9px;
        border-radius: 9px;
        font-size: 11.5px;
        font-weight: 600;
        cursor: pointer;
        line-height: 1;
        transition: background 0.12s ease, border-color 0.12s ease;
      }
      .btn:hover { background: #333333; border-color: #4b4b4b; }
      .btn-stop {
        background: #ed6d0c;
        border-color: #ed6d0c;
        color: #ffffff;
        font-weight: 700;
      }
      .btn-stop:hover { background: #f97316; }
      .toast {
        position: fixed;
        right: 20px;
        bottom: 72px;
        pointer-events: none;
        background: rgba(20, 20, 20, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #fff;
        padding: 7px 11px;
        border-radius: 9px;
        font-size: 12px;
        font-weight: 600;
        opacity: 0;
        transform: translateY(6px);
        transition: all 0.18s ease;
      }
      .toast.show { opacity: 1; transform: translateY(0); }
    `;

    hudEl = document.createElement("div");
    hudEl.className = "hud";
    hudEl.innerHTML = `
      <div class="drag" id="cd-drag" title="Trascina la barra">
        <span class="dot"></span>
        <span class="status" id="cd-status">REC</span>
        <span class="count" id="cd-count">0</span>
      </div>
      <button class="btn" id="cd-snap" type="button" title="Scatta schermata senza cliccare">Scatta</button>
      <button class="btn" id="cd-undo" type="button" title="Annulla ultimo passaggio">Annulla</button>
      <button class="btn" id="cd-pause" type="button">Pausa</button>
      <button class="btn btn-stop" id="cd-stop" type="button">Stop &amp; Modifica</button>
    `;

    const toastEl = document.createElement("div");
    toastEl.className = "toast";
    toastEl.id = "cd-toast";

    shadow.appendChild(style);
    shadow.appendChild(hudEl);
    shadow.appendChild(toastEl);
    document.documentElement.appendChild(hostEl);

    if (hudOffset) {
      hostEl.style.right = `${hudOffset.right}px`;
      hostEl.style.bottom = `${hudOffset.bottom}px`;
    }

    // Draggable HUD
    const dragHandle = shadow.getElementById("cd-drag");
    let dragging = false;
    let startX = 0, startY = 0, startRight = 20, startBottom = 20;
    dragHandle.addEventListener("pointerdown", (e) => {
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      startRight = parseInt(hostEl.style.right, 10) || 20;
      startBottom = parseInt(hostEl.style.bottom, 10) || 20;
      dragHandle.setPointerCapture(e.pointerId);
    });
    dragHandle.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const right = Math.max(8, Math.min(window.innerWidth - 120, startRight + (startX - e.clientX)));
      const bottom = Math.max(8, Math.min(window.innerHeight - 50, startBottom + (startY - e.clientY)));
      hostEl.style.right = `${right}px`;
      hostEl.style.bottom = `${bottom}px`;
      hudOffset = { right, bottom };
    });
    dragHandle.addEventListener("pointerup", () => { dragging = false; });

    shadow.getElementById("cd-snap").addEventListener("click", (e) => {
      e.stopPropagation();
      captureScreenshot({ manual: true, payload: buildManualPayload() });
    });

    shadow.getElementById("cd-undo").addEventListener("click", (e) => {
      e.stopPropagation();
      chrome.runtime.sendMessage({ type: "UNDO_LAST_STEP" }, (res) => {
        if (res?.ok) {
          showToast(res.removed ? "Ultimo passaggio rimosso" : "Nessun passaggio da rimuovere");
          if (res.state) syncHud(res.state);
        }
      });
    });

    shadow.getElementById("cd-pause").addEventListener("click", (e) => {
      e.stopPropagation();
      if (currentState.status === "recording") {
        chrome.runtime.sendMessage({ type: "PAUSE_SESSION" }, (res) => {
          if (res?.state) syncHud(res.state);
        });
      } else {
        chrome.runtime.sendMessage({ type: "RESUME_SESSION" }, (res) => {
          if (res?.state) syncHud(res.state);
        });
      }
    });

    shadow.getElementById("cd-stop").addEventListener("click", (e) => {
      e.stopPropagation();
      chrome.runtime.sendMessage({ type: "STOP_SESSION", openEditor: true }, (res) => {
        if (res?.state) syncHud(res.state);
      });
    });
  }

  function showToast(text) {
    if (!shadow) return;
    const t = shadow.getElementById("cd-toast");
    if (!t) return;
    t.textContent = text;
    t.classList.add("show");
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove("show"), 1800);
  }

  function syncHud(state) {
    currentState = state || { status: "idle", stepCount: 0 };
    if (currentState.status === "idle") {
      if (hostEl) hostEl.style.display = "none";
      return;
    }
    buildHud();
    hostEl.style.display = "block";
    hostEl.style.visibility = "visible";

    const isPaused = currentState.status === "paused";
    hudEl.classList.toggle("paused", isPaused);
    shadow.getElementById("cd-status").textContent = isPaused ? "PAUSA" : "REC";
    shadow.getElementById("cd-count").textContent = String(currentState.stepCount || 0);
    shadow.getElementById("cd-pause").textContent = isPaused ? "Riprendi" : "Pausa";
    shadow.getElementById("cd-snap").style.display = isPaused ? "none" : "inline-flex";
  }

  window.__clickdocSyncHud = syncHud;

  function showClickRipple(x, y) {
    const r = document.createElement("div");
    r.style.cssText = `
      position: fixed; left: ${x}px; top: ${y}px; width: 28px; height: 28px;
      margin-left: -14px; margin-top: -14px; border-radius: 50%;
      border: 3px solid #ed6d0c; background: rgba(237, 109, 12, 0.2);
      pointer-events: none; z-index: 2147483646;
      transform: scale(0.6); opacity: 1; transition: transform 0.35s ease-out, opacity 0.35s ease-out;
    `;
    document.documentElement.appendChild(r);
    requestAnimationFrame(() => {
      r.style.transform = "scale(1.8)";
      r.style.opacity = "0";
    });
    setTimeout(() => r.remove(), 400);
  }

  function cssEscape(str) {
    if (window.CSS && CSS.escape) return CSS.escape(str);
    return String(str).replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }

  function buildSelector(el) {
    if (!el || el.nodeType !== 1) return "";
    if (el.id) return `#${cssEscape(el.id)}`;
    const testId = el.getAttribute("data-testid") || el.getAttribute("data-cy");
    if (testId) return `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
    const nameAttr = el.getAttribute("name");
    if (nameAttr) return `${el.tagName.toLowerCase()}[name="${nameAttr.replace(/"/g, '\\"')}"]`;

    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 4 && cur !== document.body) {
      let part = cur.tagName.toLowerCase();
      if (cur.id) {
        parts.unshift(`#${cssEscape(cur.id)}`);
        break;
      }
      const cls = Array.from(cur.classList || []).filter((c) => c && c.length < 24).slice(0, 2);
      if (cls.length) part += "." + cls.map(cssEscape).join(".");
      parts.unshift(part);
      cur = cur.parentElement;
      depth++;
    }
    return parts.join(" > ").slice(0, 260);
  }

  function findInteractiveTarget(target) {
    if (!target || !target.closest) return target;
    return (
      target.closest('button, a, [role="button"], [role="link"], [role="menuitem"], [role="tab"], input, select, textarea, label') ||
      target
    );
  }

  function getLabelForElement(el) {
    if (!el || el.nodeType !== 1) return "";
    const tag = el.tagName.toLowerCase();

    // NEVER read value of password or sensitive inputs
    const inputType = (el.getAttribute("type") || "").toLowerCase();
    if (el.id) {
      try {
        const lbl = document.querySelector(`label[for="${cssEscape(el.id)}"]`);
        if (lbl?.innerText?.trim()) return lbl.innerText.trim().slice(0, 80);
      } catch {
        // ignore invalid selector
      }
    }

    const aria = el.getAttribute("aria-label");
    if (aria?.trim()) return aria.trim().slice(0, 80);

    const placeholder = el.getAttribute("placeholder");
    if ((tag === "input" || tag === "textarea") && placeholder?.trim()) {
      return placeholder.trim().slice(0, 80);
    }

    const title = el.getAttribute("title");
    if (title?.trim()) return title.trim().slice(0, 80);

    if (tag === "img" && el.getAttribute("alt")?.trim()) {
      return el.getAttribute("alt").trim().slice(0, 80);
    }

    if (inputType === "submit" || inputType === "button") {
      if (el.value?.trim()) return el.value.trim().slice(0, 80);
    }

    const txt = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    if (txt) return txt.slice(0, 80);

    return "";
  }

  function buildClickTitle(el, label) {
    const tag = (el?.tagName || "").toLowerCase();
    const inputType = (el?.getAttribute?.("type") || "").toLowerCase();
    const shortLabel = label ? ` "${label.slice(0, 50)}"` : "";

    if (tag === "input" && inputType === "password") {
      return `Inserisci la password${shortLabel ? ` in${shortLabel}` : ""}`;
    }
    if (tag === "input" || tag === "textarea") {
      if (inputType === "checkbox") return `Spunta/deseleziona${shortLabel}`;
      if (inputType === "radio") return `Seleziona l'opzione${shortLabel}`;
      if (inputType === "submit" || inputType === "button") return `Clicca su${shortLabel || " il pulsante"}`;
      return `Compila il campo${shortLabel}`;
    }
    if (tag === "select") return `Apri il menu a tendina${shortLabel}`;
    if (tag === "a") return `Apri il link${shortLabel}`;
    if (tag === "button" || el?.getAttribute?.("role") === "button") return `Clicca su${shortLabel || " il pulsante"}`;
    return shortLabel ? `Clicca su${shortLabel}` : `Clicca su <${tag || "elemento"}>`;
  }

  function buildManualPayload() {
    return {
      title: (() => { const r = `Istantanea: ${document.title || location.hostname}`.replace(/\s+/g, " ").trim(); return r.length > 95 ? `${r.slice(0, r.lastIndexOf(" ", 94) || 94)}…` : r; })(),
      description: "",
      url: location.href,
      pageTitle: document.title || "",
      element: { tag: "page", text: "", label: document.title || "", selector: "", role: "" },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      click: { x: 0.5, y: 0.5, visible: false, style: "pulse" }
    };
  }

  function buildClickPayload(e) {
    const el = findInteractiveTarget(e.target);
    const label = getLabelForElement(el);
    const tag = (el?.tagName || "").toLowerCase();
    const inputType = (el?.getAttribute?.("type") || "").toLowerCase();
    const x = Math.max(0, Math.min(1, e.clientX / Math.max(1, window.innerWidth)));
    const y = Math.max(0, Math.min(1, e.clientY / Math.max(1, window.innerHeight)));

    let autoRedactRect = null;
    if (tag === "input" && inputType === "password") {
      const r = el.getBoundingClientRect();
      if (r.width > 10 && r.height > 10) {
        autoRedactRect = {
          x: Math.max(0, Math.min(1, (r.left - 2) / Math.max(1, window.innerWidth))),
          y: Math.max(0, Math.min(1, (r.top - 2) / Math.max(1, window.innerHeight))),
          w: Math.max(0.01, Math.min(1, (r.width + 4) / Math.max(1, window.innerWidth))),
          h: Math.max(0.01, Math.min(1, (r.height + 4) / Math.max(1, window.innerHeight)))
        };
      }
    }

    return {
      title: buildClickTitle(el, label),
      description: "",
      url: location.href,
      pageTitle: document.title || "",
      element: {
        tag,
        text: inputType === "password" ? "[password]" : label,
        label: inputType === "password" ? "Campo password" : label,
        selector: buildSelector(el),
        role: el?.getAttribute?.("role") || ""
      },
      viewport: { width: window.innerWidth, height: window.innerHeight },
      click: { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)), visible: true, style: "pulse" },
      autoRedactRect
    };
  }

  function captureScreenshot({ manual = false, payload, ripplePos = null }) {
    if (isCapturing) return;
    isCapturing = true;

    const toastEl = shadow?.getElementById("cd-toast");
    if (toastEl) toastEl.classList.remove("show");
    if (hostEl) {
      hostEl.style.setProperty("display", "none", "important");
      void hostEl.offsetHeight;
    }

    const restore = () => {
      setTimeout(() => {
        if (hostEl) hostEl.style.setProperty("display", "block");
        isCapturing = false;
      }, 120);
    };

    // Wait paint frames + small delay so HUD/toast are completely gone before screenshot
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setTimeout(() => {
          try {
            chrome.runtime.sendMessage({ type: "CAPTURE_STEP", manual, payload }, (res) => {
              restore();
              if (res?.ok) {
                if (res.state) syncHud(res.state);
                if (ripplePos) showClickRipple(ripplePos.x, ripplePos.y);
                if (manual) showToast(`Passaggio #${res.stepCount} salvato`);
              } else if (res?.error && !res?.skipped) {
                showToast(res.error);
              }
            });
          } catch {
            restore();
          }
        }, 40);
      });
    });

    // Safety fallback in case callback never fires
    setTimeout(() => {
      if (isCapturing) restore();
    }, 1500);
  }

  // Capture-phase click listener
  document.addEventListener(
    "click",
    (e) => {
      if (currentState.status !== "recording") return;
      if (e.button !== 0) return;
      if (hostEl && (e.composedPath().includes(hostEl) || hostEl.contains(e.target))) return;

      const payload = buildClickPayload(e);
      captureScreenshot({
        manual: false,
        payload,
        ripplePos: { x: e.clientX, y: e.clientY }
      });
    },
    true
  );

  // Sync message listener from background
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "SYNC_HUD") {
      syncHud(msg.state);
    }
  });

  // Initial pull on load
  chrome.runtime.sendMessage({ type: "GET_STATE" }, (res) => {
    if (res?.ok && res.state && res.state.status !== "idle") {
      syncHud(res.state);
    }
  });
})();
