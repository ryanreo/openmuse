// Available models for local standalone execution (DeepSeek + OpenRouter free models).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { env } from "@/lib/env";

export type LlmProvider = "deepseek" | "openrouter";

export interface ModelOption {
  readonly id: string;
  readonly label: string;
  readonly provider: LlmProvider;
  readonly free?: boolean;
  readonly contextLength?: number;
}

export const LOCAL_MODELS: readonly ModelOption[] = [
  { id: "deepseek-v4-pro", label: "DeepSeek-V4-Pro", provider: "deepseek", contextLength: 1_048_576 },
  { id: "deepseek-flash", label: "DeepSeek-V4.1-Flash", provider: "deepseek", contextLength: 1_048_576 },
  { id: "openrouter/free", label: "OpenRouter Free Router", provider: "openrouter", free: true, contextLength: 200_000 },
  {
    id: "nvidia/nemotron-3-ultra-550b-a55b:free",
    label: "Nemotron 3 Ultra 550B",
    provider: "openrouter",
    free: true,
    contextLength: 1_000_000,
  },
  {
    id: "meta/muse-ember-1.1:free",
    label: "Meta Muse Ember 1.1",
    provider: "openrouter",
    free: true,
    contextLength: 1_048_576,
  },
  {
    id: "nvidia/nemotron-3.5-super-vl:free",
    label: "Nemotron 3.5 Super VL",
    provider: "openrouter",
    free: true,
    contextLength: 1_000_000,
  },
  {
    id: "google/gemma-4-31b-it:free",
    label: "Google Gemma 4 31B",
    provider: "openrouter",
    free: true,
    contextLength: 262_144,
  },
  {
    id: "google/gemma-4-26b-a4b-it:free",
    label: "Google Gemma 4 26B A4B",
    provider: "openrouter",
    free: true,
    contextLength: 262_144,
  },
];

function modelFile(): string {
  return join(env().stateDir, "local", "model.json");
}

export function defaultModelId(): string {
  return env().deepseekApiKey ? "deepseek-v4-pro" : "openrouter/free";
}

export function findModel(id: string): ModelOption | undefined {
  return LOCAL_MODELS.find((m) => m.id === id);
}

export async function getActiveModel(): Promise<ModelOption> {
  try {
    const raw = await readFile(modelFile(), "utf8");
    const parsed = JSON.parse(raw) as { id?: string };
    const found = parsed.id ? findModel(parsed.id) : undefined;
    if (found) return found;
  } catch {
    /* default below */
  }
  return findModel(defaultModelId()) ?? LOCAL_MODELS[0]!;
}

export async function setActiveModel(id: string): Promise<ModelOption> {
  const found = findModel(id);
  if (!found) throw new Error(`Unknown model: ${id}`);
  const file = modelFile();
  await mkdir(join(env().stateDir, "local"), { recursive: true });
  await writeFile(file, JSON.stringify({ id: found.id }, null, 2), "utf8");
  return found;
}
