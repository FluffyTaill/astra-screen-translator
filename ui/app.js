// Страница Screen Translator. Говорит с плагином через window.astra.callBackend(method, params).
// Наверху всегда видно, что сейчас работает; всё остальное — плитки, каждая открывает своё окно.
const call = (m, p = {}) => window.astra.callBackend(m, p);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const TARGETS = [["ru", "Русский"], ["en", "English"], ["uk", "Українська"], ["de", "Deutsch"], ["fr", "Français"], ["es", "Español"],
  ["it", "Italiano"], ["pl", "Polski"], ["pt", "Português"], ["tr", "Türkçe"], ["ja", "日本語"], ["zh-CN", "中文"], ["ko", "한국어"]];
const ENGINES = { google: "Google", deepl: "DeepL", ai: "ИИ" };
const PLACES = [["over", "поверх выбранной области"], ["under", "под областью"], ["above", "над областью"], ["bottom", "внизу экрана"], ["custom", "где я перетащил"]];
// значение внутрь onclick="…": строка JS, а не кусок кода
const js = (x) => esc(JSON.stringify(x));
const langName = (c) => (TARGETS.find(([v]) => v === c) || [c, c])[1];
let st = null, win = "", hist = null, vocab = null, openProfile = "", shownAnswer = false, askClear = false;

function toast(t) {
  const el = $("toast");
  el.textContent = t;
  el.style.display = "block";
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.style.display = "none"), 5000);
}
// вызов плагина из кнопки: ошибка видна, а не пропадает
async function run(fn) {
  try { return await fn(); } catch (e) { toast(e.message || String(e)); }
}

// ── кирпичики ──
const toggle = (k, title, hint = "") => `<label class="sw"><span>${title}${hint ? `<br><span class="muted">${hint}</span>` : ""}</span><input type="checkbox" data-k="${k}" ${st.settings[k] ? "checked" : ""}><span class="tg"></span></label>`;
const options = (list, v) => list.map(([a, b]) => `<option value="${esc(a)}" ${a === v ? "selected" : ""}>${esc(b)}</option>`).join("");
const select = (k, title, list, hint = "") => `<label class="sw"><span>${title}${hint ? `<br><span class="muted">${hint}</span>` : ""}</span><select data-k="${k}">${options(list, st.settings[k])}</select></label>`;
const number = (k, title, min, max, step = 1, hint = "") => `<label class="sw"><span>${title}${hint ? `<br><span class="muted">${hint}</span>` : ""}</span><input type="number" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${st.settings[k]}"></label>`;
const card = (body) => `<div class="card">${body}</div>`;
const hint = (t) => `<div class="muted" style="margin-bottom:12px">${t}</div>`;

// ── окна ──
const HOTKEYS = [["hotkeyRegion", "region", "Перевести область", "выделяешь мышкой, перевод рядом"], ["hotkeyLive", "live", "Субтитры вкл/выкл", "область переводится, пока не выключишь"],
  ["hotkeyWindow", "window", "Перевести активное окно", "всё окно целиком"], ["hotkeyOver", "over", "Перевод поверх текста", "всё окно, перевод встаёт на место оригинала; клик по нему убирает"],
  ["hotkeyPicture", "picture", "Прочитать картинкой", "рукописный и рисованный текст, манга: читает ИИ"], ["hotkeyWord", "word", "Слово под курсором", "перевод, транскрипция, значения"],
  ["hotkeyChat", "chat", "Перевести то, что пишешь", "текст в поле заменяется переводом"]];
const auto = () => `Автоматически${st.languages.length ? ` (${st.languages.map((l) => l.name.split(" ")[0]).join(", ")})` : ""}`;
const ocrLangs = () => [["auto", auto()], ...st.languages.map((l) => [l.tag, l.name])];

function keysWin() {
  return card(`${hint("Отметь Ctrl / Alt / Shift / Win и выбери клавишу. «Выкл» отключает сочетание.")}<div class="keys">${HOTKEYS.map(([k, , t, h]) => `<div class="key"><div><b>${t}</b><span class="muted">${h}</span></div><div class="hk" data-hk="${k}"></div></div>`).join("")}</div>`);
}
function langsWin() {
  const s = st.settings, langs = ocrLangs();
  if (!langs.some(([v]) => v === s.ocrLang)) langs.push([s.ocrLang, s.ocrLang]);
  return card(`${select("ocrLang", "Язык текста на экране", langs)}${select("to", "Переводить на", TARGETS)}
    ${toggle("enhance", "Улучшать картинку для игровых шрифтов", "читает ещё контрастную и чёрно-белую копию снимка: бледный, мелкий и обведённый текст. Чуть медленнее")}`);
}
function engineWin() {
  const s = st.settings, T = st.ai.trial;
  return card(`${select("engine", "Переводчик", [["google", "Google: бесплатно, без ключа"], ["deepl", "DeepL: нужен ключ"], ["ai", "ИИ: понимает контекст"]])}
    ${s.engine === "deepl" ? `<label class="sw"><span>Ключ DeepL<br><span class="muted">бесплатный: deepl.com/pro-api</span></span><input type="password" data-k="deeplKey" placeholder="xxxx:fx" value="${esc(s.deeplKey)}" autocomplete="off"></label>` : ""}
    ${s.engine === "ai" ? `<div class="${st.ai.why ? "notice" : "okbox"}" style="margin-top:12px">${st.ai.why ? "ИИ ещё не готов." : `Переводит ${esc(st.ai.name)}, модель ${esc(st.ai.model)}.`} <button class="btn" onclick="openWin('ai')">Настроить ИИ</button></div>` : ""}
    ${toggle("fallback", "Если переводчик не ответил, взять другой", "по порядку: DeepL (если есть ключ), Google, MyMemory. Кто перевёл, видно в уголке карточки")}
    <div class="row" style="margin-top:14px"><button class="btn primary" onclick="tryEngine()" ${T.state === "running" ? "disabled" : ""}>${T.state === "running" ? "Переводит…" : "Проверить"}</button><span class="muted">«You again? I told you, the bridge is out. Find another way.»</span></div>
    ${T.state === "done" || T.state === "error" ? `<div class="${T.state === "done" ? "okbox" : "err"}" style="margin-top:10px">${esc(T.text)} <span class="muted">· ${(T.ms / 1000).toFixed(1)} с</span></div>` : ""}`);
}
function aiWin() {
  const s = st.settings, A = st.ai, P = A.providers.find((p) => p.id === s.aiProvider), here = (A.found || []).find((f) => f.id === s.aiProvider);
  return card(`${hint("ИИ переводит живее: видит прошлые реплики и держит род, имена и тон. ИИ, который видит картинки, ещё читает рукописный и рисованный текст. На этом ПК он работает без ключа, и наружу ничего не уходит.")}
    <div class="row"><button class="btn primary" onclick="findAi()">Найти ИИ на этом ПК</button><span class="muted" id="aiNote"></span></div>
    ${A.found ? (A.found.length ? A.found.map((f) => `<div class="line"><b>${esc(f.name)}</b><div class="row" style="margin-top:6px">${f.models.map((m) => `<button class="btn ${s.aiProvider === f.id && A.model === m.name ? "on" : ""}" onclick="save({aiProvider: '${f.id}', aiModel: ${js(m.name)}, aiUrl: ''})">${esc(m.name)}${m.sees ? " 👁" : ""}</button>`).join("") || `<span class="muted">Моделей пока нет.</span>`}</div></div>`).join("") + `<div class="muted" style="margin-top:8px">👁 понимает картинки</div>`
      : `<div class="notice" style="margin-top:10px">Запущенных программ нет. Проще всего поставить Ollama (ollama.com), запустить её и нажать «Найти» ещё раз.</div>`) : ""}
    ${(A.found || []).some((f) => f.id === "ollama") ? `<h3>Скачать модель в Ollama</h3><div class="row">${A.models.map((m) => `<button class="btn" ${A.pull.state === "running" ? "disabled" : ""} onclick="pullAi('${m.name}')">${m.name} <span class="muted">${m.note}</span></button>`).join("")}</div>
      <div id="pullNote" class="muted" style="margin-top:8px">${pullText()}</div>` : ""}`) +
  card(`<label class="sw"><span>Какой ИИ</span><select data-k="aiProvider" data-reset="aiModel,aiUrl">${options([["", "не выбран"], ...A.providers.map((p) => [p.id, `${p.name}${p.local ? " · на этом ПК" : ""}`])], s.aiProvider)}</select></label>
    ${P ? `<label class="sw"><span>Модель<br><span class="muted">пусто: ${esc(P.model || "нужно указать")}</span></span><input type="text" data-k="aiModel" list="aiModels" value="${esc(s.aiModel)}" placeholder="${esc(P.model)}" autocomplete="off"></label><datalist id="aiModels">${(here?.models || []).map((m) => `<option value="${esc(m.name)}">`).join("")}</datalist>` : ""}
    ${P && (P.id === "custom" || P.local) ? `<label class="sw"><span>Адрес<br><span class="muted">${P.id === "custom" ? "любой сервер с API как у OpenAI" : "пусто: обычный адрес этой программы"}</span></span><input type="text" data-k="aiUrl" value="${esc(s.aiUrl)}" placeholder="http://localhost:1234/v1" autocomplete="off"></label>` : ""}
    ${P && !P.local ? `<div class="${A.hasKey ? "okbox" : "notice"}" style="margin-top:12px">${A.hasKey ? "Ключ ИИ задан." : "Нужен ключ. Впиши его в Astra: Плагины → Screen Translator → настройки, поле «Ключ ИИ». Его хранит сама Astra."}</div>` : ""}
    ${s.aiProvider && !A.why && s.engine !== "ai" ? `<div class="row" style="margin-top:12px"><button class="btn primary" onclick="save({engine: 'ai'})">Переводить через ИИ</button></div>` : ""}`) +
  card(`${toggle("liveAi", "Субтитры тоже через ИИ", "фразы появляются медленнее. Выключено: субтитры переводит Google, а области и окна ИИ")}
    ${toggle("visionAuto", "Если Windows не прочитала, показать картинку ИИ", "выделенная область уйдёт выбранному ИИ. Облачному тоже, поэтому выключено, пока не включишь")}`);
}
const pullText = () => { const p = st.ai.pull; return p.state === "running" ? `Скачиваю ${esc(p.model)}: ${p.part}%` : p.state === "done" ? `${esc(p.model)} готова, выбери её выше.` : p.state === "error" ? `Не скачалось: ${esc(p.message)}` : ""; };
function lookWin() {
  return card(`${select("place", "Перевод области и окна", [["card", "карточкой рядом"], ["over", "поверх самого текста"]], "поверх: удобно для меню, предметов и надписей")}
    ${number("fontSize", "Размер шрифта", 9, 40)}
    ${number("popupSec", "Скрывать перевод через, сек", 0, 600, 1, "0: по клику. Длинный текст держится дольше; пока мышь над окном, оно не пропадает, колесо прокручивает")}
    ${toggle("showOriginal", "Показывать и оригинал")}${toggle("copy", "Копировать перевод в буфер")}`);
}
function subsWin() {
  return card(`<div class="row" style="margin-bottom:12px"><button class="btn primary" onclick="toggleLive()">${st.live ? "Выключить субтитры" : "Включить субтитры"}</button>${st.live && st.paused ? `<span class="muted">на паузе: игра не на переднем плане</span>` : ""}</div>
    ${select("livePlace", "Показывать", PLACES, "окно субтитров можно перетащить мышкой, место запомнится")}${number("liveKeep", "Сколько последних фраз видно", 1, 6)}${number("liveMs", "Проверять раз в, мс", 250, 10000, 50)}`);
}
function chatWin() {
  return card(`${hint(`Пишешь в игре или браузере по-своему, нажимаешь ${esc(st.settings.hotkeyChat || "сочетание (сейчас выключено)")}, и текст в поле заменяется переводом. Отправляешь сам: Enter плагин не нажимает.`)}
    ${select("chatTo", "Переводить на", TARGETS, "если текст уже на этом языке, переведёт обратно на твой")}
    <div class="notice" style="margin-top:12px">Плагин сам нажимает Ctrl+C и Ctrl+V. В играх, где чат не понимает эти клавиши, не сработает. В играх со строгим античитом сначала проверь правила. Содержимое буфера обмена возвращается на место. В терминалах выключено.</div>`);
}
function gamesWin() {
  const P = st.settings.profiles, rec = st.recentApps.filter((a) => !P.some((p) => p.exe === a.exe));
  return card(`${hint("У каждой игры свои область субтитров, языки и словарь. Область запоминается, когда включаешь субтитры в игре с профилем, и двигается вместе с её окном.")}
    ${rec.length ? `<div class="row">${rec.map((a) => `<button class="btn" onclick="addProfile(${js(a)})">+ ${esc(a.name)}</button>`).join("")}</div>` : `<div class="muted">Открой игру и вернись сюда: она появится кнопкой.</div>`}
    ${P.map((p) => openProfile === p.exe ? profileForm(p) : `<div class="line row" style="justify-content:space-between"><span><b>${esc(p.name)}</b> ${st.profile === p.exe ? `<span class="chip">последняя открытая</span>` : ""}<br><span class="muted">${p.area ? "область запомнена" : "области ещё нет"}${p.autoLive ? " · субтитры сами" : ""}${p.glossary.length ? ` · слов: ${p.glossary.length}` : ""}</span></span>
      <button class="btn" onclick="openProfile = ${js(p.exe)}; render()">Настроить</button></div>`).join("")}`);
}
function profileForm(p) {
  const pk = (k, v) => `saveProfile(${js(p.exe)}, {${k}: ${v}})`;
  const sel = (k, title, list) => `<label class="sw"><span>${title}</span><select onchange="${pk(k, "this.value")}">${options([["", "как обычно"], ...list], p[k])}</select></label>`;
  const tg = (k, title, h = "") => `<label class="sw"><span>${title}${h ? `<br><span class="muted">${h}</span>` : ""}</span><input type="checkbox" ${p[k] ? "checked" : ""} onchange="${pk(k, "this.checked")}"><span class="tg"></span></label>`;
  return `<div class="line"><div class="row" style="justify-content:space-between"><b>${esc(p.name)} <span class="muted">${esc(p.exe)}.exe</span></b><button class="btn" onclick="openProfile = ''; render()">Свернуть</button></div>
    ${tg("on", "Профиль включён")}${tg("autoLive", "Включать субтитры при запуске", p.area ? "" : "заработает, когда запомнится область")}
    ${sel("ocrLang", "Язык текста", ocrLangs())}${sel("to", "Переводить на", TARGETS)}${sel("engine", "Переводчик", Object.entries(ENGINES))}${sel("livePlace", "Субтитры показывать", PLACES)}
    <h3>Слова этой игры</h3><div>${p.glossary.map((g, i) => `<div class="gl"><span class="gf">${esc(g.from)}</span><span class="muted">→</span><span class="gt">${g.to ? esc(g.to) : `<span class="muted">не переводить</span>`}</span><button class="btn" aria-label="Удалить" onclick="profileRule(${js(p.exe)}, ${i})">✕</button></div>`).join("")}</div>
    <div class="row" style="margin-top:8px"><input type="text" id="pgFrom" placeholder="в оригинале" style="flex:1;min-width:120px"><input type="text" id="pgTo" placeholder="перевод (пусто: не переводить)" style="flex:1.3;min-width:140px"><button class="btn" onclick="profileRule(${js(p.exe)})">Добавить</button></div>
    <div class="row" style="margin-top:12px">${p.area ? `<button class="btn" onclick="${pk("area", "null")}">Забыть область</button>` : ""}<button class="btn danger" onclick="delProfile(${js(p.exe)})">Удалить профиль</button></div></div>`;
}
function glossaryWin() {
  const g = st.settings.glossary || [];
  return card(`${hint("Как переводить имена и термины во всех программах. Пустой перевод оставляет слово как в оригинале.")}
    ${g.length ? g.map((r, i) => `<div class="gl"><span class="gf">${esc(r.from)}</span><span class="muted">→</span><span class="gt">${r.to ? esc(r.to) : `<span class="muted">не переводить</span>`}</span><button class="btn" aria-label="Удалить" onclick="save({glossary: st.settings.glossary.filter((_, i) => i !== ${i})})">✕</button></div>`).join("") : `<div class="muted">Пока пусто.</div>`}
    <div class="row" style="margin-top:12px"><input type="text" id="gFrom" placeholder="В оригинале: Stamina" style="flex:1;min-width:140px"><input type="text" id="gTo" placeholder="Перевод: Выносливость" style="flex:1.4;min-width:160px" onkeydown="event.key === 'Enter' && addRule()"><button class="btn primary" onclick="addRule()">Добавить</button></div>`);
}
const histQ = { q: "", app: "", n: 40 };
const KIND = { region: "область", window: "окно", live: "субтитры", picture: "картинка", chat: "чат" };
function historyWin() {
  return card(`${toggle("history", "Запоминать переводы", "хранятся только на этом ПК. Мессенджеры, почта, банки и приватные вкладки не запоминаются")}
    <div class="row" style="margin-top:12px"><input type="text" id="hq" placeholder="поиск по истории" value="${esc(histQ.q)}" style="flex:1;min-width:160px" oninput="histQ.q = this.value; clearTimeout(histQ.t); histQ.t = setTimeout(() => { histQ.n = 40; loadHistory(); }, 250)">
      <select id="happ" onchange="histQ.app = this.value; histQ.n = 40; loadHistory()"></select></div><div id="hist" style="margin-top:10px"></div>`);
}
function renderHistory() {
  if (win !== "history" || !hist) return;
  $("happ").innerHTML = options([["", "все программы"], ...hist.apps.map((a) => [a, a])], histQ.app);
  $("hist").innerHTML = `${hist.list.map((e) => `<div class="line"><div class="row" style="justify-content:space-between"><span class="muted">${new Date(e.at).toLocaleString("ru", { dateStyle: "short", timeStyle: "short" })}${e.app ? ` · ${esc(e.app)}` : ""} · ${KIND[e.kind]}</span><button class="btn" aria-label="Удалить запись" onclick="delHistory('${e.id}')">✕</button></div>
      <div class="muted pre">${esc(e.src)}</div><div class="pre">${esc(e.text)}</div></div>`).join("") || `<div class="muted">${histQ.q || histQ.app ? "Ничего не нашлось." : "Здесь появятся твои переводы."}</div>`}
    <div class="row" style="margin-top:12px">${hist.total > hist.list.length ? `<button class="btn" onclick="histQ.n += 80; loadHistory()">Показать ещё (всего ${hist.total})</button>` : ""}
      ${hist.total ? `<button class="btn" onclick="exportHistory()">Сохранить в файл</button>` : ""}${hist.total && !histQ.q && !histQ.app ? (askClear ? `<button class="btn danger" onclick="delHistory('')">Точно удалить всё?</button><button class="btn" onclick="askClear = false; renderHistory()">Нет</button>` : `<button class="btn danger" onclick="askClear = true; renderHistory()">Очистить историю</button>`) : ""}</div>`;
}
function wordsWin() {
  return card(`${hint(`Слова, которые ты смотрел под курсором (${esc(st.settings.hotkeyWord || "сочетание выключено")}), копятся здесь. Чем лучше помнишь слово, тем реже оно возвращается. Можно и в чате Astra: «давай повторим слова».`)}<div id="quiz"></div>`) +
    card(`${toggle("collectWords", "Собирать слова")}<div id="words" style="margin-top:10px"></div>`);
}
function renderWords() {
  if (win !== "words" || !vocab) return;
  const q = vocab.quiz;
  $("quiz").innerHTML = q ? `<div class="quiz"><div class="muted">Осталось на сегодня: ${q.left}</div><div class="big">${esc(q.word)}</div>${q.transcription ? `<div class="muted">[${esc(q.transcription)}]</div>` : ""}${q.line ? `<div class="muted pre">${esc(q.line)}</div>` : ""}
      ${shownAnswer ? `<div class="answer">${esc(q.text)}</div>${q.senses.map((x) => `<div class="muted">${esc(x.pos)} ${esc(x.words.join(", "))}</div>`).join("")}<div class="row center"><button class="btn primary" onclick="answer(true)">Помню</button><button class="btn" onclick="answer(false)">Не помню</button></div>`
        : q.options.length ? `<div class="row center">${q.options.map((o) => `<button class="btn" onclick="pickOption(this, ${js(o)})">${esc(o)}</button>`).join("")}</div>` : `<div class="row center"><button class="btn primary" onclick="shownAnswer = true; renderWords()">Показать перевод</button></div>`}</div>`
    : `<div class="okbox">${vocab.total ? "На сегодня всё повторено." : "Слов пока нет. Наведи мышь на слово на экране и нажми сочетание."}</div>`;
  $("words").innerHTML = vocab.list.map((w) => `<div class="gl"><span class="gf">${esc(w.word)}</span><span class="gt">${esc(w.text)}</span><span class="muted" title="насколько хорошо помнишь">${"●".repeat(w.box)}${"○".repeat(6 - w.box)}</span><button class="btn" aria-label="Удалить ${esc(w.word)}" onclick="delWord('${w.id}')">✕</button></div>`).join("")
    + (vocab.total ? `<div class="row" style="margin-top:12px"><button class="btn" onclick="exportWords()">Сохранить таблицей (для Anki)</button></div>` : "");
}
function packsWin() {
  const have = st.languages.map((l) => l.tag.toLowerCase().split("-")[0]), missing = st.ocrPacks.filter((p) => !(p.tag.startsWith("zh") ? st.languages.some((l) => l.tag.toLowerCase().startsWith("zh") && (p.tag === "zh-TW") === /tw|hant|hk/i.test(l.tag)) : have.includes(p.tag.split("-")[0])));
  const I = st.ocrInstall, busy = I.state === "running";
  return card(`${hint(`Windows читает только языки, которые у неё есть. Сейчас: <b>${esc(st.languages.map((l) => l.name).join(", ") || "неизвестно")}</b>`)}
    ${missing.length ? `<div class="row"><select id="packSel" style="flex:1;min-width:180px" aria-label="Язык">${missing.map((p) => `<option value="${p.tag}">${esc(p.name)}</option>`).join("")}</select><button class="btn primary" ${busy ? "disabled" : ""} onclick="installPack()">${busy ? "Устанавливаю…" : "Установить"}</button></div>` : `<div class="okbox">Все языки из списка уже есть.</div>`}
    <div class="${I.state === "error" ? "err" : I.state === "done" ? "okbox" : "muted"}" style="margin-top:10px">${I.state === "idle" ? "Windows попросит разрешение администратора, нажми «Да». Пакет скачивается с серверов Microsoft, 10–30 МБ." : esc(I.message)}</div>`);
}
function voiceWin() {
  const c = st.command, s = st.settings;
  return card(`${toggle("aloud", "Astra читает перевод вслух", "область целиком, частями по предложениям")}
    ${s.aloud && st.voiceOff ? `<div class="err" style="margin-top:10px">🔇 Голос Astra выключен. Нажми «Голос» на панели внизу окна Astra.</div>` : ""}
    ${!s.aloud ? "" : !c.inFile ? `<div class="notice" style="margin-top:10px">Нужна команда Astra. <button class="btn primary" onclick="createCommand()">Создать команду</button> <span class="muted">Заработает после перезапуска Astra.</span></div>`
      : !c.listening ? `<div class="notice" style="margin-top:10px">Команда создана. Перезапусти Astra, чтобы она начала её слушать.</div>` : `<div class="okbox" style="margin-top:10px">Команда работает.</div>`}`);
}
function helpWin() {
  const li = (q, a) => `<div class="line"><b>${q}</b><div class="muted" style="margin-top:4px">${a}</div></div>`;
  return card([li("В игре не видно перевода", "Включи в игре режим «окно без рамки». Поверх полноэкранного режима Windows ничего не показывает."), li("Перевода нет на скриншотах и в OBS", "Так задумано: иначе субтитры читали бы сами себя."),
    li("Текст читается с ошибками", "Выдели область теснее, поставь точный язык текста или нажми «Прочитать картинкой»."), li("Перевод поверх текста стоит неровно", "Windows читает строками: на пёстром фоне и в узких колонках выделяй область поменьше."),
    li("Сочетание не срабатывает", "Его могла занять другая программа. Занятые отмечены красным в «Горячих клавишах»."), li("Куда уходит текст", "В выбранный переводчик, только распознанный текст. Картинка уходит ИИ, когда ты просишь прочитать картинкой или включил это сам.")].join(""));
}

const SECTIONS = {
  main: { title: "Перевод", list: {
    keys: { name: "Горячие клавиши", body: keysWin, note: () => esc(st.settings.hotkeyRegion || "выкл"), dot: () => st.failedHotkeys?.length > 0 },
    langs: { name: "Языки", body: langsWin, note: () => `на ${esc(langName(st.settings.to))}` },
    engine: { name: "Переводчик", body: engineWin, note: () => ENGINES[st.settings.engine], dot: () => !!st.engineNote },
    ai: { name: "ИИ", body: aiWin, note: () => (st.ai.why ? "не настроен" : esc(st.ai.name)) },
    look: { name: "Как показывать", body: lookWin, note: () => (st.settings.place === "over" ? "поверх текста" : "карточкой") },
    subs: { name: "Субтитры", body: subsWin, note: () => (st.live ? (st.paused ? "на паузе" : "включены") : "выключены") },
    chat: { name: "Перевод для чата", body: chatWin, note: () => `на ${esc(langName(st.settings.chatTo))}` } } },
  mine: { title: "Твоё", list: {
    games: { name: "Профили игр", body: gamesWin, note: () => `${st.settings.profiles.length}` },
    glossary: { name: "Свой словарь", body: glossaryWin, note: () => `${st.settings.glossary.length}` },
    history: { name: "История", body: historyWin, note: () => `${st.counts.history}`, open: loadHistory },
    words: { name: "Слова", body: wordsWin, note: () => (st.counts.due ? `повторить: ${st.counts.due}` : `${st.counts.words}`), dot: () => st.counts.due > 0, open: loadWords } } },
  set: { title: "Настройки", list: {
    packs: { name: "Языки распознавания", body: packsWin, note: () => `${st.languages.length}` },
    voice: { name: "Озвучка", body: voiceWin, note: () => (st.settings.aloud ? "включена" : "выключена"), dot: () => st.voiceOff },
    help: { name: "Если не работает", body: helpWin } } }
};
const sectionOf = (id) => Object.values(SECTIONS).map((g) => g.list[id]).find(Boolean);

// ── страница ──
function topPanel() {
  const s = st.settings, by = s.engine === "ai" ? st.ai.name : ENGINES[s.engine], prof = s.profiles.find((p) => p.exe === st.profile);
  const big = (id, label, act, key, on) => `<button class="act ${on ? "on" : ""}" style="--h:${ICON_HUE[id]}" onclick="${act}"><span class="badge">${iconSvg(id)}</span><span><b>${label}</b><span class="muted">${esc(key || "без клавиш")}</span></span></button>`;
  return `<section class="hero"><div class="hero-line"><b>${esc(by)} → ${esc(langName(prof?.to || s.to))}</b>${prof ? `<span class="chip">🎮 ${esc(prof.name)}</span>` : ""}${st.live ? `<span class="chip on">${st.paused ? "субтитры на паузе" : "субтитры включены"}</span>` : ""}</div>
    <div class="acts">${big("region", "Перевести область", "run(() => call('translateRegion'))", s.hotkeyRegion)}${big("live", st.live ? "Выключить субтитры" : "Субтитры", "toggleLive()", s.hotkeyLive, st.live)}${big("picture", "Прочитать картинкой", "readPicture()", s.hotkeyPicture)}</div></section>
    ${st.failedHotkeys?.length ? `<div class="err">Заняты другой программой: ${st.failedHotkeys.map((id) => esc(s[HOTKEYS.find((h) => h[1] === id)?.[0]] || id)).join(", ")}. <button class="btn" onclick="openWin('keys')">Выбрать другие</button></div>` : ""}
    ${!st.languages.length ? `<div class="notice">Нет связи с распознаванием Windows. Нужна Windows 10 или 11; попробуй перезапустить плагин.</div>` : ""}
    ${st.engineNote ? `<div class="notice">${esc(st.engineNote)}. Сейчас переводит запасной переводчик. <button class="btn" onclick="openWin('engine')">Проверить</button></div>` : ""}
    ${st.voiceOff ? `<div class="err">🔇 Голос Astra выключен, поэтому перевод не слышно. Нажми «Голос» на панели внизу окна Astra.</div>` : ""}`;
}
const tiles = () => Object.entries(SECTIONS).map(([g, x]) => `<h2 class="group" style="--h:${ICON_HUE[`g_${g}`]}"><span class="badge sm">${iconSvg(`g_${g}`)}</span>${x.title}<i></i></h2><div class="tiles">${Object.entries(x.list).map(([id, t]) => `<button class="tile" id="tile-${id}" style="--h:${ICON_HUE[id]}" onclick="openWin('${id}')"><span class="badge">${iconSvg(id)}</span><span class="tile-name">${t.name}</span><span class="tile-note">${t.note?.() || "&nbsp;"}</span>${t.dot?.() ? `<span class="dot"></span>` : ""}</button>`).join("")}</div>`).join("");

function renderWin() {
  const s = win && sectionOf(win), old = $("winBody"), at = old?.dataset.win === win ? old.scrollTop : 0;
  $("win").innerHTML = s ? `<div class="win-bg" onmousedown="event.target === this && closeWin()"><div class="win" role="dialog" aria-modal="true" aria-label="${s.name}" tabindex="-1" style="--h:${ICON_HUE[win]}"><div class="win-head"><span class="win-title"><span class="badge sm">${iconSvg(win)}</span>${s.name}</span><button class="btn" aria-label="Закрыть" onclick="closeWin()">✕</button></div><div class="win-body" id="winBody" data-win="${win}">${s.body()}</div></div></div>` : "";
  if (!s) return;
  $("winBody").scrollTop = at;
  document.querySelectorAll("[data-k]").forEach((el) => {
    el.onchange = () => save({ ...Object.fromEntries((el.dataset.reset || "").split(",").filter(Boolean).map((k) => [k, ""])), [el.dataset.k]: el.type === "checkbox" ? el.checked : el.type === "number" ? Number(el.value) : el.value });
  });
  document.querySelectorAll("[data-hk]").forEach((el) => renderHotkey(el, st.settings[el.dataset.hk]));
  renderHistory();
  renderWords();
}
// только когда что-то изменилось: иначе кнопка под клавишей Tab теряла бы выделение
function put(id, html) {
  if (put[id] !== html) $(id).innerHTML = put[id] = html;
}
function renderPage() {
  put("top", topPanel());
  put("tiles", tiles());
}
function render() { renderPage(); renderWin(); }
function openWin(id) {
  win = id;
  shownAnswer = askClear = false;
  renderWin();
  document.querySelector(".win")?.focus();
  sectionOf(id).open?.();
}
function closeWin() {
  const was = win;
  win = "";
  renderWin();
  $(`tile-${was}`)?.focus();
}
document.addEventListener("keydown", (e) => {
  if (!win) return;
  if (e.key === "Escape") closeWin();
  if (e.key === "Tab") {
    const f = [...document.querySelectorAll(".win button:not(:disabled), .win input, .win select")], at = f.indexOf(document.activeElement), to = e.shiftKey ? (at <= 0 ? f.length - 1 : -1) : at === f.length - 1 || at < 0 ? 0 : -1;
    if (to >= 0 && f[to]) { e.preventDefault(); f[to].focus(); }
  }
});

// ── действия ──
async function refresh() { st = await call("getState"); render(); }
async function save(patch) {
  await run(async () => { await call("saveSettings", patch); await refresh(); });
}
async function toggleLive() { await run(() => call("toggleLive")); setTimeout(() => run(refresh), 700); }
function readPicture() {
  if (st.ai.why) { openWin("ai"); return toast("Сначала выбери ИИ, который понимает картинки."); }
  run(() => call("translatePicture"));
}
async function tryEngine() {
  await run(() => call("tryEngine"));
  await refresh();
}
async function findAi() {
  $("aiNote").textContent = "Ищу…";
  await run(async () => { await call("findAi"); await refresh(); });
}
async function pullAi(model) { await run(() => call("pullAi", { model })); await refresh(); }
async function addProfile(a) { await run(() => call("addProfile", a)); openProfile = a.exe; await refresh(); }
async function saveProfile(exe, patch) { await run(() => call("saveProfile", { exe, patch })); await refresh(); }
async function delProfile(exe) { await run(() => call("delProfile", { exe })); openProfile = ""; await refresh(); }
function profileRule(exe, del) {
  const p = st.settings.profiles.find((x) => x.exe === exe);
  if (del !== undefined) return saveProfile(exe, { glossary: p.glossary.filter((_, i) => i !== del) });
  const from = $("pgFrom").value.trim();
  if (from) return saveProfile(exe, { glossary: [...p.glossary.filter((g) => g.from.toLowerCase() !== from.toLowerCase()), { from, to: $("pgTo").value.trim() }] });
}
function addRule() {
  const from = $("gFrom").value.trim(), to = $("gTo").value.trim();
  if (from) save({ glossary: [...st.settings.glossary.filter((r) => r.from.toLowerCase() !== from.toLowerCase()), { from, to }] });
}
async function loadHistory() { hist = await run(() => call("getHistory", { q: histQ.q, app: histQ.app, n: histQ.n })) || hist; renderHistory(); }
async function delHistory(id) { askClear = false; await run(() => call("delHistory", id ? { id } : { all: true })); await loadHistory(); st.counts.history = hist.total; renderPage(); }
const saved = (file) => { if (file) { toast(`Сохранено: ${file}`); run(() => call("openDocs")); } };
async function exportHistory() { saved(await run(() => call("exportHistory", { q: histQ.q, app: histQ.app }))); }
async function exportWords() { saved(await run(() => call("exportWords"))); }
async function loadWords() { vocab = await run(() => call("getWords")) || vocab; renderWords(); }
async function answer(knew) { await run(() => call("answerWord", { id: vocab.quiz.id, knew })); shownAnswer = false; await loadWords(); }
function pickOption(el, o) {
  const right = o === vocab.quiz.text;
  document.querySelectorAll("#quiz .btn").forEach((b) => { b.disabled = true; if (b.textContent === vocab.quiz.text) b.classList.add("good"); });
  if (!right) el.classList.add("bad");
  setTimeout(() => answer(right), right ? 700 : 1800);
}
async function delWord(id) { await run(() => call("delWord", { id })); await loadWords(); }
async function installPack() { await run(() => call("installOcr", { tag: $("packSel").value })); await refresh(); }
async function createCommand() {
  await run(async () => { const r = await call("createCommand"); toast(r.added ? "Команда добавлена. Перезапусти Astra." : "Команда уже есть."); });
  await refresh();
}

// Сочетание собирается кнопками и списком, без нажатия клавиш: внутри Astra страница их не
// получает, а Ctrl+A и подобные выделяли всю страницу
const MOD_NAMES = ["Ctrl", "Alt", "Shift", "Win"];
const KEY_LIST = [...[..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"], ...[..."0123456789"], ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`), "Space", "`", "Insert", "Delete", "Home", "End", "PageUp", "PageDown", "Pause", "PrintScreen", "Up", "Down", "Left", "Right", ...Array.from({ length: 10 }, (_, i) => `Num${i}`)];
function splitCombo(value) {
  const parts = (value || "").split("+").map((p) => p.trim()).filter(Boolean), is = (a) => MOD_NAMES.find((m) => m.toLowerCase() === a.toLowerCase());
  const key = parts.find((p) => !is(p)) || "";
  return { mods: parts.map(is).filter(Boolean), key: KEY_LIST.find((k) => k.toLowerCase() === key.toLowerCase()) || key.toUpperCase() };
}
function renderHotkey(el, value) {
  const { mods, key } = splitCombo(value), k = el.dataset.hk, id = HOTKEYS.find((h) => h[0] === k)[1];
  el.classList.toggle("bad", (st.failedHotkeys || []).includes(id));
  el.innerHTML = MOD_NAMES.map((m) => `<button class="mod${mods.includes(m) ? " on" : ""}" aria-pressed="${mods.includes(m)}" data-mod="${m}"${key ? "" : " disabled"}>${m}</button>`).join("") + `<select aria-label="Клавиша"><option value="">выкл</option>${KEY_LIST.map((x) => `<option value="${esc(x)}"${x === key ? " selected" : ""}>${esc(x)}</option>`).join("")}</select>`;
  const commit = (m, next) => {
    if (!next) return save({ [k]: "" });
    // буква или цифра без Ctrl/Alt/Win сломала бы обычный набор текста
    if (/^[A-Z0-9]$/.test(next) && !m.some((x) => x !== "Shift")) { m = ["Ctrl", "Alt", ...m.filter((x) => x === "Shift")]; toast("Буква без Ctrl или Alt мешала бы печатать, поэтому добавлены Ctrl+Alt."); }
    const combo = [...MOD_NAMES.filter((x) => m.includes(x)), next].join("+"), same = HOTKEYS.find((h) => h[0] !== k && st.settings[h[0]] === combo);
    if (same) { toast(`${combo} уже занято: «${same[2]}».`); return renderHotkey(el, value); }
    save({ [k]: combo });
  };
  el.querySelectorAll("[data-mod]").forEach((b) => { b.onclick = () => commit(mods.includes(b.dataset.mod) ? mods.filter((x) => x !== b.dataset.mod) : [...mods, b.dataset.mod], key); });
  el.querySelector("select").onchange = (e) => commit(mods.length || !e.target.value ? mods : ["Ctrl", "Alt"], e.target.value);
}

refresh().catch((e) => { $("top").innerHTML = `<div class="err">${esc(e.message)}</div>`; });
// Наверху и на плитках всё свежее; открытое окно перерисовывается, только когда в нём что-то идёт и в нём не печатают
setInterval(async () => {
  if (document.hidden || !st) return;
  const typing = document.querySelector("#win input:focus, #win select:focus"), was = JSON.stringify([st.ai.trial, st.ocrInstall, st.ai.pull.state, st.live, st.paused, st.languages.length, st.recentApps.length]);
  try { st = await call("getState"); } catch { return; }
  renderPage();
  if ($("pullNote")) $("pullNote").textContent = pullText();
  if (win && !typing && was !== JSON.stringify([st.ai.trial, st.ocrInstall, st.ai.pull.state, st.live, st.paused, st.languages.length, st.recentApps.length])) renderWin();
}, 2500);
