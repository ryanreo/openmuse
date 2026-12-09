// Geometric brand mark and deterministic bot profile avatars inspired by x.AI's GrokBot.
import { cn } from "cn";

export function GrokMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("size-4 shrink-0", className)}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9.25" className="opacity-35" />
      <path d="M16.5 7.5 7.5 16.5" strokeWidth={2.1} />
      <path d="M8.75 7.5h7.75v7.75" className="opacity-90" />
    </svg>
  );
}

const BOT_PALETTES = [
  "bg-sky-500/15 text-sky-400 border-sky-500/30",
  "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  "bg-violet-500/15 text-violet-400 border-violet-500/30",
  "bg-amber-500/15 text-amber-400 border-amber-500/30",
  "bg-rose-500/15 text-rose-400 border-rose-500/30",
  "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
] as const;

function hashString(value: string): number {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

export function BotAvatar({
  seed,
  label,
  primary = false,
  className,
}: {
  seed: string;
  label: string;
  primary?: boolean;
  className?: string;
}) {
  if (primary) {
    return (
      <span
        className={cn(
          "inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-foreground/15 bg-foreground text-background shadow-xs",
          className,
        )}
        aria-hidden="true"
      >
        <GrokMark className="size-3.5" />
      </span>
    );
  }

  const palette = BOT_PALETTES[hashString(seed) % BOT_PALETTES.length];
  const initial = (label.trim().charAt(0) || "B").toUpperCase();

  return (
    <span
      className={cn(
        "inline-flex size-6 shrink-0 items-center justify-center rounded-lg border text-[11px] font-semibold tracking-tight",
        palette,
        className,
      )}
      aria-hidden="true"
    >
      {initial}
    </span>
  );
}
