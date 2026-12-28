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
process.env.ST_PAUSE = "0";
process.env.ST_DOCS = path.join(process.env.APPDATA, "docs");
const P = createRequire(import.meta.url)("./.build/plugin.cjs");
const { internals: I, app, ai, chain, store, cleanSettings, cleanProfiles, merged, areaToRect, rectToArea, DEFAULTS, Helper } = P;
const H = I.helper, log = [], call = app.definition.ui.onCall;
const real = { grab: { text: "", window: 5, why: "" }, paste: true, ocr: { rect: [0, 0, 800, 600], text: "", lang: "en", paras: [] }, pick: {}, word: {}, voices: ["en"], file: "" };
Object.assign(H, { languages: async () => [], setHotkeys: async (l) => log.push(["hotkeys", l.map((x) => x.id).join()]), setConfig: async () => {}, hide: async (w) => log.push(["hide", w]), fire: async (c) => log.push(["fire", c]),
  show: async (r, text, o) => log.push(["show", text, o.badge || ""]), patch: async (r, items) => log.push(["patch", items]), grab: async () => real.grab, paste: async (t) => { log.push(["paste", t]); return real.paste; },
  ocr: async () => real.ocr, pick: async (...a) => { log.push(["pick", a[3]]); return real.pick; }, word: async () => real.word, note: async (t) => log.push(["note", t]), record: async () => real.keys,
  voices: async () => [], fonts: async () => ["Arial"], openFile: async () => real.file, utter: async (t, l) => { log.push(["utter", t, l]); return { voice: t && real.voices.includes(l) ? "V" : "", bytes: 1 }; } });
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

test("повтор области: то же место без выделения, едет за окном; картинка снова читается картинкой", async () => {
  await reset();
  front("game", "", [0, 0, 1000, 500]);
  real.pick = { rect: [100, 100, 200, 50], text: "Open it", lang: "en", paras: [] };
  await app.definition.tools.screen_translate_region.run({}, {});
  const asks = [];
  H.ocr = async (o) => { asks.push(o); return { rect: o.rect, text: "Close it", lang: "en", paras: [], image: "aGk=" }; };
  front("game", "", [500, 100, 2000, 1000]);
  assert.match(await P.repeatRegion(), /Г:Close it/);
  assert.deepEqual(asks[0].rect, [700, 300, 400, 100]);
  // другая программа — место остаётся на экране там же
  front("other", "", [0, 0, 300, 300]);
  await P.repeatRegion();
  assert.deepEqual(asks[1].rect, [100, 100, 200, 50]);
  await reset({ aiProvider: "ollama" });
  net = { ollama: ollama('{"text":"a","translation":"Картинка"}') };
  real.pick = { rect: [0, 0, 50, 50], image: "aGk=" };
  await P.translatePicture();
  assert.match(await P.repeatRegion(), /Картинка/);
  H.ocr = async () => real.ocr;
});

test("оригинал вслух: язык по переводчику и по буквам; нет голоса — сказано, что делать; второй раз — тише", async () => {
  assert.deepEqual([["Hello", ""], ["Hallo", "de"], ["こんにちは", "en"], ["안녕", ""], ["你好", ""], ["Привет", "en"], ["Їжак", ""], ["Здравей", "bg"], ["Hi", "ru"]].map((a) => P.langOf(...a)), ["en", "de", "ja", "ko", "zh", "ru", "uk", "bg", "en"]);
  await reset();
  assert.equal(await P.sayOriginal("Hello there", "en"), "");
  assert.equal(await P.sayOriginal("Hello there", "en"), "stopped");
  assert.deepEqual(log.filter((x) => x[0] === "utter"), [["utter", "Hello there", "en"], ["utter", "", ""]]);
  assert.match(await P.sayOriginal("こんにちは", ""), /нет голоса для языка «Японский»/);
  assert.match(P.installCommand("en-US", "TextToSpeech"), /Language\.TextToSpeech~~~en-US~0\.0\.1\.0/);
  assert.throws(() => P.installCommand("xx'; calc", "TextToSpeech"), /нет такого языка/);
});

test("кнопки окна работают с тем, что в нём: объяснение знает оригинал и перевод", async () => {
  await reset();
  front("game");
  real.pick = { rect: [10, 10, 99, 20], text: "Break a leg", lang: "en", paras: [] };
  await app.definition.tools.screen_translate_region.run({}, {});
  const tick = () => new Promise((r) => setTimeout(r, 20));
  H.onAct("original");
  await tick();
  assert.deepEqual(log.find((x) => x[0] === "utter"), ["utter", "Break a leg", "en"]);
  H.onAct("explain");
  await tick();
  assert.match(log.find((x) => x[0] === "note")[1], /Объясняет ИИ/);
  await reset({ aiProvider: "ollama" });
  net = { ollama: ollama("Это пожелание удачи."), google };
  H.onAct("explain");
  await tick();
  assert.ok(asked[0].body.includes("Break a leg") && asked[0].body.includes("Г:Break a leg"));
  assert.deepEqual(log.filter((x) => x[0] === "show").at(-1).slice(1), ["Это пожелание удачи.", "Ollama · объяснение"]);
  // оригинал и после объяснения — та же фраза
  H.onAct("original"); // ещё звучала — остановилась
  await tick();
  H.onAct("original");
  await tick();
  assert.deepEqual(log.filter((x) => x[0] === "utter").slice(-2).map((x) => x[1]), ["", "Break a leg"]);
  // запись из истории объясняется на странице
  await call.explainEntry({ id: I.history[0].id });
  await tick();
  assert.deepEqual([I.explaining.state, I.explaining.text], ["done", "Это пожелание удачи."]);
});

const SRT = "1\r\n00:00:01,000 --> 00:00:02,000\r\n<i>Hello there,\r\nold friend</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\n{\\an8}Wait!\r\n\r\n3\r\n00:00:05,000 --> 00:00:06,000\r\n♪ ♪\r\n";
test("файлы субтитров: время и оформление на месте, меняются только реплики", () => {
  const { parseSubs, writeSubs, wrap, batches, outName, decode } = P.subs;
  const f = parseSubs(SRT);
  assert.deepEqual(f.cues.map((c) => c.text), ["Hello there, old friend", "Wait!", "♪ ♪"]);
  assert.equal(writeSubs(f, ["Привет, старый друг", "Стой!", "♪ ♪"]), "\ufeff" + SRT.replace("Hello there,\r\nold friend", "Привет, старый друг").replace("Wait!", "Стой!"));
  const v = parseSubs("WEBVTT\n\nintro\n00:01.000 --> 00:02.000 align:start\nHi <b>you</b>\n");
  assert.equal(v.format, "vtt");
  assert.equal(writeSubs(v, ["Эй, ты"]), "\ufeffWEBVTT\n\nintro\n00:01.000 --> 00:02.000 align:start\nЭй, ты\n");
  assert.ok(writeSubs(parseSubs(SRT.replace("old friend</i>", "</i>old friend")), ["Раз", "Два", "♪"]).includes("\r\nРаз\r\n"));
  const a = parseSubs("[Events]\nFormat: Layer, Start, End, Style, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Main,{\\pos(1,2)}One, two\\Nthree\nDialogue: 0,0:00:01.00,0:00:02.00,Main,{\\p1}m 0 0 l 1 1\n", "x.ass");
  assert.deepEqual(a.cues.map((c) => c.text), ["One, two three"]);
  assert.ok(writeSubs(a, ["Раз, два"]).includes("Main,{\\pos(1,2)}Раз, два\n"));
  assert.equal(parseSubs("просто текст\n\nещё"), null);
  assert.deepEqual(wrap("коротко"), ["коротко"]);
  const long = "Это довольно длинная реплика, которая в одну строку на экране не поместится";
  assert.ok(wrap(long).length === 2 && wrap(long).join(" ") === long && Math.abs(wrap(long)[0].length - wrap(long)[1].length) < 16);
  assert.deepEqual(batches(["a", "b", "c"], 2), [[0, 1], [2]]);
  assert.deepEqual(batches(["a".repeat(3000), "b"]), [[0], [1]]);
  assert.deepEqual(["Film.srt", "Film.en.srt", "a.b.c.ASS"].map((x) => outName(x, "ru")), ["Film.ru.srt", "Film.ru.srt", "a.b.c.ru.ASS"]);
  assert.equal(decode(Buffer.from("\ufeffпривет", "utf16le")), "привет");
  assert.equal(decode(Buffer.from([0x63, 0x61, 0x66, 0xe9])), "café");
});

test("файл переводится целиком, рядом и не поверх старого; чужое расширение и пустышка отвергаются", async () => {
  await reset();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "st-subs-")), src = path.join(dir, "Film.srt");
  fs.writeFileSync(src, SRT);
  await P.translateSubs("Film.srt", fs.readFileSync(src), dir);
  assert.deepEqual([I.fileJob.state, I.fileJob.done, path.basename(I.fileJob.out)], ["done", 3, "Film.ru.srt"]);
  const out = fs.readFileSync(I.fileJob.out, "utf8");
  assert.ok(out.includes("<i>Г:Hello there, old friend</i>") && out.includes("{\\an8}Г:Wait!") && out.includes("♪ ♪") && !asked.some((a) => a.body.includes(encodeURIComponent("♪"))));
  await P.translateSubs("Film.srt", fs.readFileSync(src), dir);
  assert.equal(path.basename(I.fileJob.out), "Film.ru (2).srt");
  assert.equal(fs.readFileSync(src, "utf8"), SRT, "исходный файл не тронут");
  await P.translateSubs("x.srt", Buffer.from("ничего"), dir);
  assert.match(I.fileJob.message, /не нашлось субтитров/);
  await assert.rejects(call.dropSubs({ name: "a.exe", data: "" }), /Подходят файлы/);
  await call.dropSubs({ name: "..\\..\\evil.srt", data: Buffer.from(SRT).toString("base64") });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(path.dirname(I.fileJob.out), process.env.ST_DOCS);
});

test("вид окон: мусор не проходит", () => {
  const s = cleanSettings({ winBg: "red; x", winText: "#ABCDEF", winCard: 5, winSubs: 500, winFont: "Ar\nial" });
  assert.deepEqual([s.winBg, s.winText, s.winCard, s.winSubs, s.winFont], ["#1e1f28", "#abcdef", 40, 100, "Ar ial"]);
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
    // свой голос и вид окон: русский голос в Windows есть не у всех, поэтому без него — просто пусто
    await h.setConfig({ look: { bg: "#ffffff", text: "#101010", card: 90, subs: 80, font: "Нет такого" } });
    const voices = await h.voices(), u = await h.utter("Проба", "ru", true);
    assert.equal(!!u.voice, voices.some((v) => v.tag.startsWith("ru")));
    assert.equal((await h.utter("x", "xx", true)).voice, "");
    assert.ok((await h.request({ op: "selftest", text: "Hello there", lang: "auto", card: true })).card.length > 1000);
    // запись клавиш: никто ничего не нажал — пусто, и помощник дальше отвечает
    assert.deepEqual(await h.record(300), []);
    assert.ok((await h.languages()).length >= 1);
  } finally {
    h.stop();
  }
});

test("субтитры звука: настройки, клавиша и что нужно компьютеру", async () => {
  const d = P.cleanSettings({});
  assert.equal(d.hotkeyHear, "Ctrl+Alt+H");
  assert.equal(d.hearModel, "small");
  assert.equal(d.hearSource, "speakers");
  assert.equal(d.hearLang, "auto");
  const bad = P.cleanSettings({ hearModel: "huge", hearSource: "cam", hearLang: "!!" });
  assert.deepEqual([bad.hearModel, bad.hearSource, bad.hearLang], ["small", "speakers", "auto"]);
  assert.equal(P.cleanSettings({ hearModel: "base", hearSource: "mic", hearLang: "ja" }).hearModel, "base");
  const off = await P.stopHear();
  assert.match(off, /и так выключены/);
  // без установки включиться нельзя — и человеку сказано, где установить
  assert.match(await P.startHear(), /не установлены/);
});

test("каталог: на странице нет слов, похожих на вызовы Astra", () => {
  for (const f of ["app.js", "widget.js", "index.html", "widget.html"]) {
    const t = fs.readFileSync(new URL(`../ui/${f}`, import.meta.url), "utf8");
    assert.doesNotMatch(t, /(^|[^A-Za-z0-9_$])(speak|Speak|setVariable|SetVariable|proposeCommand|fireTrigger|sendChatMessage)(?![A-Za-z0-9_$])/, f);
  }
});

test("озвучка: настройки, голоса и текст под голос", () => {
  const V = createRequire(import.meta.url)("./.build/voices.cjs");
  const d = P.cleanSettings({});
  assert.deepEqual([d.dubOn, d.dubVoice, d.dubRate, d.dubDuck], [false, "astra", 100, 30]);
  assert.equal(P.cleanSettings({ dubVoice: "silero:baya" }).dubVoice, "silero:baya");
  assert.equal(P.cleanSettings({ dubVoice: "win:Microsoft Irina" }).dubVoice, "win:Microsoft Irina");
  assert.equal(P.cleanSettings({ dubVoice: "rm -rf" }).dubVoice, "astra");
  assert.equal(P.cleanSettings({ dubRate: 999, dubDuck: -5 }).dubRate, 200);
  const opts = V.voiceOptions([{ tag: "ru-RU", name: "Microsoft Irina" }, { tag: "en-US", name: "Microsoft Zira" }], "ru");
  assert.equal(opts[0].id, "astra");
  assert.ok(opts.some((o) => o.id === "silero:baya"));
  assert.ok(opts.some((o) => o.id === "win:Microsoft Irina") && !opts.some((o) => o.id === "win:Microsoft Zira"), "голоса Windows — только языка перевода");
  assert.ok(!V.voiceOptions([], "en").some((o) => o.id.startsWith("silero:")), "Silero — только русский");
  assert.equal(V.forVoice("Спасибо за 150 ₽!", "astra"), "Спасибо за сто пятьдесят рублей!");
  assert.doesNotMatch(V.forVoice("Это Geralt", "silero:baya"), /[A-Za-z]/, "Silero не читает латиницу");
});

test("озвучка: очередь не отстаёт — лишние фразы выбрасываются", async () => {
  const V = createRequire(import.meta.url)("./.build/voices.cjs");
  const said = [];
  const d = new V.Dubber({ dataDir: os.tmpdir(), astraSay: async (t) => { said.push(t); }, winSay: async () => 0, winStop() {}, duck() {}, log() {} });
  d.rate = 1000; // фразы «звучат» мгновенно
  for (const t of ["раз", "два", "три", "четыре", "пять"]) d.add(t);
  await new Promise((r) => setTimeout(r, 3000));
  assert.ok(said.length <= 3 && said.at(-1) === "пять", said.join());
  assert.ok(d.dropped >= 2);
  d.close();
});

test("плеер с озвучкой: ссылки YouTube и время начала", async () => {
  const PL = createRequire(import.meta.url)("./.build/player.cjs");
  for (const u of ["https://www.youtube.com/watch?v=jNQXAC9IVRw", "youtu.be/jNQXAC9IVRw?t=5", "https://m.youtube.com/shorts/jNQXAC9IVRw", "https://www.youtube.com/embed/jNQXAC9IVRw", "jNQXAC9IVRw"]) assert.equal(PL.videoId(u), "jNQXAC9IVRw", u);
  for (const u of ["https://vk.com/video1", "hello", "https://youtube.com/watch?v=short"]) assert.equal(PL.videoId(u), null, u);
  assert.equal(PL.startAt("https://youtu.be/jNQXAC9IVRw?t=1m30s"), 90);
  assert.equal(PL.startAt("https://www.youtube.com/watch?v=jNQXAC9IVRw&t=45"), 45);
  assert.match(await P.openWatch("не ссылка"), /не похоже/);
});

test("субтитры звука: эхо озвучки и повтор фразы не показываются", async () => {
  const hear = I.hear;
  Object.assign(hear, { on: true, phrases: [], ids: new Map(), shown: "", pauseUntil: 0 });
  I.echo.clear(); I.repeats.clear();
  I.echo.spoken("Мост разрушен, ищи другую дорогу.", Date.now() + 2000);
  await I.heard({ id: 9001, text: "Мост разрушен. Ищи другую дорогу", final: true, lang: "ru" });
  assert.equal(hear.phrases.length, 0, "эхо своей озвучки");
  await I.heard({ id: 9002, text: "Сегодня мы поговорим о погоде.", final: true, lang: "ru" });
  await I.heard({ id: 9003, text: "Сегодня мы поговорим о погоде.", final: true, lang: "ru" });
  assert.equal(hear.phrases.length, 1, "повтор той же фразы");
  await I.heard({ id: 9004, text: "ну ну ну ну ну ну давай", final: true, lang: "ru" });
  assert.equal(hear.phrases.at(-1).src, "ну давай");
  hear.on = false;
});

test("0.2.8: старый локальный ИИ автоматически строгий, облачный резерв только по явному выбору", async () => {
  const legacy = { engine:"ai", aiProvider:"ollama", fallback:true, liveAi:false, fontSize:18 };
  assert.equal(cleanSettings(legacy).privacyMode, "auto");
  await reset(legacy);
  front("game");
  assert.equal((await call.getState({}, {})).privacy.strict, true);
  net = { google }; // локальный сервер недоступен, облако могло бы ответить
  await assert.rejects(call.testTranslate({text:"Private sample number one"}), /Ollama/);
  assert.deepEqual(asked.map(a=>a.who), ["ollama"]);
  await call.saveSettings({ privacyMode:"hybrid", fallback:true });
  asked.length=0;
  assert.equal((await call.testTranslate({text:"Explicit reserve sample"})).engine, "google");
  assert.deepEqual(asked.map(a=>a.who), ["ollama","google"]);
  await call.saveSettings({ privacyMode:"local" });
  asked.length=0;
  await assert.rejects(call.testTranslate({text:"No reserve after revocation"}), /Ollama/);
  assert.deepEqual(asked.map(a=>a.who), ["ollama"]);
  assert.equal(I.settings.fontSize,18);
  await reset({ engine:"google" });
  assert.equal((await call.testTranslate({text:"Ordinary cloud user"})).engine, "google");
  assert.equal((await call.getState({}, {})).privacy.strict,false);
});

test("0.2.8: строгий режим покрывает профиль, слово, экран, звук и чтение картинки", async () => {
  await reset({privacyMode:"local",engine:"google",aiProvider:"ollama",liveAi:false,visionAuto:true});
  front("privacygame"); await call.addProfile({exe:"privacygame",name:"Privacy game"});
  await call.saveProfile({exe:"privacygame",patch:{engine:"deepl"}});
  net={ollama:ollama("Локально"),google}; asked.length=0;
  assert.equal((await call.testTranslate({text:"Probe profile blocked"})).engine,"ai");
  real.word={found:true,word:"Lockpick",lang:"en",rect:[10,10,80,20],line:"Lockpick"};
  assert.match(await P.lookupWord(), /Локально/);
  real.ocr={rect:[0,0,800,600],text:"A secret screen line",lang:"en",paras:[]};
  await P.startLive([0,0,200,40]); clearInterval(I.live.timer); I.live.timer=null;
  await I.liveTick(); await I.liveTick(); await I.live.ai;
  assert.equal(I.live.state.phrases[0]?.text,"Локально");
  P.stopLive();
  I.echo.clear(); I.repeats.clear();
  Object.assign(I.hear,{on:true,phrases:[],ids:new Map(),shown:"",pauseUntil:0});
  let n=asked.length;
  await I.heard({id:9901,text:"Draft private wording",final:false,lang:"en"});
  assert.equal(asked.length,n,"partial speech is original, no cloud");
  await I.heard({id:9901,text:"Final private wording",final:true,lang:"en"});
  assert.equal(I.hear.phrases.at(-1).text,"Локально");
  I.hear.on=false;
  real.pick={rect:[0,0,200,40],image:"Y2FwdHVyZQ=="};
  net={ollama:ollama('{"text":"private OCR","translation":"Локальный кадр"}'),google};
  assert.match(await P.translatePicture(),/Локальный кадр/);
  assert.ok(asked.length>=5 && asked.every(a=>a.who==="ollama"),"only loopback requests");
  assert.match(await P.sayOrWhy("Do not send voice"),/Локальный режим/);
  // Even a cloud provider change or deceptive local-provider URL cannot send a frame.
  await call.saveSettings({aiProvider:"gemini"}); asked.length=0;
  assert.match(await P.translatePicture(),/Локальный режим/); assert.equal(asked.length,0);
  await call.saveSettings({aiProvider:"ollama",aiUrl:"https://localhost.evil.invalid"});
  await assert.rejects(call.testTranslate({text:"No evil domain"}),/Локальный режим/);
  assert.equal(asked.length,0);
  await call.delProfile({exe:"privacygame"});
  await reset();
});

test("0.2.8: проверка адреса и запрет перенаправления локальных запросов", async () => {
  for (const url of ["https://localhost.evil.com","http://127.evil","http://localhost@evil.com","http://evil.com/?localhost","http://192.168.1.1","file:///tmp/x"])
    assert.equal(ai.isLoopback(url),false,url);
  for (const url of ["http://localhost:11434","http://127.0.0.1:1234/v1","http://[::1]:11434"])
    assert.equal(ai.isLoopback(url),true,url);
  const old=globalThis.fetch;
  try {
    let calls=0;
    globalThis.fetch=async (u,opts)=>{ calls++;assert.match(String(u),/^http:\/\/localhost:/);assert.equal(opts.redirect,"error");return Response.json({message:{content:"ОК"}}); };
    const c=ai.aiConfig({aiProvider:"ollama",aiModel:"m",aiUrl:""}, "",true);
    assert.equal(await ai.aiTranslate(c,"redirect test",{to:"ru"}),"ОК");
    const bad=ai.aiConfig({aiProvider:"ollama",aiModel:"m",aiUrl:"https://localhost.evil.invalid"},"",true);
    await assert.rejects(ai.aiTranslate(bad,"redirect test",{to:"ru"}),/Локальный режим/);
    await assert.rejects(ai.aiTranslate(ai.aiConfig({aiProvider:"ollama",aiModel:"qwen3:cloud",aiUrl:""},"",true),"private cloud tag",{to:"ru"}),/Локальный режим/);
    assert.equal(calls,1);
  } finally {globalThis.fetch=old;}
});

test("0.2.8: AI cache isolates exact context, game, language, glossary, base, provider, model and key", async () => {
  const old=globalThis.fetch; let calls=0; ai.clearAiCache();
  try {
    globalThis.fetch=async()=>Response.json({message:{content:"Result "+(++calls)}});
    const c=ai.aiConfig({aiProvider:"ollama",aiModel:"m",aiUrl:""},"",true);
    const o={to:"ru",game:"Game One",context:[{src:"She said hello",text:"Она сказала привет"}],glossary:[{from:"Wait",to:"Стой"}]};
    const f=(cfg,job)=>ai.aiTranslate(cfg,"Wait a moment",job);
    assert.equal(await f(c,o),"Result 1");
    assert.equal(await f(c,{...o}),"Result 1");
    assert.equal(await f(c,{...o,game:"Game Two"}),"Result 2");
    assert.equal(await f(c,{...o,context:[{src:"He said hello",text:"Он сказал привет"}]}),"Result 3");
    assert.equal(await f(c,{...o,to:"en"}),"Result 4");
    assert.equal(await f(c,{...o,glossary:[{from:"Wait",to:"Подожди"}]}),"Result 5");
    assert.equal(await f({...c,base:"http://localhost:12345"},o),"Result 6");
    assert.equal(await f({...c,id:"other-provider"},o),"Result 7");
    assert.equal(await f({...c,model:"different"},o),"Result 8");
    assert.equal(await f({...c,key:"different-key"},o),"Result 9");
    ai.clearAiCache(); assert.equal(await f(c,o),"Result 10");
  } finally {globalThis.fetch=old;}
});

test("0.2.8: cache expires after five minutes and evicts old entries within bounded capacity", async()=>{
  const old=globalThis.fetch, oldNow=Date.now;
  let now=1000000, calls=0; Date.now=()=>now; ai.clearAiCache();
  try{
    globalThis.fetch=async()=>Response.json({message:{content:"reply "+(++calls)}});
    const c=ai.aiConfig({aiProvider:"ollama",aiModel:"local",aiUrl:""},"",true);
    const f=(t)=>ai.aiTranslate(c,t,{to:"ru"});
    assert.equal(await f("initial"),"reply 1"); await f("initial"); assert.equal(calls,1);
    now+=300001; assert.equal(await f("initial"),"reply 2");
    for(let i=0;i<256;i++)await f("bounded "+i);
    assert.equal(calls,258); await f("initial"); assert.equal(calls,259);
  }finally{Date.now=oldNow;globalThis.fetch=old;ai.clearAiCache();}
});
