// Перевод с запасными путями: выбранный переводчик, потом те, что работают без него. Тот, кто не
// ответил, минуту отдыхает, чтобы каждая фраза не ждала его заново.
import { aiTranslate, AI_WHY, type AiConfig, type AiJob } from "./ai";
import { mymemory, protect, restore, translate, type Engine, type GlossaryRule, type Translation } from "./translate";

export interface Ask extends AiJob { engine: Engine; deeplKey: string; glossary: GlossaryRule[]; ai: AiConfig; fallback: boolean; localOnly?: boolean; allowRemote?: () => boolean }
export interface Result extends Translation { note: string }
export const ENGINE_NAMES: Record<string, string> = { google: "Google", deepl: "DeepL", ai: "ИИ", mymemory: "MyMemory" };

const REST_MS = 60_000;
const resting = new Map<string, number>();
export const restAll = () => resting.clear();

export function order(o: Ask): (Engine | "mymemory")[] {
  if (o.localOnly) return ["ai"];
  if (!o.fallback) return [o.engine];
  return [...new Set<Engine | "mymemory">([o.engine, ...(o.deeplKey.trim() ? ["deepl" as const] : []), "google", "mymemory"])];
}

async function one(e: Engine | "mymemory", text: string, o: Ask): Promise<Translation> {
  if (e === "ai") {
    if (o.localOnly && !o.ai.local) throw new Error(AI_WHY.privacy);
    if (o.ai.why) throw new Error(AI_WHY[o.ai.why]);
    return { text: await aiTranslate(o.ai, text, o), from: "", engine: "ai" };
  }
  if (o.localOnly || (o.allowRemote && !o.allowRemote())) throw new Error(AI_WHY.privacy);
  if (e === "mymemory") {
    const g = protect(text, o.glossary), t = await mymemory(g.text, o.to, o.allowRemote);
    return { ...t, text: restore(t.text, g.slots) };
  }
  return translate(text, o.to, e, o.deeplKey, o.glossary, o.allowRemote);
}

export async function smart(raw: string, o: Ask): Promise<Result> {
  const text = raw.trim();
  if (!text) return { text: "", from: "", engine: o.engine, note: "" };
  const list = order(o), awake = list.filter((e) => Date.now() >= (resting.get(e) || 0));
  let first: Error | null = null;
  for (const e of awake.length ? awake : list) {
    try {
      const t = await one(e, text, o);
      // переводчик ответил, но не выбранный — почему, видно на странице и в подписи
      return { ...t, note: t.engine === o.engine ? "" : `${ENGINE_NAMES[o.engine]}: ${first?.message || "недавно не ответил"}` };
    } catch (err) {
      first = first || (err as Error);
      if (list.length > 1) resting.set(e, Date.now() + REST_MS);
    }
  }
  throw first || new Error("перевод не удался");
}

// Несколько абзацев, каждый остаётся на своём месте: одним запросом, а если строк вернулось не
// столько же — по одному
export async function smartMany(parts: string[], o: Ask): Promise<{ texts: string[]; from: string; engine: string; note: string }> {
  const src = parts.map((p) => p.replace(/\s+/g, " ").trim());
  if (!src.length) return { texts: [], from: "", engine: o.engine, note: "" };
  const all = await smart(src.join("\n"), o);
  const lines = all.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === src.length) return { texts: lines, from: all.from, engine: all.engine, note: all.note };
  const texts: string[] = [];
  for (let i = 0; i < src.length; i += 4) texts.push(...(await Promise.all(src.slice(i, i + 4).map((p) => smart(p, o)))).map((t) => t.text));
  return { texts, from: all.from, engine: all.engine, note: all.note };
}
