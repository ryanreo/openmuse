// Local LLM runner for DeepSeek and OpenRouter free models.
// Emits @opencomputer/react-compatible durable events into the local session store.
import { randomUUID } from "node:crypto";
import { env } from "@/lib/env";
import { getActiveModel } from "@/lib/local-llm/models";
import {
  localAppendEvent,
  localMemoryGet,
  localMemoryList,
  localMemorySave,
  localReadSession,
  localUpdateTurn,
} from "@/lib/local-llm/store";
import {
  runAgentReachDoctor,
  runAgentReachRead,
  runGitHubSearch,
  runScraplingFetch,
} from "@/lib/local-llm/web-tools";
import type { OcTurn } from "@/lib/oc/client";
import { startTopic } from "@/lib/topics/service";

const activeAborts = new Map<string, AbortController>();

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

const WEB_TOOLS = [
  {
    type: "function",
    function: {
      name: "scrapling_fetch",
      description:
        "Scrape and extract clean AI-targeted Markdown from any web URL using Scrapling (supports standard 'get' and stealth browser 'fetch', plus optional CSS selector).",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Full http:// or https:// URL to scrape." },
          mode: {
            type: "string",
            enum: ["get", "fetch"],
            description: "'get' for fast HTTP with browser impersonation, 'fetch' for StealthyFetcher on JS/protected sites.",
          },
          cssSelector: { type: "string", description: "Optional CSS selector to extract specific elements." },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "agent_reach_read",
      description:
        "Read any web page, article, or RSS feed via Agent Reach (Jina Reader with automatic Scrapling fallback).",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "Full http:// or https:// URL to read." },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "agent_reach_github",
      description: "Search GitHub repositories or code via Agent Reach (gh CLI).",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query." },
          kind: { type: "string", enum: ["repos", "code"], description: "Search repositories or code." },
          limit: { type: "number", description: "Max results (1-20, default 10)." },
        },
        required: ["query"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "agent_reach_doctor",
      description: "Check which of Agent Reach's 16 platform channels are currently configured and available.",
      parameters: { type: "object", properties: {} },
    },
  },
] as const;

const COORDINATOR_TOOLS = [
  {
    type: "function",
    function: {
      name: "start_topic",
      description:
        "Start or continue a dedicated Worker Bot for research, multi-step analysis, planning, or tasks that benefit from its own workspace and notes.",
      parameters: {
        type: "object",
        properties: {
          topicId: { type: "string", description: "Existing topic id to continue, if any." },
          title: { type: "string", description: "Short descriptive title for a new topic." },
          task: { type: "string", description: "The clear task for the Worker Bot to execute." },
        },
        required: ["task"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "save_profile",
      description: "Save lasting owner preferences or facts to the owner profile.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Complete updated profile markdown text." },
        },
        required: ["text"],
      },
    },
  },
  ...WEB_TOOLS,
] as const;

const WORKER_TOOLS = [
  {
    type: "function",
    function: {
      name: "save_notes",
      description: "Save updated notes and a one-line summary for this topic.",
      parameters: {
        type: "object",
        properties: {
          text: { type: "string", description: "Complete updated topic notes in markdown." },
          summary: { type: "string", description: "One-line summary (max 200 chars)." },
        },
        required: ["text", "summary"],
      },
    },
  },
  ...WEB_TOOLS,
] as const;

function buildHistory(events: Awaited<ReturnType<typeof localReadSession>> extends infer S
  ? S extends { events: infer E }
    ? E
    : never
  : never): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (const event of events) {
    if (event.type === "message.received" && typeof event.data.input === "string") {
      messages.push({ role: "user", content: event.data.input });
    } else if (event.type === "message.completed" && typeof event.data.text === "string") {
      messages.push({ role: "assistant", content: event.data.text });
    }
  }
  return messages.slice(-24);
}

async function buildSystemPrompt(sessionId: string, agentId: string): Promise<string> {
  const model = await getActiveModel();
  const profile = await localMemoryGet("profile", "owner");
  const isWorker = agentId.includes("topic-worker");

  if (isWorker) {
    const topicId = sessionId.replace(/^worker-/, "").split(":")[0] ?? "";
    const notes = topicId ? await localMemoryGet("topics", topicId) : null;
    return [
      `You are a Worker Bot for OpenMuse (running on ${model.label}). Work thoroughly on the assigned task.`,
      `You have live internet tools powered by Scrapling (scrapling_fetch) and Agent Reach (agent_reach_read, agent_reach_github, agent_reach_doctor). Use them whenever the task needs live web pages, scraping, or GitHub search.`,
      `Use save_notes to record key findings, decisions, and a concise summary.`,
      `Start your final response with one line: "Topic: ${notes?.title ?? "Task"}" followed by the complete result.`,
      `## Owner profile\n${profile?.text || "(empty)"}`,
      `## Topic notes\n${notes?.text || "(no notes yet)"}`,
    ].join("\n\n");
  }

  const topicsPage = await localMemoryList("topics", 30);
  const topicsText = topicsPage.documents
    .map((d) => `- ${d.id} | ${d.title} | ${d.summary || "(no summary)"}`)
    .join("\n");

  return [
    `You are OpenMuse (Primary Bot), the owner's personal assistant running on ${model.label}.`,
    `You have live internet tools powered by Scrapling (scrapling_fetch) and Agent Reach (agent_reach_read, agent_reach_github, agent_reach_doctor).`,
    `Answer directly when a concise reply settles it. When a request benefits from dedicated research, planning, or a separate Worker Bot thread, call start_topic with a clear title and task, then acknowledge the handoff briefly.`,
    `Save explicit lasting owner preferences using save_profile.`,
    `## Owner profile\n${profile?.text || "(empty)"}`,
    `## Topics\n${topicsText || "(no topics yet)"}`,
  ].join("\n\n");
}

async function callChatCompletion(
  messages: ChatMessage[],
  tools: readonly unknown[],
  signal: AbortSignal,
  onDelta: (chunk: string) => Promise<void>,
): Promise<{
  text: string;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
}> {
  const model = await getActiveModel();
  const config = env();

  let endpoint = "https://api.deepseek.com/v1/chat/completions";
  let apiKey = config.deepseekApiKey;

  if (model.provider === "openrouter") {
    endpoint = "https://openrouter.ai/api/v1/chat/completions";
    apiKey = config.openrouterApiKey ?? config.deepseekApiKey;
    if (!config.openrouterApiKey) {
      throw new Error("OPENROUTER_API_KEY is not set in .env.local. Add it to use OpenRouter free models.");
    }
  } else if (!apiKey) {
    throw new Error("DEEPSEEK_API_KEY is not set in .env.local.");
  }

  const isReasoner = model.id === "deepseek-reasoner";
  const body: Record<string, unknown> = {
    model: model.id,
    messages,
    stream: true,
    ...(!isReasoner && tools.length > 0 ? { tools } : {}),
  };

  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${apiKey}`,
  };
  if (model.provider === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/ryanreo/openmuse";
    headers["X-Title"] = "OpenMuse";
  }

  const response = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "");
    throw new Error(`${model.provider} API error (${response.status}): ${errText.slice(0, 300)}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let fullText = "";
  const toolAcc = new Map<number, { id: string; name: string; arguments: string }>();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line.startsWith("data:")) continue;
      const payload = line.slice(5).trim();
      if (payload === "[DONE]") continue;
      let parsed: {
        choices?: Array<{
          delta?: {
            content?: string;
            reasoning_content?: string;
            tool_calls?: Array<{
              index: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>;
      };
      try {
        parsed = JSON.parse(payload);
      } catch {
        continue;
      }
      const delta = parsed.choices?.[0]?.delta;
      if (!delta) continue;
      if (delta.content) {
        fullText += delta.content;
        await onDelta(delta.content);
      }
      if (delta.tool_calls) {
        for (const tc of delta.tool_calls) {
          const entry = toolAcc.get(tc.index) ?? { id: tc.id ?? `call_${tc.index}`, name: "", arguments: "" };
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.name += tc.function.name;
          if (tc.function?.arguments) entry.arguments += tc.function.arguments;
          toolAcc.set(tc.index, entry);
        }
      }
    }
  }

  return { text: fullText, toolCalls: Array.from(toolAcc.values()) };
}

export async function localQueueTurn(
  sessionId: string,
  input: string,
  _idempotencyKey?: string,
  topicIdForWorker?: string,
): Promise<{ turnId: string; sessionId: string }> {
  const stored = await localReadSession(sessionId);
  if (!stored) throw new Error("Session not found");

  const turnId = `turn-${randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  const turn: OcTurn = {
    id: turnId,
    input,
    mode: "queue",
    status: "running",
    createdAt: now,
    updatedAt: now,
  };

  await localUpdateTurn(sessionId, turn, "running");
  await localAppendEvent(sessionId, { turnId, type: "message.received", data: { input } });
  await localAppendEvent(sessionId, { turnId, type: "turn.started", data: {} });

  const abort = new AbortController();
  activeAborts.set(sessionId, abort);

  void runTurnAsync(sessionId, stored.session.agentId, turn, input, abort.signal, topicIdForWorker);

  return { turnId, sessionId };
}

async function runTurnAsync(
  sessionId: string,
  agentId: string,
  turn: OcTurn,
  _input: string,
  signal: AbortSignal,
  topicIdForWorker?: string,
): Promise<void> {
  const isWorker = agentId.includes("topic-worker");
  try {
    const stored = await localReadSession(sessionId);
    if (!stored) return;

    const systemPrompt = await buildSystemPrompt(sessionId, agentId);
    const history = buildHistory(stored.events);
    const messages: ChatMessage[] = [{ role: "system", content: systemPrompt }, ...history];
    const tools = isWorker ? WORKER_TOOLS : COORDINATOR_TOOLS;

    let finalText = "";

    for (let round = 0; round < 4; round += 1) {
      const result = await callChatCompletion(messages, tools, signal, async (chunk) => {
        await localAppendEvent(sessionId, { turnId: turn.id, type: "message.delta", data: { text: chunk } });
      });

      finalText = result.text;

      if (result.toolCalls.length === 0) break;

      messages.push({
        role: "assistant",
        content: result.text || null,
        tool_calls: result.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: { name: tc.name, arguments: tc.arguments },
        })),
      });

      for (const tc of result.toolCalls) {
        const callId = tc.id || randomUUID().slice(0, 8);
        await localAppendEvent(sessionId, {
          turnId: turn.id,
          type: "tool.started",
          data: { id: callId, callId, tool: tc.name, input: tc.arguments },
        });

        let output = "";
        try {
          const args = JSON.parse(tc.arguments || "{}") as Record<string, string>;
          if (tc.name === "save_profile") {
            await localMemorySave("profile", "owner", { text: args.text ?? "" }, undefined, {
              kind: "agent",
              sessionId,
            });
            output = "Profile saved.";
            await localAppendEvent(sessionId, {
              turnId: turn.id,
              type: "memory.saved",
              data: { resource: "profile", id: "owner" },
            });
          } else if (tc.name === "save_notes" && topicIdForWorker) {
            await localMemorySave(
              "topics",
              topicIdForWorker,
              { text: args.text ?? "", summary: args.summary ?? "" },
              undefined,
              { kind: "agent", sessionId },
            );
            output = "Topic notes saved.";
            await localAppendEvent(sessionId, {
              turnId: turn.id,
              type: "memory.saved",
              data: { resource: "topics", id: topicIdForWorker },
            });
          } else if (tc.name === "start_topic") {
            const started = await startTopic({
              invocationId: `local-${callId}`,
              topicId: args.topicId,
              title: args.title,
              task: args.task ?? "",
            });
            output = JSON.stringify(started);
          } else if (tc.name === "scrapling_fetch") {
            output = await runScraplingFetch({
              url: args.url ?? "",
              mode: args.mode === "fetch" ? "fetch" : "get",
              cssSelector: args.cssSelector,
            });
          } else if (tc.name === "agent_reach_read") {
            output = await runAgentReachRead(args.url ?? "");
          } else if (tc.name === "agent_reach_github") {
            output = await runGitHubSearch({
              query: args.query ?? "",
              kind: args.kind === "code" ? "code" : "repos",
              limit: typeof args.limit === "number" ? args.limit : undefined,
            });
          } else if (tc.name === "agent_reach_doctor") {
            output = await runAgentReachDoctor();
          } else {
            output = `Unknown tool: ${tc.name}`;
          }
        } catch (err) {
          output = `Error: ${err instanceof Error ? err.message : String(err)}`;
        }

        await localAppendEvent(sessionId, {
          turnId: turn.id,
          type: "tool.completed",
          data: { id: callId, callId, tool: tc.name, output },
        });

        messages.push({ role: "tool", content: output, tool_call_id: tc.id });
      }
    }

    await localAppendEvent(sessionId, {
      turnId: turn.id,
      type: "message.completed",
      data: { text: finalText || "Done." },
    });
    await localAppendEvent(sessionId, { turnId: turn.id, type: "turn.completed", data: {} });
    await localUpdateTurn(sessionId, { ...turn, status: "completed", updatedAt: new Date().toISOString() }, "idle");
  } catch (error) {
    const aborted = signal.aborted || (error instanceof Error && error.name === "AbortError");
    if (aborted) {
      await localAppendEvent(sessionId, {
        turnId: turn.id,
        type: "turn.cancelled",
        data: { reason: "Stopped by owner" },
      });
      await localUpdateTurn(sessionId, { ...turn, status: "cancelled", updatedAt: new Date().toISOString() }, "idle");
    } else {
      const message = error instanceof Error ? error.message : String(error);
      await localAppendEvent(sessionId, {
        turnId: turn.id,
        type: "turn.failed",
        data: { error: message },
      });
      await localUpdateTurn(sessionId, { ...turn, status: "failed", updatedAt: new Date().toISOString() }, "idle");
    }
  } finally {
    activeAborts.delete(sessionId);
  }
}

export async function localInterruptTurn(sessionId: string): Promise<{ turnId: string; status: string }> {
  const controller = activeAborts.get(sessionId);
  if (controller) controller.abort();
  const stored = await localReadSession(sessionId);
  const running = stored?.session.turns.find((t) => t.status === "running");
  return { turnId: running?.id ?? "", status: "cancelled" };
}
