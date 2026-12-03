import { useEffect, useRef } from "react";
import { Copy, Eye, EyeOff, RotateCcw, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { EnvRow } from "@/lib/env-rows";
import type { RemovedKey, RowStatus } from "@/lib/key-status";
import { cn } from "@/lib/utils";

/** Browsers that can mask a plain text field with CSS: used instead of a password field (see the value cells). */
const MASK_WITH_CSS = typeof CSS !== "undefined" && CSS.supports("-webkit-text-security", "disc");
const MASKED = "••••••••";

const GRID =
  "grid-cols-[1fr_auto] sm:grid-cols-[minmax(8rem,1fr)_minmax(12rem,2fr)_7rem_auto]";

const BAR: Record<RowStatus["status"], string> = {
  new: "border-l-status-added bg-status-added/10",
  changed: "border-l-status-changed bg-status-changed/10",
  renamed: "border-l-status-changed bg-status-changed/10",
  unchanged: "border-l-transparent",
  neutral: "border-l-transparent",
};

function Tag({ tone, children }: { tone: "added" | "changed" | "removed"; children: string }) {
  return (
    <span
      className={cn(
        "shrink-0 rounded px-1 text-[10px] font-bold tracking-wide",
        tone === "added" && "text-status-added",
        tone === "changed" && "text-status-changed",
        tone === "removed" && "text-status-removed",
      )}
    >
      {children}
    </span>
  );
}

type RowProps = {
  row: EnvRow;
  status: RowStatus;
  canWrite: boolean;
  groupChoices: string[];
  onChange: (id: string, patch: Partial<EnvRow>) => void;
  onRemove: (id: string) => void;
  onRevert: (id: string) => void;
  onCopy: (value: string) => void;
  /** Scroll this row into view and put the cursor in its key field (a row that was just added). */
  autoFocus?: boolean;
  onAutoFocused?: () => void;
};

export function KeyRow({ row, status, canWrite, groupChoices, onChange, onRemove, onRevert, onCopy, autoFocus, onAutoFocused }: RowProps) {
  const keyInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!autoFocus) return;
    keyInput.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    keyInput.current?.focus({ preventScroll: true });
    onAutoFocused?.();
    // runs when the row becomes the one to focus
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoFocus]);
  const { was } = status;
  const edited = status.status === "changed" || status.status === "renamed";
  const group = (g: string) => g.trim().toLowerCase() || "default";
  return (
    <div
      className={cn(
        "group grid items-center gap-x-2 border-b border-l-[3px] px-3 py-1 transition-colors last:border-b-0 hover:bg-muted/40 sm:gap-2",
        GRID,
        BAR[status.status],
      )}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <Input
          ref={keyInput}
          className="h-9 min-w-0 flex-1 border-transparent bg-transparent font-mono text-[13px] font-medium shadow-none hover:border-input focus-visible:bg-card"
          value={row.key}
          onChange={(e) => onChange(row.id, { key: e.target.value })}
          placeholder="KEY"
          spellCheck={false}
          readOnly={!canWrite}
        />
        {status.status === "new" && <Tag tone="added">NEW</Tag>}
        {status.status === "renamed" && <Tag tone="changed">RENAMED</Tag>}
        {status.status === "changed" && <Tag tone="changed">CHANGED</Tag>}
        {status.status === "renamed" && (status.valueChanged || status.groupChanged) && <Tag tone="changed">CHANGED</Tag>}
      </div>
      <Input
        className={cn(
          "h-9 border-transparent bg-transparent font-mono text-[13px] shadow-none hover:border-input focus-visible:bg-card",
          !row.revealed && MASK_WITH_CSS && "[-webkit-text-security:disc]",
        )}
        // A masked value is not a password: a real password field turns on macOS secure input
        // (the lock in the menu bar) whenever it has focus, so mask with CSS where we can.
        type={row.revealed || MASK_WITH_CSS ? "text" : "password"}
        autoComplete="off"
        data-1p-ignore
        data-lpignore="true"
        value={row.value}
        onChange={(e) => onChange(row.id, { value: e.target.value })}
        placeholder="value"
        spellCheck={false}
        readOnly={!canWrite}
      />
      <select
        className="col-span-2 h-9 rounded-md border border-transparent bg-transparent px-2 font-mono text-[12px] text-muted-foreground hover:border-input focus-visible:bg-card focus-visible:text-foreground disabled:opacity-70 sm:col-span-1"
        value={row.group || "default"}
        onChange={(e) => onChange(row.id, { group: e.target.value === "default" ? "" : e.target.value })}
        aria-label={`Group of ${row.key || "this key"}`}
        disabled={!canWrite}
      >
        <option value="default">default</option>
        {groupChoices.map((g) => (
          <option key={g} value={g}>
            {g}
          </option>
        ))}
      </select>
      <div className="col-start-2 row-span-2 row-start-1 flex justify-end gap-0.5 opacity-60 transition-opacity focus-within:opacity-100 group-hover:opacity-100 sm:col-auto sm:row-auto sm:w-24">
        {canWrite && edited && (
          <Button type="button" variant="ghost" size="icon" className="size-8" tooltip="Revert to saved" onClick={() => onRevert(row.id)}>
            <Undo2 />
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8"
          tooltip={row.revealed ? "Hide value" : "Reveal value"}
          onClick={() => onChange(row.id, { revealed: !row.revealed })}
        >
          {row.revealed ? <EyeOff /> : <Eye />}
        </Button>
        <Button type="button" variant="ghost" size="icon" className="size-8" tooltip="Copy value" onClick={() => onCopy(row.value)}>
          <Copy />
        </Button>
        {canWrite && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-8 hover:text-destructive"
            tooltip="Remove variable"
            onClick={() => onRemove(row.id)}
          >
            <Trash2 />
          </Button>
        )}
      </div>
      {edited && was && (
        <p className="col-span-full -mt-0.5 mb-1 flex flex-wrap gap-x-4 gap-y-0.5 pl-3 font-mono text-[11px] text-muted-foreground">
          {status.keyChanged && (
            <span>
              {was.key} → {row.key.trim()}
            </span>
          )}
          {status.valueChanged && <span>was {row.revealed && row.savedKey !== undefined ? was.value || "(empty)" : MASKED}</span>}
          {status.groupChanged && (
            <span>
              group: {group(was.group)} → {group(row.group)}
            </span>
          )}
        </p>
      )}
    </div>
  );
}

/** A key the hub holds that the editor no longer has: shown struck through until the change is saved. */
export function RemovedRow({ removed, canWrite, onRestore }: { removed: RemovedKey; canWrite: boolean; onRestore: (key: string) => void }) {
  return (
    <div className={cn("grid items-center gap-x-2 border-b border-l-[3px] border-l-status-removed bg-status-removed/10 px-3 py-1 last:border-b-0 sm:gap-2", GRID)}>
      <div className="flex min-w-0 items-center gap-1.5 px-3 py-2">
        <span className="truncate font-mono text-[13px] font-medium text-muted-foreground line-through">{removed.key}</span>
        <Tag tone="removed">REMOVED</Tag>
      </div>
      <span className="hidden px-3 font-mono text-[13px] text-muted-foreground sm:block">{MASKED}</span>
      <span className="hidden px-2 font-mono text-[12px] text-muted-foreground sm:block">{removed.group || "default"}</span>
      <div className="flex justify-end sm:w-24">
        {canWrite && (
          <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => onRestore(removed.key)}>
            <RotateCcw />
            Restore
          </Button>
        )}
      </div>
    </div>
  );
}
