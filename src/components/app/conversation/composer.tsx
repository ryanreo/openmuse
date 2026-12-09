// The one place to write: Enter sends, Shift+Enter breaks the line, Stop
// replaces Send while a reply is in progress, and a disabled composer says
// why. Cmd/Ctrl+/ focuses it from anywhere.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpIcon, CheckIcon, ChevronDownIcon, CpuIcon, PlusIcon, SparklesIcon, SquareIcon } from "lucide-react";
import { type KeyboardEvent, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { toast } from "sonner";
import { useOwner } from "@/components/app/owner-context";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Kbd } from "@/components/ui/kbd";
import { Textarea } from "@/components/ui/textarea";
import { api } from "@/lib/client/api";

interface ModelsResponse {
  localLlm: boolean;
  activeId: string;
  hasDeepseek?: boolean;
  hasOpenrouter?: boolean;
  models: Array<{ id: string; label: string; provider: string; free?: boolean }>;
}

export interface ComposerHandle {
  focus(): void;
  insert(text: string): void;
}

export function Composer({
  onSend,
  onStop,
  running,
  disabledReason,
  placeholder,
  ref,
}: {
  onSend: (text: string) => Promise<void>;
  onStop: () => Promise<void>;
  running: boolean;
  disabledReason?: string;
  placeholder: string;
  ref?: Ref<ComposerHandle>;
}) {
  const { csrf } = useOwner();
  const queryClient = useQueryClient();
  const modelsQuery = useQuery({
    queryKey: ["models"],
    queryFn: () => api<ModelsResponse>(csrf, "/api/models"),
    staleTime: 60_000,
  });
  const activeModel = modelsQuery.data?.models.find((m) => m.id === modelsQuery.data?.activeId);

  async function selectModel(id: string) {
    try {
      await api(csrf, "/api/models", { method: "POST", body: JSON.stringify({ id }) });
      await queryClient.invalidateQueries({ queryKey: ["models"] });
      toast.success(`Switched model to ${id}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not switch model");
    }
  }

  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);

  useImperativeHandle(ref, () => ({
    focus: () => area.current?.focus(),
    insert: (value) => {
      setText(value);
      area.current?.focus();
    },
  }));

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "/" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        area.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!running) setStopping(false);
  }, [running]);

  const disabled = Boolean(disabledReason);
  const canSend = !disabled && !busy && text.trim().length > 0;

  async function send() {
    if (!canSend) return;
    const value = text.trim();
    setBusy(true);
    setText("");
    try {
      await onSend(value);
    } catch {
      setText(value);
    } finally {
      setBusy(false);
      area.current?.focus();
    }
  }

  async function stop() {
    setStopping(true);
    try {
      await onStop();
    } finally {
      /* the turn's cancelled event clears the running state */
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void send();
    }
  }

  return (
    <div className="shrink-0 bg-gradient-to-t from-background via-background/95 to-transparent pt-2 pb-3 sm:pb-4">
      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6">
        {disabledReason ? (
          <p className="mb-2 text-xs text-muted-foreground" role="status">
            {disabledReason}
          </p>
        ) : null}
        <div className="flex flex-col gap-1.5 rounded-2xl border border-border/80 bg-card/90 p-2.5 shadow-[0_8px_30px_rgb(0,0,0,0.22)] backdrop-blur-md transition-colors focus-within:border-ring/50 focus-within:ring-2 focus-within:ring-ring/20">
          <label htmlFor="composer" className="sr-only">
            Message
          </label>
          <Textarea
            id="composer"
            ref={area}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            disabled={disabled}
            rows={1}
            className="max-h-48 min-h-10 w-full resize-none border-0 bg-transparent px-1.5 py-1 text-sm shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7 rounded-full text-muted-foreground hover:text-foreground"
                    disabled={disabled}
                    aria-label="Quick prompts"
                  >
                    <PlusIcon className="size-4" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-60">
                  <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
                    Quick handoffs
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    onSelect={() => {
                      setText("Start a new topic: ");
                      area.current?.focus();
                    }}
                  >
                    <SparklesIcon className="size-3.5" aria-hidden />
                    Spin up a worker bot…
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setText("Research and summarize: ");
                      area.current?.focus();
                    }}
                  >
                    <SparklesIcon className="size-3.5" aria-hidden />
                    Research &amp; summarize…
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onSelect={() => {
                      setText("Run a cloud task to ");
                      area.current?.focus();
                    }}
                  >
                    <CpuIcon className="size-3.5" aria-hidden />
                    Run a cloud computer task…
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              {modelsQuery.data?.localLlm ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                    >
                      <CpuIcon className="size-3 text-brand" aria-hidden />
                      <span className="max-w-40 truncate">{activeModel?.label ?? "DeepSeek-V4-Pro"}</span>
                      <ChevronDownIcon className="size-3 opacity-60" aria-hidden />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-72">
                    <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
                      DeepSeek
                    </DropdownMenuLabel>
                    {modelsQuery.data.models
                      .filter((m) => m.provider === "deepseek")
                      .map((m) => (
                        <DropdownMenuItem key={m.id} onSelect={() => void selectModel(m.id)}>
                          <span className="flex-1 truncate">{m.label}</span>
                          {m.id === modelsQuery.data?.activeId ? <CheckIcon className="size-3.5 text-brand" /> : null}
                        </DropdownMenuItem>
                      ))}
                    <DropdownMenuSeparator />
                    <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
                      OpenRouter (Free Models)
                      {!modelsQuery.data.hasOpenrouter ? " · needs OPENROUTER_API_KEY" : ""}
                    </DropdownMenuLabel>
                    {modelsQuery.data.models
                      .filter((m) => m.provider === "openrouter")
                      .map((m) => (
                        <DropdownMenuItem key={m.id} onSelect={() => void selectModel(m.id)}>
                          <span className="flex-1 truncate">{m.label}</span>
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[9px] text-emerald-400">
                            FREE
                          </span>
                          {m.id === modelsQuery.data?.activeId ? <CheckIcon className="size-3.5 text-brand" /> : null}
                        </DropdownMenuItem>
                      ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/60 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  <CpuIcon className="size-3 text-brand" aria-hidden />
                  Cloud Computer
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <span className="hidden text-[11px] text-muted-foreground sm:inline-flex sm:items-center sm:gap-1">
                <Kbd>⌘</Kbd>+<Kbd>/</Kbd>
              </span>
              {running ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 rounded-full px-3"
                  onClick={() => void stop()}
                  disabled={stopping}
                  aria-label="Stop the current reply"
                >
                  <SquareIcon className="size-3 fill-current" aria-hidden />
                  {stopping ? "Stopping…" : "Stop"}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="icon-sm"
                  className="size-8 rounded-full"
                  onClick={() => void send()}
                  disabled={!canSend}
                  aria-label="Send"
                >
                  <ArrowUpIcon className="size-4" aria-hidden />
                </Button>
              )}
            </div>
          </div>
        </div>
        <p className="mt-1.5 hidden text-center text-[11px] text-muted-foreground/80 sm:block">
          <Kbd>Enter</Kbd> sends · <Kbd>Shift</Kbd>+<Kbd>Enter</Kbd> new line · <Kbd>⌘</Kbd>+<Kbd>K</Kbd> jump bots
        </p>
      </div>
    </div>
  );
}
