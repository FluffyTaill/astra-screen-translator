// История переводов и слова, которые ты учишь. Обычные данные и функции; файлы пишет index.ts.

// ── история ──
export interface Entry { id: string; at: number; app: string; kind: "region" | "window" | "live" | "picture" | "chat"; src: string; text: string; engine: string }
export const HISTORY_MAX = 3000;
const id = () => Math.random().toString(36).slice(2, 10);
export function addEntry(list: Entry[], e: Omit<Entry, "id">): Entry[] {
  const src = e.src.trim().slice(0, 4000), text = e.text.trim().slice(0, 4000);
  if (!src || !text) return list;
  // та же фраза подряд в той же программе — не второй раз
  if (list.slice(0, 8).some((x) => x.src === src && x.app === e.app)) return list;
  return [{ ...e, src, text, id: id() }, ...list].slice(0, HISTORY_MAX);
}
export function cleanHistory(raw: unknown): Entry[] {
  return (Array.isArray(raw) ? raw : []).filter((x) => x && typeof x.src === "string" && typeof x.text === "string" && Number.isFinite(x.at)).slice(0, HISTORY_MAX)
    .map((x) => ({ id: String(x.id || id()), at: Number(x.at), app: String(x.app || "").slice(0, 60), kind: ["region", "window", "live", "picture", "chat"].includes(x.kind) ? x.kind : "region", src: x.src, text: x.text, engine: String(x.engine || "") }));
}
export function findEntries(list: Entry[], q = "", app = "") {
  const w = q.toLowerCase().trim();
  return list.filter((e) => (!app || e.app === app) && (!w || e.src.toLowerCase().includes(w) || e.text.toLowerCase().includes(w)));
}
export function historyText(list: Entry[]) {
  let day = "";
  // от старых к новым, как диалог
  return [...list].reverse().map((e) => {
    const d = new Date(e.at), date = d.toLocaleDateString("ru"), head = date === day ? "" : `\r\n═══ ${date} ═══\r\n\r\n`;
    day = date;
    return `${head}[${d.toTimeString().slice(0, 5)}${e.app ? ` · ${e.app}` : ""}]\r\n${e.src}\r\n→ ${e.text}\r\n`;
  }).join("\r\n").trim() + "\r\n";
}

// ── слова ──
// Чем лучше помнишь, тем реже спрашивают: через день, три, неделю, две, месяц, два
export interface Word { id: string; word: string; text: string; transcription: string; senses: { pos: string; words: string[] }[]; line: string; at: number; box: number; due: number; right: number; wrong: number }
export const STEPS_DAYS = [0, 1, 3, 7, 16, 35, 70];
export const WORDS_MAX = 2000;
const DAY = 86_400_000;
export function addWord(list: Word[], w: { word: string; text: string; transcription?: string; senses?: Word["senses"]; line?: string }, now: number): { list: Word[]; fresh: boolean } {
  const word = w.word.trim().slice(0, 60), text = w.text.trim().slice(0, 200);
  if (!word || !text || !/\p{L}/u.test(word)) return { list, fresh: false };
  const same = list.find((x) => x.word.toLowerCase() === word.toLowerCase());
  if (same) {
    // посмотрел ещё раз — значит, забыл: спросим скорее
    same.box = Math.max(0, same.box - 1);
    same.due = Math.min(same.due, now);
    if (w.line) same.line = w.line.trim().slice(0, 300);
    return { list, fresh: false };
  }
  const n: Word = { id: id(), word, text, transcription: (w.transcription || "").slice(0, 80), senses: (w.senses || []).slice(0, 4), line: (w.line || "").trim().slice(0, 300), at: now, box: 0, due: now, right: 0, wrong: 0 };
  return { list: [n, ...list].slice(0, WORDS_MAX), fresh: true };
}
export function cleanWords(raw: unknown): Word[] {
  return (Array.isArray(raw) ? raw : []).filter((x) => x && typeof x.word === "string" && typeof x.text === "string").slice(0, WORDS_MAX).map((x) => ({
    id: String(x.id || id()), word: x.word, text: x.text, transcription: String(x.transcription || ""), senses: Array.isArray(x.senses) ? x.senses : [], line: String(x.line || ""),
    at: Number(x.at) || 0, box: Math.max(0, Math.min(STEPS_DAYS.length - 1, Number(x.box) || 0)), due: Number(x.due) || 0, right: Number(x.right) || 0, wrong: Number(x.wrong) || 0 }));
}
export function answerWord(w: Word, knew: boolean, now: number) {
  if (knew) { w.box = Math.min(STEPS_DAYS.length - 1, w.box + 1); w.right++; w.due = now + STEPS_DAYS[w.box] * DAY; }
  else { w.box = 0; w.wrong++; w.due = now + 10 * 60_000; }
}
export const dueWords = (list: Word[], now: number) => list.filter((w) => w.due <= now).sort((a, b) => a.due - b.due);
// вопрос: слово и до трёх чужих переводов рядом со своим; меньше четырёх слов — просто карточка
export function quiz(list: Word[], now: number, rnd = Math.random) {
  const w = dueWords(list, now)[0];
  if (!w) return null;
  const other = [...new Set(list.filter((x) => x.id !== w.id && x.text.toLowerCase() !== w.text.toLowerCase()).map((x) => x.text))].sort(() => rnd() - 0.5).slice(0, 3);
  const options = other.length === 3 ? [...other, w.text].sort(() => rnd() - 0.5) : [];
  return { id: w.id, word: w.word, transcription: w.transcription, line: w.line, text: w.text, senses: w.senses, options, left: dueWords(list, now).length };
}
// таблица для Anki и других программ: слово, перевод, транскрипция, пример
export const wordsCsv = (list: Word[]) => "﻿" + list.map((w) => [w.word, w.text, w.transcription, w.line].map((x) => `"${x.replace(/"/g, '""')}"`).join(";")).join("\r\n") + "\r\n";

// ── что не запоминается: мессенджеры, банки, пароли, приватные вкладки ──
const PRIVATE_APPS = new Set(["telegram", "ayugram", "discord", "whatsapp", "viber", "signal", "skype", "teams", "ms-teams", "slack", "zoom", "outlook", "thunderbird", "olk", "keepass", "keepassxc", "1password", "bitwarden", "lastpass", "dashlane", "protonpass"]);
const PRIVATE_TITLE = /инкогнито|приватн|inprivate|incognito|private (browsing|window)|банк|bank|сбер|тинькофф|т-банк|paypal|оплат|checkout|payment|парол|password|госуслуг|паспорт|passport|почта|gmail|inbox|входящие|кошел[её]к|wallet|metamask/i;
export const isPrivate = (proc: string, title = "") => PRIVATE_APPS.has(proc.toLowerCase()) || PRIVATE_TITLE.test(title);
// программы, где Ctrl+C значит не «копировать», а «прервать»
export const TERMINALS = new Set(["windowsterminal", "cmd", "powershell", "pwsh", "conhost", "openconsole", "mintty", "wezterm-gui", "alacritty", "putty", "kitty"]);
