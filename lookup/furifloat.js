// 浮かぶ「読み」小窓 (#furiFloat): ふりがなだけを、タブを切り替えずに調べる。
// - helperLookup を通らない: 履歴に入らず（record_lookup なし）、表示中のタブ・モードも変えず、待てモードのお休みにも止められない。
// - 答えは保存しない（persistModeEntry なし）。ふりがなタブのキャッシュ（furiCache）にあれば使うが、書き込みは自分の furiFloatCache だけ。
//   furiCache に書くと、あとでタブで同じ語を調べたときにキャッシュ当たりになって保存されなくなるため。
// - 開くボタン (#furiFloatBtn) は 調べる の右（#helperForm の中）。
// - ふつうは固定なし（"float"）: 見出しをつかんで好きな場所へ動かせる。動かす前は、モードのアイコンの下・履歴タブの左に置く
//   （defaultFuriFloatPosition）。📌 固定（data-dock="pinned"）: 右下に止まる。位置は localStorage。
// - 開閉・固定・位置は localStorage（FURI_FLOAT_STORAGE_KEY）。ほかの設定と同じく Supabase には書かない。
// - 入力欄は「打つ」と「書く」を切り替えなしで受ける（下の「手書き」）。

const furiFloat = document.getElementById("furiFloat");
const furiFloatBtn = document.getElementById("furiFloatBtn");
const furiFloatHead = document.getElementById("furiFloatHead");
const furiFloatPinBtn = document.getElementById("furiFloatPinBtn");
const furiFloatCloseBtn = document.getElementById("furiFloatCloseBtn");
const furiFloatForm = document.getElementById("furiFloatForm");
const furiFloatInput = document.getElementById("furiFloatInput");
const furiFloatResult = document.getElementById("furiFloatResult");
const furiFloatText = document.getElementById("furiFloatText");
const furiFloatReading = document.getElementById("furiFloatReading");
const furiFloatAlt = document.getElementById("furiFloatAlt");

const FURI_FLOAT_STORAGE_KEY = "vocab-clicker-furi-float";
const FURI_FLOAT_MARGIN = 8;
// 保存の形の版。2: 固定なしがふつうになった（2026-12-10）。古い版の 固定・位置 は捨てて、新しいふつうから始める。
const FURI_FLOAT_STATE_VERSION = 2;
// ふつうの位置: モードのアイコンとの間・履歴タブとの間
const FURI_FLOAT_DEFAULT_GAP = 16;

/** 小窓だけで取った答え。保存しない。 */
const furiFloatCache = {};

let furiFloatState = { open: false, pinned: false, x: null, y: null };
let furiFloatController = null;
let furiFloatFetchId = 0;

function loadFuriFloatState() {
  try {
    const raw = JSON.parse(localStorage.getItem(FURI_FLOAT_STORAGE_KEY) || "null");
    if (raw && typeof raw === "object") {
      const current = raw.v === FURI_FLOAT_STATE_VERSION;
      furiFloatState = {
        open: !!raw.open,
        pinned: current && raw.pinned === true,
        x: current && Number.isFinite(raw.x) ? raw.x : null,
        y: current && Number.isFinite(raw.y) ? raw.y : null,
      };
    }
  } catch (_) {
    /* ignore */
  }
}

function saveFuriFloatState() {
  try {
    localStorage.setItem(FURI_FLOAT_STORAGE_KEY, JSON.stringify({ ...furiFloatState, v: FURI_FLOAT_STATE_VERSION }));
  } catch (_) {
    /* ignore */
  }
}

// 浮かせているときの位置を画面の中に収める
function clampFuriFloatPosition(x, y) {
  const w = furiFloat.offsetWidth;
  const h = furiFloat.offsetHeight;
  const maxX = Math.max(FURI_FLOAT_MARGIN, window.innerWidth - w - FURI_FLOAT_MARGIN);
  const maxY = Math.max(FURI_FLOAT_MARGIN, window.innerHeight - h - FURI_FLOAT_MARGIN);
  return {
    x: Math.min(Math.max(FURI_FLOAT_MARGIN, x), maxX),
    y: Math.min(Math.max(FURI_FLOAT_MARGIN, y), maxY),
  };
}

// まだ動かしていないときの場所: モードのアイコンの下（入力欄と同じ高さから）、履歴タブの左端より左（右端をそろえる）。
// 左に小窓の幅が入らないときは画面の左端に寄せる（clamp）。
function defaultFuriFloatPosition() {
  const modes = document.getElementById("helperModes");
  const history = document.getElementById("helperHistory");
  const modesRect = modes ? modes.getBoundingClientRect() : null;
  // 履歴が出ていない（まだ1語も調べていない）ときは、履歴が並ぶ箱（.lookup-box）の左端で
  const edge = history && (history.offsetParent ? history : history.parentElement);
  const historyRect = edge ? edge.getBoundingClientRect() : null;
  const y = modesRect ? modesRect.bottom + FURI_FLOAT_DEFAULT_GAP : FURI_FLOAT_MARGIN;
  const right = historyRect ? historyRect.left - FURI_FLOAT_DEFAULT_GAP : furiFloat.offsetWidth + FURI_FLOAT_MARGIN;
  return clampFuriFloatPosition(right - furiFloat.offsetWidth, y);
}

function applyFuriFloatState() {
  const { open, pinned } = furiFloatState;
  furiFloat.hidden = !open;
  furiFloatBtn.setAttribute("aria-pressed", open ? "true" : "false");
  furiFloatBtn.classList.toggle("active", open);
  furiFloat.dataset.dock = pinned ? "pinned" : "float";
  furiFloatPinBtn.setAttribute("aria-pressed", pinned ? "true" : "false");
  const pinLabel = pinned ? "固定を外して、動かせるようにする" : "右下に固定する";
  furiFloatPinBtn.title = pinLabel;
  furiFloatPinBtn.setAttribute("aria-label", pinLabel);
  if (!open || pinned) {
    furiFloat.style.left = "";
    furiFloat.style.top = "";
    return;
  }
  if (furiFloatState.x == null || furiFloatState.y == null) {
    const def = defaultFuriFloatPosition();
    furiFloat.style.left = def.x + "px";
    furiFloat.style.top = def.y + "px";
    return;
  }
  const pos = clampFuriFloatPosition(furiFloatState.x, furiFloatState.y);
  furiFloat.style.left = pos.x + "px";
  furiFloat.style.top = pos.y + "px";
}

// ペン・指で押したとき（click の pointerType）は入力欄にフォーカスしない。
// Windows のタッチ端末ではフォーカスでタッチキーボードが開いてしまい、書く場所がふさがる。
function byPenOrTouch(e) {
  return !!e && (e.pointerType === "pen" || e.pointerType === "touch");
}

function setFuriFloatOpen(open, opts) {
  furiFloatState.open = !!open;
  saveFuriFloatState();
  applyFuriFloatState();
  if (open && !(opts && opts.noFocus)) {
    furiFloatInput.focus();
    furiFloatInput.select();
  }
  if (!open) clearInk();
  if (!open && furiFloatController) {
    furiFloatController.abort();
    furiFloatController = null;
  }
}

function setFuriFloatPinned(pinned) {
  if (!pinned && furiFloatState.pinned) {
    // 固定を外した瞬間は、いまの場所（右下）からそのまま動かせるように
    const rect = furiFloat.getBoundingClientRect();
    furiFloatState.x = rect.left;
    furiFloatState.y = rect.top;
  }
  furiFloatState.pinned = !!pinned;
  saveFuriFloatState();
  applyFuriFloatState();
}

// ---- 調べる（ふりがなの prompt だけ。履歴・モード・待てモードには触らない） ----

// 読んだ言葉のとなりの丸ボタン（漢字辞典の「よく使う言葉」と同じ見た目）: 辞書・例文・漢字辞典で調べるパネルに送る。
// これは helperLookup を通る（履歴に入る・待てモードで止まる）。小窓の読みそのものは今までどおり helperLookup を通らない。
// 辞書がふつう（.active で強めに出す）。
const furiFloatGo = document.getElementById("furiFloatGo");
const FURI_FLOAT_GO_MODES = [
  { mode: "dict", icon: "lookup.png" },
  { mode: "sentence", icon: "sentence.png" },
  { mode: "jiten", icon: "jiten.png" }
];
let furiFloatQuery = "";

function renderFuriFloatGo() {
  for (const m of FURI_FLOAT_GO_MODES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "jiten-follow-btn furi-float-go-btn";
    btn.dataset.mode = m.mode;
    btn.classList.toggle("active", m.mode === "dict");
    const label = HELPER_MODE_LABELS[m.mode] + "で調べる";
    btn.setAttribute("aria-label", label);
    btn.title = label;
    const img = document.createElement("img");
    img.className = "mode-icon";
    img.src = "icons_png/web/" + m.icon;
    img.alt = "";
    img.width = 48;
    img.height = 48;
    btn.append(img);
    btn.addEventListener("click", () => {
      if (!furiFloatQuery || readingBlocked()) return;
      helperLookup(furiFloatQuery, { mode: m.mode });
      pulseLookupBox();
    });
    furiFloatGo.append(btn);
  }
}

renderFuriFloatGo();

function renderFuriFloatMessage(text, isError) {
  furiFloatGo.hidden = true;
  furiFloatResult.hidden = false;
  syncFuriFloatClear();
  furiFloatResult.classList.toggle("error", !!isError);
  furiFloatText.textContent = text;
  furiFloatReading.textContent = "";
  furiFloatAlt.textContent = "";
}

async function furiFloatLookup(raw) {
  const query = stripLineBreaks(raw != null ? String(raw) : furiFloatInput.value).trim();
  if (!query) return;
  if (raw != null) furiFloatInput.value = query;
  syncFuriFloatClear();
  if (furiFloatController) furiFloatController.abort();
  furiFloatController = null;
  const fetchId = ++furiFloatFetchId;

  const cached = furiCache[query] || furiFloatCache[query];
  if (cached) {
    renderFuriFloatEntry(cached, query);
    return;
  }
  if (!hasApiKey() && !useProxy()) {
    renderFuriFloatMessage("APIキーを設定してください", true);
    return;
  }
  renderFuriFloatMessage("…", false);
  const controller = new AbortController();
  furiFloatController = controller;
  try {
    const entry = await fetchFuriEntry(query, controller.signal);
    furiFloatCache[query] = entry;
    if (fetchId !== furiFloatFetchId) return;
    renderFuriFloatEntry(entry, query);
  } catch (err) {
    if (err?.name === "AbortError" || fetchId !== furiFloatFetchId) return;
    renderFuriFloatMessage("読みを読み込めませんでした", true);
  } finally {
    if (furiFloatController === controller) furiFloatController = null;
  }
}

function renderFuriFloatEntry(entry, query) {
  furiFloatResult.hidden = false;
  syncFuriFloatClear();
  furiFloatResult.classList.remove("error");
  fillFuriEntry(furiFloatText, furiFloatReading, furiFloatAlt, entry, query);
  furiFloatQuery = query;
  furiFloatGo.hidden = false;
}

// ---- 手書き: 入力欄に直接書く（切り替えなし） ----
// 入力欄の上に #furiFloatInk（pointer-events: none）を重ね、ポインターは入力欄で受ける。
// - ペン: いつでも書く（字が入っていても）。
// - マウス・指: 入力欄が空のときだけ、INK_DRAG_PX 以上動かしたら書く。動かさずに離せば、ふつうにカーソルが入って打てる。
// - 書いたら認識（lookup/handwriting.js の requestHandwritingCandidates）→ 候補を押すと入力の後ろに足して、すぐ読む。
//   Enter は第1候補で。キーを打ち始めたら書いた字は消える。
const furiFloatInk = document.getElementById("furiFloatInk");
const furiFloatInkCtx = furiFloatInk.getContext("2d");
const furiFloatInkBar = document.getElementById("furiFloatInkBar");
const furiFloatCands = document.getElementById("furiFloatCands");
const furiFloatInkUndoBtn = document.getElementById("furiFloatInkUndoBtn");
const furiFloatInkClearBtn = document.getElementById("furiFloatInkClearBtn");
const INK_DRAG_PX = 6;

let inkStrokes = [];
let inkStroke = null; // 書いている最中の一画
let inkPending = null; // マウス・指: 押したが、まだ書くか打つか決まっていない { id, x, y, t }
let inkStartTime = 0;
let inkSize = { w: 300, h: 100 };
let inkTimer = 0;
let inkRequestId = 0;
let inkCandidates = [];

function syncInkCanvasSize() {
  const w = furiFloatInk.clientWidth;
  const h = furiFloatInk.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  inkSize = { w, h };
  furiFloatInk.width = Math.round(w * dpr);
  furiFloatInk.height = Math.round(h * dpr);
  furiFloatInkCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  redrawInk();
}

function redrawInk() {
  const ctx = furiFloatInkCtx;
  ctx.clearRect(0, 0, inkSize.w, inkSize.h);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = "#1c1915";
  ctx.fillStyle = "#1c1915";
  for (const stroke of inkStrokes) {
    ctx.beginPath();
    if (stroke.length === 1) {
      ctx.arc(stroke[0].x, stroke[0].y, 1.8, 0, Math.PI * 2);
      ctx.fill();
      continue;
    }
    ctx.moveTo(stroke[0].x, stroke[0].y);
    for (let i = 1; i < stroke.length; i++) ctx.lineTo(stroke[i].x, stroke[i].y);
    ctx.stroke();
  }
}

function inkPoint(e) {
  const rect = furiFloatInk.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top, t: Math.round(performance.now() - inkStartTime) };
}

// 候補の行はいつも場所を取っておく（右下に固定しているとき、書き始めに小窓が伸びて入力欄がペンの下から動かないように）
const INK_HINT = "ペンや指で書くと、ここに候補";

function syncInkUi() {
  const inking = inkStrokes.length > 0;
  furiFloat.classList.toggle("is-inking", inking);
  furiFloatInkUndoBtn.disabled = !inking;
  syncFuriFloatClear();
}

// × クリア: 入力・書いた字・答えのどれかがあるときだけ出す
const furiFloatClear = document.getElementById("furiFloatClear");

function syncFuriFloatClear() {
  furiFloatClear.hidden = !(furiFloatInput.value || inkStrokes.length || !furiFloatResult.hidden);
}

function clearFuriFloat(e) {
  if (furiFloatController) furiFloatController.abort();
  furiFloatController = null;
  furiFloatFetchId++;
  clearInk();
  furiFloatInput.value = "";
  furiFloatResult.hidden = true;
  furiFloatResult.classList.remove("error");
  furiFloatGo.hidden = true;
  furiFloatQuery = "";
  furiFloatText.textContent = "";
  furiFloatReading.textContent = "";
  furiFloatAlt.replaceChildren();
  furiFloatAlt.classList.remove("has-notes");
  syncFuriFloatClear();
  if (!byPenOrTouch(e)) furiFloatInput.focus();
}

furiFloatClear.addEventListener("click", clearFuriFloat);

function clearInk() {
  clearTimeout(inkTimer);
  inkRequestId++;
  inkStrokes = [];
  inkStroke = null;
  inkPending = null;
  inkCandidates = [];
  setInkStatus(INK_HINT);
  redrawInk();
  syncInkUi();
}

function setInkStatus(text, isError) {
  furiFloatCands.replaceChildren();
  furiFloatCands.classList.toggle("error", !!isError);
  const note = document.createElement("span");
  note.className = "furi-float-cands-status";
  note.textContent = text;
  furiFloatCands.append(note);
}

function renderInkCandidates() {
  furiFloatCands.replaceChildren();
  furiFloatCands.classList.remove("error");
  if (!inkCandidates.length) {
    setInkStatus("候補が見つかりませんでした");
    return;
  }
  for (const text of inkCandidates) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "furi-float-cand";
    btn.textContent = text;
    btn.title = `「${text}」を読む`;
    btn.addEventListener("click", () => chooseInkCandidate(text));
    furiFloatCands.append(btn);
  }
}

async function recognizeInk() {
  clearTimeout(inkTimer);
  if (!inkStrokes.length) return;
  const requestId = ++inkRequestId;
  if (!inkCandidates.length) setInkStatus("認識中…");
  try {
    const candidates = await requestHandwritingCandidates(inkStrokes, inkSize);
    if (requestId !== inkRequestId) return;
    inkCandidates = candidates;
    renderInkCandidates();
  } catch (err) {
    if (requestId !== inkRequestId) return;
    console.warn("handwriting recognition failed", err);
    inkCandidates = [];
    setInkStatus("認識できませんでした（ネットワークを確認してください）", true);
  }
}

// 候補を入力の後ろに足して、書いた字を消し、すぐ読む
function chooseInkCandidate(text) {
  const base = stripLineBreaks(furiFloatInput.value).trim();
  clearInk();
  furiFloatLookup(base + text);
}

function startInkStroke(e, firstPoint) {
  clearTimeout(inkTimer);
  if (document.activeElement === furiFloatInput) furiFloatInput.blur();
  if (!inkStrokes.length) inkStartTime = performance.now() - (firstPoint ? firstPoint.t : 0);
  try {
    furiFloatInput.setPointerCapture(e.pointerId);
  } catch (_) {
    /* もう離れたポインターなど */
  }
  inkStroke = { id: e.pointerId, points: [] };
  if (firstPoint) inkStroke.points.push({ x: firstPoint.x, y: firstPoint.y, t: 0 });
  inkStroke.points.push(inkPoint(e));
  inkStrokes.push(inkStroke.points);
  redrawInk();
  syncInkUi();
}

furiFloatInput.addEventListener("pointerdown", (e) => {
  if (e.pointerType === "mouse" && e.button !== 0) return;
  if (e.pointerType === "pen") {
    e.preventDefault(); // カーソルを入れない・文字を選ばない
    startInkStroke(e, null);
    return;
  }
  // マウス・指: 空のとき、または書きかけがあるときだけ、動かせば書く候補にする
  if (stripLineBreaks(furiFloatInput.value).trim() && !inkStrokes.length) return;
  const rect = furiFloatInk.getBoundingClientRect();
  inkPending = { id: e.pointerId, x: e.clientX - rect.left, y: e.clientY - rect.top, cx: e.clientX, cy: e.clientY, t: performance.now() };
});

furiFloatInput.addEventListener("pointermove", (e) => {
  if (inkPending && e.pointerId === inkPending.id) {
    if (Math.hypot(e.clientX - inkPending.cx, e.clientY - inkPending.cy) < INK_DRAG_PX) return;
    const p = inkPending;
    inkPending = null;
    e.preventDefault();
    if (!inkStrokes.length) inkStartTime = p.t;
    startInkStroke(e, { x: p.x, y: p.y, t: Math.round(p.t - inkStartTime) });
    return;
  }
  if (!inkStroke || e.pointerId !== inkStroke.id) return;
  e.preventDefault();
  const events = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
  for (const ev of (events.length ? events : [e])) inkStroke.points.push(inkPoint(ev));
  redrawInk();
});

function endInkStroke(e) {
  if (inkPending && e.pointerId === inkPending.id) inkPending = null;
  if (!inkStroke || e.pointerId !== inkStroke.id) return;
  inkStroke = null;
  if (furiFloatInput.hasPointerCapture(e.pointerId)) furiFloatInput.releasePointerCapture(e.pointerId);
  clearTimeout(inkTimer);
  inkTimer = setTimeout(recognizeInk, HANDWRITING_AUTO_RECOGNIZE_MS);
}

furiFloatInput.addEventListener("pointerup", endInkStroke);
furiFloatInput.addEventListener("pointercancel", endInkStroke);

// 書いたあとのクリックでカーソルが入らないように（マウスで書くと mouseup のあと focus しようとする）
furiFloatInput.addEventListener("mousedown", (e) => {
  if (inkStrokes.length) e.preventDefault();
});

furiFloatInkUndoBtn.addEventListener("click", () => {
  if (inkStroke) return;
  inkStrokes.pop();
  inkRequestId++;
  redrawInk();
  syncInkUi();
  if (inkStrokes.length) {
    inkTimer = setTimeout(recognizeInk, 300);
  } else {
    clearInk();
  }
});

furiFloatInkClearBtn.addEventListener("click", (e) => {
  clearInk();
  if (!byPenOrTouch(e)) furiFloatInput.focus();
});

new ResizeObserver(syncInkCanvasSize).observe(furiFloatInk);
setInkStatus(INK_HINT);
syncInkUi();

// ---- つかんで動かす（固定を外しているときだけ） ----

let furiFloatDrag = null;

furiFloatHead.addEventListener("pointerdown", (e) => {
  if (furiFloatState.pinned || e.button !== 0 || e.target.closest("button")) return;
  const rect = furiFloat.getBoundingClientRect();
  furiFloatDrag = { id: e.pointerId, dx: e.clientX - rect.left, dy: e.clientY - rect.top };
  furiFloatHead.setPointerCapture(e.pointerId);
  furiFloat.classList.add("is-dragging");
  e.preventDefault();
});

furiFloatHead.addEventListener("pointermove", (e) => {
  if (!furiFloatDrag || e.pointerId !== furiFloatDrag.id) return;
  const pos = clampFuriFloatPosition(e.clientX - furiFloatDrag.dx, e.clientY - furiFloatDrag.dy);
  furiFloat.style.left = pos.x + "px";
  furiFloat.style.top = pos.y + "px";
});

function endFuriFloatDrag(e) {
  if (!furiFloatDrag || e.pointerId !== furiFloatDrag.id) return;
  furiFloatDrag = null;
  furiFloat.classList.remove("is-dragging");
  const rect = furiFloat.getBoundingClientRect();
  furiFloatState.x = rect.left;
  furiFloatState.y = rect.top;
  saveFuriFloatState();
}

furiFloatHead.addEventListener("pointerup", endFuriFloatDrag);
furiFloatHead.addEventListener("pointercancel", endFuriFloatDrag);

window.addEventListener("resize", () => {
  if (furiFloatState.open && !furiFloatState.pinned) applyFuriFloatState();
});

// ---- ボタン・入力 ----

furiFloatBtn.addEventListener("click", (e) => setFuriFloatOpen(!furiFloatState.open, { noFocus: byPenOrTouch(e) }));
furiFloatCloseBtn.addEventListener("click", () => {
  setFuriFloatOpen(false);
  furiFloatBtn.focus();
});
furiFloatPinBtn.addEventListener("click", () => setFuriFloatPinned(!furiFloatState.pinned));

// Enter: 書いた字があれば第1候補で（認識がまだなら、すぐ認識してから）
async function submitFuriFloat() {
  if (inkStrokes.length) {
    if (!inkCandidates.length) await recognizeInk();
    if (inkCandidates.length) chooseInkCandidate(inkCandidates[0]);
    return;
  }
  furiFloatLookup();
}

furiFloatForm.addEventListener("submit", (e) => {
  e.preventDefault();
  submitFuriFloat();
});

furiFloatInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    e.preventDefault();
    if (inkStrokes.length) clearInk();
    else if (furiFloatInput.value || !furiFloatResult.hidden) clearFuriFloat();
    else setFuriFloatOpen(false);
    return;
  }
  // 打ち始めたら書いた字は捨てる（Enter・修飾キーだけは別）
  if (inkStrokes.length && e.key !== "Enter" && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.length === 1) clearInk();
  if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  submitFuriFloat();
});

furiFloatInput.addEventListener("input", () => {
  if (inkStrokes.length && !inkStroke) clearInk(); // IME・貼り付けで入力が変わったときも打つほうを優先
  syncFuriFloatClear();
  const value = furiFloatInput.value;
  if (!/[\r\n]/.test(value)) return;
  const caret = stripLineBreaks(value.slice(0, furiFloatInput.selectionStart)).length;
  furiFloatInput.value = stripLineBreaks(value);
  furiFloatInput.setSelectionRange(caret, caret);
});

furiFloatReading.addEventListener("click", () => {
  if (furiFloatResult.classList.contains("error")) return;
  copyFuriReading(furiFloatReading);
});

// 書いたあとは入力欄からフォーカスが外れているので、Esc は小窓全体で受ける
furiFloat.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.target === furiFloatInput || !inkStrokes.length) return;
  e.preventDefault();
  clearInk();
});

// バブルや選んだ文字を小窓に落とすと、その読みを出す（調べるパネルのタブには行かない）
furiFloat.addEventListener("dragover", (e) => {
  if (!dragCarriesWord(e.dataTransfer)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = "copy";
  furiFloat.classList.add("drop-target");
});
furiFloat.addEventListener("dragleave", (e) => {
  if (!furiFloat.contains(e.relatedTarget)) furiFloat.classList.remove("drop-target");
});
furiFloat.addEventListener("drop", (e) => {
  furiFloat.classList.remove("drop-target");
  const payload = dragCarriesWord(e.dataTransfer) ? readDragPayload(e.dataTransfer) : null;
  endWordDrag();
  if (!payload) return;
  e.preventDefault();
  furiFloatLookup(payload.word);
});

// ほかのタブで開閉・固定・位置を変えたら合わせる
window.addEventListener("storage", (e) => {
  if (e.key !== FURI_FLOAT_STORAGE_KEY) return;
  loadFuriFloatState();
  applyFuriFloatState();
});

loadFuriFloatState();
applyFuriFloatState();
