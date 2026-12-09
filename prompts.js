// prompts.js — Collects every prompt the Retrieve panels send to Claude in one place.
// Loaded in both lookup.html and vocab_clicker.html, before the files in lookup/ (a plain <script>, so the names defined here are shared as-is).
//
// Feel free to change the wording. But each prompt has the model reply in "label: content" lines,
// and the parsers in lookup/modes/*.js read them by those labels. Don't change the label names or the line format (the ｜ and ; separators).
// Above each prompt is a "Parser: function name / labels" note.
// JITEN_MAX_WORDS and CMP_LETTERS are constants in lookup/modes/jiten.js and cmp.js; usageLabelPromptList is in lookup/modes/dict.js (shared with the parser).

const CLAUDE_MODEL = "claude-haiku-5-5";
const CLAUDE_MODEL_SONNET = "claude-sonnet-5-5";
const CLAUDE_MODEL_OPUS = "claude-opus-5-5";

// Per-mode settings.
// API constraints for these models:
//   - temperature can't be sent (anything other than the default returns a 400). No mode sends it.
//   - Thinking (adaptive thinking) is on by default and counts toward max_tokens, so the other modes turn it off with thinking: false
//     (Haiku uses {type:"disabled"}, Sonnet uses {type:"between_tools"}; see thinkingOffFor in lookup/api.js).
//     Opus 5.5 can't turn it off; effort sets how much it thinks.
//   - max_tokens has headroom; you only pay for what's used.
// effort: low | medium | high (models with thinking off go up to high). The max_tokens cap lives on the Vercel proxy side (api/claude.js).
// Modes with noGakusei: true don't get the grade-6 mode (小6モード) harness (requestPrompt in lookup/api.js / persistModeEntry in lookup/saved.js).
const PROMPT_SETTINGS = {
  dict:     { model: CLAUDE_MODEL_SONNET, maxTokens: 580,  effort: "high", thinking: false }, // Dictionary (definition)
  en:       { model: CLAUDE_MODEL,        maxTokens: 260,  effort: "high", thinking: false }, // Dictionary: show English translation (英訳を表示)
  gloss:    { model: CLAUDE_MODEL,        maxTokens: 80,   effort: "high", thinking: false }, // Dictionary: show gloss (訳語を表示) — only for saved answers without 訳
  sentence: { model: CLAUDE_MODEL_SONNET, maxTokens: 340,  effort: "high", thinking: false }, // Example sentences
  jiten:    { model: CLAUDE_MODEL_SONNET, maxTokens: 640,  effort: "high", thinking: false }, // Kanji dictionary (one request per character)
  thes:     { model: CLAUDE_MODEL,        maxTokens: 370,  effort: "high", thinking: false }, // Synonyms
  cmp:      { model: CLAUDE_MODEL_SONNET, maxTokens: 1300, effort: "high", thinking: false }, // Usage differences (使い分け)
  kanji:    { model: CLAUDE_MODEL_SONNET, maxTokens: 290,  effort: "high", thinking: false }, // Kanji spelling (漢字表記)
  // Furigana: readings only. Input can be a whole sentence, so max_tokens is generous.
  // noGakusei: readings are the same in grade-6 mode, so no harness, and both levels share the answer (saved as standard).
  furi:     { model: CLAUDE_MODEL_SONNET, maxTokens: 1300, effort: "high", thinking: false, noGakusei: true },
  // Phrasing (言い回し): judging "is this how people normally say it" takes knowledge and judgment, so Opus thinks about it.
  // Replies run about 150–300 tokens; the rest is for thinking. If medium isn't enough (verdicts wobble), switch to high and raise max_tokens too.
  iimawashi: { model: CLAUDE_MODEL_OPUS,  maxTokens: 4096, effort: "medium", thinking: true },
  // Picks one word from wait mode's (待てモード) "later" (あとで) list (lookup/pool.js). The reply is a single line; effort is low to keep the thinking short,
  // and max_tokens is mostly for the thinking. noGakusei: it only picks a word and returns no explanation, so no harness even in grade-6 mode.
  pool:      { model: CLAUDE_MODEL_OPUS,  maxTokens: 2048, effort: "low", thinking: true, noGakusei: true }
};

// ── Wait mode's "later" list: if you look up just one word now, which one? ────────────
// Parser: parsePoolPick (lookup/pool.js) / 選: (the word's number in the list below)
// Deliberately thin prompt: just the word list and the "worth looking up" criteria. No reason is asked for (the app only marks a pill).
function buildPoolPickPrompt(words) {
  return [
    "A learner of Japanese (upper-intermediate; reads native novels and manga) met the words below while reading and has not looked them up. They can look up only ONE of them now.",
    "Pick the one with the best return on that single lookup: a word that is common and will keep coming up in other texts, and whose meaning is hard to work out from its kanji or from context. Rare, one-off, or easily guessed words return the least.",
    "",
    ...words.map((w, i) => `${i + 1}. ${w}`),
    "",
    "Reply with exactly one line and nothing else:",
    "選: <the number of the word>"
  ].join("\n");
}

// ── Did you mean (shared by dictionary and kanji spelling) ────────────
// Parser: parseSuggestion / 候補: (empty when なし; read before any other label)
// 候補 is filled in only when Q isn't a real word or spelling (a typo, a wrong kanji, or a conversion error like 賞も無い),
// and then only the 候補 line is returned. The app shows just "did you mean", so guessed definitions or spellings never end up in the cache.
function buildSuggestionRules() {
  return [
    "First decide whether Q is an established Japanese word, phrase or spelling.",
    "If it is not (a typo, a wrong kanji, or a bad kana-kanji conversion such as 賞も無い for しょうもない), put the word the writer most likely meant, spelled the usual way, in 候補, and output ONLY the 候補 line. Do not answer for Q itself.",
    "A bad conversion keeps the reading the writer typed, so 候補 must have the same reading as Q (賞も無い is read しょうもない, so 候補 is しょうもない, not しようもない).",
    "Rare, literary, archaic, dialect and slang words, proper nouns, inflected forms, kana spellings of real words, and established alternate spellings (綺麗・奇麗・きれい) all count as established. For those, or whenever you are unsure, write 候補: なし and continue."
  ];
}

// ── Dictionary ──────────────────────────────
// Parser: parseDictResponse / 候補:, 見出し:, 活用:, 読み:, 表記:, 同音: (separated by 、), JA: (with labels like 〔口語〕), 訳:
// Dictionary: Sonnet writes the definition (JA). The English translation is made from JA by fetchEnOnly (Haiku) via "show English translation" (英訳を表示).
// Sonnet, not Haiku, writes definitions: Haiku translated idioms literally (口が減らない = おしゃべり).
// 訳 is an English equivalent of the word itself, not a translation of the definition; the app shows it beside the reading via "show gloss" (訳語を表示).
// Saved answers without 訳 get it afterwards from buildGlossPrompt (Haiku).
// Kana-only Q: define only the word Q most often means; other words with that reading go in 同音 (the app shows them as buttons that look the word up in that kanji),
// and 表記 gives the defined word's kanji (なし if very rare). When Q contains kanji, both are なし (the parser discards them too).
// Inflected Q (疲れ果て, 美しく): 見出し is the dictionary form and 活用 names Q's form; the definition, reading, spelling and 訳 are about 見出し.
// The app shows 読み【見出し】 as the heading, with 活用 next to the small Q above it.
// Usage labels (USAGE_LABELS, lookup/modes/dict.js) go into JA as 〔口語〕 etc. instead of sentences; the app turns them into badges, right after the sense number when there are ①②③.
// Prompt caching: returns { fixed, rest }. buildClaudeBody (lookup/api.js) sends fixed as a cached text block and rest after it.
// fixed must not depend on the query (byte-identical every call) or the cache never hits. It must stay over 512 tokens to be cached at all.
function buildFreeLookupPrompt(query) {
  return { fixed: buildDictInstructions(), rest: "Q: " + query };
}

function buildDictInstructions() {
  return [
    "Define this Japanese word or phrase the way a careful monolingual dictionary (大辞林・明鏡国語辞典) would.",
    ...buildSuggestionRules(),
    "- Dictionary form: if Q is an inflected form of a verb, い-adjective or な-adjective (疲れ果て, 食べさせられた, 美しく, 静かに, 行かなかった), define its dictionary form (疲れ果てる, 食べる, 美しい, 静か) and put that in 見出し. For a phrase whose last word is inflected (口が減らなかった), 見出し is the whole phrase in dictionary form (口が減らない). If Q is already a dictionary headword, including nouns, adverbs and set expressions that come from a verb form (例えば, 改めて, 思わず, 疲れ, 晴れ), 見出し is Q unchanged.",
    "- 活用: only when 見出し differs from Q, the short school-grammar name of Q's form (連用形, て形, 過去形, 否定形, 受身形, 使役形, 可能形, 仮定形, 意志形; combine with ・ when needed, e.g. 使役受身・過去形). Otherwise なし. Never mention the inflection in JA.",
    "- 読み, 表記, JA and 訳 are all about 見出し, not about Q's inflected form.",
    "- If Q is written without kanji and several common words share its reading (はし: 橋・箸・端), define only the one Q most often means on its own. Put the others in 同音, never in the numbered senses.",
    "- Idiom (慣用句), proverb or set phrase: give its established idiomatic meaning. Never build the meaning from the literal parts.",
    "- Usage labels: when the word, or one of its senses, clearly belongs to one of these, mark it with the label in 〔〕 exactly as written: " + usageLabelPromptList() + ". Put a label that applies to every sense at the very start of JA; put a label for one sense right after its number (②〔俗語〕…). Most words need none. Use only these labels (and 〔新〕 above), and never also describe that register in words (no くだけた言い方 / 俗な言い方 / 文語的な表現 sentences).",
    "- Convey any other connotation the word carries (disapproving, ironic, humble, praising, etc.) briefly in words.",
    "- If the word you define has more than one distinct sense in common use, number them ①②③, most standard first.",
    "- Give the standard meaning first. If a newer or alternate usage is now widespread, add it after, marked 〔新〕. If dictionaries treat that usage as a mistake, say so (誤用とされる).",
    "- If you are not sure of a meaning, say so briefly instead of guessing.",
    "- 訳 is the closest English equivalent of the word you defined, the way a 和英 dictionary gives it: a word or short phrase, not a definition or explanation. For an idiom, give the natural English equivalent expression, never a literal rendering. If the senses need different English words, give up to 3 separated by \"; \", in the same order as the senses.",
    "- 表記: only when Q has no kanji. The standard kanji spelling of the word you defined (くちがへらない → 口が減らない, きれい → 綺麗), even if the word is usually written in kana. Write なし if Q contains kanji, if the word has no kanji spelling, or if its kanji spelling is very rare or archaic (とても → なし, not 迚も).",
    "- 同音: only when Q has no kanji. Other common words with exactly the same reading, each in its usual kanji spelling, most common first, at most 4, separated by 、. The same verb written with different kanji for different meanings counts (あう: 会う → 合う、遭う). Leave out alternate spellings of the word you defined, rare words and proper nouns. なし if there are none.",
    "Output these 8 lines in this order and nothing else (only the 候補 line when 候補 is not なし):",
    "候補: <most likely intended word, or なし>",
    "見出し: <dictionary form of the word you define (Q itself if Q is not inflected)>",
    "活用: <name of Q's inflected form, or なし>",
    "読み: <hiragana reading of 見出し; katakana if that is normal>",
    "表記: <kanji spelling of the word you defined, or なし>",
    "同音: <other words with the same reading, or なし>",
    "JA: <Japanese definition, all on ONE line>",
    "訳: <closest English equivalent of the word you defined>",
    ""
  ].join("\n");
}

// Show gloss (訳語を表示; only for saved answers without 訳): an English equivalent of the word itself. Returns one line of English (no label).
// JA is passed only to pick the right sense (not to have the definition translated).
function buildGlossPrompt(word, reading, ja) {
  return [
    "Give the closest English equivalent of this Japanese word or phrase itself, the way a 和英 dictionary would: a word or short phrase, not a definition or explanation.",
    "Use the Japanese definition only to pick the right sense. If the senses need different English words, give up to 3 separated by \"; \", in the same order as the senses.",
    "For an idiom, give the natural English equivalent expression, never a literal word-by-word rendering.",
    "Output ONLY the English on one line. No quotes or labels.",
    "",
    "Word: " + word,
    "Reading: " + reading,
    "JA: " + ja
  ].join("\n");
}

// Show English translation (英訳を表示): just renders the JA definition above in English. Returns one line of English (no label).
function buildEnOnlyPrompt(word, reading, ja) {
  return [
    "Translate this Japanese dictionary definition into a short English gloss.",
    "Translate only what the definition says. Do not add a literal word-by-word reading of the headword.",
    "Keep sense numbers (①②) only if the definition has them. Render 〔新〕 as \"(newer usage)\". Drop the other labels in 〔〕 (〔口語〕〔俗語〕 etc.); the app shows them separately.",
    "Output ONLY the English gloss on one line. No quotes or labels.",
    "",
    "Word: " + word,
    "Reading: " + reading,
    "JA: " + ja
  ].join("\n");
}

// ── Example sentences ──────────────────────────────
// Parser: parseSentenceResponse / JA:, EN:
// Varied sentences come from the prompt's instruction and the list of previous sentences (temperature can't be set).
function buildSentencePrompt(query, context, previous) {
  const avoid = previous.length
    ? "Do not repeat or closely paraphrase any of these previous Japanese sentences:\n" + previous.map((s) => "- " + s.ja).join("\n") + "\n"
    : "";
  const lines = [
    "Write exactly one simple, natural Japanese example sentence that uses this vocabulary word.",
    "Use a different everyday or literary situation so the learner sees varied usage.",
    "Also give a natural English translation of that sentence.",
    "Output exactly two lines and nothing else:",
    "JA: <Japanese sentence>",
    "EN: <English translation>",
    "No quotes, no reading, no commentary.",
    "",
    "Word: " + query
  ];
  if (context && context.reading) lines.push("Reading: " + context.reading);
  if (context && context.meaning) lines.push("Meaning: " + context.meaning);
  if (avoid) lines.push(avoid);
  return lines.join("\n");
}

// ── Kanji dictionary ────────────────────────────
// Parser: parseJitenResponse / 字:, 訓:, 音:, 意味:, EN:, 語: (one 単語｜よみ｜意味 per line; the 語: line repeats)
// One word per 語 line: lists separated by ; came back with mixed separators (、 or ｜).
// "Up to N, each word once": a fixed count made the model pad kanji with few words (逞) by repeating a word once per sense.
// Display order is 訓 → 音 → 意味 → EN (renderJitenCard). The parser reads by label, so the line order doesn't matter.
function buildJitenPrompt(ch, query) {
  const lines = [
    "Kanji dictionary entry for this single kanji, as used in modern Japanese.",
    "Output these lines and nothing else:",
    "字: <the kanji>",
    "訓: <kun'yomi in hiragana, separated by 、 (mark okurigana with a dot, e.g. い.きる), or なし if none>",
    "音: <on'yomi in katakana, separated by 、, or なし if none>",
    "意味: <its general meaning(s) in short Japanese, senses separated by 、>",
    "EN: <2-4 short English keywords>",
    "語: 単語｜よみ｜短い意味",
    "語: 単語｜よみ｜短い意味",
    "語: … (one 語 line per word)",
    "",
    "Readings: list the standard (常用) readings first, most common first. Add a rare reading only if it is well known.",
    "語: up to " + JITEN_MAX_WORDS + " common words that contain this kanji, most common first, mixing on and kun readings when both are common. Each word must contain the kanji. Short meanings in Japanese.",
    "Each 語 line must be a different word. Never repeat a word to list its other senses; put all its senses in its one meaning, separated by 、.",
    "If the kanji has only a few common words, list only those (even just 1). Fewer real words beat padding.",
    "Put each word on its own 語 line: exactly one 単語｜よみ｜意味 per line, never two words on one line.",
    "No quotes, furigana in parentheses, or extra commentary.",
    "",
    "Kanji: " + ch
  ];
  if (query && query !== ch) lines.push("(Looked up from the word: " + query + ")");
  return lines.join("\n");
}

// ── Synonyms ─────────────────────────────
// Parser: parseThesResponse / 類義:, 対義: (単語｜よみ｜意味 items separated by ;; なし if empty)
function buildThesPrompt(query, context) {
  const lines = [
    "List close synonyms and antonyms for this Japanese word.",
    "Prefer なし over a weak match.",
    "Output exactly 2 lines and nothing else:",
    "類義: 単語｜よみ｜短い意味; 単語｜よみ｜短い意味",
    "対義: 単語｜よみ｜短い意味",
    "Up to 4 synonyms and 3 antonyms. Use なし when a list is empty.",
    "No quotes or extra commentary.",
    "",
    "Q: " + query
  ];
  if (context && context.reading) lines.push("Reading: " + context.reading);
  if (context && context.meaning) lines.push("Meaning: " + context.meaning);
  return lines.join("\n");
}

// ── Usage differences (使い分け) ────────────────────────────
// The differences between 2–3 words (given 1 word, the model picks close words itself). words is the input split into an array.
// Parser: parseCmpResponse / 語:, 要点:, A:, 例A:, B:, 例B:, C:, 例C:, 共通:
function buildCmpPrompt(words, context) {
  const single = words.length === 1;
  const lines = [
    single
      ? "One Japanese word is given as A. First pick 1 or 2 established near-synonyms (same part of speech) that learners commonly confuse with it, as B and C. Then compare them."
      : "Compare these Japanese words. Their meanings overlap.",
    "Dictionary definitions describe each word on its own. The learner already knows roughly what each means; explain how they differ in actual use, and when to pick which.",
    "Consider whichever of these actually matter here: typical situations and collocations, register (formal/written vs casual/spoken, official vs everyday), what each one focuses on, restrictions on what can be the subject or object, connotation or emotional color.",
    "Skip differences that don't matter in practice. If two are near-interchangeable, say so and give the closest real difference.",
    "Write in natural Japanese for an advanced learner. Output these lines in this order and nothing else:",
    "語: the words compared, joined with ・, in the order A・B" + (single || words.length > 2 ? "・C" : ""),
    "要点: 1 to 2 sentences giving the core difference",
    "Then for each word X (A, B" + (single || words.length > 2 ? ", C" : "") + "):",
    "X: 1 to 2 sentences on how X is typically used (situations, typical partner words, register)",
    "例X: one short natural sentence where X fits and the other word(s) would sound wrong or change the meaning",
    "Finally:",
    "共通: one short sentence where all of them work, or なし",
    "Use the labels literally (語, 要点, A, 例A, B, 例B" + (single || words.length > 2 ? ", C, 例C" : "") + ", 共通). Don't write readings. No quotes, markdown, or extra commentary.",
    ""
  ];
  words.forEach((w, i) => lines.push(CMP_LETTERS[i] + ": " + w));
  if (single && context && context.meaning) lines.push("Meaning of A in the learner's context: " + context.meaning);
  return lines.join("\n");
}

// ── Furigana ────────────────────────────
// Readings only, for a word, phrase, verb or sentence. No meaning, translation or explanation.
// Parser: parseFuriResponse / ルビ:, 読み:, 別:
//   ルビ: Q copied as-is, with {reading} added right after each run of kanji (or digits). Kana and punctuation get none.
//   読み: all of Q in hiragana. When the ルビ: text doesn't match Q, the app drops ルビ and shows only 読み.
//   別:   when a single word has another reading with a different meaning (生物 → なまもの). Otherwise なし.
//   読み分け: only when there's a 別; one line per reading (most common reading first): "reading｜cue to which reading it is". Read by parseFuriNotes.
//             Furigana is a mode for readings, so cues stay short (a label plus a short example, about 20 characters). No definitions, explanations or okurigana notes
//             (long cues break the reading flow; meanings belong in the dictionary and other modes).
// Prompt caching: returns { fixed, rest } like buildFreeLookupPrompt (see there). Shared by the ふりがな tab and 読みの小窓, so they share one cache.
function buildFuriPrompt(query) {
  return { fixed: buildFuriInstructions(), rest: "Q: " + query };
}

function buildFuriInstructions() {
  return [
    "Give the reading of this Japanese text (a word, phrase, verb or sentence). Readings only: no meaning, translation or commentary, except the short 読み分け notes described below.",
    "Read it the way a native speaker would read it aloud in this context: correct rendaku, 熟字訓 (今日・大人・明日), counters and numbers.",
    "Output these lines and nothing else (3 lines, plus the 読み分け lines when 別 is not なし):",
    "ルビ: <Q copied exactly, character for character, with its hiragana reading in {} right after each run of kanji or digits. Kana, katakana and punctuation get no {}.>",
    "読み: <all of Q in hiragana (katakana words stay katakana), punctuation kept>",
    "別: <only if Q is a single word or set phrase with another common reading that changes the meaning, list those readings separated by 、 (at most 3, the most common ones; leave out rare readings); otherwise なし>",
    "読み分け: (required whenever 別 is not なし; one line per reading: the reading in 読み first, then each reading in 別; leave out entirely when 別 is なし) <reading>｜<a cue of a few words that tells the reader which reading it is, not a definition: a short label (音読み, 動詞「及ぶ」, 接続詞「AおよびB」, or one or two words of sense like 食べ物) and/or one or two short words or phrases where Q is read this way (「普及」「言及」). At most about 20 characters. No explanations, no full sentences, no notes on spelling or okurigana, no ふつうはこちら.>",
    "",
    "When 別 is not なし, ルビ and 読み use the most common reading.",
    "",
    "Example for 生物:",
    "ルビ: 生物{せいぶつ}",
    "読み: せいぶつ",
    "別: なまもの",
    "読み分け: せいぶつ｜「海の生物」「生物学」",
    "読み分け: なまもの｜食べ物。「生物につき」",
    "",
    "Example for 及:",
    "ルビ: 及{きゅう}",
    "読み: きゅう",
    "別: および、およぶ",
    "読み分け: きゅう｜音読み。「普及」「言及」",
    "読み分け: および｜接続詞「AおよびB」",
    "読み分け: およぶ｜動詞「被害が及ぶ」",
    "",
    "Example for 昨日は雨が降った。",
    "ルビ: 昨日{きのう}は雨{あめ}が降{ふ}った。",
    "読み: きのうはあめがふった。",
    "別: なし",
    ""
  ].join("\n");
}

// ── Kanji spelling ────────────────────────────
// Parser: parseKanjiResponse / 候補:, 形:, 補足:, 使用: (0–4), 表記:
// Each rule about 形, 補足 and 使用 in the prompt fixes a past failure (synonyms in 形, 補足 and 使用 disagreeing, 補足 ignoring Q's own spelling).
// The parser reads by label, so the line order doesn't matter.
function buildKanjiPrompt(query, context) {
  const lines = [
    "Judge how this Japanese word is normally written in modern Japanese.",
    ...buildSuggestionRules(),
    "形 must be a spelling of the same word as Q, with the same reading. Never give a synonym or a different word with a similar meaning. If the word itself has no established kanji spelling, write なし.",
    "補足 states your judgment. 使用 and 表記 must express that same judgment (e.g. if 補足 says the word is usually written in kana, 使用 is 2 and 表記 is kana).",
    "If Q is itself a kanji spelling that differs from 形 (e.g. Q 穿く, 形 履く), 補足 must also briefly say how Q's spelling is used or regarded (e.g. 表外読み, older or literary, used for certain objects), then how the word is usually written.",
    "Output these 5 lines in this order and nothing else (only the 候補 line when 候補 is not なし):",
    "候補: <most likely intended word, or なし>",
    "形: <principal kanji spelling, or なし if no established kanji spelling exists>",
    "補足: <one or two short Japanese sentences for a learner: how the word is usually written>",
    "使用: <0-4>",
    "表記: <kana | either | kanji>",
    "",
    "使用 scale:",
    "0 = no established kanji spelling",
    "1 = rare or archaic kanji exists; avoid writing it",
    "2 = kanji is valid but the word is usually written in kana",
    "3 = kana and kanji are both common",
    "4 = normally written in kanji",
    "",
    "Q: " + query
  ];
  if (context && context.reading) lines.push("Reading: " + context.reading);
  if (context && context.meaning) lines.push("Meaning: " + context.meaning);
  return lines.join("\n");
}

// ── Phrasing (言い回し) ────────────────────────────
// Judges whether a word, phrase or sentence is a set expression, an ordinary way of saying it, or the author's own wording, plus a translation.
// Parser: parseIimawashiResponse / ルビ: (same format as furigana's ルビ:; parseRubyLine), 判定: (one of IIMAWASHI_VERDICTS), 核:, 解説:, 直訳:, 訳:, 関連: (separated by 、)
// ルビ goes in the same reply, not a separate request.
// The 判定 categories are defined in the prompt (values in IIMAWASHI_VERDICTS). The key boundary: 慣用的 has a conventional figurative piece whose meaning
// doesn't follow from the literal words; 普通 doesn't.
// The English (直訳・訳) goes in the same reply and is shown small, like EN in the kanji dictionary. 直訳 is hidden when it's nearly the same as 訳 (app side).
function buildIimawashiPrompt(query) {
  return [
    "A learner reading Japanese fiction asks about this snippet: is it an established expression, a normal way to say it, or the author's own creative wording? Then translate it.",
    "",
    "Steps:",
    "1. Find the part of Q that matters for this question (核): the idiom, set phrase, figurative piece or unusual combination. Drop surrounding grammar like 私には…だが. If nothing in Q is idiomatic or unusual, 核 is the main phrase.",
    "2. Decide whether 核, or a fixed expression it is built on, is a headword or listed idiom in standard dictionaries (大辞林・明鏡国語辞典・故事ことわざ辞典). This is the most checkable fact; settle it before judging.",
    "3. Pick exactly one 判定:",
    "   定型: 核 itself is a dictionary idiom, proverb or set phrase (猫の手も借りたい, 口が減らない).",
    "   慣用的: not a headword itself, but it uses a conventional figurative piece in its usual way, and native speakers say it routinely (雲の上の話, built on 雲の上 = out of reach). Its meaning can't be worked out from the literal words alone.",
    "   普通: a natural, literal combination of words. No idiom or conventional figure; the meaning comes from the parts.",
    "   独自: the writer's own metaphor, wordplay or unusual combination. Understandable, but people don't normally say it this way. If it bends or riffs on a known expression, say which one.",
    "   不自然: a misuse or something a native speaker would find unnatural.",
    "   不明: you genuinely can't tell. Prefer 不明 over a confident guess.",
    "Don't call something 定型 or 慣用的 just because it sounds literary. Build no meaning from the literal parts of a real idiom.",
    "",
    "Output these 7 lines in this order and nothing else:",
    "ルビ: <Q copied exactly, character for character, with its hiragana reading in {} right after each run of kanji or digits, read as in this context (金は金持ちに懐く → 金{かね}は金持{かねも}ちに懐{なつ}く). Kana, katakana and punctuation get no {}.>",
    "判定: <定型 | 慣用的 | 普通 | 独自 | 不自然 | 不明>",
    "核: <the key expression, copied from Q (dictionary form if Q inflects it)>",
    "解説: <1-3 short Japanese sentences, all on ONE line: what it means here, how it's built (which idiom or figure it rests on), register, and why you chose that 判定>",
    "直訳: <literal English rendering of Q, word for word but readable>",
    "訳: <natural English translation of Q in context>",
    "関連: <up to 4 related established expressions (the idiom it rests on, close set phrases with similar meaning), separated by 、, or なし>",
    "No quotes, markdown, readings in parentheses, or extra commentary.",
    "",
    "Q: " + query
  ].join("\n");
}
