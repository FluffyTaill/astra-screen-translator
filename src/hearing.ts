// Субтитры звука: что нужно на компьютере, установка и сам процесс распознавания (hear.py).
// Python ставит человек сам (python.org); библиотеки и модель плагин скачивает по кнопке, в свою папку.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { spawn, execFile, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";
import SCRIPT from "./hear.py";

export const HEAR_ROOT = process.env.ST_HEAR_ROOT || path.join(process.env.APPDATA || "", "astra", "screen-translator", "hear");
const VENV = path.join(HEAR_ROOT, "venv");
const PY = path.join(VENV, "Scripts", "python.exe");
const MODELS = path.join(HEAR_ROOT, "models");
const LIBS_MARK = path.join(HEAR_ROOT, "libs.json");

// Модели Whisper: чем больше, тем точнее и тем больше нужно памяти и процессора
export const MODELS_INFO = {
  base: { name: "Быстрая", mb: 145, ramMb: 1000, cores: 2, note: "для слабых ПК и ноутбуков; путает слова в шумных сценах" },
  small: { name: "Точная", mb: 480, ramMb: 2000, cores: 4, note: "хороший выбор для большинства: фильмы, стримы, игры" },
  medium: { name: "Максимальная", mb: 1500, ramMb: 4000, cores: 8, note: "для мощных ПК; на слабом не успевает за речью" }
} as const;
export type ModelSize = keyof typeof MODELS_INFO;
const FILES = ["config.json", "model.bin", "tokenizer.json", "vocabulary.txt"];
const modelDir = (m: ModelSize) => path.join(MODELS, m);
export const modelReady = (m: ModelSize) => FILES.every((f) => fs.existsSync(path.join(modelDir(m), f)));
// версия набора библиотек: в 2 добавилась pycaw (приглушать браузер, пока звучит озвучка)
const LIBS_VERSION = 2, LIBS = ["faster-whisper", "soundcard", "pycaw"];
const libsReady = () => {
  try { return fs.existsSync(PY) && JSON.parse(fs.readFileSync(LIBS_MARK, "utf8")).v >= LIBS_VERSION; } catch { return false; }
};
export const hearPython = () => PY;
const LIBS_MB = 300;

const run = (cmd: string, args: string[], ms = 20_000) => new Promise<string>((r) => execFile(cmd, args, { windowsHide: true, timeout: ms }, (e, o) => r(e ? "" : String(o).trim())));

// Python 3.9+: через py-лаунчер, из PATH или из установки «для одного пользователя»
let pyCache: { cmd: string; args: string[]; version: string } | null | undefined;
export async function findPython(fresh = false) {
  if (pyCache !== undefined && !fresh) return pyCache;
  pyCache = null;
  const local = process.env.LOCALAPPDATA || "";
  const tries: [string, string[]][] = [["py", ["-3"]], ["python", []], [path.join(local, "Python", "bin", "python.exe"), []]];
  for (const v of ["314", "313", "312", "311", "310", "39"]) tries.push([path.join(local, "Programs", "Python", `Python${v}`, "python.exe"), []]);
  for (const [cmd, args] of tries) {
    const v = (await run(cmd, [...args, "-c", "import sys;print('%d.%d'%sys.version_info[:2])"])).match(/^3\.(\d+)$/);
    if (v && +v[1] >= 9) { pyCache = { cmd, args, version: `3.${v[1]}` }; break; }
  }
  return pyCache;
}

async function freeMb(dir: string) {
  try {
    let d = dir;
    while (!fs.existsSync(d)) d = path.dirname(d);
    const s = await fs.promises.statfs(d);
    return Math.round((s.bavail * s.bsize) / 1048576);
  } catch { return -1; }
}

// Что нужно и что из этого есть — для блока «Что нужно» на странице
export interface Need { id: string; label: string; ok: boolean | null; have: string; fix: string; link?: string }
export async function requirements(model: ModelSize): Promise<Need[]> {
  const info = MODELS_INFO[model], py = await findPython(true);
  const ramMb = Math.round(os.totalmem() / 1048576), cores = os.cpus().length;
  const needDisk = (libsReady() ? 0 : LIBS_MB) + (modelReady(model) ? 0 : info.mb) + 100, disk = await freeMb(HEAR_ROOT);
  const winBuild = Number(os.release().split(".")[2] || 0);
  return [
    { id: "windows", label: "Windows 10 или 11", ok: winBuild >= 10240, have: `сборка ${winBuild || "?"}`, fix: "Субтитры звука работают только на Windows 10 и 11." },
    { id: "python", label: "Python 3.9 или новее", ok: !!py, have: py ? `Python ${py.version}` : "не найден",
      fix: "Скачай Python с python.org (кнопка Download), при установке обязательно отметь «Add python.exe to PATH», потом нажми «Проверить снова».", link: "https://www.python.org/downloads/windows/" },
    { id: "disk", label: `Место на диске: ${needDisk >= 1000 ? (needDisk / 1000).toFixed(1) + " ГБ" : needDisk + " МБ"}`, ok: disk < 0 ? null : disk >= needDisk,
      have: disk < 0 ? "не удалось узнать" : `свободно ${(disk / 1000).toFixed(1)} ГБ`, fix: "Освободи место на диске, где Windows хранит AppData (обычно C:)." },
    { id: "ram", label: `Оперативная память: от ${info.ramMb / 1000} ГБ свободной`, ok: ramMb >= info.ramMb * 2, have: `всего ${(ramMb / 1024).toFixed(0)} ГБ`,
      fix: "Выбери модель «Быстрая» или закрой тяжёлые программы на время субтитров." },
    { id: "cpu", label: `Процессор: от ${info.cores} ядер`, ok: cores >= info.cores, have: `${cores} потоков`, fix: "Выбери модель «Быстрая» — она легче для процессора." },
    { id: "net", label: "Интернет — один раз, для скачивания", ok: null, have: libsReady() && modelReady(model) ? "уже скачано" : `скачается около ${needDisk - 100} МБ`, fix: "После установки субтитры звука работают без интернета (перевод — как выбрано в настройках)." }
  ];
}

export interface HearProgress { state: "idle" | "running" | "done" | "error"; step: string; percent: number; message: string }
export const progress: HearProgress = { state: "idle", step: "", percent: 0, message: "" };

const step = (cmd: string, args: string[]) => new Promise<void>((resolve, reject) => {
  const p = spawn(cmd, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr!.on("data", (d) => (err = (err + d).slice(-600)));
  p.on("error", reject);
  p.on("exit", (c) => (c === 0 ? resolve() : reject(new Error(err.trim().split(/\r?\n/).slice(-2).join(" ").slice(-300) || `код ${c}`))));
});

// Связь рвётся — скачивание продолжается с того же места (до 8 попыток), а не с нуля.
// Недокачанный файл (.part) остаётся и при следующем нажатии «Установить»
export async function download(url: string, file: string, onPart: (got: number, total: number) => void, tries = 8) {
  const part = file + ".part";
  for (let attempt = 1; ; attempt++) {
    const have = fs.existsSync(part) ? fs.statSync(part).size : 0;
    try {
      const res = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: AbortSignal.timeout(60 * 60_000) });
      if (res.status === 416) break; // уже всё скачано
      if (!res.ok || !res.body) throw new Error(`${new URL(url).host} ответил кодом ${res.status}`);
      const resumed = res.status === 206, start = resumed ? have : 0;
      const total = start + (Number(res.headers.get("content-length")) || 0);
      const fd = fs.openSync(part, resumed ? "a" : "w");
      let got = start;
      try {
        for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) { fs.writeSync(fd, c); got += c.length; onPart(got, total); }
      } finally { fs.closeSync(fd); }
      if (total > start && got < total) throw new Error("связь оборвалась");
      break;
    } catch (e) {
      if (attempt >= tries) throw new Error(`не скачалось (${(e as Error).message}). Проверь интернет и нажми «Установить» ещё раз — продолжится с того же места. Если huggingface.co не открывается, нужен VPN.`);
      await new Promise((r) => setTimeout(r, Math.min(30_000, 2000 * attempt)));
    }
  }
  fs.renameSync(part, file);
}

// Установка по кнопке: папка Python, две библиотеки, модель. Повторный запуск докачивает недостающее
export async function install(model: ModelSize): Promise<void> {
  if (progress.state === "running") return;
  Object.assign(progress, { state: "running", step: "Ищу Python…", percent: 2, message: "" });
  try {
    const py = await findPython(true);
    if (!py) throw new Error("Python не найден. Поставь Python с python.org (отметь «Add python.exe to PATH») и нажми «Установить» ещё раз.");
    fs.mkdirSync(MODELS, { recursive: true });
    if (!libsReady()) {
      if (!fs.existsSync(PY)) { Object.assign(progress, { step: "Готовлю папку для Python…", percent: 5 }); await step(py.cmd, [...py.args, "-m", "venv", VENV]); }
      Object.assign(progress, { step: `Скачиваю библиотеки распознавания (около ${LIBS_MB} МБ)…`, percent: 10 });
      await step(PY, ["-m", "pip", "install", "--disable-pip-version-check", "-q", ...LIBS]);
      fs.writeFileSync(LIBS_MARK, JSON.stringify({ at: new Date().toISOString(), v: LIBS_VERSION }));
    }
    if (!modelReady(model)) {
      const dir = modelDir(model), info = MODELS_INFO[model];
      fs.mkdirSync(dir, { recursive: true });
      for (const f of FILES) {
        if (fs.existsSync(path.join(dir, f))) continue;
        await download(`https://huggingface.co/Systran/faster-whisper-${model}/resolve/main/${f}`, path.join(dir, f), (got, total) => {
          if (f !== "model.bin") return;
          const all = total || info.mb * 1048576;
          Object.assign(progress, { step: `Скачиваю модель «${info.name}»: ${Math.round(got / 1048576)} из ${Math.round(all / 1048576)} МБ…`, percent: Math.min(98, Math.round(40 + (58 * got) / all)) });
        });
      }
    }
    Object.assign(progress, { state: "done", step: "Готово", percent: 100 });
  } catch (e) {
    Object.assign(progress, { state: "error", message: (e as Error).message });
  }
}

export const ready = (model: ModelSize) => libsReady() && modelReady(model);

// Сам слушатель: один процесс Python, пока субтитры звука включены
export interface Heard { id: number; text: string; final: boolean; lang?: string; age?: number }  // age — мс с конца речи фразы
export class Listener {
  private proc: ChildProcess | null = null;
  private holds = new Set<string>();
  private quietWait = new Map<number, () => void>();
  private quietSeq = 0;
  device = "";
  onHeard: (h: Heard) => void = () => {};
  onStop: (why: string) => void = () => {};

  get on() { return !!this.proc; }

  start(model: ModelSize, source: string, lang: string, dataDir: string): Promise<void> {
    if (!ready(model)) return Promise.reject(new Error("Субтитры звука ещё не установлены: открой «Субтитры звука» на странице плагина и нажми «Установить»."));
    this.stop();
    fs.mkdirSync(dataDir, { recursive: true });
    const file = path.join(dataDir, "hear.py");
    fs.writeFileSync(file, SCRIPT, "utf8");
    const threads = String(Math.max(2, Math.min(8, os.cpus().length - 2)));
    return new Promise<void>((resolve, reject) => {
      const p = spawn(PY, ["-I", "-X", "utf8", file, MODELS, modelDir(model), source, lang, threads], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
      this.proc = p;
      let started = false, err = "", lastError = "";
      const timer = setTimeout(() => { if (!started) { this.stop(); reject(new Error("Распознавание не запустилось за две минуты.")); } }, 120_000);
      createInterface({ input: p.stdout! }).on("line", (line) => {
        let m: Record<string, unknown>;
        try { m = JSON.parse(line); } catch { return; }
        if (m.ready) { started = true; clearTimeout(timer); this.device = String(m.device || ""); resolve(); return; }
        if (typeof m.quiet === "number") { const done = this.quietWait.get(m.quiet); this.quietWait.delete(m.quiet); done?.(); return; }
        if (m.error) { lastError = String(m.error); if (!started) { clearTimeout(timer); reject(new Error(lastError)); } return; }
        if (typeof m.text === "string") this.onHeard({ id: Number(m.id), text: m.text, final: true, lang: String(m.lang || ""), age: Number(m.age) || 0 });
        else if (typeof m.partial === "string") this.onHeard({ id: Number(m.id), text: m.partial, final: false });
      });
      p.stderr!.on("data", (d) => (err = (err + d).slice(-600)));
      p.stdin!.on("error", () => {});
      p.on("error", (e) => { clearTimeout(timer); if (!started) reject(e); });
      p.on("exit", () => {
        clearTimeout(timer);
        for (const done of this.quietWait.values()) done();
        this.quietWait.clear();
        if (this.proc !== p) return;
        this.proc = null;
        const why = lastError || err.trim().split(/\r?\n/).pop() || "";
        if (!started) reject(new Error(why || "Распознавание закрылось."));
        else this.onStop(why);
      });
    });
  }

  // пока звучит озвучка, остальные программы тише: 0.3 — на треть, 1 — как было
  duck(level: number) {
    this.send({ duck: level });
  }

  private send(m: Record<string, unknown>) {
    try { this.proc?.stdin!.write(JSON.stringify(m) + "\n"); } catch { /* процесс уже закрылся */ }
  }

  // Не слушать, пока звучит озвучка: её голос — не речь из видео. Держат несколько сторон сразу
  // (очередь озвучки, плеер), слушание возвращается, когда отпустили все.
  hold(who: string, on: boolean) {
    const was = this.holds.size > 0;
    if (on) this.holds.add(who); else this.holds.delete(who);
    const now = this.holds.size > 0;
    if (now !== was) this.send({ hold: now });
  }
  get held() { return this.holds.size > 0; }

  // черновики фраз по ходу речи: в плеере с озвучкой не нужны и только задерживают готовую фразу
  partials(on: boolean) { this.send({ partials: on }); }

  // Дождаться, пока звук начнётся и стихнет (голос Astra начинает говорить с опозданием в несколько
  // секунд). Если ничего не зазвучало за waitMs — тоже конец. Без процесса — сразу.
  quiet(waitMs = 7000, gapMs = 700, maxMs = 30_000): Promise<void> {
    if (!this.proc) return Promise.resolve();
    const id = ++this.quietSeq;
    return new Promise<void>((resolve) => {
      const t = setTimeout(() => { this.quietWait.delete(id); resolve(); }, maxMs + 2000);
      this.quietWait.set(id, () => { clearTimeout(t); resolve(); });
      this.send({ quiet: id, wait: waitMs, gap: gapMs, max: maxMs });
    });
  }

  stop() {
    const p = this.proc;
    this.proc = null;
    this.holds.clear();
    if (p) { try { p.stdin!.end(); } catch { /* уже закрыт */ } setTimeout(() => { try { p.kill(); } catch { /* уже нет */ } }, 1500); }
  }
}
