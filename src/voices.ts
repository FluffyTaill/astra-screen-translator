// Озвучка перевода: каким голосом и как. Голоса трёх видов, выбор — на странице плагина:
//   astra            — голос, выбранный в настройках Astra (через команду Astra «Перевод: озвучка»);
//   silero:<голос>   — локальные голоса Silero (общая установка с Clear Voice / Silero Voices);
//   win:<имя>        — голоса Windows, которые стоят в системе.
// Фразы идут по очереди; если перевод не успевает за речью, старые фразы выбрасываются, а
// голос Silero ускоряется — озвучка не должна отставать от видео на минуту.
import * as fs from "node:fs";
import * as path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import SCRIPT from "./dub.py";
import { findPython } from "./hearing";
import { speakable } from "./numbers";

export const SILERO_ROOT = process.env.ST_SILERO_ROOT || path.join(process.env.APPDATA || "", "astra", "silero-voices");
const SILERO_PY = path.join(SILERO_ROOT, "venv", "Scripts", "python.exe");
const SILERO_MODEL = path.join(SILERO_ROOT, "models", "v5_ru.pt");
const SILERO_MARK = path.join(SILERO_ROOT, "installed.json");
const MODEL_URL = "https://models.silero.ai/models/tts/ru/v5_ru.pt";
export const sileroReady = () => fs.existsSync(SILERO_PY) && fs.existsSync(SILERO_MODEL) && fs.existsSync(SILERO_MARK);

export const SILERO_VOICES = [
  { id: "aidar", name: "Айдар", who: "мужской" }, { id: "eugene", name: "Евгений", who: "мужской" },
  { id: "baya", name: "Бая", who: "женский" }, { id: "kseniya", name: "Ксения", who: "женский" }, { id: "xenia", name: "Ксения 2", who: "женский" }
];

export interface VoiceOption { id: string; name: string; group: string; ready: boolean; note: string }
export function voiceOptions(winVoices: { tag: string; name: string }[], to: string): VoiceOption[] {
  const lang = to.split("-")[0];
  const silero = sileroReady();
  return [
    { id: "astra", name: "Голос Astra — как в её настройках", group: "Astra", ready: true, note: "тот же голос, что отвечает тебе; меняется в Astra → Настройки → Голос" },
    ...(lang === "ru" ? SILERO_VOICES.map((v) => ({ id: `silero:${v.id}`, name: `${v.name} · ${v.who}`, group: "Silero — на этом ПК", ready: silero, note: silero ? "" : "нужна установка голосов Silero" })) : []),
    ...winVoices.filter((v) => v.tag.split("-")[0].toLowerCase() === lang).map((v) => ({ id: `win:${v.name}`, name: v.name.replace(/^Microsoft /, ""), group: "Windows", ready: true, note: "" }))
  ];
}

// ── установка Silero (как у Clear Voice, в то же место: второй раз ничего не качается) ──
export const sileroInstall = { state: "idle" as "idle" | "running" | "done" | "error", step: "", percent: 0, message: "" };
const run = (cmd: string, args: string[]) => new Promise<void>((resolve, reject) => {
  const p = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr!.on("data", (d) => (err = (err + d).slice(-600)));
  p.on("error", reject);
  p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(err.trim().split(/\r?\n/).pop()?.slice(-250) || `код ${c}`))));
});
export async function installSilero(): Promise<void> {
  if (sileroInstall.state === "running") return;
  Object.assign(sileroInstall, { state: "running", step: "Ищу Python…", percent: 2, message: "" });
  try {
    const py = await findPython(true);
    if (!py) throw new Error("Python не найден. Поставь Python 3.9+ с python.org (отметь «Add python.exe to PATH») и нажми ещё раз.");
    fs.mkdirSync(path.dirname(SILERO_MODEL), { recursive: true });
    if (!fs.existsSync(SILERO_PY)) { Object.assign(sileroInstall, { step: "Готовлю папку для Python…", percent: 5 }); await run(py.cmd, [...py.args, "-m", "venv", path.join(SILERO_ROOT, "venv")]); }
    Object.assign(sileroInstall, { step: "Скачиваю PyTorch (около 200 МБ)…", percent: 10 });
    await run(SILERO_PY, ["-m", "pip", "install", "torch", "--index-url", "https://download.pytorch.org/whl/cpu", "--disable-pip-version-check", "-q"]);
    Object.assign(sileroInstall, { step: "Ставлю библиотеки…", percent: 55 });
    await run(SILERO_PY, ["-m", "pip", "install", "numpy", "scipy", "num2words", "omegaconf", "--disable-pip-version-check", "-q"]);
    if (!fs.existsSync(SILERO_MODEL)) {
      const { download } = await import("./hearing");
      await download(MODEL_URL, SILERO_MODEL, (got, total) => {
        const all = total || 145_382_211;
        Object.assign(sileroInstall, { step: `Скачиваю голоса: ${Math.round(got / 1048576)} из ${Math.round(all / 1048576)} МБ…`, percent: Math.min(98, Math.round(60 + (38 * got) / all)) });
      });
    }
    fs.writeFileSync(SILERO_MARK, JSON.stringify({ at: new Date().toISOString(), python: py.version }));
    Object.assign(sileroInstall, { state: "done", step: "Готово", percent: 100 });
  } catch (e) {
    Object.assign(sileroInstall, { state: "error", message: (e as Error).message });
  }
}

// ── процесс Silero ──
class Silero {
  private proc: ChildProcess | null = null;
  private ready: Promise<void> | null = null;
  private wait = new Map<number, { ok: (ms: number) => void; no: (e: Error) => void }>();
  private seq = 0;

  start(dataDir: string): Promise<void> {
    if (this.ready) return this.ready;
    if (!sileroReady()) return Promise.reject(new Error("Голоса Silero не установлены: на странице плагина → «Субтитры звука» → «Установить голоса Silero»."));
    this.ready = new Promise<void>((resolve, reject) => {
      fs.mkdirSync(dataDir, { recursive: true });
      const file = path.join(dataDir, "dub.py");
      fs.writeFileSync(file, SCRIPT, "utf8");
      const p = spawn(SILERO_PY, ["-I", "-X", "utf8", file, SILERO_MODEL], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      this.proc = p;
      let err = "";
      const gone = (e: Error) => {
        if (this.proc !== p) return;
        this.proc = null; this.ready = null;
        reject(e);
        for (const w of this.wait.values()) w.no(e);
        this.wait.clear();
      };
      const timer = setTimeout(() => { p.kill(); gone(new Error("Голос Silero не загрузился за две минуты.")); }, 120_000);
      createInterface({ input: p.stdout! }).on("line", (line) => {
        let m: { ready?: boolean; id?: number; ms?: number; error?: string };
        try { m = JSON.parse(line); } catch { return; }
        if (m.ready) { clearTimeout(timer); resolve(); return; }
        const w = this.wait.get(Number(m.id));
        if (!w) return;
        this.wait.delete(Number(m.id));
        if (m.error) w.no(new Error(`Silero: ${m.error}`)); else w.ok(Number(m.ms) || 0);
      });
      p.stderr!.on("data", (d) => (err = (err + d).slice(-500)));
      p.stdin!.on("error", () => {});
      p.on("error", (e) => { clearTimeout(timer); gone(e); });
      p.on("exit", () => { clearTimeout(timer); gone(new Error(`Голос Silero закрылся. ${err.trim().split(/\r?\n/).pop() || ""}`.trim())); });
    });
    return this.ready;
  }

  async say(text: string, speaker: string, rate: string, dataDir: string): Promise<number> {
    await this.start(dataDir);
    const id = ++this.seq;
    return new Promise<number>((ok, no) => {
      this.wait.set(id, { ok, no });
      this.proc!.stdin!.write(JSON.stringify({ id, text, speaker, rate }) + "\n");
      setTimeout(() => { if (this.wait.delete(id)) no(new Error("Silero не ответил за 30 секунд")); }, 30_000);
    });
  }

  hush() { try { this.proc?.stdin!.write(JSON.stringify({ stop: true }) + "\n"); } catch { /* закрыт */ } }
  stop() { const p = this.proc; this.proc = null; this.ready = null; if (p) { try { p.stdin!.end(); } catch { /* */ } setTimeout(() => { try { p.kill(); } catch { /* */ } }, 1000); } }
}

// Латиница в переводе (имена, названия) — кириллицей: Silero читает только русские буквы
const LAT: Record<string, string> = { a: "а", b: "б", c: "к", d: "д", e: "е", f: "ф", g: "г", h: "х", i: "и", j: "дж", k: "к", l: "л", m: "м", n: "н", o: "о", p: "п", q: "к", r: "р", s: "с", t: "т", u: "у", v: "в", w: "в", x: "кс", y: "и", z: "з" };
export function forVoice(text: string, engine: string): string {
  let t = speakable(text.replace(/[*_#`~<>[\]{}|]/g, " "));
  if (engine.startsWith("silero:")) {
    t = t.replace(/[A-Za-z]+/g, (w) => {
      let s = w.toLowerCase().replace(/sh/g, "ш").replace(/ch/g, "ч").replace(/th/g, "т").replace(/ph/g, "ф").replace(/oo/g, "у").replace(/ee/g, "и");
      s = [...s].map((c) => LAT[c] ?? c).join("");
      return s.charAt(0).toUpperCase() + s.slice(1);
    });
  }
  return t.replace(/\s+/g, " ").trim();
}

// ── очередь озвучки ──
export interface DubDeps {
  dataDir: string;
  astraSay: (text: string) => Promise<void>;                     // команда Astra «Перевод: озвучка»
  winSay: (text: string, voice: string) => Promise<number>;       // голос Windows; ответ — длительность, мс
  winStop: () => void;
  duck: (level: number) => void;                                  // приглушить остальные программы
  hold?: (on: boolean) => void;                                   // не слушать звук, пока звучит сама озвучка
  said?: (text: string, until: number) => void;                   // что прозвучало и до какого времени (мс)
  log: (msg: string) => void;
}
export class Dubber {
  private queue: string[] = [];
  private busy = false;
  private until = 0;
  private silero = new Silero();
  voice = "astra";
  rate = 100;        // скорость, %
  duckTo = 30;       // громкость остальных программ, пока говорит, % (100 — не трогать)
  maxQueue = 2;
  spoken = 0;
  dropped = 0;
  lastError = "";

  constructor(private deps: DubDeps) {}

  get speaking() { return this.busy || Date.now() < this.until; }
  // когда по расчёту договорит последняя фраза (мс)
  get endsAt() { return this.until; }

  add(text: string) {
    const t = forVoice(text, this.voice);
    if (!/\p{L}/u.test(t)) return;
    this.queue.push(t);
    while (this.queue.length > this.maxQueue) { this.queue.shift(); this.dropped++; }
    void this.pump();
  }

  // голосом Silero — скорость сама подрастает, если фраз накопилось
  private sileroRate() {
    const r = this.rate + (this.queue.length >= 1 ? 15 : 0);
    return r >= 135 ? "x-fast" : r >= 112 ? "fast" : r <= 60 ? "x-slow" : r <= 80 ? "slow" : "medium";
  }

  private async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        const wait = this.until - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        const text = this.queue.shift()!;
        let ms = 0, late = 0;
        try {
          this.deps.hold?.(true);
          if (this.duckTo < 100) this.deps.duck(this.duckTo / 100);
          const t0 = Date.now();
          if (this.voice.startsWith("silero:")) ms = await this.silero.say(text, this.voice.slice(7), this.sileroRate(), this.deps.dataDir);
          else if (this.voice.startsWith("win:")) ms = await this.deps.winSay(text, this.voice.slice(4));
          // голос Astra начинает звучать через несколько секунд после команды: время только примерное
          else { await this.deps.astraSay(text); ms = Math.max(1200, (text.length / (13 * this.rate / 100)) * 1000 + 700); late = 6000; }
          if (process.env.ST_DEBUG) console.error("dub: ready in", Date.now() - t0, "ms, sounds", ms, "ms");
          this.spoken++;
          this.lastError = "";
        } catch (e) {
          this.lastError = (e as Error).message;
          this.deps.log(`озвучка: ${this.lastError}`);
        }
        this.until = Date.now() + ms;
        this.deps.said?.(text, this.until + late);
      }
    } finally {
      this.busy = false;
      const left = this.until - Date.now();
      // звук остальных программ возвращается, когда фраза договорена и новых нет
      setTimeout(() => {
        if (this.busy || this.queue.length) return;
        if (this.duckTo < 100) this.deps.duck(1);
        this.deps.hold?.(false);
      }, Math.max(0, left) + 400);
    }
  }

  // голос Silero грузится ~8 секунд: заранее, пока человек ещё не дошёл до первой фразы
  warm() { if (this.voice.startsWith("silero:")) void this.silero.start(this.deps.dataDir).catch(() => {}); }

  // договорено всё, что было в очереди
  async whenIdle(maxMs = 60_000) {
    const t0 = Date.now();
    while ((this.busy || this.queue.length || Date.now() < this.until) && Date.now() - t0 < maxMs) await new Promise((r) => setTimeout(r, 100));
  }

  // одна фраза для кнопки «Прослушать»
  async preview(text: string) {
    this.queue = [];
    this.add(text);
  }

  stop() {
    this.queue = [];
    this.until = 0;
    this.silero.hush();
    this.deps.winStop();
    this.deps.duck(1);
    this.deps.hold?.(false);
  }

  close() { this.stop(); this.silero.stop(); }
}
