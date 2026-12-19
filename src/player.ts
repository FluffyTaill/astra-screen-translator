// Плеер с озвучкой: видео YouTube в отдельном окне — официальный встроенный плеер YouTube
// (IFrame API) на странице, которую отдаёт сам плагин с 127.0.0.1. Плагин видит, на какой секунде
// видео, и может поставить его на паузу, пока звучит перевод, а потом продолжить с конца фразы.
// Видео не скачивается и субтитры YouTube не трогаются: звук слушают субтитры звука.
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";

// https://youtu.be/ID, youtube.com/watch?v=ID, /shorts/ID, /embed/ID, /live/ID или сам ID
export function videoId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.replace(/^(www|m|music)\./, "");
  let id = "";
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0];
  else if (host === "youtube.com" || host === "youtube-nocookie.com") id = u.searchParams.get("v") || (u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/) || [])[1] || "";
  return /^[\w-]{11}$/.test(id) ? id : null;
}
// с какой секунды начать: ?t=90, ?t=1m30s, &start=90
export function startAt(input: string): number {
  try {
    const u = new URL(/^https?:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`);
    const t = u.searchParams.get("t") || u.searchParams.get("start") || "";
    const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    return m ? (+(m[1] || 0)) * 3600 + (+(m[2] || 0)) * 60 + (+(m[3] || 0)) : 0;
  } catch { return 0; }
}

export interface PlayerState { open: boolean; videoId: string; time: number; at: number; playing: boolean; rate: number; title: string; error: string; ended: boolean }

const PAGE = (id: string, start: number, token: string) => `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Видео с озвучкой</title>
<meta name="referrer" content="strict-origin-when-cross-origin">
<style>html,body{margin:0;height:100%;background:#0e0f14;color:#eef;font:15px 'Segoe UI',sans-serif;overflow:hidden}
#wrap{position:absolute;inset:0 0 86px 0}#p{width:100%;height:100%}
#bar{position:absolute;left:0;right:0;bottom:0;height:86px;display:flex;flex-direction:column;justify-content:center;padding:0 18px;box-sizing:border-box;background:#161823;border-top:1px solid #2a2d3d}
#sub{font-size:19px;line-height:1.3;max-height:52px;overflow:hidden}#note{font-size:12px;color:#99a;margin-top:4px}
#go{position:absolute;inset:0 0 86px 0;display:flex;align-items:center;justify-content:center;background:rgba(10,11,16,.72);cursor:pointer}#go button{font:600 20px 'Segoe UI',sans-serif;padding:16px 28px;border:0;border-radius:14px;background:#4f7cff;color:#fff;cursor:pointer}
#err{display:none;position:absolute;inset:0;align-items:center;justify-content:center;text-align:center;padding:30px;background:#0e0f14;font-size:17px}</style></head>
<body><div id="wrap"><div id="p"></div></div><div id="bar"><div id="sub">Загружаю видео…</div><div id="note">Пока звучит перевод, видео стоит на паузе. Своя пауза и перемотка работают как обычно.</div></div><div id="go"><button id="goBtn">▶ Смотреть с озвучкой</button></div><div id="err"></div>
<script>
const T=${JSON.stringify(token)},ID=${JSON.stringify(id)},START=${Number(start) || 0};let P=null,last=0,started=false;
const post=(s)=>fetch('/state?t='+T,{method:'POST',body:JSON.stringify(s)}).catch(()=>{});
function report(){if(!P||!P.getCurrentTime)return;const st=P.getPlayerState();if(st===1&&P.isMuted&&P.isMuted()){P.unMute();P.setVolume(Math.max(P.getVolume(),60));}if(st===1&&!started){started=true;document.getElementById('sub').textContent='Слушаю видео… перевод появится здесь и прозвучит голосом.';}post({time:P.getCurrentTime(),playing:st===1,ended:st===0,rate:P.getPlaybackRate(),title:(P.getVideoData&&P.getVideoData().title)||''});}
window.onYouTubeIframeAPIReady=()=>{P=new YT.Player('p',{videoId:ID,host:'https://www.youtube.com',playerVars:{autoplay:0,start:START,rel:0,playsinline:1,origin:location.origin},
  events:{onReady:()=>{report();document.getElementById('sub').textContent='Нажми «Смотреть с озвучкой» — дальше паузы и продолжение плагин делает сам.';},onStateChange:()=>report(),
  onError:(e)=>{const m={2:'Неверная ссылка на видео.',5:'Это видео не играет во встроенном плеере.',100:'Видео удалено или скрыто.',101:'Автор запретил показывать это видео вне YouTube. Открой его на YouTube и включи субтитры звука (Ctrl+Alt+H) — озвучка будет без паузы.',150:'Автор запретил показывать это видео вне YouTube. Открой его на YouTube и включи субтитры звука (Ctrl+Alt+H) — озвучка будет без паузы.',153:'YouTube не принял плеер. Открой видео на YouTube и включи субтитры звука (Ctrl+Alt+H).'}[e.data]||('Ошибка плеера '+e.data);
   const x=document.getElementById('err');x.textContent=m;x.style.display='flex';post({error:m});}}});};
function showGo(t){const g=document.getElementById('go');document.getElementById('goBtn').textContent=t;g.style.display='flex';}
document.getElementById('go').onclick=()=>{document.getElementById('go').style.display='none';if(P&&P.playVideo){P.unMute();P.playVideo();}};
setInterval(report,500);
const ev=new EventSource('/events?t='+T);
ev.onmessage=(m)=>{const c=JSON.parse(m.data);if(!P||!P.pauseVideo)return;
  if(c.op==='pause')P.pauseVideo();
  else if(c.op==='play'){if(typeof c.seek==='number')P.seekTo(Math.max(0,c.seek),true);P.playVideo();
    // браузер может не дать продолжить без нажатия — тогда снова кнопка
    setTimeout(()=>{if(P.getPlayerState()!==1){P.playVideo();setTimeout(()=>{if(P.getPlayerState()!==1)showGo('▶ Продолжить');},900);}},700);}
  else if(c.op==='sub'){document.getElementById('sub').textContent=c.text;}
  else if(c.op==='note'){document.getElementById('note').textContent=c.text;}
  report();};
window.addEventListener('beforeunload',()=>navigator.sendBeacon('/state?t='+T,JSON.stringify({closed:true})));
</script><script src="https://www.youtube.com/iframe_api"></script></body></html>`;

export class Player {
  private server: http.Server | null = null;
  private port = 0;
  private token = randomBytes(16).toString("hex");
  private clients = new Set<http.ServerResponse>();
  private start = 0;
  state: PlayerState = { open: false, videoId: "", time: 0, at: 0, playing: false, rate: 1, title: "", error: "", ended: false };
  onState: (s: PlayerState) => void = () => {};
  onClosed: () => void = () => {};

  private listen(): Promise<void> {
    if (this.server) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => this.handle(req, res));
      srv.on("error", reject);
      srv.listen(0, "127.0.0.1", () => { this.port = (srv.address() as { port: number }).port; this.server = srv; resolve(); });
    });
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.searchParams.get("t") !== this.token) { res.writeHead(403).end(); return; }
    if (u.pathname === "/player") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "strict-origin-when-cross-origin" });
      res.end(PAGE(this.state.videoId, this.start, this.token));
    } else if (u.pathname === "/events") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write(": ok\n\n");
      this.clients.add(res);
      req.on("close", () => this.clients.delete(res));
    } else if (u.pathname === "/state" && req.method === "POST") {
      let body = "";
      req.on("data", (d) => { body += d; if (body.length > 10_000) req.destroy(); });
      req.on("end", () => {
        res.writeHead(204).end();
        let s: Partial<PlayerState> & { closed?: boolean };
        try { s = JSON.parse(body); } catch { return; }
        if (s.closed) { this.state.open = false; this.onClosed(); return; }
        if (typeof s.time === "number") Object.assign(this.state, { time: s.time, at: Date.now(), playing: !!s.playing, ended: !!s.ended, rate: Number(s.rate) || 1, title: String(s.title || this.state.title).slice(0, 200) });
        if (s.error) this.state.error = String(s.error).slice(0, 300);
        this.onState(this.state);
      });
    } else res.writeHead(404).end();
  }

  // секунда видео прямо сейчас (между отчётами страницы — по часам)
  now() {
    const s = this.state;
    return s.playing ? s.time + ((Date.now() - s.at) / 1000) * s.rate : s.time;
  }

  send(cmd: Record<string, unknown>) {
    const line = `data: ${JSON.stringify(cmd)}\n\n`;
    for (const c of this.clients) c.write(line);
  }

  async open(input: string): Promise<string> {
    const id = videoId(input);
    if (!id) throw new Error("Это не похоже на ссылку на видео YouTube.");
    await this.listen();
    this.start = startAt(input);
    Object.assign(this.state, { open: true, videoId: id, time: this.start, at: Date.now(), playing: false, title: "", error: "", ended: false });
    const url = `http://127.0.0.1:${this.port}/player?t=${this.token}`;
    // отдельное окно Edge без вкладок и адресной строки; нет Edge — обычный браузер
    const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
      .map((d) => path.join(d!, "Microsoft", "Edge", "Application", "msedge.exe")).find((f) => fs.existsSync(f));
    if (edge) spawn(edge, [`--app=${url}`, "--window-size=1100,720", "--autoplay-policy=no-user-gesture-required"], { detached: true, stdio: "ignore" }).unref();
    else spawn("cmd.exe", ["/c", "start", "", url], { detached: true, stdio: "ignore", windowsHide: true }).unref();
    return id;
  }

  close() {
    this.send({ op: "pause" });
    this.state.open = false;
    for (const c of this.clients) c.end();
    this.clients.clear();
  }
}
