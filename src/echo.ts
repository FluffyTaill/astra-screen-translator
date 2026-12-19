// Защита субтитров звука от повторов. Распознавание слушает всё, что играет на ПК, и потому слышит
// и собственную озвучку перевода: такая фраза снова переводилась и снова озвучивалась, без конца.
// Ещё Whisper на музыке и шуме любит повторять одно и то же: «да да да да», одна фраза дважды подряд.

const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

// буквенные тройки, чтобы сравнивать фразы на любом языке, не разбирая слов
function grams(s: string): Set<string> {
  const t = ` ${norm(s)} `, g = new Set<string>();
  for (let i = 0; i + 3 <= t.length; i++) g.add(t.slice(i, i + 3));
  return g;
}

/** Насколько одна фраза содержится в другой: 1 — целиком, 0 — ничего общего. */
export function overlap(a: string, b: string): number {
  const x = grams(a), y = grams(b);
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const g of x) if (y.has(g)) both++;
  // короткое («да», «ок») содержится почти в чём угодно: такое считается, только если фразы почти равны
  return Math.min(x.size, y.size) < 10 ? both / Math.max(x.size, y.size) : both / Math.min(x.size, y.size);
}

/** «да да да да», «я пошёл. я пошёл. я пошёл.» → одно повторение. Короткие повторы вроде «нет, нет» оставляет. */
export function collapseRepeats(text: string): string {
  let t = text.replace(/\s+/g, " ").trim();
  // одно и то же предложение подряд
  const sent = t.match(/[^.!?…。！？]+[.!?…。！？]*\s*/g);
  if (sent && sent.length > 1) {
    const kept: string[] = [];
    for (const s of sent) if (!kept.length || norm(kept[kept.length - 1]) !== norm(s) || !norm(s)) kept.push(s);
    t = kept.join("").trim();
  }
  // кусок из 1–6 слов, повторённый три раза и больше
  const words = t.split(" ");
  for (let n = 1; n <= 6; n++) {
    for (let i = 0; i + n * 3 <= words.length; i++) {
      const piece = norm(words.slice(i, i + n).join(" "));
      if (!piece) continue;
      let k = 1;
      while (i + (k + 1) * n <= words.length && norm(words.slice(i + k * n, i + (k + 1) * n).join(" ")) === piece) k++;
      if (k >= 3) { words.splice(i + n, (k - 1) * n); }
    }
  }
  return words.join(" ").trim();
}

/** Что недавно звучало голосом озвучки: распознанная фраза, похожая на это, — эхо, а не новая реплика. */
export class EchoGuard {
  private said: { text: string; until: number }[] = [];
  constructor(private keepMs = 15_000) {}

  /** Озвучка этого текста закончится не раньше `until` (голос Astra может начать с опозданием). */
  spoken(text: string, until: number) {
    this.said.push({ text, until: until + this.keepMs });
    if (this.said.length > 12) this.said.shift();
  }

  isEcho(text: string, now = Date.now()): boolean {
    this.said = this.said.filter((s) => s.until > now);
    return this.said.some((s) => overlap(text, s.text) >= 0.55);
  }

  clear() { this.said = []; }
}

/** Та же фраза второй раз подряд за короткое время — не показываем и не переводим снова. */
export class RepeatGuard {
  private last = "";
  private at = 0;
  constructor(private windowMs = 20_000) {}

  seen(text: string, now = Date.now()): boolean {
    const n = norm(text);
    const dup = !!n && now - this.at < this.windowMs && (n === this.last || (n.length > 12 && overlap(n, this.last) >= 0.9));
    this.last = n;
    this.at = now;
    return dup;
  }

  clear() { this.last = ""; this.at = 0; }
}
