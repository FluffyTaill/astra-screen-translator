// Субтитры звука: своя озвучка, услышанная обратно, и повторы Whisper не становятся новыми фразами.
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const E = require("./.build/echo.cjs");

test("повторы Whisper схлопываются, обычная речь остаётся как есть", () => {
  const c = E.collapseRepeats;
  assert.equal(c("да да да да да да"), "да");
  assert.equal(c("Я иду домой. Я иду домой. Я иду домой."), "Я иду домой.");
  assert.equal(c("thank you thank you thank you thank you so much"), "thank you so much");
  assert.equal(c("Нет, нет, я не пойду."), "Нет, нет, я не пойду.");
  assert.equal(c("The bridge is broken, we need another road."), "The bridge is broken, we need another road.");
  assert.equal(c("  "), "");
});

test("озвученный перевод, услышанный обратно, — эхо; чужая фраза — нет", () => {
  const g = new E.EchoGuard(15000), t0 = 1_000_000;
  g.spoken("Мост разрушен, нам нужно найти другую дорогу до ночи.", t0 + 4000);
  assert.ok(g.isEcho("Мост разрушен. Нам нужно найти другую дорогу до ночи", t0 + 6000));
  assert.ok(g.isEcho("нужно найти другую дорогу до ночи", t0 + 9000), "кусок озвучки");
  assert.ok(!g.isEcho("Follow me, I know a shortcut through the forest.", t0 + 6000));
  assert.ok(!g.isEcho("Пойдём, я знаю короткий путь через лес.", t0 + 6000));
  assert.ok(!g.isEcho("Мост разрушен, нам нужно найти другую дорогу до ночи.", t0 + 4000 + 16000), "через 15 с после озвучки — уже не эхо");
  g.spoken("Да.", t0);
  assert.ok(!g.isEcho("Давай уйдём отсюда, пока не поздно.", t0 + 1000), "короткое «да» не глушит всё подряд");
});

test("одна и та же фраза дважды подряд пропускается, через время — снова видна", () => {
  const r = new E.RepeatGuard(20000);
  assert.equal(r.seen("Привет всем, это мой канал.", 0), false);
  assert.equal(r.seen("привет всем это мой канал", 3000), true);
  assert.equal(r.seen("А теперь о другом.", 5000), false);
  assert.equal(r.seen("А теперь о другом.", 40000), false);
});

test("очередь озвучки не даёт слушать, пока говорит, и сообщает, что сказала", async () => {
  const V = require("./.build/voices.cjs");
  const log = [];
  const d = new V.Dubber({ dataDir: os.tmpdir(), astraSay: async () => {}, winSay: async () => 300, winStop() {}, duck() {},
    hold: (on) => log.push(["hold", on]), said: (t, until) => log.push(["said", t, until > Date.now()]), log() {} });
  d.voice = "win:Irina";
  d.add("Первая фраза.");
  await d.whenIdle();
  await new Promise((r) => setTimeout(r, 800));
  assert.deepEqual(log, [["hold", true], ["said", "Первая фраза.", true], ["hold", false]]);
  log.length = 0;
  d.add("Вторая.");
  d.stop();
  assert.deepEqual(log.at(-1), ["hold", false], "«стоп» всегда отпускает слушание");
  d.close();
});

test("слушатель: удержание от нескольких сторон и ожидание тишины без процесса", async () => {
  const H = require("./.build/hearing.cjs");
  const l = new H.Listener(), sent = [];
  l.send = (m) => sent.push(m);
  l.hold("dub", true); l.hold("watch", true); l.hold("dub", false);
  assert.equal(l.held, true);
  l.hold("watch", false);
  assert.deepEqual(sent, [{ hold: true }, { hold: false }]);
  const t0 = Date.now();
  await l.quiet(5000);
  assert.ok(Date.now() - t0 < 100, "без распознавания ждать нечего");
});

// Настоящий звук: включи ST_LIVE=1. Говорит голос Windows через колонки, распознавание слушает их.
test("живой звук: пока озвучка держит слушание, её речь не распознаётся", { skip: !process.env.ST_LIVE, timeout: 240_000 }, async () => {
  const H = require("./.build/hearing.cjs");
  assert.ok(H.ready("small"), "нужна установленная модель «Точная»");
  const l = new H.Listener(), heard = [];
  l.onHeard = (h) => { if (h.final) heard.push(h.text); };
  await l.start("small", "speakers", "auto", path.join(os.tmpdir(), "st-live"));
  const say = (voice, text) => new Promise((r) => {
    const ps = `Add-Type -AssemblyName System.Speech; $s=New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.SelectVoice('${voice}'); $s.Speak('${text}')`;
    spawn("powershell.exe", ["-NoProfile", "-Command", ps], { windowsHide: true }).on("exit", r);
  });
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  await say("Microsoft Zira Desktop", "The bridge is broken, we need to find another road.");
  l.hold("dub", true);
  await say("Microsoft Irina Desktop", "Мост разрушен, нам нужно найти другую дорогу.");
  l.hold("dub", false);
  await say("Microsoft Zira Desktop", "Follow me, I know a shortcut through the forest.");
  // ожидание тишины: звук начнётся через секунду, затихнет — тогда ответ
  l.hold("watch", true);
  const t0 = Date.now(), q = l.quiet(6000, 700, 30000);
  setTimeout(() => void say("Microsoft Irina Desktop", "Это озвучка, она звучит с опозданием."), 1000);
  await q;
  const waited = Date.now() - t0;
  l.hold("watch", false);
  await pause(15000);
  l.stop();
  console.log("heard:", heard, "quiet after", waited, "ms");
  assert.ok(heard.some((t) => /bridge/i.test(t)) && heard.some((t) => /shortcut|forest/i.test(t)), heard.join(" | "));
  assert.ok(!heard.some((t) => /[а-яё]/i.test(t)), "русская озвучка не услышана: " + heard.join(" | "));
  assert.ok(waited > 2500, `тишина дождалась конца озвучки (${waited} мс)`);
});
