import { getGuide, getStepsForGuide } from "./shared/db.js";
import { renderStepToDataUrl } from "./shared/render.js";
import {
  escapeHtml,
  formatDateIT,
  safeHttpUrl,
  cleanDisplayUrl,
  smartTruncate,
  EXTENSION_VERSION
} from "./shared/utils.js";

const params = new URLSearchParams(location.search);
const guideId = params.get("guideId");

const optLayout = document.getElementById("optLayout");
const optUrls = document.getElementById("optUrls");
const optToc = document.getElementById("optToc");
const optHideSnap = document.getElementById("optHideSnap");
const optDate = document.getElementById("optDate");
const optFooter = document.getElementById("optFooter");
const btnResetHidden = document.getElementById("btnResetHidden");

if (["1", "2", "auto"].includes(params.get("layout"))) optLayout.value = params.get("layout");
const urlParam = params.get("urls");
if (urlParam === "1" || urlParam === "full") optUrls.value = "full";
else if (urlParam === "clean") optUrls.value = "clean";
else optUrls.value = "none";

optToc.checked = params.get("toc") !== "0";
optDate.checked = params.get("date") === "1";
optFooter.checked = params.get("footer") === "1";
optHideSnap.checked = params.get("nosnap") === "1";

document.getElementById("btnBack").addEventListener("click", () => window.close());
document.getElementById("btnPrint").addEventListener("click", () => window.print());

let guideData = null;
let cachedSteps = [];
const hiddenStepIds = new Set();

function isSnapshotStep(s) {
  return /^istantanea\s*:/i.test(String(s.title || "").trim()) && s.click?.visible === false;
}

function renderDocument() {
  const container = document.getElementById("content");
  if (!guideData) return;

  const layout = optLayout.value;
  const urlMode = optUrls.value;
  const showToc = optToc.checked;
  const hideSnap = optHideSnap.checked;
  const showDate = optDate.checked;
  const showFooter = optFooter.checked;

  container.className = `container layout-${layout}`;

  const visible = cachedSteps
    .filter((s) => !hiddenStepIds.has(s.id) && !(hideSnap && isSnapshotStep(s)))
    .map((s, idx) => ({ ...s, num: idx + 1 }));

  btnResetHidden.classList.toggle("hidden", hiddenStepIds.size === 0);
  if (hiddenStepIds.size > 0) {
    btnResetHidden.textContent = `Ripristina nascosti (${hiddenStepIds.size})`;
  }

  const tocHtml = showToc && visible.length > 0
    ? `<section class="toc">
        <h2>Indice</h2>
        <ol class="toc-grid">
          ${visible.map((s) => `<li><span class="toc-num">${s.num}</span><span>${escapeHtml(smartTruncate(s.title, 72))}</span></li>`).join("")}
        </ol>
      </section>`
    : "";

  const stepsHtml = visible.length > 0
    ? visible.map((s, i) => {
        const displayUrl =
          urlMode === "full" ? safeHttpUrl(s.url)
          : urlMode === "clean" ? cleanDisplayUrl(s.url)
          : "";
        const breakClass = layout === "1" && i > 0 ? " step-break" : "";
        return `<article class="step${breakClass}">
          <div class="step-head">
            <div class="num">${s.num}</div>
            <div class="step-title-wrap">
              <h3>${escapeHtml(s.title)}</h3>
              ${displayUrl ? `<div class="url">${escapeHtml(displayUrl)}</div>` : ""}
            </div>
            <button class="step-hide no-print" data-hide-id="${escapeHtml(s.id)}" type="button" title="Escludi questo passaggio dal PDF">Nascondi</button>
          </div>
          ${s.description ? `<p class="desc">${escapeHtml(s.description).replace(/\n/g, "<br>")}</p>` : ""}
          ${s.img ? `<div class="fig"><img src="${s.img}" alt="${escapeHtml(s.title)}" /></div>` : ""}
        </article>`;
      }).join("")
    : `<p class="loading">Nessun passaggio selezionato.</p>`;

  const footerHtml = showFooter
    ? `<footer>ClickDoc ${EXTENSION_VERSION}</footer>`
    : "";

  container.innerHTML = `
    <section class="hero">
      <div class="hero-top">
        <h1>${escapeHtml(guideData.title)}</h1>
        <span class="hero-pill">${visible.length} passaggi</span>
      </div>
      ${showDate ? `<div class="hero-date">${escapeHtml(formatDateIT(guideData.createdAt))}</div>` : ""}
      ${guideData.description ? `<p class="hero-desc">${escapeHtml(guideData.description).replace(/\n/g, "<br>")}</p>` : ""}
    </section>
    ${tocHtml}
    ${stepsHtml}
    ${footerHtml}
  `;

  container.querySelectorAll(".step-hide").forEach((btn) => {
    btn.addEventListener("click", () => {
      hiddenStepIds.add(btn.dataset.hideId);
      renderDocument();
    });
  });
}

[optLayout, optUrls, optToc, optHideSnap, optDate, optFooter].forEach((el) => {
  el.addEventListener("change", renderDocument);
});
btnResetHidden.addEventListener("click", () => {
  hiddenStepIds.clear();
  renderDocument();
});

(async () => {
  const container = document.getElementById("content");
  if (!guideId) {
    container.innerHTML = `<p class="loading">ID guida mancante.</p>`;
    return;
  }
  const guide = await getGuide(guideId);
  const steps = await getStepsForGuide(guideId);
  if (!guide) {
    container.innerHTML = `<p class="loading">Guida non trovata.</p>`;
    return;
  }

  guideData = guide;
  document.title = guide.title || "Guida";

  cachedSteps = [];
  for (let i = 0; i < steps.length; i++) {
    const img = steps[i].originalImage
      ? await renderStepToDataUrl(steps[i], i + 1, { mimeType: "image/jpeg", quality: 0.88, maxWidth: 1600 })
      : "";
    cachedSteps.push({ ...steps[i], img });
  }
  renderDocument();
})();
