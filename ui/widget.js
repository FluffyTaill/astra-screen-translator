// Виджет на главном экране Astra: субтитры, перевод области, последняя фраза, слова на сегодня.
const wesc = (x) => String(x ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const SAMPLE = { live: true, paused: false, last: { src: "The bridge is out.", text: "Моста больше нет." }, to: "ru", engine: "Google", note: "", profile: "", due: 4, words: 20, hotkeys: {} };
let ctx = { formatId: "card", preview: new URLSearchParams(location.search).has("sample"), active: true }, s = null, err = "", busy = false;
const off = () => (busy || ctx.preview || !ctx.active ? "disabled" : "");
const ic = (id) => `<span class="ic" style="--h:${ICON_HUE[id]}">${iconSvg(id)}</span>`;
// сначала всё, потом проще, пока не поместится
function draw() {
  const el = document.getElementById("w");
  for (let k = 0; k < 4; k++) {
    paint(el, k);
    if (el.scrollHeight <= el.clientHeight + 1) return;
  }
}
function paint(el, plain) {
  if (!s) return void (el.innerHTML = err ? `<div class="sub">${wesc(err)}</div>` : "");
  const state = s.live ? (s.paused ? "на паузе" : "включены") : "выключены";
  if (ctx.formatId === "icon") return void (el.innerHTML = `<button class="icon ${s.live ? "on" : ""}" ${off()} onclick="act('toggleLive')" title="Субтитры ${state}" aria-pressed="${s.live}">${ic("live")}<span>${s.live ? "Вкл" : "Субтитры"}</span></button>`);
  el.innerHTML = `<div class="head">${ic("logo")}<span><b>${wesc(s.engine)} → ${wesc(s.to.toUpperCase())}</b><span class="sub">${s.profile ? `🎮 ${wesc(s.profile)} · ` : ""}субтитры ${state}</span></span></div>
    ${s.last && plain < 3 ? `${plain < 1 ? `<div class="sub" title="${wesc(s.last.src)}">${wesc(s.last.src)}</div>` : ""}<div class="say ${plain > 1 ? "one" : ""}" title="${wesc(s.last.text)}">${wesc(s.last.text)}</div>` : ""}
    ${s.due && plain < 1 ? `<div class="sub">🎓 слов повторить: ${s.due}</div>` : ""}${err ? `<div class="sub">${wesc(err)}</div>` : ""}
    <div class="row"><button class="${s.live ? "on" : ""}" ${off()} onclick="act('toggleLive')">${s.live ? "Выключить" : "Субтитры"}</button><button ${off()} onclick="act('translateRegion')">Область</button></div>`;
}
async function load() {
  if (ctx.preview) s = SAMPLE;
  else try { s = await window.astra.callBackend("widgetState", {}); err = ""; } catch { err = "Плагин не отвечает"; }
  draw();
}
async function act(m) {
  if (busy || ctx.preview || !ctx.active) return;
  busy = true;
  draw();
  try { await window.astra.callBackend(m, {}); } catch { err = "Плагин не отвечает"; }
  setTimeout(() => { busy = false; load(); }, 700);
}
addEventListener("resize", () => draw());
(async () => {
  try {
    ctx = { ...ctx, ...(await window.astra.widget.getContext()) };
    const stop = window.astra.widget.onContextChange((c) => { ctx = { ...ctx, ...c }; draw(); });
    addEventListener("pagehide", () => stop?.(), { once: true });
  } catch { /* открыт вне Astra */ }
  await load();
  setInterval(() => !document.hidden && !busy && !ctx.preview && ctx.active && load(), 3000);
})();
