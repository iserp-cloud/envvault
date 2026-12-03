import { useEffect, useRef } from "react";
import { Search, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { ChangeCounts } from "@/lib/key-status";
import { cn } from "@/lib/utils";

export type StatusFilter = "all" | "new" | "changed" | "renamed" | "removed";

type Props = {
  search: string;
  onSearch: (value: string) => void;
  status: StatusFilter;
  onStatus: (status: StatusFilter) => void;
  counts: ChangeCounts;
};

const CHIPS: Array<{ id: Exclude<StatusFilter, "all">; label: string }> = [
  { id: "new", label: "New" },
  { id: "changed", label: "Changed" },
  { id: "renamed", label: "Renamed" },
  { id: "removed", label: "Removed" },
];

/** Search keys by name, and show only the new / changed / renamed / removed ones. `/` focuses the search. */
export function KeyToolbar({ search, onSearch, status, onStatus, counts }: Props) {
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A chip whose count dropped to zero (after a save or a revert) no longer filters.
  useEffect(() => {
    if (status !== "all" && counts[status] === 0) onStatus("all");
  }, [status, counts, onStatus]);

  const chips = CHIPS.filter((c) => counts[c.id] > 0);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <div className="relative min-w-48 flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={input}
          value={search}
          onChange={(e) => onSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              onSearch("");
              input.current?.blur();
            }
          }}
          placeholder="Search keys…"
          aria-label="Search keys by name"
          className="h-8 pl-8 pr-8 text-[13px]"
          spellCheck={false}
          autoComplete="off"
        />
        {search ? (
          <button
            type="button"
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
            onClick={() => onSearch("")}
          >
            <X className="size-3.5" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border bg-muted px-1 font-sans text-[10px] text-muted-foreground">
            /
          </kbd>
        )}
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show keys by change">
          {[{ id: "all" as const, label: "All" }, ...chips].map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={status === c.id}
              onClick={() => onStatus(c.id)}
              className={cn(
                "rounded-full border px-2.5 py-1 text-xs transition-colors",
                status === c.id ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {c.label}
              {c.id !== "all" && <span className="ml-1 opacity-70">{counts[c.id]}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
