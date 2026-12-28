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
let st = null, win = "", hist = null, vocab = null, fonts = null, openProfile = "", shownAnswer = false, askClear = false;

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
  ["hotkeyChat", "chat", "Перевести то, что пишешь", "текст в поле заменяется переводом"], ["hotkeyRepeat", "repeat", "Повторить последнюю область", "то же место ещё раз, без выделения"],
  ["hotkeyExplain", "explain", "Объяснить перевод", "шутка, сленг, отсылка: рассказывает ИИ"], ["hotkeyAloud", "aloud", "Озвучить последний перевод", "голосом Astra; ещё раз: остановить"], ["hotkeyOriginal", "original", "Озвучить оригинал", "голосом Windows на его языке"],
  ["hotkeyHear", "hear", "Субтитры звука вкл/выкл", "переводит речь, которая звучит на ПК"]];
const auto = () => `Автоматически${st.languages.length ? ` (${st.languages.map((l) => l.name.split(" ")[0]).join(", ")})` : ""}`;
const ocrLangs = () => [["auto", auto()], ...st.languages.map((l) => [l.tag, l.name])];

function keysWin() {
  return card(`${hint("Нажми «Изменить» и зажми любые клавиши: одну или до четырёх сразу, можно боковые кнопки мыши. Запомнится то, что было нажато вместе. Esc отменяет.")}<div class="keys">${HOTKEYS.map(([k, , t, h]) => `<div class="key"><div><b>${t}</b><span class="muted">${h}</span></div><div class="hk">${hotkeyRow(k)}</div>${st.warnings[k] ? `<div class="warn-line">${esc(st.warnings[k])}</div>` : ""}</div>`).join("")}</div>`);
}
function langsWin() {
  const s = st.settings, langs = ocrLangs();
  if (!langs.some(([v]) => v === s.ocrLang)) langs.push([s.ocrLang, s.ocrLang]);
  return card(`${select("ocrLang", "Язык текста на экране", langs)}${select("to", "Переводить на", TARGETS)}
    ${toggle("enhance", "Улучшать картинку для игровых шрифтов", "читает ещё контрастную и чёрно-белую копию снимка: бледный, мелкий и обведённый текст. Чуть медленнее")}`);
}
const strictLocal = () => !!st.privacy?.strict;
function privacyCard() {
  const mode = st.settings.privacyMode || "auto", strict = strictLocal();
  return card(`<h3 style="margin-top:0">Куда уходит текст?</h3>
    <div class="${strict ? "okbox" : "notice"}">${strict ? "Только на этом ПК · облако заблокировано" : mode === "hybrid" ? st.settings.fallback ? "Локальный ИИ + облачный резерв разрешён" : "Локальный ИИ · резерв выключен" : "Автоматически · выбранный облачный переводчик может получать распознанный текст"}</div>
    <div class="row" style="margin-top:10px">
      <button class="btn ${mode === "auto" ? "on" : ""}" onclick="save({privacyMode:'auto'})">Автоматически</button>
      <button class="btn ${mode === "local" ? "on" : ""}" onclick="save({privacyMode:'local'})">Только на этом ПК</button>
    </div>
    <p class="muted">Автоматически: Google/DeepL/облачный ИИ работают как раньше. Если выбран локальный ИИ, облако запрещено. «Только на этом ПК» требует локальный ИИ по адресу localhost и перекрывает профили, все субтитры, словарь и чтение картинок.</p>
    <div class="notice">Если разрешишь резерв, при сбое локального ИИ распознанный текст будет отправляться в DeepL (если есть ключ), Google или MyMemory. Картинки резервным сервисам не отправляются.
      <div class="row" style="margin-top:8px"><button class="btn ${mode === "hybrid" ? "on" : ""}" onclick="save({privacyMode:'hybrid',fallback:true})">${mode === "hybrid" && st.settings.fallback ? "Облачный резерв разрешён" : "Разрешить облачный резерв"}</button></div>
    </div>
    ${strict ? '<p class="muted">Локальный ИИ должен сам работать без облака. Голос Astra и выдача текста её ИИ отключены; голоса Windows/Silero доступны. Скачивание моделей по запросу и сам YouTube по-прежнему используют интернет.</p>' : ''}
    <button class="btn" onclick="openWin('${win === "ai" ? "engine" : "ai"}')">${win === "ai" ? "Настройки переводчика" : "Настроить локальный ИИ"}</button>`);
}
function engineWin() {
  const s = st.settings, T = st.ai.trial;
  return privacyCard() + card(`${st.privacy?.localFirst && s.privacyMode !== "auto" ? `<div class="okbox">Используется локальный ИИ: ${esc(st.ai.name)}${st.ai.model ? " · " + esc(st.ai.model) : ""}. Обычный переводчик сохранён для автоматического режима.</div>` : select("engine", "Переводчик", [["google", "Google: бесплатно, без ключа"], ["deepl", "DeepL: нужен ключ"], ["ai", "ИИ: понимает контекст"]])}
    ${s.engine === "deepl" && !st.privacy?.localFirst ? `<label class="sw"><span>Ключ DeepL<br><span class="muted">бесплатный: deepl.com/pro-api</span></span><input type="password" data-k="deeplKey" placeholder="xxxx:fx" value="${esc(s.deeplKey)}" autocomplete="off"></label>` : ""}
    ${s.engine === "ai" || st.privacy?.localFirst ? `<div class="${st.ai.why ? "notice" : "okbox"}" style="margin-top:12px">${st.ai.why ? st.ai.why === "privacy" ? "Нужна локальная модель и адрес localhost (без cloud)." : "ИИ ещё не готов." : `Переводит ${esc(st.ai.name)}, модель ${esc(st.ai.model)}.`} <button class="btn" onclick="openWin('ai')">Настроить ИИ</button></div>` : ""}
    ${strictLocal() ? '<div class="muted">Облачный резерв и облачные профили не используются, даже если ранее были включены.</div>' : toggle("fallback", "Если переводчик не ответил, взять другой", "по порядку: DeepL (если есть ключ), Google, MyMemory. Кто перевёл, видно в уголке карточки")}
    <div class="row" style="margin-top:14px"><button class="btn primary" onclick="tryEngine()" ${T.state === "running" ? "disabled" : ""}>${T.state === "running" ? "Переводит…" : "Проверить"}</button><span class="muted">«You again? I told you, the bridge is out. Find another way.»</span></div>
    ${T.state === "done" || T.state === "error" ? `<div class="${T.state === "done" ? "okbox" : "err"}" style="margin-top:10px">${esc(T.text)} <span class="muted">· ${(T.ms / 1000).toFixed(1)} с</span></div>` : ""}`);
}
function aiWin() {
  const s = st.settings, A = st.ai, P = A.providers.find((p) => p.id === s.aiProvider), here = (A.found || []).find((f) => f.id === s.aiProvider);
  return privacyCard() + card(`${hint("ИИ переводит с учётом прошлых реплик, имён и тона. Модель со зрением читает рисованный текст. Чтобы исключить отправку распознанного текста в облако, используй локальную модель и режим «Только на этом ПК».")}
    <div class="row"><button class="btn primary" onclick="findAi()">Найти ИИ на этом ПК</button><span class="muted" id="aiNote"></span></div>
    ${A.found ? (A.found.length ? A.found.map((f) => `<div class="line"><b>${esc(f.name)}</b><div class="row" style="margin-top:6px">${f.models.map((m) => `<button class="btn ${s.aiProvider === f.id && A.model === m.name ? "on" : ""}" onclick="save({aiProvider: '${f.id}', aiModel: ${js(m.name)}, aiUrl: ''})">${esc(m.name)}${m.sees ? " 👁" : ""}</button>`).join("") || `<span class="muted">Моделей пока нет.</span>`}</div></div>`).join("") + `<div class="muted" style="margin-top:8px">👁 понимает картинки</div>`
      : `<div class="notice" style="margin-top:10px">Запущенных программ нет. Проще всего поставить Ollama (ollama.com), запустить её и нажать «Найти» ещё раз.</div>`) : ""}
    ${(A.found || []).some((f) => f.id === "ollama") ? `<h3>Скачать модель в Ollama</h3><div class="row">${A.models.map((m) => `<button class="btn" ${A.pull.state === "running" ? "disabled" : ""} onclick="pullAi('${m.name}')">${m.name} <span class="muted">${m.note}</span></button>`).join("")}</div>
      <div id="pullNote" class="muted" style="margin-top:8px">${pullText()}</div>` : ""}`) +
  card(`<label class="sw"><span>Какой ИИ</span><select data-k="aiProvider" data-reset="aiModel,aiUrl">${options([["", "не выбран"], ...A.providers.map((p) => [p.id, `${p.name}${p.local ? " · на этом ПК" : ""}`])], s.aiProvider)}</select></label>
    ${P ? `<label class="sw"><span>Модель<br><span class="muted">пусто: ${esc(P.model || "нужно указать")}</span></span><input type="text" data-k="aiModel" list="aiModels" value="${esc(s.aiModel)}" placeholder="${esc(P.model)}" autocomplete="off"></label><datalist id="aiModels">${(here?.models || []).map((m) => `<option value="${esc(m.name)}">`).join("")}</datalist>` : ""}
    ${P && (P.id === "custom" || P.local) ? `<label class="sw"><span>Адрес<br><span class="muted">${P.id === "custom" ? "любой сервер с API как у OpenAI" : "пусто: обычный адрес этой программы"}</span></span><input type="text" data-k="aiUrl" value="${esc(s.aiUrl)}" placeholder="http://localhost:1234/v1" autocomplete="off"></label>` : ""}
    ${P && !P.local ? `<div class="${A.hasKey ? "okbox" : "notice"}" style="margin-top:12px">${A.hasKey ? "Ключ ИИ задан." : "Нужен ключ. Впиши его в Astra: Плагины → Перевод экрана и звука → настройки, поле «Ключ ИИ». Его хранит сама Astra."}</div>` : ""}
    ${s.aiProvider && !A.why && s.engine !== "ai" ? `<div class="row" style="margin-top:12px"><button class="btn primary" onclick="save({engine: 'ai'})">Переводить через ИИ</button></div>` : ""}`) +
  card(`${st.privacy?.localFirst ? '<div class="okbox">Субтитры используют локальный ИИ, настройка быстрого Google не действует. Черновики речи показываются на языке оригинала.</div>' : toggle("liveAi", "Субтитры тоже через ИИ", "фразы появляются медленнее. Выключено: субтитры переводит Google, а области и окна ИИ")}
    ${toggle("visionAuto", "Если Windows не прочитала, показать картинку ИИ", "выделенная область уйдёт выбранному ИИ. Облачному тоже, поэтому выключено, пока не включишь")}`);
}
const pullText = () => { const p = st.ai.pull; return p.state === "running" ? `Скачиваю ${esc(p.model)}: ${p.part}%` : p.state === "done" ? `${esc(p.model)} готова, выбери её выше.` : p.state === "error" ? `Не скачалось: ${esc(p.message)}` : ""; };
const THEMES = [["Тёмная", "#1e1f28", "#f2f2f6"], ["Чёрная", "#000000", "#ffffff"], ["Жёлтым по чёрному", "#0c0c0c", "#ffe14a"], ["Синяя", "#10233f", "#e6f0ff"], ["Бумага", "#fffaf0", "#26231c"], ["Белая", "#ffffff", "#111111"]];
function themeCard() {
  const s = st.settings, look = `background:${s.winBg};color:${s.winText};font-family:${s.winFont ? js(s.winFont).replace(/&quot;/g, "'") + "," : ""}'Segoe UI',sans-serif`;
  return card(`<h3 style="margin-top:0">Цвета и шрифт окон</h3><div class="row">${THEMES.map(([n, bg, t]) => `<button class="btn theme ${s.winBg === bg && s.winText === t ? "on" : ""}" style="background:${bg};color:${t}" onclick="save({winBg: '${bg}', winText: '${t}'})">${n}</button>`).join("")}</div>
    <div class="look" style="${look};opacity:${s.winCard / 100};font-size:${s.fontSize * 1.33}px">Моста больше нет. Ищи другую дорогу.</div>
    <label class="sw"><span>Свой цвет фона</span><input type="color" data-k="winBg" value="${s.winBg}"></label><label class="sw"><span>Свой цвет текста</span><input type="color" data-k="winText" value="${s.winText}"></label>
    ${number("winCard", "Непрозрачность карточки, %", 40, 100)}${number("winSubs", "Непрозрачность субтитров, %", 30, 100)}
    <label class="sw"><span>Шрифт</span><select data-k="winFont">${options([["", "обычный"], ...(fonts || (s.winFont ? [s.winFont] : [])).map((f) => [f, f])], s.winFont)}</select></label>
    <div class="row" style="margin-top:12px"><button class="btn primary" onclick="run(() => call('sampleLook'))">Показать на экране</button><span class="muted">появятся настоящие окна на 8 секунд</span></div>`);
}
async function loadFonts() { fonts = fonts || await run(() => call("getFonts")); if (win === "look") renderWin(); }
function filesWin() {
  const F = st.fileJob, part = F.total ? Math.round((F.done / F.total) * 100) : 0, run_ = F.state === "running";
  return card(`${hint(`Переведёт весь файл субтитров на ${esc(langName(st.settings.to).toLowerCase())}: время и оформление останутся. Переводчик тот же, что выбран для экрана. Подходят .srt, .vtt, .ass и .ssa.`)}
    <div class="drop" id="drop" ondragover="event.preventDefault(); this.classList.add('over')" ondragleave="this.classList.remove('over')" ondrop="dropFile(event)"><b>Перетащи файл сюда</b><div class="muted" style="margin:6px 0 12px">или</div><button class="btn primary" ${run_ ? "disabled" : ""} onclick="run(() => call('pickSubs'))">Выбрать файл</button></div>
    ${run_ ? `<div style="margin-top:14px"><b>${esc(F.name)}</b><div class="bar"><i style="width:${part}%"></i></div><div class="row" style="justify-content:space-between"><span class="muted">${F.done} из ${F.total} реплик</span><button class="btn" onclick="stopFile()">Остановить</button></div></div>` : ""}
    ${F.state === "done" ? `<div class="okbox" style="margin-top:14px">Готово: ${esc(F.out)}</div>` : F.state === "error" || F.state === "stopped" ? `<div class="${F.state === "error" ? "err" : "notice"}" style="margin-top:14px">${esc(F.message)}</div>` : ""}
    <div class="muted" style="margin-top:12px">Выбранный файл: перевод ляжет рядом с ним. Перетащенный: в Документы → Screen Translator. Исходный файл не меняется. Фильм на полторы тысячи реплик через Google занимает пару минут, через ИИ на этом ПК заметно дольше.</div>`);
}
async function dropFile(e) {
  e.preventDefault();
  $("drop").classList.remove("over");
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  if (f.size > 2e6) return toast("Файл больше 2 МБ. Нажми «Выбрать файл», так можно и большой.");
  const b = new Uint8Array(await f.arrayBuffer());
  let s = "";
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  await run(() => call("dropSubs", { name: f.name, data: btoa(s) }));
  await refresh();
}
async function stopFile() { await run(() => call("stopSubs")); await refresh(); }
function lookWin() {
  return card(`${select("place", "Перевод области и окна", [["card", "карточкой рядом"], ["over", "поверх самого текста"]], "поверх: удобно для меню, предметов и надписей")}
    ${number("fontSize", "Размер шрифта", 9, 40)}
    ${number("popupSec", "Скрывать перевод через, сек", 0, 600, 1, "0: по клику. Длинный текст держится дольше; пока мышь над окном, оно не пропадает, колесо прокручивает")}
    ${toggle("showOriginal", "Показывать и оригинал")}${toggle("copy", "Копировать перевод в буфер")}`) + themeCard();
}
// ── субтитры звука: что нужно ПК, установка, настройки ──
const HEAR_LANGS = [["auto", "Определять самой"], ["en", "English"], ["ja", "日本語"], ["ko", "한국어"], ["zh", "中文"], ["de", "Deutsch"], ["fr", "Français"], ["es", "Español"], ["it", "Italiano"], ["pl", "Polski"], ["pt", "Português"], ["tr", "Türkçe"], ["uk", "Українська"], ["ru", "Русский"]];
let needs = null;
async function loadNeeds() { needs = await run(() => call("hearNeeds", { model: st.settings.hearModel })) || needs; if (win === "hear") renderWin(); }
function needsCard() {
  if (!needs) return card(`<span class="muted">Проверяю компьютер…</span>`);
  const mark = (ok) => (ok === true ? "✅" : ok === false ? "❌" : "ℹ️");
  return card(`<h3 style="margin-top:0">Что нужно компьютеру</h3>${needs.map((n) => `<div class="line"><b>${mark(n.ok)} ${esc(n.label)}</b> <span class="muted">· ${esc(n.have)}</span>${n.ok === false ? `<div class="muted" style="margin-top:4px">${esc(n.fix)}${n.link ? ` <button class="btn" onclick="window.open(${js(n.link)})">Открыть python.org</button>` : ""}</div>` : ""}</div>`).join("")}
    <div class="row" style="margin-top:10px"><button class="btn" onclick="loadNeeds()">Проверить снова</button></div>`);
}
function hearWin() {
  const H = st.hear, s = st.settings, P = H.progress, busy = P.state === "running", bad = needs?.some((n) => n.ok === false && n.id !== "ram" && n.id !== "cpu");
  const models = Object.entries(H.models).map(([id, m]) => [id, `${m.name} · ${m.mb >= 1000 ? (m.mb / 1000).toFixed(1) + " ГБ" : m.mb + " МБ"}`]);
  return card(`${hint("Переводит речь, которая звучит на компьютере: видео без субтитров, стрим, голос в игре, созвон. Речь распознаётся прямо на этом ПК. " + (strictLocal() ? "Распознанный текст переводит локальный ИИ, в облако он не отправляется." : "Распознанный текст может уходить выбранному облачному переводчику.") + " Если речь уже на твоём языке, это просто субтитры.")}
    ${H.ready ? `<div class="row" style="margin-bottom:6px"><button class="btn primary" onclick="toggleHear()">${H.on ? "Выключить субтитры звука" : "Включить субтитры звука"}</button><span class="muted">${esc(s.hotkeyHear || "без клавиш")}</span></div>${H.on && H.device ? `<div class="muted">Слушаю: ${esc(H.device)}</div>` : ""}`
      : `<div class="notice">Нужно один раз установить распознавание речи: библиотеки и модель «${esc(H.models[s.hearModel].name)}». Плагин скачает их сам, в свою папку.</div>
      <div class="row" style="margin-top:10px"><button class="btn primary" ${busy || bad ? "disabled" : ""} onclick="hearInstall()">${busy ? "Устанавливаю…" : "Установить"}</button>${bad ? `<span class="muted">сначала то, что отмечено ❌ ниже</span>` : ""}</div>`}
    ${busy ? `<div style="margin-top:12px"><div class="bar"><i style="width:${P.percent}%"></i></div><div class="muted">${esc(P.step)}</div></div>` : ""}
    ${P.state === "error" ? `<div class="err" style="margin-top:10px">${esc(P.message)}</div>` : P.state === "done" && !H.on ? `<div class="okbox" style="margin-top:10px">Установлено. Включай кнопкой выше или ${esc(s.hotkeyHear || "из Astra")}.</div>` : ""}
    ${H.note ? `<div class="notice" style="margin-top:10px">${esc(H.note)}</div>` : ""}`) +
  card(`${select("hearSource", "Что слушать", [["speakers", "Звук компьютера (видео, игры, созвоны)"], ["mic", "Микрофон"]])}
    ${select("hearLang", "Язык речи", HEAR_LANGS, "если знаешь язык, поставь его: распознаёт быстрее и точнее")}
    <label class="sw"><span>Модель распознавания<br><span class="muted">${esc(H.models[s.hearModel].note)}</span></span><select data-k="hearModel">${options(models, s.hearModel)}</select></label>
    <div class="muted" style="margin-top:8px">Переводит тот же переводчик, что и для экрана; окно и место — как у субтитров с экрана. Фраза появляется после короткой паузы в речи, длинная показывается черновиком по ходу.</div>`) + dubCard() + needsCard() +
  card(`<div class="row"><button class="btn" onclick="run(() => call('openHearFolder'))">Открыть папку распознавания</button><span class="muted">чтобы удалить всё — закрой Astra и удали эту папку</span></div>`);
}
// ── озвучка перевода: голос, скорость, приглушение ──
function dubCard() {
  const s = st.settings, D = st.dub, I = D.install, busy = I.state === "running", v = D.voices.find((x) => x.id === s.dubVoice) || D.voices[0];
  const groups = [...new Set(D.voices.map((x) => x.group))];
  const list = groups.map((g) => `<optgroup label="${esc(g)}">${D.voices.filter((x) => x.group === g).map((x) => `<option value="${esc(x.id)}" ${x.id === s.dubVoice ? "selected" : ""}>${esc(x.name)}${x.ready ? "" : " — нужна установка"}</option>`).join("")}</optgroup>`).join("");
  const astraCmd = s.dubVoice === "astra" ? (!D.command.inFile ? `<div class="notice" style="margin-top:10px">Для голоса Astra нужна её команда. <button class="btn primary" onclick="createCommand()">Создать команду</button> <span class="muted">заработает после перезапуска Astra</span></div>`
    : D.command.speed !== s.dubRate ? `<div class="notice" style="margin-top:10px">Скорость в команде Astra — ${D.command.speed}%, а здесь ${s.dubRate}%. <button class="btn primary" onclick="createCommand()">Обновить команду</button> <span class="muted">потом перезапусти Astra</span></div>`
    : !D.command.listening ? `<div class="notice" style="margin-top:10px">Команда создана. Перезапусти Astra, чтобы она её услышала.</div>` : "") : "";
  return card(`<h3 style="margin-top:0">Озвучка перевода</h3>${hint("Перевод не только показывается, но и звучит голосом — как закадровый перевод. Пока говорит голос, браузер и плееры звучат тише.")}
    ${toggle("dubOn", "Озвучивать субтитры звука", "работает вместе с субтитрами звука; включай их той же клавишей")}
    <label class="sw"><span>Голос<br><span class="muted">${esc(v?.note || "")}</span></span><select data-k="dubVoice">${list}</select></label>
    ${v && !v.ready && v.id.startsWith("silero:") ? `<div class="notice" style="margin-top:6px">Голоса Silero — лучший русский голос на этом ПК. Скачается PyTorch (~200 МБ) и голоса (145 МБ); если стоит плагин Clear Voice, ничего качать не нужно. <button class="btn primary" ${busy ? "disabled" : ""} onclick="sileroInstall()">${busy ? "Устанавливаю…" : "Установить голоса Silero"}</button></div>` : ""}
    ${busy ? `<div style="margin-top:8px"><div class="bar"><i style="width:${I.percent}%"></i></div><div class="muted">${esc(I.step)}</div></div>` : I.state === "error" ? `<div class="err" style="margin-top:8px">${esc(I.message)}</div>` : ""}
    ${number("dubRate", "Скорость голоса, %", 50, 200, 5, "100 — обычная. Если перевод отстаёт, голос Silero сам немного ускоряется")}
    ${number("dubDuck", "Громкость остальных программ, пока звучит голос, %", 0, 100, 5, "30 — заметно тише; 100 — не трогать; 0 — полная тишина")}
    <div class="row" style="margin-top:12px"><button class="btn primary" ${v && !v.ready ? "disabled" : ""} onclick="run(() => call('dubPreview'))">Прослушать</button><button class="btn" onclick="run(() => call('dubStop'))">Стоп</button>${D.spoken ? `<span class="muted">озвучено фраз: ${D.spoken}${D.dropped ? `, пропущено (не успевала): ${D.dropped}` : ""}</span>` : ""}</div>
    ${strictLocal() && s.dubVoice === "astra" ? '<div class="notice">Локальный режим: голос Astra заблокирован. Выбери Windows или Silero.</div>' : ""}
    ${D.error ? `<div class="err" style="margin-top:8px">${esc(D.error)}</div>` : ""}${astraCmd}`);
}
// ── видео YouTube с озвучкой и умной паузой ──
function watchWin() {
  const W = st.watch, H = st.hear;
  return card(`${hint("Вставь ссылку на видео YouTube — оно откроется в отдельном окне. Когда фраза дослушана, видео встаёт на паузу, звучит перевод, и видео идёт дальше с того же места. Голос не наговаривает поверх следующей реплики и не отстаёт.")}
    ${!H.ready ? `<div class="notice">Плеер слушает звук видео, поэтому сначала нужны субтитры звука. <button class="btn primary" onclick="openWin('hear')">Установить</button></div>` : ""}
    <div class="row" style="margin-top:6px"><input type="text" id="ytUrl" placeholder="https://www.youtube.com/watch?v=…" style="flex:1;min-width:220px" autocomplete="off" onkeydown="if(event.key==='Enter')openWatch()"><button class="btn primary" ${H.ready ? "" : "disabled"} onclick="openWatch()">Открыть с озвучкой</button></div>
    ${W.on ? `<div class="okbox" style="margin-top:10px">Идёт${W.title ? `: <b>${esc(W.title)}</b>` : ""}. Озвучено фраз: ${W.phrases}. <button class="btn" onclick="stopWatch()">Закрыть</button></div>` : ""}
    ${W.error ? `<div class="err" style="margin-top:10px">${esc(W.error)}</div>` : ""}`) +
  card(`<h3 style="margin-top:0">Как это работает</h3><div class="muted">
    • Голос — тот, что выбран в «Субтитры звука» → «Озвучка перевода». Переводчик — тот же, что для экрана.<br>
    • Видео не скачивается: играет официальный плеер YouTube, плагин слушает звук и управляет паузой.<br>
    • Своя пауза и перемотка работают как обычно; если нажал «играть» во время перевода, голос замолчит.<br>
    • Некоторые авторы запрещают показывать видео вне YouTube — такие открой на YouTube и включи субтитры звука (${esc(st.settings.hotkeyHear || "из Astra")}) с озвучкой: будет без паузы.<br>
    • Прямые эфиры тоже работают, но пауза в эфире копит отставание от прямого времени.</div>`);
}
async function openWatch() {
  const url = $("ytUrl").value.trim();
  if (!url) return toast("Вставь ссылку на видео YouTube.");
  const r = await run(() => call("openWatch", { url }));
  if (r) toast(r);
  setTimeout(() => run(refresh), 1500);
}
async function stopWatch() { await run(() => call("stopWatch")); await refresh(); }
async function sileroInstall() { await run(() => call("sileroInstall")); setTimeout(() => run(refresh), 800); }
async function hearInstall() { await run(() => call("hearInstall")); setTimeout(() => run(refresh), 800); }
async function toggleHear() { await run(() => call("toggleHear")); setTimeout(() => run(refresh), 1500); }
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
  const X = st.explaining;
  $("happ").innerHTML = options([["", "все программы"], ...hist.apps.map((a) => [a, a])], histQ.app);
  $("hist").innerHTML = `${hist.list.map((e) => `<div class="line"><div class="row" style="justify-content:space-between"><span class="muted">${new Date(e.at).toLocaleString("ru", { dateStyle: "short", timeStyle: "short" })}${e.app ? ` · ${esc(e.app)}` : ""} · ${KIND[e.kind]}</span><button class="btn" aria-label="Удалить запись" onclick="delHistory('${e.id}')">✕</button></div>
      <div class="muted pre">${esc(e.src)}</div><div class="pre">${esc(e.text)}</div><button class="btn small" onclick="sayText(${js(e.text)})">🔊 Озвучить</button> <button class="btn small" onclick="sayText(${js(e.src)}, 'sayOriginal')">Оригинал</button> <button class="btn small" onclick="explainEntry('${e.id}')">💡 Объяснить</button>${X.id === e.id && X.state !== "idle" ? `<div class="${X.state === "error" ? "err" : "okbox"} pre" style="margin-top:8px">${X.state === "running" ? "Думает…" : esc(X.text)}</div>` : ""}</div>`).join("") || `<div class="muted">${histQ.q || histQ.app ? "Ничего не нашлось." : "Здесь появятся твои переводы."}</div>`}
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
  return card(`${strictLocal() ? '<div class="notice">Локальный режим: голос Astra заблокирован, поскольку голос может работать в облаке. Оригинал читает Windows; для озвучки звука выбери Windows/Silero.</div>' : toggle("aloud", "Astra читает перевод вслух", "область целиком, частями по предложениям")}
    <div class="muted" style="margin-top:10px">Кнопка «Озвучить» есть у каждого перевода: на карточке, под переводом поверх текста и в истории. В субтитрах нажми на саму фразу. С клавиатуры: ${esc(s.hotkeyAloud || "сочетание выключено")}. Второе нажатие останавливает.</div>
    ${s.aloud && st.voiceOff ? `<div class="err" style="margin-top:10px">🔇 Голос Astra выключен. Нажми «Голос» на панели внизу окна Astra.</div>` : ""}
    ${!c.inFile ? `<div class="notice" style="margin-top:10px">Нужна команда Astra. <button class="btn primary" onclick="createCommand()">Создать команду</button> <span class="muted">Заработает после перезапуска Astra.</span></div>`
      : !c.listening ? `<div class="notice" style="margin-top:10px">Команда создана. Перезапусти Astra, чтобы она начала её слушать.</div>` : `<div class="okbox" style="margin-top:10px">Команда работает.</div>`}`) + originalCard();
}
function originalCard() {
  const V = st.voices, I = st.voiceInstall, busy = I.state === "running", have = new Set(V.map((v) => v.tag.split("-")[0])), miss = st.voicePacks.filter((p) => !have.has(p.tag.split("-")[0]));
  return card(`<h3 style="margin-top:0">Голос оригинала</h3>${hint(`Кнопка «Оригинал» читает фразу на её языке голосом Windows, без интернета. Сейчас есть: <b>${esc(V.map((v) => v.name.replace("Microsoft ", "") + " (" + v.tag.split("-")[0].toUpperCase() + ")").join(", ") || "ни одного")}</b>`)}
    ${miss.length ? `<div class="row"><select id="voiceSel" style="flex:1;min-width:180px" aria-label="Язык голоса">${[...miss].sort((a, b) => (b.tag === "en-US") - (a.tag === "en-US")).map((p) => `<option value="${p.tag}">${esc(p.name)}</option>`).join("")}</select><button class="btn primary" ${busy ? "disabled" : ""} onclick="installVoice()">${busy ? "Устанавливаю…" : "Установить голос"}</button></div>` : ""}
    <div class="${I.state === "error" ? "err" : I.state === "done" ? "okbox" : "muted"}" style="margin-top:10px">${I.state === "idle" ? "Windows попросит разрешение администратора и скачает голос с серверов Microsoft." : esc(I.message)}</div>`);
}
async function installVoice() { await run(() => call("installVoice", { tag: $("voiceSel").value })); await refresh(); }
function helpWin() {
  const li = (q, a) => `<div class="line"><b>${q}</b><div class="muted" style="margin-top:4px">${a}</div></div>`;
  return card([li("В игре не видно перевода", "Включи в игре режим «окно без рамки». Поверх полноэкранного режима Windows ничего не показывает."), li("Перевода нет на скриншотах и в OBS", "Так задумано: иначе субтитры читали бы сами себя."),
    li("Текст читается с ошибками", "Выдели область теснее, поставь точный язык текста или нажми «Прочитать картинкой»."), li("Перевод поверх текста стоит неровно", "Windows читает строками: на пёстром фоне и в узких колонках выделяй область поменьше."),
    li("Сочетание не срабатывает", "Если игра запущена от имени администратора, Windows не даёт плагину видеть клавиши: запусти так же и Astra. Иначе попробуй другие клавиши."), li("Куда уходит текст", "В «Переводчик» выбери «Только на этом ПК», чтобы исключить передачу распознанного текста и картинок облаку. Облачный резерв для локального ИИ включается отдельно.")].join(""));
}

const SECTIONS = {
  main: { title: "Перевод", list: {
    keys: { name: "Горячие клавиши", body: keysWin, note: () => esc(st.settings.hotkeyRegion || "выкл"), dot: () => st.failedHotkeys?.length > 0 },
    langs: { name: "Языки", body: langsWin, note: () => `на ${esc(langName(st.settings.to))}` },
    engine: { name: "Переводчик", body: engineWin, note: () => st.privacy?.localFirst ? strictLocal() ? "Только локально" : "Локально + резерв" : ENGINES[st.settings.engine], dot: () => !!st.engineNote },
    ai: { name: "ИИ", body: aiWin, note: () => (st.ai.why ? "не настроен" : esc(st.ai.name)) },
    look: { name: "Как показывать", body: lookWin, note: () => (st.settings.place === "over" ? "поверх текста" : "карточкой"), open: loadFonts },
    subs: { name: "Субтитры с экрана", body: subsWin, note: () => (st.live ? (st.paused ? "на паузе" : "включены") : "выключены") },
    watch: { name: "Видео с озвучкой", body: watchWin, note: () => (st.watch.on ? "идёт" : "YouTube") },
    hear: { name: "Субтитры звука", body: hearWin, note: () => (st.hear.on ? (st.settings.dubOn ? "включены, с озвучкой" : "включены") : st.hear.ready ? (st.settings.dubOn ? "готовы, с озвучкой" : "готовы") : st.hear.progress.state === "running" ? `${st.hear.progress.percent}%` : "не установлены"), open: loadNeeds },
    chat: { name: "Перевод для чата", body: chatWin, note: () => `на ${esc(langName(st.settings.chatTo))}` },
    files: { name: "Файлы субтитров", body: filesWin, note: () => (st.fileJob.state === "running" ? `${st.fileJob.done} из ${st.fileJob.total}` : ".srt, .vtt, .ass") } } },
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
  const s = st.settings, by = st.privacy?.localFirst ? st.ai.name + (strictLocal() ? " · локально" : " · с резервом") : s.engine === "ai" ? st.ai.name : ENGINES[s.engine], prof = s.profiles.find((p) => p.exe === st.profile);
  const big = (id, label, act, key, on) => `<button class="act ${on ? "on" : ""}" style="--h:${ICON_HUE[id]}" onclick="${act}"><span class="badge">${iconSvg(id)}</span><span><b>${label}</b><span class="muted">${esc(key || "без клавиш")}</span></span></button>`;
  return `<section class="hero"><div class="hero-line"><b>${esc(by)} → ${esc(langName(prof?.to || s.to))}</b>${prof ? `<span class="chip">🎮 ${esc(prof.name)}</span>` : ""}${st.live ? `<span class="chip on">${st.paused ? "субтитры на паузе" : "субтитры включены"}</span>` : ""}${st.hear.on ? `<span class="chip on">субтитры звука</span>` : ""}</div>
    <div class="acts">${big("region", "Перевести область", "run(() => call('translateRegion'))", s.hotkeyRegion)}${big("live", st.live ? "Выключить субтитры" : "Субтитры", "toggleLive()", s.hotkeyLive, st.live)}${big("hear", st.hear.on ? "Выключить звук" : "Субтитры звука", st.hear.ready ? "toggleHear()" : "openWin('hear')", s.hotkeyHear, st.hear.on)}${big("picture", "Прочитать картинкой", "readPicture()", s.hotkeyPicture)}</div></section>
    ${st.failedHotkeys?.length ? `<div class="notice">Эти сочетания слушает и другая программа, сработают обе: ${st.failedHotkeys.map((id) => esc(s[HOTKEYS.find((h) => h[1] === id)?.[0]] || id)).join(", ")}. <button class="btn" onclick="openWin('keys')">Выбрать другие</button></div>` : ""}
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
  if ("hearModel" in patch) loadNeeds();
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
async function explainEntry(id) { run(() => call("explainEntry", { id })); st.explaining = { id, state: "running", text: "" }; renderHistory(); }
async function sayText(text, how = "sayText") {
  const why = await run(() => call(how, { text }));
  if (why && why !== "stopped") toast(why);
}
async function createCommand() {
  await run(async () => { const r = await call("createCommand"); toast(r.added ? "Команды добавлены. Перезапусти Astra." : r.updated ? "Скорость в команде обновлена. Перезапусти Astra." : "Команды уже есть."); });
  await refresh();
}

// ── свои клавиши ──
// Внутри Astra страница нажатий не получает, поэтому клавиши записывает помощник плагина
let recording = "";
const KEY_RU = { Space: "Пробел", Mouse3: "Колёсико", Mouse4: "Мышь 4", Mouse5: "Мышь 5", Num0: "Num 0" };
function hotkeyRow(k) {
  const v = st.settings[k], d = st.defaults[k];
  if (recording === k) return `<span class="rec" role="status">Зажми клавиши и отпусти…</span>`;
  return `${v ? v.split("+").map((x) => `<kbd>${esc(KEY_RU[x] || x)}</kbd>`).join("<span class=\"muted\">+</span>") : `<span class="muted">выключено</span>`}
    <button class="btn" ${recording ? "disabled" : ""} onclick="recordKey('${k}')">Изменить</button>${v ? `<button class="btn" ${recording ? "disabled" : ""} onclick="save({${k}: ''})">Выкл</button>` : ""}${v !== d ? `<button class="btn" ${recording ? "disabled" : ""} title="Вернуть ${esc(d)}" aria-label="Вернуть ${esc(d)}" onclick="setKey('${k}', '${esc(d)}')">↺</button>` : ""}`;
}
const sortKeys = (c) => c.split("+").sort().join("+");
function setKey(k, combo) {
  const same = HOTKEYS.find((h) => h[0] !== k && st.settings[h[0]] && sortKeys(st.settings[h[0]]) === sortKeys(combo));
  if (same) return toast(`${combo} уже занято: «${same[2]}».`);
  return save({ [k]: combo });
}
async function recordKey(k) {
  if (recording) return;
  recording = k;
  renderWin();
  const r = await run(() => call("recordKey"));
  recording = "";
  if (r?.combo) await setKey(k, r.combo);
  else if (r) toast(r.why || "Ничего не нажато, всё осталось как было.");
  renderWin();
}

refresh().catch((e) => { $("top").innerHTML = `<div class="err">${esc(e.message)}</div>`; });
// Наверху и на плитках всё свежее; открытое окно перерисовывается, только когда в нём что-то идёт и в нём не печатают
setInterval(async () => {
  if (document.hidden || !st) return;
  const typing = document.querySelector("#win input:focus, #win select:focus"), key = () => JSON.stringify([st.fileJob, st.explaining, st.voiceInstall, st.voices.length, st.ai.trial, st.ocrInstall, st.ai.pull.state, st.live, st.paused, st.languages.length, st.recentApps.length, st.hear.on, st.hear.ready, st.hear.progress, st.hear.note, st.dub.install, st.dub.spoken, st.dub.error, st.dub.silero, st.watch]), was = key();
  try { st = await call("getState"); } catch { return; }
  renderPage();
  if ($("pullNote")) $("pullNote").textContent = pullText();
  if (win && !typing && !recording && was !== key()) renderWin();
}, 2500);
