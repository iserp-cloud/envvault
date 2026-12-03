import { useEffect, useRef } from "react";
import { Plus, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** When given, a ＋ button opens the New project dialog. */
  onCreate?: () => void;
  /** True when the filter should take focus now (it may only just have been mounted); `onFocused` then clears it. */
  wantFocus?: boolean;
  onFocused?: () => void;
};

const isMac = typeof navigator !== "undefined" && /mac/i.test(navigator.platform);

/** Filter box for the project tree. Esc clears it. */
export function SidebarFilter({ value, onChange, onCreate, wantFocus = false, onFocused }: Props) {
  const input = useRef<HTMLInputElement>(null);

  // ⌘/Ctrl+K is handled by the sidebar (it also switches page and opens the drawer) and asks for focus here.
  useEffect(() => {
    if (!wantFocus) return;
    input.current?.focus();
    input.current?.select();
    onFocused?.();
  }, [wantFocus, onFocused]);

  return (
    <div className="flex gap-1.5 px-3 pb-2">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={input}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onChange("");
          }}
          placeholder="Filter projects…"
          aria-label="Filter projects and environments"
          className="h-8 pl-8 pr-14 text-[13px]"
          spellCheck={false}
          autoComplete="off"
        />
        {value ? (
          <button
            type="button"
            aria-label="Clear filter"
            className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
            onClick={() => {
              onChange("");
              input.current?.focus();
            }}
          >
            <X className="size-3.5" />
          </button>
        ) : (
          <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border bg-muted px-1 font-sans text-[10px] text-muted-foreground">
            {isMac ? "⌘K" : "Ctrl K"}
          </kbd>
        )}
      </div>
      {onCreate && (
        <Button size="icon" variant="outline" className="size-8 shrink-0" tooltip="New project" onClick={onCreate}>
          <Plus />
        </Button>
      )}
    </div>
  );
}
