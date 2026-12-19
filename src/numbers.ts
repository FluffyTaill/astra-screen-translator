// Числа и суммы словами по-русски: голос Astra читает цифры криво («150 ₽» звучит как набор
// символов), поэтому всё, что она произносит, сначала переводится в слова с нужными окончаниями.

const ONES_M = ["", "один", "два", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const ONES_F = ["", "одна", "две", "три", "четыре", "пять", "шесть", "семь", "восемь", "девять"];
const TEENS = ["десять", "одиннадцать", "двенадцать", "тринадцать", "четырнадцать", "пятнадцать", "шестнадцать", "семнадцать", "восемнадцать", "девятнадцать"];
const TENS = ["", "", "двадцать", "тридцать", "сорок", "пятьдесят", "шестьдесят", "семьдесят", "восемьдесят", "девяносто"];
const HUNDREDS = ["", "сто", "двести", "триста", "четыреста", "пятьсот", "шестьсот", "семьсот", "восемьсот", "девятьсот"];

export function plural(n: number, one: string, few: string, many: string) {
  const a = Math.abs(n) % 100, b = a % 10;
  return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
}

function triple(n: number, fem: boolean) {
  const out: string[] = [];
  const h = Math.floor(n / 100), t = Math.floor((n % 100) / 10), u = n % 10;
  if (h) out.push(HUNDREDS[h]);
  if (t === 1) out.push(TEENS[u]);
  else {
    if (t) out.push(TENS[t]);
    if (u) out.push((fem ? ONES_F : ONES_M)[u]);
  }
  return out.join(" ");
}

// 1 → «один» (или «одна» для женского рода), 2501 → «две тысячи пятьсот один»
export function numberWords(n: number, fem = false): string {
  n = Math.floor(Math.abs(n));
  if (n === 0) return "ноль";
  if (n >= 1e12) return String(n);
  const groups: [number, boolean, [string, string, string] | null][] = [
    [Math.floor(n / 1e9) % 1000, false, ["миллиард", "миллиарда", "миллиардов"]],
    [Math.floor(n / 1e6) % 1000, false, ["миллион", "миллиона", "миллионов"]],
    [Math.floor(n / 1e3) % 1000, true, ["тысяча", "тысячи", "тысяч"]],
    [n % 1000, fem, null]
  ];
  const out: string[] = [];
  for (const [g, f, names] of groups) {
    if (!g) continue;
    // «тысяча пятьсот», а не «одна тысяча пятьсот» — так говорят вслух
    if (!(g === 1 && names)) out.push(triple(g, f));
    if (names) out.push(plural(g, ...names));
  }
  return out.join(" ");
}

// Валюта: [один, два, пять] и род
const CURRENCY: Record<string, [string, string, string, boolean]> = {
  RUB: ["рубль", "рубля", "рублей", false], "₽": ["рубль", "рубля", "рублей", false],
  USD: ["доллар", "доллара", "долларов", false], $: ["доллар", "доллара", "долларов", false],
  EUR: ["евро", "евро", "евро", false], "€": ["евро", "евро", "евро", false],
  UAH: ["гривна", "гривны", "гривен", true], "₴": ["гривна", "гривны", "гривен", true],
  KZT: ["тенге", "тенге", "тенге", false], "₸": ["тенге", "тенге", "тенге", false],
  BYN: ["белорусский рубль", "белорусских рубля", "белорусских рублей", false], BR: ["белорусский рубль", "белорусских рубля", "белорусских рублей", false],
  GBP: ["фунт", "фунта", "фунтов", false], "£": ["фунт", "фунта", "фунтов", false],
  BITS: ["бит", "бита", "битов", false]
};

// 150 RUB → «сто пятьдесят рублей»; копейки и центы опускаются — на стриме важна сумма
export function moneyWords(amount = 0, currency = "RUB"): string {
  const c = CURRENCY[currency.toUpperCase()] || CURRENCY[currency];
  const n = Math.round(amount) || (amount > 0 ? 1 : 0);
  if (!c) return `${numberWords(n)} ${currency}`.trim();
  return `${numberWords(n, c[3])} ${plural(n, c[0], c[1], c[2])}`;
}

// Слова женского рода после числа: «две подписки», «одна минута»
const FEM_NEXT = /^\s*(подписк|минут|секунд|гривн|тысяч|недел|штук|игр|ставк|копейк)/i;

// Всё, что Astra произнесёт: суммы с валютой, затем остальные числа — словами
export function speakable(text: string): string {
  let t = text;
  // «1 500,50 ₽», «$5», «10 USD»
  t = t.replace(/([$€£₽₴₸])\s?(\d[\d\s ]*(?:[.,]\d+)?)/g, (_, cur, num) => moneyWords(parseNum(num), cur));
  // «1 500» — тысячи через пробел: группы ровно по три цифры
  t = t.replace(/((?:\d{1,3}(?:[  ]\d{3})+|\d+)(?:[.,]\d+)?)\s?(₽|руб\.?|RUB|USD|EUR|UAH|KZT|BYN|GBP|[€$£₴₸])(?![\p{L}])/giu, (_, num, cur) => moneyWords(parseNum(num), /^руб/i.test(cur) ? "RUB" : cur));
  // «20%» → «двадцать процентов»
  t = t.replace(/(\d+)\s?%/g, (_, n) => `${numberWords(Number(n))} ${plural(Number(n), "процент", "процента", "процентов")}`);
  // «3.5» → «три целых пять»
  t = t.replace(/(\d+)[.,](\d+)/g, (_, a, b) => `${numberWords(Number(a), true)} ${plural(Number(a), "целая", "целых", "целых")} ${numberWords(Number(b))}`);
  t = t.replace(/\d+/g, (m, offset: number, whole: string) => numberWords(Number(m), FEM_NEXT.test(whole.slice(offset + m.length))));
  return t.replace(/\s+/g, " ").trim();
}

function parseNum(s: string) {
  return Number(s.replace(/[\s ]/g, "").replace(",", ".")) || 0;
}
