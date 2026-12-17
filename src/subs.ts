// Файлы субтитров: .srt, .vtt, .ass / .ssa. Время, номера и оформление остаются как были, меняются
// только реплики. Обычные данные и функции: файлы читает и пишет index.ts.

export type Format = "srt" | "vtt" | "ass";
// text — реплика одной строкой без оформления; pre / post — то, что стояло вокруг неё
interface Cue { line: number; count: number; pre: string; post: string; text: string }
export interface SubFile { format: Format; lines: string[]; cues: Cue[]; eol: string }

// UTF-8, UTF-16 или старая кириллица Windows
export function decode(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder("utf-16le").decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder("utf-16be").decode(b);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(b);
  } catch {
    const cyr = new TextDecoder("windows-1251").decode(b), runs = (cyr.match(/[а-яё]{3,}/g) || []).length;
    return runs > 20 ? cyr : new TextDecoder("windows-1252").decode(b);
  }
}

const WHOLE = /^((?:<(?:i|b|u|font[^>]*)>|\{[^}]*\})*)([\s\S]*?)((?:<\/(?:i|b|u|font)>)*)$/i;
function bare(raw: string) {
  let [, pre, mid, post] = raw.trim().match(WHOLE) as RegExpMatchArray;
  // тег, который обнимал только часть реплики, после перевода ставить некуда
  if ((pre.match(/<[^>]+>/g) || []).length !== (post.match(/<[^>]+>/g) || []).length) { pre = pre.replace(/<[^>]+>/g, ""); post = ""; }
  return { pre, post, text: mid.replace(/<[^>]+>|\{[^}]*\}/g, "").replace(/\\[Nnh]/g, " ").replace(/\s+/g, " ").trim() };
}

export function parseSubs(content: string, name = ""): SubFile | null {
  const eol = content.includes("\r\n") ? "\r\n" : "\n", lines = content.replace(/^﻿/, "").split(/\r?\n/), cues: Cue[] = [];
  if (/\.(ass|ssa)$/i.test(name) || lines.some((l) => /^\[V4\+? Styles\]/i.test(l.trim()))) {
    let at = 9;
    lines.forEach((l, i) => {
      const f = l.match(/^Format:\s*(.+)$/i);
      if (f && /\bText\s*$/i.test(f[1])) at = f[1].split(",").length - 1;
      if (!/^Dialogue:/i.test(l)) return;
      const parts = l.split(","), head = parts.slice(0, at).join(",") + ",", c = bare(parts.slice(at).join(","));
      // нарисованные фигуры (\p1) — не текст
      if (c.text && !/\\p[1-9]/.test(l)) cues.push({ line: i, count: 1, pre: head + c.pre, post: c.post, text: c.text });
    });
    return cues.length ? { format: "ass", lines, cues, eol } : null;
  }
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*(\d+:)?\d{1,2}:\d{2}[.,]\d{1,3}\s*-->\s*(\d+:)?\d{1,2}:\d{2}[.,]\d{1,3}/.test(lines[i])) continue;
    let n = 0;
    while (i + 1 + n < lines.length && lines[i + 1 + n].trim()) n++;
    const c = bare(lines.slice(i + 1, i + 1 + n).join("\n"));
    if (c.text) cues.push({ line: i + 1, count: n, ...c });
    i += n;
  }
  return cues.length ? { format: /^\s*WEBVTT/.test(lines[0] || "") ? "vtt" : "srt", lines, cues, eol } : null;
}

// длинную реплику — в две строки, по словам, поровну
export function wrap(text: string, max = 42): string[] {
  if (text.length <= max) return [text];
  const words = text.split(" "), half = text.length / 2;
  let a = "", k = 0;
  while (k < words.length - 1 && (a + " " + words[k]).length <= half + words[k].length / 2) a = a ? `${a} ${words[k++]}` : words[k++];
  return a ? [a, words.slice(k).join(" ")] : [text];
}

export function writeSubs(f: SubFile, texts: string[]): string {
  const out = [...f.lines];
  // с конца, чтобы номера строк впереди не съезжали
  for (let i = f.cues.length - 1; i >= 0; i--) {
    const c = f.cues[i], t = (texts[i] || c.text).replace(/\s*[\r\n]+\s*/g, " ").replace(/-->/g, "→");
    if (f.format === "ass") out[c.line] = c.pre + wrap(t).join("\\N") + c.post;
    else out.splice(c.line, c.count, ...(c.pre + wrap(t).join("\n") + c.post).split("\n"));
  }
  return "﻿" + out.join(f.eol);
}

// реплики пачками: побольше сразу, но не длиннее, чем переводчик примет
export function batches(texts: string[], count = 25, chars = 2200): number[][] {
  const out: number[][] = [];
  let cur: number[] = [], len = 0;
  texts.forEach((t, i) => {
    if (cur.length && (cur.length >= count || len + t.length > chars)) { out.push(cur); cur = []; len = 0; }
    cur.push(i);
    len += t.length + 1;
  });
  if (cur.length) out.push(cur);
  return out;
}
export const outName = (name: string, to: string) => name.replace(/(\.[a-z]{2,3}(-[a-z]{2,4})?)?\.(srt|vtt|ass|ssa)$/i, (_m, _l, _r, ext) => `.${to}.${ext}`);
