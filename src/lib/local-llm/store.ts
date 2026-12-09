// Filesystem-backed memory documents and session event logs for local standalone mode.
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { MemoryDocument, MemoryDocumentMeta, MemoryDocumentPage } from "@opencomputer/sdk";
import { env } from "@/lib/env";
import type { CreateResult, Resource, SaveResult } from "@/lib/memory";
import type { OcEvent, OcSession, OcTurn } from "@/lib/oc/client";

function localDir(...parts: string[]): string {
  return join(env().stateDir, "local", ...parts);
}

function docPath(resource: Resource, id: string): string {
  return localDir("memory", resource, `${id}.json`);
}

function sessionPath(sessionId: string): string {
  return localDir("sessions", `${sessionId}.json`);
}

export interface StoredSession {
  session: OcSession;
  events: OcEvent[];
}

export async function localMemoryGet(resource: Resource, id: string): Promise<MemoryDocument | null> {
  try {
    const raw = await readFile(docPath(resource, id), "utf8");
    return JSON.parse(raw) as MemoryDocument;
  } catch {
    return null;
  }
}

export async function localMemoryList(resource: Resource, limit = 50): Promise<MemoryDocumentPage> {
  const dir = localDir("memory", resource);
  await mkdir(dir, { recursive: true });
  const files = (await readdir(dir)).filter((name) => name.endsWith(".json"));
  const documents: MemoryDocumentMeta[] = [];
  for (const file of files) {
    try {
      const doc = JSON.parse(await readFile(join(dir, file), "utf8")) as MemoryDocument;
      documents.push({
        id: doc.id,
        title: doc.title,
        summary: doc.summary,
        bytes: doc.bytes,
        maxBytes: doc.maxBytes,
        revision: doc.revision,
        agentWrites: doc.agentWrites,
        updatedAt: doc.updatedAt,
        writer: doc.writer,
      });
    } catch {
      /* skip corrupt */
    }
  }
  documents.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { documents: documents.slice(0, limit), nextCursor: null };
}

export async function localMemoryCreate(
  resource: Resource,
  id: string,
  opts: { title?: string; text?: string; summary?: string } = {},
): Promise<CreateResult> {
  const existing = await localMemoryGet(resource, id);
  if (existing) return { status: "exists", document: existing };
  const now = new Date().toISOString();
  const text = opts.text ?? "";
  const doc: MemoryDocument = {
    id,
    title: opts.title ?? id,
    summary: opts.summary ?? "",
    text,
    bytes: Buffer.byteLength(text, "utf8"),
    maxBytes: 65_536,
    revision: randomUUID().slice(0, 8),
    agentWrites: "enabled",
    updatedAt: now,
    writer: { kind: "owner" },
  };
  await mkdir(localDir("memory", resource), { recursive: true });
  await writeFile(docPath(resource, id), JSON.stringify(doc, null, 2), "utf8");
  return { status: "created", document: doc };
}

export async function localMemorySave(
  resource: Resource,
  id: string,
  body: { text: string; summary?: string; title?: string },
  expectedRevision?: string,
  writer: MemoryDocument["writer"] = { kind: "owner" },
): Promise<SaveResult> {
  const existing = await localMemoryGet(resource, id);
  if (!existing) return { status: "rejected", reason: "not_found" };
  if (expectedRevision && existing.revision !== expectedRevision) {
    return {
      status: "conflict",
      text: existing.text,
      summary: existing.summary,
      revision: existing.revision,
    };
  }
  const now = new Date().toISOString();
  const next: MemoryDocument = {
    ...existing,
    title: body.title ?? existing.title,
    summary: body.summary ?? existing.summary,
    text: body.text,
    bytes: Buffer.byteLength(body.text, "utf8"),
    revision: randomUUID().slice(0, 8),
    updatedAt: now,
    writer,
  };
  await writeFile(docPath(resource, id), JSON.stringify(next, null, 2), "utf8");
  return { status: "saved", revision: next.revision, bytes: next.bytes };
}

export async function localMemoryFreeze(
  resource: Resource,
  id: string,
  frozen: boolean,
  expectedRevision?: string,
): Promise<SaveResult> {
  const existing = await localMemoryGet(resource, id);
  if (!existing) return { status: "rejected", reason: "not_found" };
  if (expectedRevision && existing.revision !== expectedRevision) {
    return {
      status: "conflict",
      text: existing.text,
      summary: existing.summary,
      revision: existing.revision,
    };
  }
  const now = new Date().toISOString();
  const next: MemoryDocument = {
    ...existing,
    agentWrites: frozen ? "disabled" : "enabled",
    revision: randomUUID().slice(0, 8),
    updatedAt: now,
  };
  await writeFile(docPath(resource, id), JSON.stringify(next, null, 2), "utf8");
  return { status: "saved", revision: next.revision, bytes: next.bytes };
}

export async function localReadSession(sessionId: string): Promise<StoredSession | null> {
  try {
    const raw = await readFile(sessionPath(sessionId), "utf8");
    return JSON.parse(raw) as StoredSession;
  } catch {
    return null;
  }
}

export async function localWriteSession(stored: StoredSession): Promise<void> {
  await mkdir(localDir("sessions"), { recursive: true });
  await writeFile(sessionPath(stored.session.id), JSON.stringify(stored, null, 2), "utf8");
}

export async function localCreateSession(agentId: string): Promise<OcSession> {
  const now = new Date().toISOString();
  const id = `local-${randomUUID().slice(0, 12)}`;
  const session: OcSession = {
    id,
    agentId,
    deploymentId: "local-dev",
    executionMode: "workerd",
    status: "idle",
    environment: env().environment,
    createdAt: now,
    updatedAt: now,
    turns: [],
  };
  await localWriteSession({ session, events: [] });
  return session;
}

export async function localAppendEvent(
  sessionId: string,
  event: Omit<OcEvent, "seq" | "timestamp">,
): Promise<OcEvent> {
  const stored = await localReadSession(sessionId);
  if (!stored) throw new Error("Session not found");
  const nextSeq = (stored.events.at(-1)?.seq ?? 0) + 1;
  const full: OcEvent = {
    id: `evt-${nextSeq}-${randomUUID().slice(0, 6)}`,
    seq: nextSeq,
    timestamp: new Date().toISOString(),
    ...event,
  };
  stored.events.push(full);
  stored.session = { ...stored.session, updatedAt: full.timestamp ?? stored.session.updatedAt };
  await localWriteSession(stored);
  return full;
}

export async function localUpdateTurn(sessionId: string, turn: OcTurn, sessionStatus?: string): Promise<void> {
  const stored = await localReadSession(sessionId);
  if (!stored) return;
  const turns = stored.session.turns.filter((t) => t.id !== turn.id);
  turns.push(turn);
  stored.session = {
    ...stored.session,
    status: sessionStatus ?? stored.session.status,
    updatedAt: turn.updatedAt,
    turns,
  };
  await localWriteSession(stored);
}
