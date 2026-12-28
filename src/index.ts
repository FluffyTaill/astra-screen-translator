/**
 * Screen Translator — плагин Astra: переводит текст с экрана.
 *
 * - горячая клавиша → выделяешь область → перевод появляется рядом, поверх всего;
 * - режим субтитров: выбранная область читается раз в секунду, перевод висит под ней, пока текст меняется;
 * - перевод поверх текста, чтение картинкой через ИИ, перевод того, что пишешь в чат;
 * - профили игр, история, слова для повторения, виджет на главном экране;
 * - «переведи экран» голосом: инструменты для ИИ Astra.
 * Текст распознаёт сама Windows (Windows.Media.Ocr) — локально, без интернета; в сеть уходит только
 * распознанный текст, в выбранный переводчик. Картинка уходит ИИ, только когда просят читать картинкой.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { plugin, s, tool, type PluginContext } from "astra-plugin-sdk";
import { Helper, type Front, type HotkeySpec, type Para, type Rect } from "./helper";
import { dictionary, normalize, similar, worthTranslating, type DictEntry, type Engine, type GlossaryRule } from "./translate";
import { aiConfig, aiExplain, aiRead, AI_WHY, clearAiCache, localIntent, findLocal, PROVIDERS, PULL, pullModel, type Found } from "./ai";
import { ENGINE_NAMES, restAll, smart, smartMany, type Ask, type Result } from "./chain";
import { batches, decode, outName, parseSubs, writeSubs } from "./subs";
import { HEAR_ROOT, install as hearInstall, Listener, MODELS_INFO, progress as hearProgress, ready as hearReady, requirements as hearNeeds, type Heard, type ModelSize } from "./hearing";
import { Player, videoId } from "./player";
import { collapseRepeats, EchoGuard, RepeatGuard } from "./echo";
import { Dubber, installSilero, sileroInstall, sileroReady, voiceOptions } from "./voices";
import { addEntry, addWord, answerWord, cleanHistory, cleanWords, dueWords, findEntries, historyText, isPrivate, quiz, TERMINALS, wordsCsv, type Entry, type Word } from "./store";

const ASTRA = path.join(process.env.APPDATA || "", "astra");
const DATA = path.join(ASTRA, "screen-translator");
const SETTINGS = path.join(DATA, "settings.json"), HISTORY = path.join(DATA, "history.json"), WORDS = path.join(DATA, "words.json");
const DOCS = process.env.ST_DOCS || path.join(process.env.USERPROFILE || process.env.HOME || ".", "Documents", "Screen Translator");
const COMMANDS = path.join(ASTRA, "astra", "config", "commands.json");
const TRIGGER_PREFIX = "plugin__screen_translator__";

// ── настройки ──
// своё для одной игры: пустое поле — как в общих настройках. area — область субтитров долями окна
export interface Profile {
  exe: string; name: string; on: boolean; autoLive: boolean; ocrLang: string; to: string; engine: Engine | "";
  area: [number, number, number, number] | null; livePlace: Settings["livePlace"] | ""; liveX: number | null; liveY: number | null; glossary: GlossaryRule[];
}
export interface Settings {
  hotkeyOver: string;      // всё окно, перевод поверх текста
  hotkeyPicture: string;   // область читает ИИ со зрением
  hotkeyChat: string;      // перевести то, что написано в поле
  hotkeyAloud: string;     // озвучить последний перевод
  hotkeyOriginal: string;  // …его оригинал голосом Windows
  hotkeyExplain: string;   // …объяснить его через ИИ
  hotkeyRepeat: string;    // та же область ещё раз, без выделения
  winBg: string;           // окна перевода: цвета, непрозрачность карточки и субтитров в процентах, шрифт
  winText: string;
  winCard: number;
  winSubs: number;
  winFont: string;
  place: "card" | "over";  // где показывать перевод области и окна
  aiProvider: string;
  aiModel: string;
  aiUrl: string;
  privacyMode: "auto" | "local" | "hybrid";
  liveAi: boolean;         // субтитры тоже через ИИ (медленнее)
  fallback: boolean;       // выбранный переводчик не ответил — взять другой
  visionAuto: boolean;     // Windows не прочитала — дать картинку ИИ
  history: boolean;
  collectWords: boolean;
  chatTo: string;          // на какой язык переводить то, что пишешь
  profiles: Profile[];
  hotkeyRegion: string;
  hotkeyLive: string;
  hotkeyWindow: string;
  hotkeyWord: string;      // слово под курсором → карточка с переводом
  ocrLang: string;        // язык текста на экране: "auto" — пробуются все языки Windows
  to: string;             // на какой язык переводить
  engine: Engine;
  deeplKey: string;
  fontSize: number;
  popupSec: number;       // 0 — пока не кликнешь
  liveMs: number;
  livePlace: "over" | "under" | "above" | "bottom" | "custom";
  liveX: number | null;     // куда перетащили субтитры: центр по горизонтали
  liveY: number | null;     // …и верхний край
  liveKeep: number;         // сколько последних фраз видно
  showOriginal: boolean;
  copy: boolean;
  aloud: boolean;
  enhance: boolean;        // читать и улучшенные копии снимка (игровые шрифты, бледный текст)
  glossary: GlossaryRule[]; // свой словарь: термин → перевод (пусто — не переводить)
  hotkeyHear: string;      // субтитры звука: вкл / выкл
  hearModel: ModelSize;    // модель распознавания речи
  hearSource: "speakers" | "mic"; // что слушать: звук ПК или микрофон
  hearLang: string;        // язык речи: auto — определить самой
  dubOn: boolean;          // субтитры звука ещё и озвучиваются
  dubVoice: string;        // astra | silero:<голос> | win:<имя>
  dubRate: number;         // скорость озвучки, %
  dubDuck: number;         // громкость остальных программ, пока звучит озвучка, % (100 — не трогать)
}
export const DEFAULTS: Settings = {
  hotkeyRegion: "Ctrl+Alt+T", hotkeyLive: "Ctrl+Alt+Y", hotkeyWindow: "Ctrl+Alt+W", hotkeyWord: "Ctrl+Alt+D",
  ocrLang: "auto", to: "ru", engine: "google", deeplKey: "", fontSize: 15, popupSec: 15,
  liveMs: 500, livePlace: "over", liveX: null, liveY: null, liveKeep: 3, showOriginal: false, copy: false, aloud: false,
  enhance: true, glossary: [],
  hotkeyOver: "Ctrl+Alt+O", hotkeyPicture: "Ctrl+Alt+V", hotkeyChat: "Ctrl+Alt+E", hotkeyAloud: "Ctrl+Alt+S", hotkeyOriginal: "", hotkeyExplain: "Ctrl+Alt+Q", hotkeyRepeat: "Ctrl+Alt+R",
  winBg: "#1e1f28", winText: "#f2f2f6", winCard: 97, winSubs: 90, winFont: "", place: "card", aiProvider: "", aiModel: "", aiUrl: "", privacyMode: "auto", liveAi: false, fallback: true, visionAuto: false,
  history: true, collectWords: true, chatTo: "en", profiles: [],
  hotkeyHear: "Ctrl+Alt+H", hearModel: "small", hearSource: "speakers", hearLang: "auto",
  dubOn: false, dubVoice: "astra", dubRate: 100, dubDuck: 30
};

export function cleanSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const str = (k: keyof Settings, max = 64) => (typeof r[k] === "string" ? (r[k] as string).trim().slice(0, max) : DEFAULTS[k] as string);
  const bool = (k: keyof Settings) => (typeof r[k] === "boolean" ? r[k] as boolean : DEFAULTS[k] as boolean);
  const num = (k: keyof Settings, min: number, max: number) => {
    const n = Number(r[k]);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : DEFAULTS[k] as number;
  };
  const color = (k: keyof Settings) => (/^#[0-9a-f]{6}$/i.test(str(k)) ? str(k).toLowerCase() : DEFAULTS[k] as string);
  const hotkey = (k: keyof Settings) => {
    const v = typeof r[k] === "string" ? (r[k] as string).trim() : DEFAULTS[k] as string;
    return v === "" || parseHotkey(v) ? v : DEFAULTS[k] as string;
  };
  return {
    hotkeyRegion: hotkey("hotkeyRegion"), hotkeyLive: hotkey("hotkeyLive"), hotkeyWindow: hotkey("hotkeyWindow"), hotkeyWord: hotkey("hotkeyWord"),
    ocrLang: str("ocrLang") === "auto" || /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(str("ocrLang")) ? str("ocrLang") : DEFAULTS.ocrLang,
    to: isLang(str("to")) ? str("to") : DEFAULTS.to,
    engine: r.engine === "deepl" || r.engine === "ai" ? r.engine : "google",
    hotkeyOver: hotkey("hotkeyOver"), hotkeyPicture: hotkey("hotkeyPicture"), hotkeyChat: hotkey("hotkeyChat"), hotkeyAloud: hotkey("hotkeyAloud"),
    hotkeyOriginal: hotkey("hotkeyOriginal"), hotkeyExplain: hotkey("hotkeyExplain"), hotkeyRepeat: hotkey("hotkeyRepeat"),
    winBg: color("winBg"), winText: color("winText"), winCard: num("winCard", 40, 100), winSubs: num("winSubs", 30, 100), winFont: str("winFont", 80).replace(/[\r\n\t]/g, " "), place: r.place === "over" ? "over" : "card",
    aiProvider: Object.hasOwn(PROVIDERS, str("aiProvider")) ? str("aiProvider") : "", aiModel: str("aiModel", 120), aiUrl: /^https?:\/\/[^\s"<>]+$/.test(str("aiUrl", 200)) ? str("aiUrl", 200) : "",
    privacyMode: r.privacyMode === "local" || r.privacyMode === "hybrid" ? r.privacyMode : "auto",
    liveAi: bool("liveAi"), fallback: bool("fallback"), visionAuto: bool("visionAuto"), history: bool("history"), collectWords: bool("collectWords"),
    chatTo: isLang(str("chatTo")) ? str("chatTo") : DEFAULTS.chatTo, profiles: cleanProfiles(r.profiles),
    deeplKey: str("deeplKey", 200),
    fontSize: num("fontSize", 9, 40), popupSec: num("popupSec", 0, 600), liveMs: num("liveMs", 250, 10000),
    livePlace: (["over", "under", "above", "bottom", "custom"] as const).find((p) => p === r.livePlace) || DEFAULTS.livePlace,
    liveX: Number.isFinite(Number(r.liveX)) && r.liveX !== null ? Math.round(Number(r.liveX)) : null,
    liveY: Number.isFinite(Number(r.liveY)) && r.liveY !== null ? Math.round(Number(r.liveY)) : null,
    liveKeep: num("liveKeep", 1, 6),
    showOriginal: bool("showOriginal"), copy: bool("copy"), aloud: typeof r.aloud === "boolean" ? r.aloud : r.speak === true, // до 0.3 настройка звалась иначе
    enhance: bool("enhance"),
    glossary: cleanGlossary(r.glossary),
    hotkeyHear: hotkey("hotkeyHear"),
    hearModel: Object.hasOwn(MODELS_INFO, str("hearModel")) ? str("hearModel") as ModelSize : DEFAULTS.hearModel,
    hearSource: r.hearSource === "mic" ? "mic" : "speakers",
    hearLang: str("hearLang") === "auto" || isLang(str("hearLang")) ? str("hearLang") : DEFAULTS.hearLang,
    dubOn: bool("dubOn"),
    dubVoice: /^(astra|silero:[a-z_]+|win:[^\r\n]{1,80})$/.test(str("dubVoice", 90)) ? str("dubVoice", 90) : DEFAULTS.dubVoice,
    dubRate: num("dubRate", 50, 200), dubDuck: num("dubDuck", 0, 100)
  };
}

const PLACES = ["over", "under", "above", "bottom", "custom"] as const;
const isLang = (x: string) => /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(x);
export function cleanProfiles(raw: unknown): Profile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>(), out: Profile[] = [];
  for (const x of raw) {
    const exe = String(x?.exe || "").trim().toLowerCase().replace(/\.exe$/, "").slice(0, 60);
    if (!exe || seen.has(exe) || out.length >= 60) continue;
    seen.add(exe);
    const n = (v: unknown) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
    const a = Array.isArray(x.area) && x.area.length === 4 && x.area.every((v: unknown) => Number.isFinite(v) && (v as number) >= -0.5 && (v as number) <= 1.5) && x.area[2] > 0 && x.area[3] > 0 ? x.area.map(Number) as [number, number, number, number] : null;
    out.push({ exe, name: String(x.name || exe).trim().slice(0, 60) || exe, on: x.on !== false, autoLive: x.autoLive === true, area: a,
      ocrLang: x.ocrLang === "auto" || /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(String(x.ocrLang || "")) ? String(x.ocrLang) : "", to: isLang(String(x.to || "")) ? String(x.to) : "",
      engine: x.engine === "google" || x.engine === "deepl" || x.engine === "ai" ? x.engine : "", livePlace: PLACES.find((p) => p === x.livePlace) || "", liveX: n(x.liveX), liveY: n(x.liveY), glossary: cleanGlossary(x.glossary) });
  }
  return out;
}

export function cleanGlossary(raw: unknown): GlossaryRule[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x) => x && typeof x === "object" && typeof x.from === "string" && x.from.trim())
    .slice(0, 300)
    .map((x) => ({ from: String(x.from).trim().slice(0, 80), to: typeof x.to === "string" ? x.to.trim().slice(0, 120) : "" }));
}

// «Ctrl+Alt+T» → флаги RegisterHotKey и код клавиши
const MODS: Record<string, number> = { alt: 1, ctrl: 2, control: 2, shift: 4, win: 8 };
const KEYS: Record<string, number> = {
  space: 32, enter: 13, tab: 9, esc: 27, insert: 45, delete: 46, home: 36, end: 35, pageup: 33, pagedown: 34,
  pause: 19, printscreen: 44, up: 38, down: 40, left: 37, right: 39, "`": 192, "~": 192, "-": 189, "=": 187,
  "[": 219, "]": 221, ";": 186, "'": 222, ",": 188, ".": 190, "/": 191, "\\": 220,
  backspace: 8, capslock: 20, apps: 93, numlock: 144, scrolllock: 145, nummul: 106, numplus: 107, numminus: 109, numdot: 110, numdiv: 111, mouse3: 4, mouse4: 5, mouse5: 6,
  num0: 96, num1: 97, num2: 98, num3: 99, num4: 100, num5: 101, num6: 102, num7: 103, num8: 104, num9: 105
};
const MOD_VK: [number, number, string][] = [[2, 17, "Ctrl"], [1, 18, "Alt"], [4, 16, "Shift"], [8, 91, "Win"]];
export const MAX_KEYS = 4;
// Любые клавиши, до четырёх сразу: «Alt+T», «F», «A+S+D», «Ctrl+Mouse4». keys — все они кодами Windows.
// watch — Windows такое не резервирует (или резервировать нельзя: занятая буква не печаталась бы, а
// Ctrl+V не вставлял), поэтому помощник просто следит за этими клавишами, а нажатие доходит и до программы
export function parseHotkey(s: string): { mods: number; vk: number; keys: number[]; watch: boolean } | null {
  const parts = s.split("+").map((p) => p.trim().toLowerCase()).filter(Boolean);
  let mods = 0;
  const own: number[] = [];
  for (const p of parts) {
    const vk = /^[a-z0-9]$/.test(p) ? p.toUpperCase().charCodeAt(0) : /^f([1-9]|1[0-9]|2[0-4])$/.test(p) ? 111 + Number(p.slice(1)) : /^vk\d{1,3}$/.test(p) && Number(p.slice(2)) > 3 && Number(p.slice(2)) < 255 ? Number(p.slice(2)) : KEYS[p] || 0;
    if (MODS[p]) mods |= MODS[p];
    else if (!vk) return null;
    else if (!own.includes(vk)) own.push(vk);
  }
  const keys = [...MOD_VK.filter(([m]) => mods & m).map(([, v]) => v), ...own];
  // одни Ctrl / Alt / Shift нажимаются по дороге к другим сочетаниям
  if (!own.length || keys.length > MAX_KEYS) return null;
  const vk = own[0], mouse = vk <= 6, types = (vk >= 48 && vk <= 90) || (vk >= 186 && vk <= 222) || (vk >= 96 && vk <= 111) || [8, 9, 13, 27, 32, 35, 36, 37, 38, 39, 40, 46].includes(vk);
  const system = mods === 2 && [65, 67, 83, 86, 88, 89, 90].includes(vk);
  return { mods, vk, keys, watch: own.length > 1 || mouse || system || (types && (mods === 0 || mods === 4)) };
}
// коды нажатых клавиш → запись сочетания
const NAMES = new Map<number, string>([...Object.entries(KEYS).filter(([k]) => k !== "~").map(([k, v]) => [v, k.length === 1 ? k : ({ pageup: "PageUp", pagedown: "PageDown", printscreen: "PrintScreen", capslock: "CapsLock", numlock: "NumLock", scrolllock: "ScrollLock", numplus: "NumPlus", numminus: "NumMinus", nummul: "NumMul", numdiv: "NumDiv", numdot: "NumDot" } as Record<string, string>)[k] || k[0].toUpperCase() + k.slice(1)] as [number, string])]);
export function hotkeyName(keys: number[]): string {
  const name = (vk: number) => (vk >= 48 && vk <= 90 && (vk <= 57 || vk >= 65) ? String.fromCharCode(vk) : vk >= 112 && vk <= 135 ? `F${vk - 111}` : NAMES.get(vk) || `vk${vk}`);
  return [...MOD_VK.filter(([, v]) => keys.includes(v)).map(([, , n]) => n), ...keys.filter((k) => !MOD_VK.some(([, v]) => v === k)).map(name)].join("+");
}
// о чём стоит знать, прежде чем оставить такое сочетание
export function hotkeyWarning(s: string): string {
  const k = parseHotkey(s);
  if (!k) return "";
  if (k.mods === 2 && k.keys.length === 2 && [65, 67, 83, 86, 88, 89, 90].includes(k.vk)) return `${s} уже занято самой Windows (копировать, вставить, отменить…). Будет срабатывать и то, и другое.`;
  if (k.watch && k.keys.length === 1 && k.vk > 6 && !(k.vk >= 96 && k.vk <= 111)) return "Одна обычная клавиша сработает и когда ты просто печатаешь.";
  return "";
}

let settings = load(SETTINGS, DEFAULTS, cleanSettings);
function load<T>(file: string, fallback: T, clean: (x: unknown) => T): T {
  try { return clean(JSON.parse(fs.readFileSync(file, "utf8"))); } catch { return clean(fallback); }
}
function save(file: string, value: unknown) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
}

// ── история и слова ──
let history: Entry[] = load(HISTORY, [] as Entry[], cleanHistory);
let words: Word[] = load(WORDS, [] as Word[], cleanWords);
const later: Record<string, NodeJS.Timeout> = {};
// запись на диск чуть погодя: субтитры добавляют строки часто
function saveSoon(file: string, value: () => unknown) {
  if (later[file]) return;
  later[file] = setTimeout(() => { delete later[file]; save(file, value()); }, 3000);
  later[file].unref?.();
}
function flush() {
  for (const [file, value] of [[HISTORY, history], [WORDS, words]] as const) if (later[file]) { clearTimeout(later[file]); delete later[file]; save(file, value); }
}

// ── помощник и контекст ──
const helper = new Helper(DATA);
let ctxRef: PluginContext | null = null;
let lastError = "", engineNote = "";
interface Shown { src: string; text: string; from: string; rect: Rect; at: number }
const NOTHING: Shown = { src: "", text: "", from: "", rect: [0, 0, 0, 0], at: 0 };
// last — последний перевод вообще (для клавиш и виджета), card — тот, что в окне с кнопками
let last = NOTHING, card = NOTHING;
const mark = (src: string, text: string, from: string, rect: Rect): Shown => (last = { src, text, from, rect, at: Date.now() });
let config: Record<string, unknown> = {};   // настройки плагина в самой Astra: ключ ИИ

// ── программа на переднем плане и её профиль ──
let front: Front = { proc: "", name: "", title: "", rect: [0, 0, 0, 0] };
const recentApps: { exe: string; name: string }[] = [];
const NOT_GAMES = new Set(["", "explorer", "astraui", "astra", "searchhost", "shellexperiencehost", "startmenuexperiencehost", "applicationframehost", "textinputhost", "lockapp", "powershell", "taskmgr"]);
const profileOf = (exe: string) => settings.profiles.find((p) => p.on && p.exe === exe) || null;
// настройки для программы: общие, а поверх них заданное в её профиле
export function merged(s: Settings, p: Profile | null): Settings {
  if (!p) return s;
  return { ...s, ocrLang: p.ocrLang || s.ocrLang, to: p.to || s.to, engine: p.engine || s.engine, livePlace: p.livePlace || s.livePlace,
    ...(p.livePlace === "custom" ? { liveX: p.liveX, liveY: p.liveY } : {}), glossary: [...p.glossary, ...s.glossary.filter((g) => !p.glossary.some((x) => x.from.toLowerCase() === g.from.toLowerCase()))] };
}
const eff = () => merged(settings, profileOf(front.proc));
const appName = () => profileOf(front.proc)?.name || front.name || front.proc;
function patchProfile(exe: string, patch: Partial<Profile>) {
  settings = cleanSettings({ ...settings, profiles: settings.profiles.map((p) => (p.exe === exe ? { ...p, ...patch } : p)) });
  save(SETTINGS, settings);
}

// Legacy local AI settings are automatically strict; explicit hybrid is the only
// permission to use a cloud reserve when the user has chosen a local AI.
const strictFor = (s: Settings) => settings.privacyMode === "local" || (settings.privacyMode === "auto" &&
  localIntent(settings) && (settings.engine === "ai" || s.engine === "ai"));
const strictNow = (s: Settings) => strictFor(s) || strictFor(eff());
const preferLocal = (s: Settings) => strictNow(s) || settings.privacyMode === "hybrid";
const allowRemote = () => !strictFor(eff());
const aiNow = (s = eff()) => ({ ...aiConfig(settings, String(config.ai_key || ""), preferLocal(s) || localIntent(settings)), allowRemote });
const context = () => history.filter((e) => e.kind !== "chat" && e.app === appName() && Date.now() - e.at < 5 * 60_000).slice(0, 6).reverse().map((e) => ({ src: e.src.slice(0, 200), text: e.text.slice(0, 200) }));
const askFor = (s: Settings, more: Partial<Ask> = {}): Ask => {
  const localOnly = strictNow(s), localFirst = preferLocal(s);
  return { to: s.to, engine: s.engine, deeplKey: s.deeplKey, glossary: s.glossary, ai: aiNow(s), fallback: s.fallback, context: context(), game: appName(), ...more,
    ...(localFirst ? { engine: "ai" as const, fallback: !localOnly && settings.privacyMode === "hybrid" && s.fallback } : {}),
    localOnly, allowRemote: () => !localOnly && allowRemote() };
};
const localVoiceNote = "Локальный режим: голос Astra отключён, так как его провайдер может быть облачным. Используй голос Windows или Silero.";
const privateToolNote = "Локальный режим: текст остаётся в интерфейсе плагина, не передаётся ИИ Astra.";
async function protectTool(fn: () => Promise<string>, show = true) {
  if (strictFor(eff()) && !show) return privateToolNote;
  const wasLocal = strictFor(eff());
  try { const result = await fn(); return wasLocal || strictFor(eff()) ? privateToolNote : result; }
  catch (e) { if (wasLocal || strictFor(eff())) return privateToolNote; throw e; }
}
function noteEngine(t: { note: string; engine: string }) {
  if (t.note && t.note !== engineNote) warn(`${t.note} — перевёл ${ENGINE_NAMES[t.engine] || t.engine}`);
  engineNote = t.note;
}
function remember(kind: Entry["kind"], src: string, text: string, engine: string) {
  if (!settings.history || isPrivate(front.proc, front.title)) return;
  const next = addEntry(history, { at: Date.now(), app: appName(), kind, src, text, engine: ENGINE_NAMES[engine] || engine });
  if (next !== history) { history = next; saveSoon(HISTORY, () => history); }
}

function warn(msg: string) {
  lastError = msg;
  void ctxRef?.warn(`Screen Translator: ${msg}`).catch(() => {});
}

function applyHotkeys() {
  const list: HotkeySpec[] = [];
  for (const [id, key] of [["region", settings.hotkeyRegion], ["live", settings.hotkeyLive], ["window", settings.hotkeyWindow], ["word", settings.hotkeyWord],
    ["over", settings.hotkeyOver], ["picture", settings.hotkeyPicture], ["chat", settings.hotkeyChat], ["aloud", settings.hotkeyAloud],
    ["original", settings.hotkeyOriginal], ["explain", settings.hotkeyExplain], ["repeat", settings.hotkeyRepeat], ["hear", settings.hotkeyHear]] as const) {
    const k = key && parseHotkey(key);
    if (k) list.push({ id, ...k });
  }
  return helper.setHotkeys(list);
}

// Голос Astra синтезирует фразу целиком и бросает её, если не уложился в ~12 с (так было с 826
// символами). Поэтому длинный перевод уходит частями по предложениям, каждая — следующей, когда
// предыдущая почти договорена. Новый перевод обрывает недосказанный.
export function speechChunks(text: string, max = 200): string[] {
  const t = text.replace(/\s+/g, " ").trim();
  const sentences = t.match(/[^.!?…]+[.!?…]+["»)]*\s*|[^.!?…]+$/g) || [];
  const out: string[] = [];
  let cur = "";
  for (let s of sentences) {
    s = s.trim();
    // слишком длинное предложение режем по запятым, потом по пробелам
    while (s.length > max) {
      const cut = s.slice(0, max);
      const at = Math.max(cut.lastIndexOf(", "), cut.lastIndexOf("; "), cut.lastIndexOf(": "));
      const end = at > max * 0.4 ? at + 1 : cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : max;
      if (cur) { out.push(cur); cur = ""; }
      out.push(s.slice(0, end).trim());
      s = s.slice(end).trim();
    }
    if (!s) continue;
    if (cur && cur.length + 1 + s.length > max) { out.push(cur); cur = s; } else cur = cur ? `${cur} ${s}` : s;
  }
  if (cur) out.push(cur);
  return out;
}

// ~13 символов в секунду при скорости 0.95 (по логу голоса Astra); следующая часть уходит чуть
// раньше конца, чтобы успела синтезироваться
const speechMs = (s: string) => Math.max(1200, (s.length / 13) * 1000 - 1200);
let speechRun = 0;

let saying = "";

// Кнопка «Озвучить»: второй раз на том же тексте — остановить. Если голоса не будет, говорит почему,
// а не молчит
export async function sayOrWhy(text: string): Promise<string> {
  const t = text.trim();
  if (!t) return "";
  if (saying === t) { speechRun++; saying = ""; void helper.note("Дальше не читаю."); return "stopped"; }
  if (!allowRemote()) { void helper.note(localVoiceNote, 8000); return localVoiceNote; }
  const c = commandStatus(ctxRef || undefined);
  const why = voiceOff() ? "Голос Astra выключен. Нажми «Голос» на панели внизу окна Astra." : !c.inFile ? "Нет команды для озвучки. Создай её: Astra → Перевод с экрана → Озвучка." : ctxRef && !c.listening ? "Команда для озвучки создана, но Astra её ещё не слушает. Перезапусти Astra." : "";
  if (why) { void helper.note(why, 7000); return why; }
  void helper.note("Озвучиваю…", 1500);
  void say(t);
  return "";
}

async function say(text: string) {
  const run = ++speechRun;
  saying = text.trim();
  for (const part of speechChunks(text)) {
    if (run !== speechRun || !ctxRef || !allowRemote()) return;
    await ctxRef.fireTrigger("st_say", { text: part }).catch((e) => warn(`озвучка: ${(e as Error).message}`));
    await new Promise((r) => setTimeout(r, speechMs(part)));
  }
  if (run === speechRun) saying = "";
}

// «EN → RU · Google»: последнее — если перевёл не тот, кого выбрали
const badgeOf = (from: string, to = eff().to, by = "") => (from ? `${from.split("-")[0].toUpperCase()} → ${to.split("-")[0].toUpperCase()}` : "") + (by ? `${from ? " · " : ""}${by}` : "");

async function showCard(rect: Rect, original: string, text: string, badge: string, aloud: boolean, from = "") {
  card = mark(original, text, from, rect);
  await helper.show(rect, text, { style: "card", where: "below", size: settings.fontSize, ms: popupMs(text + (settings.showOriginal ? original : "")), original: settings.showOriginal ? original : "", badge, acts: true });
  if (settings.copy) await helper.fire({ op: "clip", text }).catch(() => {});
  if (aloud && settings.aloud && allowRemote()) void say(text);
}
const byWhom = (t: { note: string; engine: string }) => (t.note ? ENGINE_NAMES[t.engine] || t.engine : "");

// Перевод области или окна: карточкой рядом или поверх самого текста
async function deliver(kind: "region" | "window", rect: Rect, original: string, lang: string, paras: Para[], over: boolean, aloud: boolean): Promise<{ text: string }> {
  const s = eff(), o = askFor(s);
  if (over && paras.length) {
    const worth = paras.filter((p) => worthTranslating(p.text)), m = await smartMany(worth.map((p) => p.text), o);
    noteEngine(m);
    // то, что и так на нужном языке, не закрываем
    const items = worth.map((p, i) => ({ ...p, text: m.texts[i] || p.text })).filter((p) => !worth.some((w) => w.box === p.box && similar(p.text, w.text) >= 0.95));
    const text = items.map((p) => p.text).join("\n");
    if (items.length) {
      card = mark(worth.map((p) => p.text).join("\n"), text, m.from || lang, rect);
      await helper.patch(rect, items, popupMs(text));
      if (settings.copy) await helper.fire({ op: "clip", text }).catch(() => {});
      if (aloud && settings.aloud && allowRemote()) void say(text);
      remember(kind, worth.map((p) => p.text).join("\n"), text, m.engine);
      return { text };
    }
  }
  const t = await smart(original, o);
  noteEngine(t);
  await showCard(rect, original, t.text, badgeOf(t.from || lang, s.to, byWhom(t)), aloud, t.from || lang);
  remember(kind, original, t.text, t.engine);
  return t;
}

// ── чтение картинкой: ИИ видит саму область ──
async function readPicture(rect: Rect, image: string): Promise<string> {
  const s = eff(), ai = aiNow(s);
  const tell = (msg: string, ms: number) => helper.show(rect, msg, { style: "card", where: "below", size: settings.fontSize, ms });
  if (ai.why) {
    await tell(AI_WHY[ai.why], 8000);
    return AI_WHY[ai.why];
  }
  await tell(`${ai.name} читает…`, 120_000);
  try {
    const r = await aiRead(ai, image, askFor(s));
    if (!r.translation) {
      await tell("ИИ не нашёл здесь текста.", 5000);
      return "На картинке не нашлось текста.";
    }
    await showCard(rect, r.text, r.translation, `${ai.name} → ${s.to.split("-")[0].toUpperCase()}`, true);
    if (r.text) remember("picture", r.text, r.translation, "ai");
    return `Оригинал: ${r.text}\nПеревод: ${r.translation}`;
  } catch (e) {
    await tell((e as Error).message, 7000);
    throw e;
  }
}
export async function translatePicture(): Promise<string> {
  if (live.on) stopLive();
  const p = await helper.pick("Выдели картинку с текстом, её прочитает ИИ · Esc — отмена", false, "auto", { image: true });
  if (p.cancel || !p.rect || !p.image) return "Отменено.";
  keepArea(p.rect, "picture");
  return readPicture(p.rect, p.image);
}

// ── перевод того, что пишешь: текст из поля заменяется переводом, отправляешь сам ──
export async function translateChat(): Promise<string> {
  const f = front.rect;
  const tell = (msg: string, ms = 6000) => helper.show([Math.round(f[0] + f[2] / 2 - 200), Math.round(f[1] + f[3] * 0.75), 400, 20], msg, { style: "card", where: "below", size: settings.fontSize, ms });
  if (TERMINALS.has(front.proc)) { await tell("В терминале это выключено: Ctrl+C там останавливает программу."); return "В терминале не работает."; }
  const g = await helper.grab(), text = g.text.trim();
  if (g.why === "keys") { await tell("Отпусти клавиши и попробуй ещё раз."); return "Клавиши были зажаты."; }
  if (!worthTranslating(text)) { await tell("Не нашла текста: поставь курсор в поле, где пишешь, или выдели текст."); return "В поле нет текста."; }
  if (text.length > 1500) { await tell("Текста слишком много (больше 1500 знаков). Выдели нужную часть."); return "Слишком длинный текст."; }
  const s = eff();
  let t = await smart(text, askFor(s, { to: s.chatTo, context: [] }));
  // уже на языке чата — значит, нужен обратный перевод
  if (similar(t.text, text) > 0.95 && s.to !== s.chatTo) t = await smart(text, askFor(s, { context: [] }));
  noteEngine(t);
  remember("chat", text, t.text, t.engine);
  if (!(await helper.paste(t.text, g.window))) {
    await helper.fire({ op: "clip", text: t.text });
    await tell(`Окно сменилось, поэтому не вставила. Перевод в буфере обмена:\n${t.text}`, 10000);
  }
  return `Было: ${text}\nСтало: ${t.text}`;
}

// Сколько держать окно: не меньше «Скрывать через», а для длинного текста — сколько нужно, чтобы
// спокойно прочитать (~12 символов в секунду плюс 3 с на то, чтобы перевести взгляд). 0 — до клика
export function popupMs(text = "", popupSec = settings.popupSec) {
  if (popupSec <= 0) return 0;
  return Math.min(10 * 60_000, Math.max(popupSec * 1000, 3000 + Math.round((text.length / 12) * 1000)));
}

// Выделить область → перевести → показать рядом
export async function translateRegion(): Promise<string> {
  if (live.on) stopLive();
  const s = eff(), over = s.place === "over";
  const p = await helper.pick("Выдели текст для перевода · Esc — отмена", true, s.ocrLang, { boxes: over, image: s.visionAuto && !aiNow().why });
  if (p.cancel || !p.rect) return "Отменено.";
  keepArea(p.rect, "region");
  return regionDone({ ...p, rect: p.rect }, over);
}

// ── то же место ещё раз ──
// Окно с тех пор могли подвинуть или растянуть: область едет вместе с ним
let area: { rect: Rect; kind: "region" | "picture"; proc: string; win: Rect } | null = null;
const keepArea = (rect: Rect, kind: "region" | "picture") => { area = { rect, kind, proc: front.proc, win: front.rect }; };
export async function repeatRegion(): Promise<string> {
  if (!area) { void helper.note("Сначала переведи какую-нибудь область, потом её можно повторить."); return "Повторять нечего."; }
  const share = area.proc === front.proc ? rectToArea(area.rect, area.win) : null, rect = share && front.rect[2] > 50 ? areaToRect(share, front.rect) : area.rect;
  const s = eff(), over = s.place === "over", picture = area.kind === "picture";
  const r = await helper.ocr({ rect, lang: s.ocrLang, boxes: over && !picture, image: picture || (s.visionAuto && !aiNow().why) });
  if (picture) return r.image ? readPicture(rect, r.image) : "Не получилось снять область.";
  return regionDone({ rect, text: r.text, lang: r.lang, paras: r.paras, image: r.image }, over);
}

async function regionDone(p: { rect: Rect; text?: string | null; lang?: string; paras?: Para[]; image?: string | null }, over: boolean): Promise<string> {
  const text = (p.text || "").trim();
  if (!worthTranslating(text)) {
    // Windows не прочитала — картинку посмотрит ИИ, если это разрешено
    if (p.image) return readPicture(p.rect, p.image);
    await helper.show(p.rect, "Не нашла здесь текста. Если он на языке, которого нет в Windows (японский, китайский…), добавь его на странице плагина. Рукописный и рисованный текст читает ИИ: Ctrl+Alt+V.",
      { style: "card", where: "below", size: settings.fontSize, ms: 6000 });
    return "В выделенной области не нашлось текста.";
  }
  const t = await deliver("region", p.rect, text, p.lang || "", p.paras || [], over, true);
  return `Оригинал: ${text}\nПеревод: ${t.text}`;
}

// Весь экран или активное окно — для голоса и третьей горячей клавиши
// Слово под курсором: карточка с переводом, транскрипцией и значениями по частям речи
export function wordCard(d: DictEntry, glossaryHit?: GlossaryRule) {
  const head = glossaryHit ? (glossaryHit.to || d.word) : d.text;
  const lines = [head, ...d.senses.filter((s) => s.words.length).slice(0, 4).map((s) => `${s.pos} ${s.words.join(", ")}`)];
  return { head, text: lines.join("\n"), original: d.transcription ? `${d.word}   [${d.transcription}]` : d.word };
}

export async function lookupWord(): Promise<string> {
  const s = eff(), r = await helper.word(s.ocrLang);
  if (!r.found) {
    await helper.show(r.rect, "Не нашла слово под курсором — наведи мышь прямо на него.", { style: "card", where: "below", size: settings.fontSize, ms: 2500 });
    return "Под курсором нет слова.";
  }
  const g = s.glossary.find((x) => x.from.trim().toLowerCase() === r.word.toLowerCase());
  let d: DictEntry;
  try {
    if (preferLocal(s)) {
      const t = await smart(r.word, askFor(s));
      d = { word: r.word, text: t.text, from: t.from, transcription: "", senses: [] };
    } else d = await dictionary(r.word, s.to, allowRemote);
  } catch (e) {
    // ошибка видна рядом со словом, а не только в журнале
    await helper.show(r.rect, `${r.word}
${(e as Error).message}`, { style: "card", where: "below", size: settings.fontSize, ms: 6000 });
    throw e;
  }
  const w = wordCard(d, g);
  card = mark(r.word, w.head, d.from || r.lang, r.rect);
  await helper.show(r.rect, w.text, { style: "card", where: "below", size: settings.fontSize, ms: popupMs(w.text), original: w.original, badge: badgeOf(d.from), acts: true });
  if (settings.collectWords && !isPrivate(front.proc, front.title) && similar(r.word, d.text) < 0.95) {
    words = addWord(words, { word: r.word, text: d.text, transcription: d.transcription, senses: d.senses, line: r.line }, Date.now()).list;
    saveSoon(WORDS, () => words);
  }
  return `${r.word}: ${w.text}`;
}

// ── языки распознавания Windows одной кнопкой ──
// Add-WindowsCapability требует прав администратора: Windows сама спросит подтверждение (UAC)
export const OCR_PACKS: { tag: string; name: string }[] = [
  { tag: "ja-JP", name: "Японский" }, { tag: "zh-CN", name: "Китайский (упрощённый)" }, { tag: "zh-TW", name: "Китайский (традиционный)" },
  { tag: "ko-KR", name: "Корейский" }, { tag: "de-DE", name: "Немецкий" }, { tag: "fr-FR", name: "Французский" },
  { tag: "es-ES", name: "Испанский" }, { tag: "it-IT", name: "Итальянский" }, { tag: "pt-BR", name: "Португальский" },
  { tag: "pl-PL", name: "Польский" }, { tag: "uk-UA", name: "Украинский" }, { tag: "tr-TR", name: "Турецкий" },
  { tag: "en-US", name: "Английский" }, { tag: "ru-RU", name: "Русский" }
];
const ocrInstall = { tag: "", state: "idle" as "idle" | "running" | "done" | "error", message: "" };

export const VOICE_PACKS = OCR_PACKS.filter((p) => !["uk-UA", "ru-RU"].includes(p.tag));
const voiceInstall: typeof ocrInstall = { tag: "", state: "idle", message: "" };
export function installCommand(tag: string, kind: "OCR" | "TextToSpeech" = "OCR") {
  if (!(kind === "OCR" ? OCR_PACKS : VOICE_PACKS).some((p) => p.tag === tag)) throw new Error(`нет такого языка: ${tag}`);
  const inner = `Add-WindowsCapability -Online -Name 'Language.${kind}~~~${tag}~0.0.1.0' | Out-Null`;
  // внешний PowerShell без прав запускает внутренний с правами администратора и ждёт его
  return `$p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', "${inner}"); exit $p.ExitCode`;
}

async function installPack(tag: string, kind: "OCR" | "TextToSpeech") {
  const job = kind === "OCR" ? ocrInstall : voiceInstall;
  Object.assign(job, { tag, state: "running", message: "Windows спросит разрешение — нажми «Да». Установка займёт минуту-две." });
  const code = await new Promise<number>((resolve) => {
    const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", installCommand(tag, kind)], { windowsHide: true });
    let err = "";
    p.stderr.on("data", (d) => { err += d; });
    p.on("exit", (c) => {
      if (c !== 0 && /cancel|отмен/i.test(err)) job.message = "Установка отменена в окне Windows.";
      resolve(c ?? 1);
    });
  });
  if (code !== 0) {
    Object.assign(job, { state: "error", message: job.message.startsWith("Установка отменена") ? job.message : `Не установилось (код ${code}). Можно поставить вручную: Параметры → Время и язык → Язык и регион.` });
    return;
  }
  await helper.restart().catch((e) => warn((e as Error).message));
  languagesCache = voicesCache = null;
  const langs = await (kind === "OCR" ? helper.languages() : helper.voices()).catch(() => []);
  const ok = langs.some((l) => l.tag.toLowerCase().startsWith(tag.split("-")[0].toLowerCase()));
  Object.assign(job, ok
    ? { state: "done", message: `Готово: ${OCR_PACKS.find((p) => p.tag === tag)?.name} ${kind === "OCR" ? "распознаётся" : "звучит"}.` }
    : { state: "error", message: "Windows установила пакет, но язык пока не виден — перезагрузи компьютер." });
}

export async function translateWhole(target: "screen" | "window", show: boolean, over = settings.place === "over"): Promise<string> {
  const s = eff(), r = await helper.ocr({ target, lang: s.ocrLang, boxes: over && show });
  const text = r.text.trim();
  if (!worthTranslating(text)) return "На экране не нашлось текста для перевода.";
  // ответ получает ИИ Astra и сам его озвучит — свой голос поверх не нужен
  const t = show ? await deliver("window", r.rect, text, r.lang, r.paras, over, false) : await smart(text, askFor(s));
  return `Оригинал: ${text}\nПеревод: ${t.text}`;
}

// ── субтитры ──
// Каждая фраза (абзац на экране) переводится отдельно и остаётся видна ещё несколько секунд, так
// что быстро сменяющиеся реплики встают друг под другом, а не теряются. Дописывающаяся фраза
// (автосубтитры YouTube появляются по слову) обновляется на месте. Новая фраза показывается со
// второго чтения: случайный «текст» из кадра видео мелькает на одно чтение.
export interface Phrase { by?: string; src: string; text: string; firstSeen: number; lastSeen: number; asked: string }
export interface LiveState { phrases: Phrase[]; pending: Map<string, number> }

const sameOrGrown = (a: string, b: string) => {
  if (similar(a, b) >= 0.8) return true;
  const x = normalize(a), y = normalize(b);
  return x.length >= 6 && y.length >= 6 && (x.startsWith(y) || y.startsWith(x) || x.includes(y) || y.includes(x));
};

// Одно чтение области → обновлённый список фраз. Возвращает фразы, которым нужен (новый) перевод
export function liveUpdate(st: LiveState, paragraphs: string[], now: number, holdMs: number): Phrase[] {
  const todo: Phrase[] = [];
  const seenNow = new Set<string>();
  for (const p of paragraphs.map((x) => x.trim()).filter(worthTranslating)) {
    const known = st.phrases.find((f) => sameOrGrown(f.src, p));
    if (known) {
      known.lastSeen = now;
      if (normalize(p).length > normalize(known.src).length || similar(p, known.src) < 0.95) known.src = p;
      if (known.asked !== known.src) todo.push(known);
      continue;
    }
    const key = normalize(p);
    seenNow.add(key);
    const prevKey = [...st.pending.keys()].find((k) => sameOrGrown(k, key));
    if (prevKey !== undefined) {
      st.pending.delete(prevKey);
      const f: Phrase = { src: p, text: "", firstSeen: now, lastSeen: now, asked: "" };
      st.phrases.push(f);
      todo.push(f);
    } else {
      st.pending.set(key, now);
    }
  }
  for (const [k, t] of st.pending) if (!seenNow.has(k) && now - t > 1500) st.pending.delete(k);
  st.phrases = st.phrases.filter((f) => now - f.lastSeen <= holdMs);
  return todo;
}

const live = {
  on: false, rect: null as Rect | null, busy: false, timer: null as NodeJS.Timeout | null,
  state: { phrases: [], pending: new Map() } as LiveState, shown: "", pauseUntil: 0,
  exe: "", paused: false, ai: Promise.resolve() as Promise<unknown>
};

function liveWhere(): { where: string; anchor: Rect } {
  const r = live.rect!, s = merged(settings, profileOf(live.exe));
  if (s.livePlace === "custom" && s.liveX !== null && s.liveY !== null) return { where: "custom", anchor: [s.liveX, s.liveY, 0, 0] };
  return { where: s.livePlace === "under" ? "below" : s.livePlace === "custom" ? "over" : s.livePlace, anchor: r };
}

async function renderLive() {
  const visible = live.state.phrases.filter((f) => f.text).slice(-settings.liveKeep);
  const key = visible.map((f) => f.text).join("\n");
  if (key === live.shown) return;
  live.shown = key;
  if (!visible.length) { await helper.hide("subs"); return; }
  const { where, anchor } = liveWhere();
  // новая фраза — ярко внизу, предыдущие — бледнее над ней
  await helper.show(anchor, visible[visible.length - 1].text, {
    style: "subs", where: where as "below", size: settings.fontSize, ms: 0,
    original: visible.slice(0, -1).map((f) => f.text).join("\n")
  });
}

// область профиля: доли окна → пиксели экрана и обратно, чтобы окно можно было двигать и растягивать
export const areaToRect = (a: [number, number, number, number], w: Rect): Rect => [Math.round(w[0] + a[0] * w[2]), Math.round(w[1] + a[1] * w[3]), Math.max(8, Math.round(a[2] * w[2])), Math.max(8, Math.round(a[3] * w[3]))];
export const rectToArea = (r: Rect, w: Rect): [number, number, number, number] | null => (w[2] > 50 && w[3] > 50 ? [(r[0] - w[0]) / w[2], (r[1] - w[1]) / w[3], r[2] / w[2], r[3] / w[3]] : null);

export async function startLive(rect?: Rect): Promise<string> {
  if (hear.on) stopHear();
  const p0 = profileOf(front.proc);
  if (!rect && p0?.area && front.rect[2] > 50) rect = areaToRect(p0.area, front.rect);
  if (!rect) {
    const p = await helper.pick("Выдели область, где появляется текст (субтитры, диалог) · Esc — отмена", false, settings.ocrLang);
    if (p.cancel || !p.rect) return "Отменено.";
    rect = p.rect;
    // в программе с профилем область запоминается
    if (p0) patchProfile(p0.exe, { area: rectToArea(rect, front.rect) });
  }
  stopLive();
  Object.assign(live, { exe: p0?.exe || "", paused: false, on: true, rect, busy: false, state: { phrases: [], pending: new Map() }, shown: "" });
  live.timer = setInterval(() => void liveTick(), settings.liveMs);
  const { where, anchor } = liveWhere();
  await helper.show(anchor, "Субтитры включены — жду текст… (окно можно перетащить мышкой)", { style: "subs", where: where as "below", size: settings.fontSize, ms: 3000 });
  return "Субтитры включены: перевожу выбранную область, пока не выключишь той же клавишей.";
}

export function stopLive() {
  if (live.timer) clearInterval(live.timer);
  live.timer = null;
  const was = live.on;
  live.on = false;
  for (const f of live.state.phrases) keepPhrase(f);
  live.state = { phrases: [], pending: new Map() };
  void helper.hide("subs");
  return was ? "Субтитры выключены." : "Субтитры и так выключены.";
}

// фраза ушла с экрана — её последний вид остаётся в истории
function keepPhrase(f: Phrase) {
  if (f.text) remember("live", f.src, f.text, f.by || "google");
}

async function liveTick() {
  if (!live.on || live.paused || live.busy || !live.rect || Date.now() < live.pauseUntil) return;
  live.busy = true;
  try {
    const s = merged(settings, profileOf(live.exe));
    const r = await helper.ocr({ rect: live.rect, lang: s.ocrLang });
    const was = live.state.phrases;
    const todo = liveUpdate(live.state, r.text.split("\n"), Date.now(), Math.max(3000, settings.liveMs * 6));
    for (const f of was) if (!live.state.phrases.includes(f)) keepPhrase(f);
    // переводы — параллельно и без ожидания следующего чтения; каждая фраза появляется, как только готова
    for (const f of todo) {
      const asked = f.src;
      f.asked = asked;
      const put = (t: Result) => {
        if (f.src === asked || !f.text) { f.text = t.text; f.by = t.engine; }
        mark(f.src, f.text, t.from || r.lang, live.rect || NOTHING.rect);
        if (live.on) return renderLive();
      };
      const failed = (e: unknown) => {
        // никто не ответил — субтитры отдыхают полминуты, а не долбят переводчики каждые полсекунды
        if (Date.now() >= live.pauseUntil && live.on) {
          live.pauseUntil = Date.now() + 30000;
          f.asked = "";
          const { where, anchor } = liveWhere();
          void helper.show(anchor, "Перевод не отвечает, продолжу через 30 секунд", { style: "subs", where: where as "below", size: settings.fontSize, ms: 4000 });
        }
        warn(`субтитры: ${(e as Error).message}`);
      };
      if (preferLocal(s) || (s.engine === "ai" && s.liveAi)) {
        // ИИ переводит по одной фразе; пока шла очередь, фраза могла дописаться — старую пропускаем
        live.ai = live.ai.then(async () => {
          if (!live.on || f.src !== asked) return;
          const t = await smart(asked, askFor(s, { context: live.state.phrases.filter((x) => x !== f && x.text).slice(-5).map((x) => ({ src: x.src, text: x.text })) }));
          noteEngine(t);
          await put(t);
        }).catch(failed);
      } else {
        void smart(asked, askFor(s, { engine: s.engine === "ai" ? "google" : s.engine })).then((t) => { noteEngine(t); return put(t); }).catch(failed);
      }
    }
    await renderLive();
  } catch (e) {
    warn(`субтитры: ${(e as Error).message}`);
  } finally {
    live.busy = false;
  }
}

// ── субтитры звука: что играет на ПК (или микрофон) → распознавание на этом ПК → перевод ──
// Фраза режется по паузам; пока её договаривают, видно черновик, потом — итог. Окно то же, что у
// субтитров с экрана, поэтому включён только один из двух режимов.
const listener = new Listener();
const dubber = new Dubber({
  dataDir: DATA,
  astraSay: async (text) => {
    if (!allowRemote()) throw new Error(localVoiceNote);
    if (!ctxRef) throw new Error("плагин ещё не запущен");
    if (voiceOff()) throw new Error("голос Astra выключен кнопкой «Голос» внизу её окна");
    if (!commandStatus(ctxRef, DUB_SPEC).listening) throw new Error("нет команды Astra «Перевод: озвучка»: создай её на странице плагина и перезапусти Astra");
    await ctxRef.fireTrigger(DUB_SPEC.trigger, { text });
  },
  winSay: async (text, voice) => (await helper.utter(text, settings.to.split("-")[0], false, voice, settings.dubRate / 100)).ms || Math.max(1200, text.length * 70),
  winStop: () => { void helper.utter("", "").catch(() => {}); },
  duck: (level) => listener.duck(level),
  hold: (on) => listener.hold("dub", on),
  said: (text, until) => echo.spoken(text, until),
  log: (m) => warn(m)
});
// своя озвучка, услышанная обратно, и одна фраза дважды подряд — не новые реплики
const echo = new EchoGuard(), repeats = new RepeatGuard();
const DUB_SAMPLE: Record<string, string> = { ru: "Привет! Так будет звучать перевод: мост разрушен, ищи другую дорогу.", en: "Hi! This is how the translation will sound.", uk: "Привіт! Так звучатиме переклад." };
function tuneDub() { Object.assign(dubber, { voice: settings.dubVoice, rate: settings.dubRate, duckTo: settings.dubDuck }); }
const hear = { on: false, phrases: [] as Phrase[], ids: new Map<number, Phrase>(), shown: "", pauseUntil: 0, note: "" };

function hearWhere(): { where: string; anchor: Rect } {
  if (settings.livePlace === "custom" && settings.liveX !== null && settings.liveY !== null) return { where: "custom", anchor: [settings.liveX, settings.liveY, 0, 0] };
  return { where: "bottom", anchor: front.rect[2] > 50 ? front.rect : [0, 0, 800, 600] };
}

async function renderHear() {
  if (watch.on) return; // в плеере с озвучкой перевод показывает само окно плеера
  const visible = hear.phrases.filter((f) => f.text).slice(-settings.liveKeep);
  const key = visible.map((f) => f.text).join("\n");
  if (key === hear.shown || !hear.on) return;
  hear.shown = key;
  if (!visible.length) { await helper.hide("subs"); return; }
  const { where, anchor } = hearWhere();
  await helper.show(anchor, visible[visible.length - 1].text, { style: "subs", where: where as "below", size: settings.fontSize, ms: 0, original: visible.slice(0, -1).map((f) => f.text).join("\n") });
}

// речь уже на нужном языке — показываем как есть, это просто субтитры
const sameLang = (lang: string, to: string) => !!lang && lang.split("-")[0] === to.split("-")[0];

async function heard(h: Heard) {
  if (process.env.ST_DEBUG) console.error("heard", JSON.stringify(h), "watch", JSON.stringify(watch), "playing", player.state.playing);
  if (!hear.on) return;
  const now = Date.now();
  h = { ...h, text: collapseRepeats(h.text) };
  if (!h.text) return;
  // голос озвучки, пойманный обратно (в том числе голос Astra, который звучит с опозданием)
  if (echo.isEcho(h.text, now)) { if (process.env.ST_DEBUG) console.error("heard: echo of the dub", h.text); return; }
  if (h.final && repeats.seen(h.text, now)) { if (process.env.ST_DEBUG) console.error("heard: repeated", h.text); return; }
  let f = hear.ids.get(h.id);
  if (!f) {
    f = { src: "", text: "", firstSeen: now, lastSeen: now, asked: "" };
    hear.ids.set(h.id, f);
    hear.phrases.push(f);
    if (hear.phrases.length > 12) { const old = hear.phrases.shift()!; keepPhrase(old); for (const [k, v] of hear.ids) if (v === old) hear.ids.delete(k); }
  }
  f.src = h.text;
  f.lastSeen = now;
  const s = settings, lang = h.lang || langOf(h.text);
  if (watch.on) { await watchHeard(h, f, lang); return; }
  if (sameLang(lang, s.to) || now < hear.pauseUntil) { f.text = h.text; f.by = ""; await renderHear(); return; }
  const asked = h.text;
  f.asked = asked;
  // черновик — быстрым переводчиком, итог — как выбрано (ИИ, если включён «субтитры через ИИ»)
  // Local mode shows partial speech as original, then translates the final phrase locally.
  if (preferLocal(s) && !h.final) { f.text = h.text; f.by = ""; await renderHear(); return; }
  const engine = s.engine === "ai" && !(h.final && s.liveAi) ? "google" : s.engine;
  try {
    const t = await smart(asked, askFor(s, { engine, context: hear.phrases.filter((x) => x !== f && x.text).slice(-4).map((x) => ({ src: x.src, text: x.text })) }));
    noteEngine(t);
    if (f.asked !== asked) return; // пока переводили, фраза дописалась
    f.text = t.text;
    f.by = t.engine;
    mark(f.src, f.text, t.from || lang, front.rect);
    if (h.final && settings.dubOn && (allowRemote() || settings.dubVoice !== "astra")) { tuneDub(); dubber.add(t.text); }
    await renderHear();
  } catch (e) {
    if (now >= hear.pauseUntil) {
      hear.pauseUntil = Date.now() + 30000;
      f.text = h.text; // пока переводчик молчит — хотя бы оригинал
      await renderHear();
    }
    warn(`субтитры звука: ${(e as Error).message}`);
  }
}
listener.onHeard = (h) => void heard(h);
listener.onStop = (why) => {
  if (!hear.on) return;
  stopHear();
  hear.note = why ? `Субтитры звука остановились: ${why}` : "Субтитры звука остановились.";
  warn(hear.note);
  void helper.show(hearWhere().anchor, hear.note, { style: "subs", where: "bottom", size: settings.fontSize, ms: 6000 });
};

// ── плеер с озвучкой: видео YouTube в своём окне, пауза на время перевода ──
// Фраза дослушана → видео на паузу → перевод → голос → видео дальше, ровно с конца этой фразы.
// Так голос не наговаривает поверх следующей реплики и не отстаёт. Если ты сам нажал паузу или
// перемотал, плагин не вмешивается: продолжает только ту паузу, которую поставил сам.
const player = new Player();
const watch = { on: false, ours: false, sawPaused: false, resumedAt: 0, phrases: 0, note: "" };

async function watchHeard(h: Heard, f: Phrase, lang: string) {
  const ended = Date.now() - (h.age || 0);
  // свой же голос, хвост фразы, оборванной паузой, или речь до перемотки — не новая реплика
  if (watch.ours || ended < watch.resumedAt + 300 || sameLang(lang, settings.to)) return;
  if (!h.final) { player.send({ op: "sub", text: `… ${h.text}` }); return; }
  const over = player.state.ended;   // последняя фраза договорена, когда видео уже кончилось
  if (!player.state.playing && !over) return;
  const at = player.now() - ((h.age || 0) / 1000) * player.state.rate;   // секунда видео, где фраза кончилась
  watch.ours = true;
  watch.sawPaused = false;
  player.send({ op: "pause" });
  listener.hold("watch", true);
  try {
    const t = await smart(h.text, askFor(settings, { engine: settings.engine === "ai" && !settings.liveAi ? "google" : settings.engine, context: hear.phrases.filter((x) => x !== f && x.text).slice(-4).map((x) => ({ src: x.src, text: x.text })) }));
    noteEngine(t);
    if (process.env.ST_DEBUG) console.error("watch: translated", Date.now() - ended, "ms after speech end");
    f.text = t.text;
    f.by = t.engine;
    mark(f.src, f.text, t.from || lang, front.rect);
    player.send({ op: "sub", text: t.text });
    tuneDub();
    dubber.duckTo = 100;   // видео и так на паузе
    dubber.add(t.text);
    await dubber.whenIdle();
    // голос Astra звучит позже, чем отдана команда: видео на паузе, так что любой звук сейчас — озвучка.
    // Ждём, пока она начнётся и стихнет, иначе её хвост склеится со следующей фразой видео
    // ждём не дольше, чем нужно на эту фразу с запасом на задержку голоса Astra
    if (settings.dubVoice === "astra" && watch.ours && !dubber.lastError) {
      const t0 = Date.now(), limit = Math.min(20_000, Math.max(0, dubber.endsAt - t0) + 7000);
      await listener.quiet(6000, 600, limit);
      if (Date.now() - t0 > 10_000) warn(`плеер с озвучкой: ждал конца голоса ${Math.round((Date.now() - t0) / 1000)} с`);
    }
    if (process.env.ST_DEBUG) console.error("watch: spoken", Date.now() - ended, "ms after speech end", dubber.lastError);
    watch.phrases++;
  } catch (e) {
    player.send({ op: "sub", text: h.text });
    warn(`плеер с озвучкой: ${(e as Error).message}`);
  } finally {
    // продолжаем, только если паузу не снял ты сам
    if (watch.ours && watch.on && !over) {
      watch.resumedAt = Date.now();
      player.send({ op: "play", seek: Math.max(0, at + 0.1) });
    }
    watch.ours = false;
    listener.hold("watch", false);
  }
}
// ты сам нажал «играть» во время озвучки — дальше без нас
// (сразу после нашей паузы плеер ещё полсекунды докладывает «играю» — это не нажатие: считается,
// только если видео сначала действительно встало)
player.onState = (s) => {
  if (!watch.ours) return;
  if (!s.playing) watch.sawPaused = true;
  else if (watch.sawPaused) { watch.ours = false; watch.resumedAt = Date.now(); dubber.stop(); listener.hold("watch", false); }
};
player.onClosed = () => { if (watch.on) stopWatch(); };

export async function openWatch(url: string): Promise<string> {
  if (!videoId(url)) return "Это не похоже на ссылку на видео YouTube.";
  if (!hearReady(settings.hearModel)) return "Сначала установи субтитры звука: страница плагина → «Субтитры звука» → «Установить». Плеер слушает звук видео.";
  if (live.on) stopLive();
  // субтитры звука включаются первыми: их запуск закрыл бы уже открытый плеер
  if (!hear.on) {
    const r = await startHear();
    if (!hear.on) return r;
  }
  Object.assign(watch, { on: true, ours: false, resumedAt: Date.now(), phrases: 0, note: "" });
  listener.partials(false);
  tuneDub();
  dubber.warm();
  await helper.hide("subs");
  await player.open(url);
  return "Открываю видео в отдельном окне. Когда фраза дослушана, видео встаёт на паузу, звучит перевод, и видео идёт дальше.";
}

export function stopWatch(): string {
  if (!watch.on) return "Плеер с озвучкой и так закрыт.";
  watch.on = false;
  watch.ours = false;
  player.close();
  stopHear();
  return "Плеер с озвучкой выключен.";
}

export async function startHear(): Promise<string> {
  if (!hearReady(settings.hearModel)) {
    return "Субтитры звука ещё не установлены: открой страницу «Перевод экрана и звука» → «Субтитры звука» и нажми «Установить». Там же видно, что нужно компьютеру.";
  }
  if (live.on) stopLive();
  stopHear();
  Object.assign(hear, { on: true, phrases: [], ids: new Map(), shown: "", pauseUntil: 0, note: "" });
  echo.clear();
  repeats.clear();
  const { where, anchor } = hearWhere();
  await helper.show(anchor, "Включаю субтитры звука… первый раз модель грузится до минуты", { style: "subs", where: where as "below", size: settings.fontSize, ms: 0 });
  try {
    await listener.start(settings.hearModel, settings.hearSource, settings.hearLang, DATA);
  } catch (e) {
    hear.on = false;
    hear.note = (e as Error).message;
    await helper.show(anchor, `Субтитры звука не включились: ${hear.note}`, { style: "subs", where: where as "below", size: settings.fontSize, ms: 7000 });
    return `Субтитры звука не включились: ${hear.note}`;
  }
  if (settings.dubOn) { tuneDub(); dubber.warm(); }
  const src = settings.hearSource === "mic" ? "микрофон" : "звук компьютера";
  await helper.show(anchor, `Субтитры звука включены: слушаю ${src}`, { style: "subs", where: where as "below", size: settings.fontSize, ms: 3000 });
  return `Субтитры звука включены: перевожу ${src}, пока не выключишь той же клавишей.`;
}

export function stopHear(): string {
  const was = hear.on;
  dubber.stop();
  if (watch.on) { watch.on = false; player.close(); }
  hear.on = false;
  listener.stop();
  for (const f of hear.phrases) keepPhrase(f);
  hear.phrases = [];
  hear.ids.clear();
  if (was) void helper.hide("subs");
  return was ? "Субтитры звука выключены." : "Субтитры звука и так выключены.";
}

// язык фразы: что сказал переводчик, а нет — по буквам
export function langOf(text: string, from = ""): string {
  if (/[\u3040-\u30ff]/.test(text)) return "ja";
  if (/[\uac00-\ud7af]/.test(text)) return "ko";
  if (/[\u4e00-\u9fff]/.test(text)) return "zh";
  const f = from.split("-")[0].toLowerCase();
  if (/[а-яё]/i.test(text)) return f && !["en", "de", "fr", "es", "it", "pl", "pt", "tr"].includes(f) ? f : /[іїєґ]/i.test(text) ? "uk" : "ru";
  return f && !["ru", "uk", "ja", "ko", "zh"].includes(f) ? f : "en";
}
let uttering = { text: "", until: 0 };
export async function sayOriginal(text: string, from: string): Promise<string> {
  const t = text.trim().slice(0, 1500);
  if (!t) return "";
  if (uttering.text === t && Date.now() < uttering.until) { uttering = { text: "", until: 0 }; await helper.utter("", ""); return "stopped"; }
  speechRun++; saying = "";   // два голоса сразу не нужны
  const lang = langOf(t, from), r = await helper.utter(t, lang);
  if (!r.voice) {
    const why = `В Windows нет голоса для языка «${OCR_PACKS.find((p) => p.tag.startsWith(lang))?.name || lang}». Поставь его: Astra → Перевод с экрана → Озвучка.`;
    void helper.note(why, 8000);
    return why;
  }
  uttering = { text: t, until: Date.now() + (t.length / 11) * 1000 + 1500 };
  return "";
}
export async function explain(x: Shown): Promise<string> {
  const ai = aiNow(), s = eff();
  if (ai.why) { void helper.note(`Объясняет ИИ. ${AI_WHY[ai.why]}.`, 8000); return AI_WHY[ai.why]; }
  const at: Rect = x.rect[2] > 0 ? x.rect : [front.rect[0] + 60, front.rect[1] + 60, 400, 20], show = (t: string, ms: number, acts = false) => helper.show(at, t, { style: "card", where: "below", size: settings.fontSize, ms, badge: `${ai.name} · объяснение`, acts });
  await show("Думает…", 120_000);
  try {
    const t = await aiExplain(ai, x.src, x.text, { to: s.to, game: appName() });
    // «Озвучить» теперь прочитает объяснение, «Оригинал» — всё ту же фразу
    card = { ...x, text: t, at: Date.now() };
    await show(t, popupMs(t), true);
    return t;
  } catch (e) {
    await show((e as Error).message, 7000);
    throw e;
  }
}
async function act(what: string, x: Shown) {
  if (!x.text) return helper.note("Сначала переведи что-нибудь.");
  if (what === "aloud") await sayOrWhy(x.text);
  else if (what === "original") await sayOriginal(x.src, x.from);
  else if (what === "explain") await explain(x);
}
helper.onAct = (what) => void act(what, card).catch((e) => warn((e as Error).message));

// ── объяснение записи из истории: ответ появляется на странице ──
const explaining = { id: "", state: "idle" as "idle" | "running" | "done" | "error", text: "" };
async function explainEntry(id: string) {
  const e = history.find((x) => x.id === id);
  if (!e || explaining.state === "running") return;
  Object.assign(explaining, { id, state: "running", text: "" });
  try {
    const ai = aiNow();
    if (ai.why) throw new Error(AI_WHY[ai.why]);
    Object.assign(explaining, { state: "done", text: await aiExplain(ai, e.src, e.text, { to: settings.to, game: e.app }) });
  } catch (err) {
    Object.assign(explaining, { state: "error", text: (err as Error).message });
  }
}

// ── файлы субтитров ──
const fileJob = { state: "idle" as "idle" | "running" | "done" | "error" | "stopped", name: "", done: 0, total: 0, out: "", message: "" };
export async function translateSubs(name: string, bytes: Uint8Array, dir: string): Promise<void> {
  if (fileJob.state === "running") throw new Error("Один файл уже переводится");
  Object.assign(fileJob, { state: "running", name, done: 0, total: 0, out: "", message: "" });
  try {
    if (bytes.length > 5_000_000) throw new Error("Файл слишком большой: это точно субтитры?");
    const f = parseSubs(decode(bytes), name);
    if (!f) throw new Error("В файле не нашлось субтитров. Подходят .srt, .vtt, .ass и .ssa");
    // общие настройки: профиль открытой сейчас игры к файлу не относится
    const texts = f.cues.map((c) => c.text), o = askFor(settings, { context: [], game: "" });
    fileJob.total = texts.length;
    for (const part of batches(texts)) {
      if ((fileJob.state as string) === "stopped") return;
      const todo = part.filter((i) => worthTranslating(texts[i])), before = part[0] > 0 ? f.cues.slice(Math.max(0, part[0] - 4), part[0]).map((c, k) => ({ src: c.text, text: texts[Math.max(0, part[0] - 4) + k] })) : [];
      const r = await smartMany(todo.map((i) => texts[i]), { ...o, context: before });
      noteEngine(r);
      todo.forEach((i, k) => { texts[i] = r.texts[k] || texts[i]; });
      fileJob.done += part.length;
      // бесплатному переводчику — передышка, чтобы не ограничил запросы
      if (r.engine !== "ai" && fileJob.done < fileJob.total) await new Promise((res) => setTimeout(res, Number(process.env.ST_PAUSE ?? 700)));
    }
    fs.mkdirSync(dir, { recursive: true });
    const base = outName(path.basename(name), settings.to);
    let out = path.join(dir, base);
    for (let n = 2; fs.existsSync(out); n++) out = path.join(dir, base.replace(/(\.[a-z]+)$/i, ` (${n})$1`));
    fs.writeFileSync(out, writeSubs(f, texts), "utf8");
    Object.assign(fileJob, { state: "done", out });
  } catch (e) {
    Object.assign(fileJob, { state: "error", message: (e as Error).message });
  }
}

async function onHotkey(id: string) {
  try {
    if (id === "region") await translateRegion();
    else if (id === "live") { if (live.on) stopLive(); else await startLive(); }
    else if (id === "window") await translateWhole("window", true);
    else if (id === "word") await lookupWord();
    else if (id === "over") await translateWhole("window", true, true);
    else if (id === "picture") await translatePicture();
    else if (id === "chat") await translateChat();
    else if (id === "repeat") await repeatRegion();
    else if (id === "hear") { if (hear.on) stopHear(); else await startHear(); }
    else if (id === "aloud" || id === "original" || id === "explain") await act(id, last);
  } catch (e) {
    warn((e as Error).message);
  }
}
helper.onHotkey = (id) => void onHotkey(id);
helper.onLog = (m) => warn(m);
helper.onSpeak = (text) => void sayOrWhy(text);
// Сменилась программа на переднем плане: у игры с профилем субтитры включаются сами, а пока ты не в
// ней — молчат. Окно подвинули — область субтитров едет следом
helper.onFront = (f) => {
  const was = front.proc;
  front = f;
  if (!NOT_GAMES.has(f.proc)) {
    const i = recentApps.findIndex((a) => a.exe === f.proc);
    if (i >= 0) recentApps.splice(i, 1);
    recentApps.unshift({ exe: f.proc, name: f.name || f.proc });
    recentApps.length = Math.min(recentApps.length, 8);
  }
  if (live.on && live.exe) {
    const here = live.exe === f.proc;
    if (here === live.paused) { live.paused = !here; live.shown = ""; if (!here) void helper.hide("subs"); }
    const p = profileOf(live.exe);
    if (here && p?.area) live.rect = areaToRect(p.area, f.rect);
  }
  const p = profileOf(f.proc);
  if (p?.autoLive && p.area && !live.on && was !== f.proc) void startLive().catch((e) => warn((e as Error).message));
};
// субтитры перетащили мышкой — запоминаем место
helper.onMoved = (cx, y) => {
  if (live.on && live.exe) return patchProfile(live.exe, { livePlace: "custom", liveX: cx, liveY: y });
  settings = cleanSettings({ ...settings, livePlace: "custom", liveX: cx, liveY: y });
  save(SETTINGS, settings);
};

// ── команда Astra «сказать перевод» (как в Deadlock Coach и Anim Studio) ──
const SAY_SPEC = { trigger: "st_say", name: "Перевод: сказать вслух",
  action: { text: "{text}", tts_pitch: 1, tts_speed: 0.95, type: "speak", use_settings_voice: false, voices: {} } as Record<string, unknown> };
// озвучка субтитров звука голосом Astra: тот голос, что выбран в её настройках, со своей скоростью
const DUB_SPEC = { trigger: "st_dub", name: "Перевод: озвучка",
  action: { text: "{text}", tts_pitch: 1, tts_speed: 1, type: "speak", use_settings_voice: true, voices: {} } as Record<string, unknown> };
const SPECS = [SAY_SPEC, DUB_SPEC];
const handlerOf = (c: { triggers?: { handler_id?: string }[] }) => (c.triggers || []).map((t) => t.handler_id || "");

function readCommands(): unknown[] | null {
  try {
    const list = JSON.parse(fs.readFileSync(COMMANDS, "utf8").replace(/^﻿/, ""));
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

function commandStatus(ctx?: PluginContext, spec = SAY_SPEC) {
  const list = (readCommands() || []) as { triggers?: { handler_id?: string }[]; actions?: { tts_speed?: number }[] }[];
  const mine = list.find((c) => handlerOf(c).includes(TRIGGER_PREFIX + spec.trigger));
  return {
    inFile: !!mine,
    listening: [...(ctx?.activeTriggers || [])].some((a) => a === spec.trigger || a === TRIGGER_PREFIX + spec.trigger),
    speed: mine ? Math.round(Number(mine.actions?.[0]?.tts_speed ?? 1) * 100) : null
  };
}

// Нет команды — создаётся; у озвучки ещё и скорость берётся со страницы плагина. Astra читает
// команды при запуске, поэтому после этого её нужно перезапустить
function createCommand(ctx: PluginContext) {
  const list = readCommands();
  if (!list) throw new Error(`не читается ${COMMANDS}`);
  const stamp = new Date().toISOString();
  let added = 0, updated = 0;
  const speed = settings.dubRate / 100;
  for (const c of list as { triggers?: { handler_id?: string }[]; actions?: Record<string, unknown>[]; workflow?: { nodes?: Record<string, { data?: { action?: Record<string, unknown>; config?: Record<string, unknown> } }> }; updated_at?: string }[]) {
    if (!handlerOf(c).includes(TRIGGER_PREFIX + DUB_SPEC.trigger) || Number(c.actions?.[0]?.tts_speed) === speed) continue;
    for (const a of c.actions || []) a.tts_speed = speed;
    for (const n of Object.values(c.workflow?.nodes || {})) { if (n.data?.action) n.data.action.tts_speed = speed; if (n.data?.config && "tts_speed" in n.data.config) n.data.config.tts_speed = speed; }
    c.updated_at = stamp;
    updated++;
  }
  for (const spec of SPECS) {
    if (commandStatus(ctx, spec).inFile) continue;
    if (spec === DUB_SPEC) spec.action.tts_speed = speed;
    pushCommand(list, spec, stamp);
    added++;
  }
  if (!added && !updated) return { added: 0, updated: 0 };
  if (!fs.existsSync(COMMANDS + ".before-screen-translator")) fs.copyFileSync(COMMANDS, COMMANDS + ".before-screen-translator");
  fs.writeFileSync(COMMANDS, JSON.stringify(list, null, 2));
  return { added, updated };
}

function pushCommand(list: unknown[], spec: typeof SAY_SPEC, stamp: string) {
  const handler = TRIGGER_PREFIX + spec.trigger;
  const t = Date.now() + Math.floor(Math.random() * 1000);
  const tn = `node_1_${t}`, an = `node_2_${t}`, edge = `xy-edge__${tn}-${an}`;
  list.push({
    actions: [spec.action], created_at: stamp, description: "Создано плагином «Перевод экрана и звука»", editor_mode: "graph",
    enabled: true, execution: {}, id: globalThis.crypto.randomUUID(), name: spec.name, priority: 4,
    slash_description: "", slash_enabled: false, tags: [],
    triggers: [{ config: {}, handler_id: handler, type: "dynamic" }], updated_at: stamp,
    workflow: {
      edge_order: [edge],
      edges: { [edge]: { id: edge, source_node: tn, source_port: "default", target_node: an, target_port: "default" } },
      nodes: {
        [tn]: { data: { config: {}, trigger_type: handler }, id: tn, label: "", node_type: "trigger", position_x: 0, position_y: 0 },
        [an]: { data: { action: spec.action, action_type: spec.action.type, config: spec.action, wait_for_completion: "false" },
          id: an, label: "", node_type: "action", position_x: 360, position_y: 0 }
      }
    }
  });
}

// голос Astra выключен её кнопкой — фразы она тогда пропускает молча
function voiceOff() {
  try { return JSON.parse(fs.readFileSync(path.join(ASTRA, "astra", "config", "settings.json"), "utf8"))?.voice?.tts_enabled === false; } catch { return false; }
}
// ── ИИ на странице: поиск на этом ПК, скачивание модели, проверка ──
let found: Found[] | null = null;
const pull = { model: "", part: 0, state: "idle" as "idle" | "running" | "done" | "error", message: "" };
const trial = { state: "idle" as "idle" | "running" | "done" | "error", text: "", ms: 0 };
async function tryEngine() {
  Object.assign(trial, { state: "running", text: "", ms: 0 });
  const t0 = Date.now();
  restAll();
  try {
    const t = await smart("You again? I told you, the bridge is out. Find another way.", askFor(settings, { context: [], game: "" }));
    Object.assign(trial, { state: t.note ? "error" : "done", text: t.note ? `${t.note}. Перевёл ${ENGINE_NAMES[t.engine]}: ${t.text}` : t.text, ms: Date.now() - t0 });
  } catch (e) {
    Object.assign(trial, { state: "error", text: (e as Error).message, ms: Date.now() - t0 });
  }
}
function exportFile(name: string, text: string) {
  fs.mkdirSync(DOCS, { recursive: true });
  const file = path.join(DOCS, name);
  fs.writeFileSync(file, text, "utf8");
  return file;
}
const lookOf = (s: Settings) => ({ bg: s.winBg, text: s.winText, card: s.winCard, subs: s.winSubs, font: s.winFont });
const stamp = () => new Date().toISOString().slice(0, 10);
const hidden = () => ({ ...settings, deeplKey: settings.deeplKey ? "••••" + settings.deeplKey.slice(-4) : "" });
const hotkeysOf = (s: Settings) => [s.hotkeyRegion, s.hotkeyLive, s.hotkeyWindow, s.hotkeyWord, s.hotkeyOver, s.hotkeyPicture, s.hotkeyChat, s.hotkeyAloud, s.hotkeyOriginal, s.hotkeyExplain, s.hotkeyRepeat, s.hotkeyHear].join();
const engineOf = (s: Settings) => [s.engine, s.aiProvider, s.aiModel, s.aiUrl, s.deeplKey, s.privacyMode, s.fallback].join();
function widgetState() {
  const s = eff(), p = profileOf(front.proc);
  return { live: live.on, hear: hear.on, paused: live.paused, last: Date.now() - last.at < 30 * 60_000 ? { src: last.src, text: last.text } : null, to: s.to, engine: preferLocal(s) ? "ИИ · " + (strictFor(s) ? "локально" : "с резервом") : s.engine === "ai" ? aiNow().name : ENGINE_NAMES[s.engine], note: engineNote,
    profile: p?.name || "", due: dueWords(words, Date.now()).length, words: words.length, hotkeys: { region: s.hotkeyRegion, live: s.hotkeyLive, hear: s.hotkeyHear } };
}

// ── плагин ──
let languagesCache: { tag: string; name: string }[] | null = null, voicesCache: { tag: string; name: string }[] | null = null, fontsCache: string[] | null = null;
const param = (p: unknown, k: string) => (p && typeof p === "object" ? (p as Record<string, unknown>)[k] : undefined);
// страница не ждёт выделения области: мост обрывает вызов через ~10 с
const background = (fn: () => Promise<unknown>) => { void fn().catch((e) => warn((e as Error).message)); return { started: true }; };

export { Helper };
export * as ai from "./ai";
export * as chain from "./chain";
export * as store from "./store";
export * as subs from "./subs";
export const internals = { hear, heard, echo, repeats, listener, dubber, watch, watchHeard, live, onFront: (f: Front) => helper.onFront(f), get settings() { return settings; }, get history() { return history; }, get words() { return words; }, setConfig: (c: Record<string, unknown>) => { config = c; }, helper, eff, flush, fileJob, explaining, liveTick };
export { similar, translate, worthTranslating, dictionary, protect, restore, RateLimited } from "./translate";
export const app = plugin({
  id: "screen-translator",
  tools: {
    screen_translate: tool({
      description: "Переводит текст с экрана пользователя: распознаёт весь экран или активное окно (локально, Windows OCR) и переводит на язык из настроек. Используй на «переведи, что на экране», «что тут написано», «переведи это окно». Translates on-screen text.",
      input: s.object({
        target: s.enum(["screen", "window"]).optional().describe("screen — весь главный экран (по умолчанию), window — только активное окно"),
        show: s.boolean().optional().describe("Показать перевод поверх экрана (по умолчанию да)")
      }),
      run: async ({ target, show }) => protectTool(() => translateWhole(target || "screen", show !== false), show !== false)
    }),
    screen_translate_region: tool({
      description: "Просит пользователя выделить мышкой область экрана и переводит текст в ней; перевод появляется рядом с областью. Используй на «переведи вот это», «переведи кусок экрана». Ждёт, пока пользователь выделит область. Lets the user select a screen region and translates it.",
      input: s.object({}),
      run: async () => protectTool(translateRegion)
    }),
    screen_subtitles: tool({
      description: "Включает или выключает живые субтитры: выбранная область экрана (диалоги в игре, субтитры видео) переводится каждую секунду, перевод висит под ней. Turns live on-screen translation on or off.",
      input: s.object({ on: s.boolean().describe("true — включить (пользователь выделит область), false — выключить") }),
      run: async ({ on }) => (on ? startLive() : stopLive())
    }),
    youtube_dubbed: tool({
      description: "Открывает видео YouTube по ссылке в отдельном окне с озвучкой перевода: когда фраза дослушана, видео встаёт на паузу, звучит перевод голосом, и видео идёт дальше. Используй на «включи это видео с переводом», «озвучь видео», «посмотрим с переводом». Opens a YouTube video with dubbed translation.",
      input: s.object({ url: s.string().describe("ссылка на видео YouTube"), stop: s.boolean().optional().describe("true — закрыть плеер с озвучкой") }),
      run: async ({ url, stop }) => (stop ? stopWatch() : openWatch(url))
    }),
    sound_subtitles: tool({
      description: "Включает или выключает субтитры звука: речь, которая звучит на компьютере (видео, стрим, игра, созвон) или в микрофон, распознаётся на этом ПК и переводится, перевод висит внизу экрана. Используй на «переводи, что говорят», «включи субтитры звука». Turns live speech translation on or off.",
      input: s.object({ on: s.boolean().describe("true — включить, false — выключить") }),
      run: async ({ on }) => (on ? startHear() : stopHear())
    }),
    screen_read_picture: tool({
      description: "Просит пользователя выделить картинку (манга, рукописный или рисованный текст) и читает её через ИИ со зрением, выбранный на странице плагина. Используй, когда обычное распознавание не справилось или текст нарисован. Reads stylised text with a vision AI.",
      input: s.object({}),
      run: async () => protectTool(translatePicture)
    }),
    translation_history: tool({
      description: "Ищет в истории переводов: что говорили персонажи, что переводилось раньше. Используй на «что он сказал», «напомни, о чём был диалог», «найди перевод». Searches past translations.",
      input: s.object({ query: s.string().optional().describe("слово или часть фразы; пусто — последние"), limit: s.number().optional().describe("сколько записей, до 40") }),
      run: async ({ query, limit }) => {
        if (!allowRemote()) return privateToolNote;
        const list = findEntries(history, query || "").slice(0, Math.max(1, Math.min(40, Number(limit) || 12)));
        return list.length ? list.map((e) => `[${new Date(e.at).toLocaleString("ru")}${e.app ? `, ${e.app}` : ""}] ${e.src} → ${e.text}`).join("\n") : "В истории ничего не нашлось.";
      }
    }),
    vocabulary_quiz: tool({
      description: "Слова, которые пользователь смотрел на экране и учит. Без ответа: даёт слово для вопроса (спроси перевод, не подсказывай). С id и knew: записывает, вспомнил ли он. Используй на «давай повторим слова», «проверь меня». Quizzes the user's saved words.",
      input: s.object({ id: s.string().optional().describe("id слова из прошлого вопроса"), knew: s.boolean().optional().describe("вспомнил ли перевод") }),
      run: async ({ id, knew }) => {
        if (!allowRemote()) return privateToolNote;
        const w = id ? words.find((x) => x.id === id) : undefined;
        if (w && typeof knew === "boolean") { answerWord(w, knew, Date.now()); saveSoon(WORDS, () => words); }
        const q = quiz(words, Date.now());
        return q ? JSON.stringify({ id: q.id, word: q.word, example: q.line, answer: q.text, left: q.left }) : words.length ? "На сейчас всё повторено." : "Слов пока нет: они добавляются, когда смотришь слово под курсором (Ctrl+Alt+D).";
      }
    })
  },
  triggers: {
    st_say: { label: "Перевод экрана и звука ({text})", fields: [] },
    st_dub: { label: "Перевод экрана и звука: озвучка ({text})", fields: [] }
  },
  onStart: async (ctx) => {
    ctxRef = ctx;
    config = (ctx.config as Record<string, unknown>) || {};
    if (process.env.ST_NO_HELPER === "1") return; // тесты в процессе: без PowerShell и глобальных клавиш
    void applyHotkeys();
    void helper.setConfig({ enhance: settings.enhance, look: lookOf(settings) });
    await helper.start().catch((e) => warn((e as Error).message));
  },
  onConfigChanged: (c: unknown) => { config = (c as Record<string, unknown>) || {}; restAll(); clearAiCache(); },
  onShutdown: () => {
    clearAiCache();
    stopLive();
    stopWatch();
    stopHear();
    dubber.close();
    flush();
    helper.stop();
  },
  ui: {
    contributions: [{
      id: "screen-translator", slot: "page.custom", label: "Перевод экрана и звука",
      iconSvg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h2M18 5h2v2M20 17v2h-2M6 19H4v-2"/><path d="M8 9h5M10.5 9v6M14 15l2-5 2 5M14.6 13.5h2.8"/></svg>',
      url: "index.html", width: 0, height: 0, transparent: true
    }, {
      // на главном экране Astra: включить субтитры, последняя фраза, слова на сегодня
      id: "screen-translator-widget", slot: "desktop.widget", label: "Перевод экрана и звука", url: "widget.html", transparent: true, pointerEvents: true,
      desktopWidget: {
        repeatable: false,
        formats: [
          { id: "card", label: "Карточка / Card", url: "widget.html", previewUrl: "widget.html?sample=1", appearance: "card", defaultW: 4, defaultH: 3, minW: 3, minH: 2, maxW: 8, maxH: 6, minPixelWidth: 240, minPixelHeight: 140 },
          { id: "icon", label: "Кнопка субтитров / Subtitles button", url: "widget.html", previewUrl: "widget.html?sample=1", appearance: "icon", defaultW: 2, defaultH: 2, minW: 2, minH: 2, maxW: 2, maxH: 2, fixedSize: true, minPixelWidth: 90, minPixelHeight: 90 }
        ],
        surfaces: [], configFields: []
      }
    }],
    onCall: {
      getState: async (_p: unknown, ctx: PluginContext) => {
        if (!languagesCache) languagesCache = await helper.languages().catch(() => null);
        if (!voicesCache) voicesCache = await helper.voices().catch(() => null);
        return {
          settings: hidden(), defaults: Object.fromEntries(Object.entries(DEFAULTS).filter(([k]) => k.startsWith("hotkey"))), warnings: Object.fromEntries(Object.entries(settings).filter(([k]) => k.startsWith("hotkey")).map(([k, v]) => [k, hotkeyWarning(String(v))]).filter(([, v]) => v)), front: { exe: NOT_GAMES.has(front.proc) ? "" : front.proc, name: front.name }, profile: profileOf(NOT_GAMES.has(front.proc) ? recentApps[0]?.exe || "" : front.proc)?.exe || "", recentApps, paused: live.paused,
          ai: { ...(({ id, name, model, local, why }) => ({ id, name, model, local, why }))(aiNow()), hasKey: !!String(config.ai_key || ""), found, pull, trial, providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, name: p.name, model: p.model, local: !!p.local })), models: PULL }, engineNote, privacy: { strict: strictFor(eff()), localFirst: preferLocal(eff()), mode: settings.privacyMode },
          counts: { history: history.length, words: words.length, due: dueWords(words, Date.now()).length }, voiceOff: !strictFor(eff()) && settings.aloud && voiceOff(), docs: DOCS,
          languages: languagesCache || [], failedHotkeys: helper.failedHotkeys, live: live.on,
          ocrPacks: OCR_PACKS, ocrInstall, voices: voicesCache || [], voicePacks: VOICE_PACKS, voiceInstall, fileJob, explaining,
          lastError, command: commandStatus(ctx),
          hear: { on: hear.on, note: hear.note, device: listener.device, ready: hearReady(settings.hearModel), progress: hearProgress, models: MODELS_INFO, folder: HEAR_ROOT },
          watch: { on: watch.on, phrases: watch.phrases, title: player.state.title, error: player.state.error, playing: player.state.playing },
          dub: { voices: voiceOptions(voicesCache || [], settings.to), silero: sileroReady(), install: sileroInstall, spoken: dubber.spoken, dropped: dubber.dropped, error: dubber.lastError, command: commandStatus(ctx, DUB_SPEC) }
        };
      },
      saveSettings: async (p: unknown) => {
        const patch = { ...(p && typeof p === "object" ? p : {}) } as Record<string, unknown>;
        if (typeof patch.deeplKey === "string" && patch.deeplKey.startsWith("••••")) delete patch.deeplKey;
        delete patch.profiles; // у профилей свои вызовы
        const before = hotkeysOf(settings), engineWas = engineOf(settings);
        settings = cleanSettings({ ...settings, ...patch });
        save(SETTINGS, settings);
        if (before !== hotkeysOf(settings)) await applyHotkeys();
        if (engineWas !== engineOf(settings)) { restAll(); clearAiCache(); speechRun++; saying = ""; dubber.stop(); engineNote = ""; Object.assign(trial, { state: "idle", text: "" }); }
        await helper.setConfig({ enhance: settings.enhance, look: lookOf(settings) });
        if (live.on && live.timer) { clearInterval(live.timer); live.timer = setInterval(() => void liveTick(), settings.liveMs); }
        await new Promise((r) => setTimeout(r, 300)); // помощник успеет ответить, какие клавиши заняты
        return { settings: hidden(), failedHotkeys: helper.failedHotkeys };
      },
      translateRegion: async () => background(translateRegion),
      translatePicture: async () => background(translatePicture),
      // ИИ
      findAi: async () => { found = await findLocal(); return found; },
      pullAi: async (p: unknown) => {
        const model = String(param(p, "model") || "");
        if (pull.state === "running" || !PULL.some((m) => m.name === model)) return { started: false };
        Object.assign(pull, { model, part: 0, state: "running", message: "" });
        void pullModel(model, (x) => { pull.part = x; }).then(async () => { pull.state = "done"; found = await findLocal(); }, (e) => Object.assign(pull, { state: "error", message: (e as Error).message }));
        return { started: true };
      },
      tryEngine: async () => { if (trial.state !== "running") void tryEngine(); return { started: true }; },
      // профили
      addProfile: async (p: unknown) => {
        const next = cleanProfiles([...settings.profiles, { exe: String(param(p, "exe") || ""), name: String(param(p, "name") || "") }]);
        if (next.length === settings.profiles.length) return false;
        settings = { ...settings, profiles: next };
        save(SETTINGS, settings);
        return true;
      },
      saveProfile: async (p: unknown) => {
        const exe = String(param(p, "exe") || ""), patch = { ...((param(p, "patch") || {}) as Record<string, unknown>) };
        if (!settings.profiles.some((x) => x.exe === exe)) return false;
        delete patch.exe;
        patchProfile(exe, patch as Partial<Profile>);
        return true;
      },
      delProfile: async (p: unknown) => {
        if (live.exe && live.exe === param(p, "exe")) stopLive();
        settings = { ...settings, profiles: settings.profiles.filter((x) => x.exe !== param(p, "exe")) };
        save(SETTINGS, settings);
        return true;
      },
      // история
      getHistory: async (p: unknown) => {
        const all = findEntries(history, String(param(p, "q") || ""), String(param(p, "app") || "")), n = Math.max(20, Math.min(400, Number(param(p, "n")) || 40));
        return { total: all.length, list: all.slice(0, n), apps: [...new Set(history.map((e) => e.app).filter(Boolean))].slice(0, 30) };
      },
      delHistory: async (p: unknown) => {
        const one = String(param(p, "id") || "");
        if (!one && param(p, "all") !== true) return false;
        history = one ? history.filter((e) => e.id !== one) : [];
        save(HISTORY, history);
        return true;
      },
      exportHistory: async (p: unknown) => exportFile(`история-${stamp()}.txt`, historyText(findEntries(history, String(param(p, "q") || ""), String(param(p, "app") || "")))),
      // слова
      getWords: async () => ({ list: words.slice(0, 300), total: words.length, quiz: quiz(words, Date.now()) }),
      answerWord: async (p: unknown) => {
        const w = words.find((x) => x.id === param(p, "id"));
        if (w) { answerWord(w, param(p, "knew") === true, Date.now()); saveSoon(WORDS, () => words); }
        return quiz(words, Date.now());
      },
      delWord: async (p: unknown) => {
        words = words.filter((x) => x.id !== param(p, "id"));
        save(WORDS, words);
        return true;
      },
      exportWords: async () => exportFile(`слова-${stamp()}.csv`, wordsCsv(words)),
      openDocs: async () => {
        fs.mkdirSync(DOCS, { recursive: true });
        spawn("explorer.exe", [DOCS], { detached: true, stdio: "ignore" }).unref();
        return true;
      },
      widgetState: async () => widgetState(),
      // субтитры звука
      hearNeeds: async (p: unknown) => hearNeeds((Object.hasOwn(MODELS_INFO, String(param(p, "model"))) ? param(p, "model") : settings.hearModel) as ModelSize),
      hearInstall: async () => { void hearInstall(settings.hearModel); return { started: true }; },
      sileroInstall: async () => { void installSilero(); return { started: true }; },
      dubPreview: async () => { tuneDub(); await dubber.preview(DUB_SAMPLE[settings.to.split("-")[0]] || DUB_SAMPLE.en); return true; },
      dubStop: async () => { dubber.stop(); return true; },
      openWatch: async (p: unknown) => openWatch(String(param(p, "url") || "")),
      stopWatch: async () => stopWatch(),
      toggleHear: async () => background(async () => (hear.on ? stopHear() : startHear())),
      openHearFolder: async () => { fs.mkdirSync(HEAR_ROOT, { recursive: true }); spawn("explorer.exe", [HEAR_ROOT], { detached: true, stdio: "ignore" }).unref(); return true; },
      toggleLive: async () => background(async () => (live.on ? stopLive() : startLive())),
      installOcr: async (p: unknown) => {
        if (ocrInstall.state === "running") return { started: false };
        const tag = String(param(p, "tag") || "");
        installCommand(tag); // проверка, что язык из списка
        return background(() => installPack(tag, "OCR"));
      },
      installVoice: async (p: unknown) => {
        if (voiceInstall.state === "running") return { started: false };
        const tag = String(param(p, "tag") || "");
        installCommand(tag, "TextToSpeech");
        return background(() => installPack(tag, "TextToSpeech"));
      },
      createCommand: async (_p: unknown, ctx: PluginContext) => createCommand(ctx),
      sayOriginal: async (p: unknown) => sayOriginal(String(param(p, "text") || ""), ""),
      explainEntry: async (p: unknown) => { void explainEntry(String(param(p, "id") || "")); return true; },
      getFonts: async () => (fontsCache ||= await helper.fonts()),
      // как будут выглядеть окна — настоящими окнами
      sampleLook: async () => {
        const r: Rect = [Math.round(front.rect[0] + front.rect[2] / 2 - 230), Math.round(front.rect[1] + 140), 460, 30];
        card = { src: "The bridge is out. Find another way.", text: "Моста больше нет. Ищи другую дорогу.", from: "en", rect: r, at: Date.now() };
        await helper.show(r, card.text, { style: "card", where: "below", size: settings.fontSize, ms: 8000, original: card.src, badge: "EN → RU", acts: true });
        if (!live.on) await helper.show(r, "Так выглядят субтитры", { style: "subs", where: "bottom", size: settings.fontSize, ms: 8000, original: "А это прошлая фраза" });
        return true;
      },
      // файл субтитров: через окно Windows — перевод ляжет рядом с ним, брошенный на страницу — в Документы
      pickSubs: async () => background(async () => {
        const file = await helper.openFile("Файл субтитров", "Субтитры (*.srt;*.vtt;*.ass;*.ssa)|*.srt;*.vtt;*.ass;*.ssa");
        if (file) await translateSubs(path.basename(file), fs.readFileSync(file), path.dirname(file));
      }),
      dropSubs: async (p: unknown) => {
        const name = path.basename(String(param(p, "name") || "субтитры.srt")).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").slice(0, 120);
        if (!/\.(srt|vtt|ass|ssa)$/i.test(name)) throw new Error("Подходят файлы .srt, .vtt, .ass и .ssa");
        void translateSubs(name, Buffer.from(String(param(p, "data") || ""), "base64"), DOCS).catch((e) => warn((e as Error).message));
        return true;
      },
      stopSubs: async () => { if (fileJob.state === "running") Object.assign(fileJob, { state: "stopped", message: "Остановлено, файл не создан." }); return true; },
      sayText: async (p: unknown) => sayOrWhy(String(param(p, "text") || "").slice(0, 4000)),
      // нажми клавиши — они и станут сочетанием
      recordKey: async () => {
        try {
          const keys = await helper.record(7000);
          if (!keys.length || (keys.length === 1 && keys[0] === 27)) return { combo: "", why: "" };
          const combo = hotkeyName(keys);
          return parseHotkey(combo) ? { combo, why: "" } : { combo: "", why: keys.length > MAX_KEYS ? `Не больше ${MAX_KEYS} клавиш сразу.` : "Одних Ctrl, Alt, Shift или Win мало: добавь ещё клавишу." };
        } finally {
          await applyHotkeys();
        }
      },
      testTranslate: async (p: unknown) => smart(String(param(p, "text") || "Press E to open the door."), askFor(settings, { context: [], game: "" }))
    }
  },
  healthCheck: () => ({ healthy: true, status: lastError ? `ok (последняя ошибка: ${lastError})` : "ok" })
});

if (require.main === module) app.run();
