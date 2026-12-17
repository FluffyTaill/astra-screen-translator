// Новое в 0.3: ИИ и запасные переводчики, профили игр, история, слова, перевод поверх текста и для чата, виджет.
// Помощник подменён: экран не читается, клавиши не нажимаются; сеть подменена.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";

process.env.ST_NO_HELPER = "1";
process.env.APPDATA = fs.mkdtempSync(path.join(os.tmpdir(), "st-new-"));
process.env.ST_DOCS = path.join(process.env.APPDATA, "docs");
const P = createRequire(import.meta.url)("./.build/plugin.cjs");
const { internals: I, app, ai, chain, store, cleanSettings, cleanProfiles, merged, areaToRect, rectToArea, DEFAULTS, Helper } = P;
const H = I.helper, log = [], call = app.definition.ui.onCall;
const real = { grab: { text: "", window: 5, why: "" }, paste: true, ocr: { rect: [0, 0, 800, 600], text: "", lang: "en", paras: [] }, pick: {}, word: {} };
Object.assign(H, { languages: async () => [], setHotkeys: async (l) => log.push(["hotkeys", l.map((x) => x.id).join()]), setConfig: async () => {}, hide: async (w) => log.push(["hide", w]), fire: async (c) => log.push(["fire", c]),
  show: async (r, text, o) => log.push(["show", text, o.badge || ""]), patch: async (r, items) => log.push(["patch", items]), grab: async () => real.grab, paste: async (t) => { log.push(["paste", t]); return real.paste; },
  ocr: async () => real.ocr, pick: async (...a) => { log.push(["pick", a[3]]); return real.pick; }, word: async () => real.word, note: async (t) => log.push(["note", t]), record: async () => real.keys });
let net = {};
const asked = [];
globalThis.fetch = async (url, init) => {
  const u = String(url), body = init?.body ? String(init.body) : "";
  const who = u.includes("11434") ? "ollama" : u.includes("deepl") ? "deepl" : u.includes("googleapis") ? "google" : u.includes("mymemory") ? "mymemory" : "other";
  asked.push({ who, u, body });
  const f = net[who];
  if (!f) throw new TypeError("fetch failed");
  return f(u, body);
};
const google = (u, b) => { const q = decodeURIComponent(b.slice(2)); return Response.json([[[q.split("\n").map((x) => "Г:" + x).join("\n"), q]], null, "en"]); };
const ollama = (text) => () => Response.json({ message: { content: text } });
const reset = async (patch = {}) => { log.length = asked.length = 0; net = { google }; chain.restAll(); await call.saveSettings({ ...DEFAULTS, ...patch }); log.length = 0; };
const base = (o = {}) => ({ to: "ru", engine: "ai", deeplKey: "", glossary: [], context: [], game: "", fallback: true, ai: ai.aiConfig({ aiProvider: "ollama", aiModel: "", aiUrl: "" }, ""), ...o });
const front = (proc, title = "", rect = [0, 0, 1000, 800]) => I.onFront({ proc, name: proc.toUpperCase(), title, rect });

test("ИИ: что настроено и чего не хватает", () => {
  const c = (aiProvider, aiModel = "", aiUrl = "", key = "") => ai.aiConfig({ aiProvider, aiModel, aiUrl }, key);
  assert.equal(c("").why, "off");
  assert.equal(c("ollama").why, "");
  assert.equal(c("lmstudio").why, "model");
  assert.equal(c("gemini").why, "key");
  assert.equal(c("gemini", "", "", "k").why, "");
  assert.equal(c("custom").why, "base");
  assert.equal(c("custom", "m", "http://localhost:9/v1/chat/completions").base, "http://localhost:9/v1");
  assert.equal(c("ollama", "", "http://localhost:11434/v1").base, "http://localhost:11434");
  // ключ локальной программе не уходит
  assert.equal(c("ollama", "", "", "secret").key, "");
});

test("ИИ: запрос знает словарь, игру и прошлые реплики; ответ чистится", () => {
  const p = ai.translatePrompt("Geralt, wait!", { to: "ru", glossary: [{ from: "Geralt", to: "Геральт" }, { from: "Roach", to: "Плотва" }], context: [{ src: "Hi", text: "Привет" }], game: "Witcher" });
  assert.ok(p.system.includes("Geralt = Геральт") && !p.system.includes("Плотва") && p.system.includes("Hi → Привет") && p.system.includes("Witcher"));
  assert.equal(p.user, "Geralt, wait!");
  assert.equal(ai.cleanAnswer("«Стой!»", "Wait!"), "Стой!");
  assert.equal(ai.cleanAnswer("Перевод: Стой!", "Wait!"), "Стой!");
  assert.equal(ai.cleanAnswer("«Да» и «нет»", "yes and no"), "«Да» и «нет»");
  assert.deepEqual(ai.parseReading('```json\n{"text":"a\\nb","translation":["а","б"]}\n```'), { text: "a\nb", translation: "а\nб" });
  assert.deepEqual(ai.parseReading("просто текст"), { text: "", translation: "просто текст" });
});

test("запасные переводчики: по порядку, не ответивший отдыхает, видно кто перевёл", async () => {
  await reset();
  net = { ollama: ollama("<think>…</think>Моста нет."), google };
  assert.deepEqual(await chain.smart("No bridge one", base()), { text: "Моста нет.", from: "", engine: "ai", note: "" });
  net = { google };
  let t = await chain.smart("No bridge two", base());
  assert.ok(t.engine === "google" && t.text === "Г:No bridge two" && /Ollama не запущен/.test(t.note));
  asked.length = 0;
  t = await chain.smart("No bridge three", base());
  assert.deepEqual([asked.map((a) => a.who), t.engine], [["google"], "google"]);
  // без запасных — честная ошибка
  chain.restAll();
  await assert.rejects(chain.smart("No bridge four", base({ fallback: false })), /не запущен/);
  // DeepL с ключом идёт раньше Google; никто не ответил — ошибка выбранного
  assert.deepEqual(chain.order(base({ deeplKey: "k" })), ["ai", "deepl", "google", "mymemory"]);
  assert.deepEqual(chain.order(base({ engine: "google" })), ["google", "mymemory"]);
  net = {};
  chain.restAll();
  await assert.rejects(chain.smart("No bridge five", base()), /Ollama/);
  // MyMemory тоже знает словарь
  net = { mymemory: (u) => Response.json({ responseStatus: 200, responseData: { translatedText: "М:" + new URL(u).searchParams.get("q") } }) };
  chain.restAll();
  assert.equal((await chain.smart("Use Stamina", base({ engine: "google", glossary: [{ from: "Stamina", to: "Силы" }] }))).text, "М:Use Силы");
});

test("абзацы переводятся вместе, а если строк вернулось не столько же — по одному", async () => {
  await reset();
  const o = base({ engine: "google" });
  assert.deepEqual((await chain.smartMany(["One line", "Two line"], o)).texts, ["Г:One line", "Г:Two line"]);
  net = { google: (u, b) => { const q = decodeURIComponent(b.slice(2)); return Response.json([[["Г:" + q.replace(/\n/g, " "), q]], null, "en"]); } };
  assert.deepEqual((await chain.smartMany(["Red", "Blue", "Green"], o)).texts, ["Г:Red", "Г:Blue", "Г:Green"]);
});

test("перевод поверх текста: каждый абзац на своём месте; уже переведённое не закрывается", async () => {
  await reset({ place: "over" });
  front("game");
  const para = (text, y) => ({ text, box: [10, y, 100, 20], line: 16, bg: -1 });
  real.pick = { rect: [5, 5, 300, 200], text: "Open door\nGo away", lang: "en", paras: [para("Open door", 10), para("12:45", 40), para("Go away", 70)] };
  await app.definition.tools.screen_translate_region.run({}, {});
  assert.deepEqual(log.find((x) => x[0] === "pick")[1], { boxes: true, image: false });
  const p = log.find((x) => x[0] === "patch")[1];
  assert.deepEqual(p.map((x) => [x.text, x.box[1]]), [["Г:Open door", 10], ["Г:Go away", 70]]);
  assert.equal(I.history[0].text, "Г:Open door\nГ:Go away");
});

test("чтение картинкой: без ИИ — подсказка; с ИИ — перевод; само — только если разрешено", async () => {
  await reset();
  real.pick = { rect: [0, 0, 50, 50], image: "aGk=", text: "", paras: [] };
  assert.match(await app.definition.tools.screen_read_picture.run({}, {}), /ИИ не выбран/);
  await reset({ aiProvider: "ollama", visionAuto: true });
  net = { ollama: ollama('{"text":"こんにちは","translation":"Привет"}') };
  assert.match(await app.definition.tools.screen_read_picture.run({}, {}), /Перевод: Привет/);
  assert.ok(asked[0].body.includes('"images":["aGk="]'));
  // Windows ничего не прочитала, а показывать картинку ИИ разрешено
  assert.match(await app.definition.tools.screen_translate_region.run({}, {}), /Привет/);
  assert.equal(log.filter((x) => x[0] === "pick").at(-1)[1].image, true);
  await reset({ aiProvider: "ollama" });
  real.pick = { ...real.pick, image: null };
  await app.definition.tools.screen_translate_region.run({}, {});
  assert.equal(log.find((x) => x[0] === "pick")[1].image, false);
});

test("перевод для чата: вставляется в то же поле; терминалы, пустое и слишком длинное не трогаются", async () => {
  await reset({ chatTo: "en" });
  front("game");
  real.grab = { text: "Иду к тебе", window: 5, why: "" };
  await P.translateChat();
  assert.deepEqual(log.filter((x) => x[0] === "paste"), [["paste", "Г:Иду к тебе"]]);
  assert.equal(I.history[0].kind, "chat");
  for (const [proc, text] of [["windowsterminal", "Иду"], ["game", "  "], ["game", "я".repeat(2000)]]) {
    log.length = 0;
    front(proc);
    real.grab = { text, window: 5, why: "" };
    await P.translateChat();
    assert.equal(log.filter((x) => x[0] === "paste").length, 0);
    assert.equal(log.filter((x) => x[0] === "show").length, 1);
  }
  // окно сменилось: перевод в буфере и об этом сказано
  front("game");
  log.length = 0;
  real.grab = { text: "Жди меня", window: 5, why: "" };
  real.paste = false;
  await P.translateChat();
  real.paste = true;
  assert.ok(log.some((x) => x[0] === "fire" && x[1].op === "clip") && log.some((x) => x[0] === "show" && /в буфере/.test(x[1])));
});

test("профили: мусор отбрасывается, своё поверх общего, область едет за окном", () => {
  const ps = cleanProfiles([{ exe: "Witcher3.EXE", to: "de", engine: "bing", area: [0.1, 0.8, 0.5, 0.1], glossary: [{ from: "hp", to: "жизни" }] }, { exe: "witcher3" }, {}, null, { exe: "x", area: [1, 2, 3] }]);
  assert.deepEqual(ps.map((p) => [p.exe, p.to, p.engine, !!p.area]), [["witcher3", "de", "", true], ["x", "", "", false]]);
  const m = merged({ ...DEFAULTS, glossary: [{ from: "HP", to: "ОЗ" }, { from: "MP", to: "мана" }] }, ps[0]);
  assert.equal(m.to, "de");
  assert.deepEqual(m.glossary.map((g) => g.to), ["жизни", "мана"]);
  const w = [100, 50, 1000, 500], r = [300, 450, 400, 60];
  assert.deepEqual(areaToRect(rectToArea(r, w), w), r);
  assert.deepEqual(areaToRect(rectToArea(r, w), [0, 0, 2000, 1000]), [400, 800, 800, 120]);
  assert.equal(cleanSettings({ speak: true }).aloud, true);
  assert.equal(cleanSettings({ speak: true, aloud: false }).aloud, false);
});

test("профиль в деле: область запоминается, субтитры сами включаются и молчат вне игры", async () => {
  await reset();
  front("elden", "", [0, 0, 1000, 500]);
  assert.equal(await call.addProfile({ exe: "elden", name: "Elden Ring" }), true);
  assert.equal(await call.addProfile({ exe: "elden" }), false);
  real.pick = { rect: [200, 400, 600, 50] };
  await P.startLive();
  assert.deepEqual(I.settings.profiles[0].area, [0.2, 0.8, 0.6, 0.1]);
  front("chrome");
  assert.equal(I.live.paused, true);
  front("elden", "", [100, 100, 2000, 1000]);
  assert.deepEqual([I.live.paused, I.live.rect], [false, [500, 900, 1200, 100]]);
  // перетащил — место осталось за этой игрой, общие настройки не тронуты
  H.onMoved(640, 900);
  assert.deepEqual([I.settings.profiles[0].livePlace, I.settings.profiles[0].liveX, I.settings.livePlace], ["custom", 640, "over"]);
  P.stopLive();
  await call.saveProfile({ exe: "elden", patch: { autoLive: true, exe: "hack" } });
  assert.equal(I.settings.profiles[0].exe, "elden");
  front("chrome");
  log.length = 0;
  front("elden");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(I.live.on, true);
  assert.equal(log.filter((x) => x[0] === "pick").length, 0);
  // сам выключил — при том же окне не включается снова
  P.stopLive();
  front("elden", "другой заголовок");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(I.live.on, false);
  // сохранение общих настроек профили не стирает
  await call.saveSettings({ fontSize: 20, profiles: [] });
  assert.equal(I.settings.profiles.length, 1);
  await call.delProfile({ exe: "elden" });
  assert.equal(I.settings.profiles.length, 0);
});

test("история: без повторов подряд, приватное не запоминается, поиск и файл", async () => {
  await reset();
  await call.delHistory({ all: true });
  const e = (src, app = "A", at = 1e12) => ({ at, app, kind: "region", src, text: "т:" + src, engine: "Google" });
  let l = store.addEntry([], e("one"));
  assert.equal(store.addEntry(l, e("one")).length, 1);
  l = store.addEntry(l, e("two", "B", 1e12 + 1000));
  assert.deepEqual(store.findEntries(l, "т:ONE").map((x) => x.src), ["one"]);
  assert.deepEqual(store.findEntries(l, "", "B").map((x) => x.src), ["two"]);
  assert.ok(store.historyText(l).indexOf("one") < store.historyText(l).indexOf("two"));
  real.pick = { rect: [0, 0, 9, 9], text: "secret words", lang: "en", paras: [] };
  for (const [proc, title, n] of [["telegram", "", 0], ["chrome", "Сбербанк Онлайн", 0], ["chrome", "Wiki", 1]]) {
    front(proc, title);
    await app.definition.tools.screen_translate_region.run({}, {});
    assert.equal(I.history.length, n, proc + title);
  }
  assert.match(await app.definition.tools.translation_history.run({ query: "secret" }, {}), /secret words → Г:secret words/);
  assert.ok(fs.readFileSync(await call.exportHistory({}), "utf8").includes("secret words"));
  assert.equal(await call.delHistory({}), false);
  await reset({ history: false });
  await app.definition.tools.screen_translate_region.run({}, {});
  assert.equal((await call.getHistory({})).total, 1);
  await call.delHistory({ all: true });
  assert.equal(I.history.length, 0);
});

test("слова: копятся, повторяются всё реже, забытое возвращается", async () => {
  const now = 1e12, day = 86400000;
  let { list } = store.addWord([], { word: "bridge", text: "мост" }, now);
  const w = list[0];
  for (const d of [1, 3, 7]) { store.answerWord(w, true, now); assert.equal(w.due, now + d * day); }
  assert.equal(store.dueWords(list, now).length, 0);
  assert.equal(store.addWord(list, { word: "Bridge", text: "мост" }, now).fresh, false);
  assert.deepEqual([w.box, store.dueWords(list, now).length], [2, 1]);
  store.answerWord(w, false, now);
  assert.equal(w.box, 0);
  assert.equal(store.addWord(list, { word: "123", text: "x" }, now).fresh, false);
  assert.equal(store.quiz(list, now + day).options.length, 0);
  for (const [a, b] of [["sword", "меч"], ["guard", "страж"], ["road", "дорога"]]) list = store.addWord(list, { word: a, text: b }, now + 1).list;
  const q = store.quiz(list, now + day);
  assert.ok(q.options.length === 4 && q.options.includes(q.text));
  assert.ok(store.wordsCsv([{ ...w, line: 'a "b"' }]).includes('"a ""b"""'));
  // слово под курсором само попадает в список, и Astra может его спросить
  await reset();
  front("game");
  net = { google: () => Response.json([[["рассвет", "dawn"]], null, "en"]) };
  real.word = { found: true, word: "dawn", line: "Wait until dawn", lang: "en", rect: [1, 1, 2, 2] };
  await P.lookupWord();
  assert.equal(I.words[0].line, "Wait until dawn");
  const ask = JSON.parse(await app.definition.tools.vocabulary_quiz.run({}, {}));
  assert.deepEqual([ask.word, ask.answer], ["dawn", "рассвет"]);
  assert.equal(await app.definition.tools.vocabulary_quiz.run({ id: ask.id, knew: true }, {}), "На сейчас всё повторено.");
});

test("страница и виджет получают всё, что показывают; ключи не видны; скачивается только модель из списка", async () => {
  await reset({ engine: "deepl", deeplKey: "supersecret:fx" });
  I.setConfig({ ai_key: "topsecret" });
  const t = JSON.stringify(await call.getState({}, { activeTriggers: [] }));
  assert.ok(!/supersecret|topsecret|undefined|NaN/.test(t) && JSON.parse(t).ai.hasKey === true);
  assert.deepEqual(await call.pullAi({ model: "evil/model" }), { started: false });
  const w = await call.widgetState();
  assert.ok(w.engine === "DeepL" && w.to === "ru" && !w.live);
  const d = app.definition.ui.contributions.find((c) => c.slot === "desktop.widget").desktopWidget;
  for (const f of d.formats) assert.ok(f.minW <= f.defaultW && f.defaultW <= f.maxW && f.minH <= f.defaultH && f.defaultH <= f.maxH && fs.existsSync(new URL(`../ui/${f.url}`, import.meta.url)));
  I.setConfig({});
});

test("клавиши записываются нажатием; после записи сочетания включаются снова", async () => {
  await reset();
  const rec = async (keys) => { real.keys = keys; log.length = 0; const r = await call.recordKey(); assert.equal(log.at(-1)[0], "hotkeys"); return r; };
  assert.deepEqual(await rec([65, 83, 68]), { combo: "A+S+D", why: "" });
  assert.deepEqual(await rec([17, 5]), { combo: "Ctrl+Mouse4", why: "" });
  assert.deepEqual(await rec([]), { combo: "", why: "" });
  assert.deepEqual(await rec([27]), { combo: "", why: "" });
  assert.match((await rec([17, 18])).why, /добавь ещё клавишу/);
  assert.match((await rec([65, 66, 67, 68, 69])).why, /Не больше 4/);
  await call.saveSettings({ hotkeyRegion: "A+S+D", hotkeyPicture: "Ctrl+V" });
  const st = await call.getState({}, { activeTriggers: [] });
  assert.deepEqual([st.settings.hotkeyRegion, st.defaults.hotkeyRegion, Object.keys(st.warnings)], ["A+S+D", "Ctrl+Alt+T", ["hotkeyPicture"]]);
});

test("«Озвучить»: говорит, почему молчит; второе нажатие останавливает", async () => {
  await reset();
  const CFG = path.join(process.env.APPDATA, "astra", "astra", "config"), fired = [];
  fs.mkdirSync(CFG, { recursive: true });
  const voice = (on) => fs.writeFileSync(path.join(CFG, "settings.json"), JSON.stringify({ voice: { tts_enabled: on } }));
  const commands = (list) => fs.writeFileSync(path.join(CFG, "commands.json"), JSON.stringify(list));
  voice(false);
  commands([]);
  const ctx = { config: {}, activeTriggers: [], fireTrigger: async (t, p) => fired.push([t, p.text]), warn: async () => {} };
  await app.definition.onStart(ctx);
  assert.match(await call.sayText({ text: "Привет" }), /Голос Astra выключен/);
  voice(true);
  assert.match(await call.sayText({ text: "Привет" }), /Нет команды/);
  commands([{ triggers: [{ handler_id: "plugin__screen_translator__st_say" }] }]);
  assert.match(await call.sayText({ text: "Привет" }), /Перезапусти Astra/);
  assert.equal(fired.length, 0);
  ctx.activeTriggers = ["st_say"];
  assert.equal(await call.sayText({ text: "Привет" }), "");
  assert.deepEqual(fired, [["st_say", "Привет"]]);
  assert.equal(await call.sayText({ text: "Привет" }), "stopped");
  // кнопка на самом переводе ведёт туда же
  H.onSpeak("Мост");
  assert.deepEqual(fired.at(-1), ["st_say", "Мост"]);
  assert.equal(await call.sayText({ text: "  " }), "");
});

test("помощник Windows: абзацы с местом и фоном, перевод рисуется поверх", { skip: process.platform !== "win32", timeout: 60000 }, async () => {
  const h = new Helper(fs.mkdtempSync(path.join(os.tmpdir(), "st-h-")));
  try {
    const r = await h.request({ op: "selftest", text: "Press E to open the door.\nThe guard is sleeping", lang: "auto", boxes: true, patch: "Нажми E" });
    assert.equal(r.paras.length, 1);
    const [p] = r.paras;
    assert.ok(/open the door/.test(p.text) && /sleeping/.test(p.text) && p.box[2] > 300 && p.line > 20);
    assert.deepEqual([(p.bg >> 16) & 255, (p.bg >> 8) & 255, p.bg & 255], [24, 24, 32]);
    assert.ok(r.drawn.length > 2000);
    // запись клавиш: никто ничего не нажал — пусто, и помощник дальше отвечает
    assert.deepEqual(await h.record(300), []);
    assert.ok((await h.languages()).length >= 1);
  } finally {
    h.stop();
  }
});
