// Web research & scraping tools powered by Scrapling and Agent Reach.
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MAX_OUTPUT_CHARS = 12_000;

function clip(text: string): string {
  return text.length > MAX_OUTPUT_CHARS ? `${text.slice(0, MAX_OUTPUT_CHARS)}\n\n…(truncated)` : text;
}

function assertHttpUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL must use http:// or https://");
  }
  return parsed.toString();
}

function resolveAgentReachBin(): string {
  const appData = process.env.APPDATA;
  if (appData) {
    return join(appData, "Python", "Python314", "Scripts", "agent-reach.exe");
  }
  return "agent-reach";
}

export async function runScraplingFetch(args: {
  url: string;
  mode?: "get" | "fetch";
  cssSelector?: string;
}): Promise<string> {
  const url = assertHttpUrl(args.url);
  const mode = args.mode === "fetch" ? "fetch" : "get";
  const dir = await mkdtemp(join(tmpdir(), "openmuse-scrapling-"));
  const outFile = join(dir, `${randomUUID().slice(0, 8)}.md`);

  try {
    const cliArgs = ["extract", mode, url, outFile, "--ai-targeted"];
    if (args.cssSelector?.trim()) {
      cliArgs.push("--css-selector", args.cssSelector.trim());
    }
    await execFileAsync("scrapling", cliArgs, { timeout: 45_000, maxBuffer: 4 * 1024 * 1024 });
    const content = await readFile(outFile, "utf8");
    return clip(content.trim() || "(empty page content)");
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function runAgentReachDoctor(): Promise<string> {
  const bin = resolveAgentReachBin();
  const { stdout, stderr } = await execFileAsync(bin, ["doctor", "--json"], {
    timeout: 20_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return clip((stdout || stderr).trim());
}

export async function runAgentReachRead(urlInput: string): Promise<string> {
  const url = assertHttpUrl(urlInput);
  const response = await fetch(`https://r.jina.ai/${url}`, {
    headers: { Accept: "text/markdown, text/plain" },
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) {
    // Fallback to Scrapling if Jina Reader fails or is rate-limited.
    return runScraplingFetch({ url, mode: "get" });
  }
  return clip((await response.text()).trim() || "(empty response)");
}

export async function runGitHubSearch(args: {
  query: string;
  kind?: "repos" | "code";
  limit?: number;
}): Promise<string> {
  const query = args.query.trim();
  if (!query) throw new Error("query is required");
  const kind = args.kind === "code" ? "code" : "repos";
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 20);
  const cliArgs =
    kind === "repos"
      ? ["search", "repos", query, "--sort", "stars", "--limit", String(limit)]
      : ["search", "code", query, "--limit", String(limit)];
  const { stdout, stderr } = await execFileAsync("gh", cliArgs, {
    timeout: 20_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return clip((stdout || stderr).trim() || "(no results)");
}
