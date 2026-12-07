// ふりがなモード (furi): 読みだけ（ルビ）。

const helperFuriBlock = document.getElementById("helperFuriBlock");
const helperFuriText = document.getElementById("helperFuriText");
const helperFuriReading = document.getElementById("helperFuriReading");
const helperFuriAlt = document.getElementById("helperFuriAlt");

// ふりがな: 読みだけ（prompts.js の buildFuriPrompt）。ルビ: は Q に {よみ} を足した形。
// entry: { ruby: [{ t, r? }], reading, alt: [] }。ruby が空なら Q をそのまま出す（かなだけの Q、またはモデルが Q を書き換えたとき）。
const FURI_RUBY_RE = /([\u3400-\u9fff\uf900-\ufaff々〆ヶ0-9０-９A-Za-zＡ-Ｚａ-ｚ]+)\{([^{}]*)\}/g;

function parseRubyLine(line) {
  const segs = [];
  const pushText = (raw) => {
    const t = raw.replace(/\{[^{}]*\}/g, ""); // かなの後ろなどに付いた余計な {…} は捨てる
    if (!t) return;
    const last = segs[segs.length - 1];
    if (last && !last.r) last.t += t;
    else segs.push({ t });
  };
  let at = 0;
  for (const m of line.matchAll(FURI_RUBY_RE)) {
    pushText(line.slice(at, m.index));
    const r = m[2].trim();
    if (r && r !== m[1]) segs.push({ t: m[1], r });
    else pushText(m[1]);
    at = m.index + m[0].length;
  }
  pushText(line.slice(at));
  return segs;
}

// ルビの本文が Q と同じか。空白と全角・半角の差は見ない。
function sameFuriText(a, b) {
  const key = (s) => String(s || "").normalize("NFKC").replace(/\s+/g, "");
  return key(a) === key(b);
}

function parseFuriResponse(raw, query) {
  const text = raw.trim().replace(/^```(?:\w+)?\n?|\n?```$/g, "").trim();
  const pick = (re) => {
    const m = text.match(re);
    return m ? m[1].trim() : "";
  };
  const rubyRaw = stripWrappingQuotes(pick(/^\s*(?:ルビ|ruby)\s*[:：]\s*(.+)$/im));
  const altRaw = stripWrappingQuotes(pick(/^\s*(?:別|ほかの読み|other)\s*[:：]\s*(.+)$/im));
  let reading = stripWrappingQuotes(pick(/^\s*(?:読み(?:方)?|よみ|reading)\s*[:：]\s*(.+)$/im));
  const segs = rubyRaw ? parseRubyLine(rubyRaw) : [];
  if (!reading && segs.length) reading = segs.map((s) => s.r || s.t).join("");
  if (!reading) throw new Error("empty");
  const ruby = segs.some((s) => s.r) && sameFuriText(segs.map((s) => s.t).join(""), query) ? segs : [];
  const alt = isNoneList(altRaw) ? [] : splitReadings(altRaw).filter((r) => r !== reading);
  const notes = alt.length ? parseFuriNotes(text) : [];
  return notes.length ? { ruby, reading, alt, notes } : { ruby, reading, alt };
}

// 読み分け: 「よみ｜いつこの読みか」を1行ずつ。→ [{ r, note }]。同じ読みの2行目は捨てる。
// 2026-12-07 より前に保存した答えには notes がない（ほかの読み：… だけ出す）。
function parseFuriNotes(text) {
  const notes = [];
  for (const m of text.matchAll(/^\s*読み分け\s*[:：]\s*(.+)$/gim)) {
    const parts = m[1].split(/[｜|]/);
    if (parts.length < 2) continue;
    const r = stripWrappingQuotes(parts[0]).replace(/[（(].*?[）)]/g, "").trim();
    const note = parts.slice(1).join("｜").trim();
    if (!r || !note || notes.some((n) => n.r === r)) continue;
    notes.push({ r, note });
  }
  return notes;
}

async function fetchFuriEntry(query, signal) {
  return parseFuriResponse(await requestPrompt("furi", buildFuriPrompt(query), signal), query);
}

// ふりがな: 入力をそのまま大きく出し、漢字に <ruby> で読みを付ける。
// 全体の読み（クリックでコピー）は、ルビが付かなかったときだけ下に出す。
function renderFuriMessage(text) {
  helperFuriText.textContent = text;
  helperFuriReading.textContent = "";
  helperFuriAlt.textContent = "";
}

function renderFuriPending(text) {
  helperResult.classList.remove("error");
  renderFuriMessage(text);
}

function renderFuriError(message) {
  helperResult.classList.add("error");
  renderFuriMessage(message);
}

// ふりがなの答えを3つの要素（本文＋ルビ・全体の読み・ほかの読み）に描く。
// タブの ふりがな と、浮かぶ「読み」小窓（lookup/furifloat.js）の両方が使う。
function fillFuriEntry(textEl, readingEl, altEl, entry, query) {
  textEl.replaceChildren();
  const hasRuby = !!(entry && entry.ruby && entry.ruby.length);
  const segs = hasRuby ? entry.ruby : [{ t: query }];
  for (const s of segs) {
    if (!s.r) {
      textEl.append(document.createTextNode(s.t));
      continue;
    }
    const ruby = document.createElement("ruby");
    const rt = document.createElement("rt");
    rt.textContent = s.r;
    ruby.append(document.createTextNode(s.t), rt);
    textEl.append(ruby);
  }
  readingEl.textContent = hasRuby ? "" : (entry && entry.reading) || "";
  const alt = (entry && entry.alt) || [];
  const notes = (entry && entry.notes) || [];
  altEl.replaceChildren();
  altEl.classList.toggle("has-notes", notes.length > 0);
  if (!notes.length) {
    altEl.textContent = alt.length ? "ほかの読み：" + alt.join("、") : "";
    return;
  }
  // 読み分け: 読みごとに、どんな意味・場面でその読みになるか（いちばんふつうの読みが先）
  const label = document.createElement("div");
  label.className = "furi-notes-label";
  label.textContent = "読み分け";
  altEl.append(label);
  const main = (entry && entry.reading) || "";
  for (const n of notes) {
    const row = document.createElement("div");
    row.className = "furi-note" + (n.r === main ? " is-main" : "");
    const r = document.createElement("span");
    r.className = "furi-note-r";
    r.textContent = n.r;
    const note = document.createElement("span");
    note.className = "furi-note-text";
    note.textContent = n.note;
    row.append(r, note);
    altEl.append(row);
  }
}

function renderFuriEntry(entry, query) {
  helperResult.classList.remove("error");
  fillFuriEntry(helperFuriText, helperFuriReading, helperFuriAlt, entry, query);
}

// 全体の読みをクリックでコピー（「コピーしました」を少し出して戻す）
async function copyFuriReading(el) {
  const text = el.textContent.trim();
  if (!text || text === "コピーしました") return;
  try {
    await navigator.clipboard.writeText(text);
    el.textContent = "コピーしました";
    setTimeout(() => {
      if (el.textContent === "コピーしました") el.textContent = text;
    }, 900);
  } catch {
    /* ignore */
  }
}

const FURI_INPUT_PLACEHOLDER = "語・フレーズ・文（読みだけ）";

helperFuriReading.addEventListener("click", () => {
  if (helperResult.classList.contains("error")) return;
  copyFuriReading(helperFuriReading);
});
