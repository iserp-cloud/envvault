import { useMemo } from "react";
import { KeyRound } from "lucide-react";
import type { EnvRow } from "@/lib/env-rows";
import { displayItems, type KeyStatuses } from "@/lib/key-status";
import type { StatusFilter } from "./KeyToolbar";
import { KeyRow, RemovedRow } from "./KeyRow";
import { Surface } from "@/components/ui/card";

type Props = {
  rows: EnvRow[];
  statuses: KeyStatuses;
  /** "" shows every group. */
  group: string;
  search: string;
  status: StatusFilter;
  canWrite: boolean;
  groupChoices: string[];
  onChange: (id: string, patch: Partial<EnvRow>) => void;
  onRemove: (id: string) => void;
  onRevert: (id: string) => void;
  onRestore: (key: string) => void;
  onCopy: (value: string) => void;
  /** The id of a row that was just added: it scrolls into view and takes focus. */
  focusId?: string | null;
  /** Called once the row has taken focus, so it does not do so again if it is remounted later. */
  onFocused?: () => void;
};

const groupOf = (g: string) => g.trim().toLowerCase() || "default";

/** The key list: every row with its change state, plus the keys removed since the last save. Filters combine. */
export function KeyTable({ rows, statuses, group, search, status, canWrite, groupChoices, onChange, onRemove, onRevert, onRestore, onCopy, focusId, onFocused }: Props) {
  const needle = search.trim().toLowerCase();
  const items = useMemo(() => {
    const keep = (key: string, g: string, kind: string) =>
      (!group || groupOf(g) === group) &&
      (!needle || key.toLowerCase().includes(needle)) &&
      (status === "all" || status === kind);
    return displayItems(rows, statuses.removed).filter((item) =>
      item.kind === "removed"
        ? keep(item.removed.key, item.removed.group, "removed")
        : keep(item.row.key, item.row.group, statuses.byId.get(item.row.id)?.status ?? "neutral"),
    );
  }, [rows, statuses, group, needle, status]);

  const filtering = Boolean(group || needle || status !== "all");
  const total = rows.length + statuses.removed.length;

  return (
    <Surface className="overflow-hidden">
      <div className="hidden grid-cols-[minmax(8rem,1fr)_minmax(12rem,2fr)_7rem_auto] gap-2 border-b bg-muted/50 px-4 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground sm:grid">
        <span>Key</span>
        <span>Value</span>
        <span title="Which Secret or ConfigMap a Kubernetes link puts this key in">Group</span>
        <span className="w-24 text-right">{filtering ? `${items.length} of ${total}` : `${total} total`}</span>
      </div>
      {total === 0 ? (
        <div className="px-4 py-12 text-center">
          <div className="mx-auto grid size-10 place-items-center rounded-lg bg-muted text-muted-foreground">
            <KeyRound className="size-5" />
          </div>
          <p className="mt-3 text-sm font-medium">No keys yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {canWrite ? "Add a key, or paste a .env file with Import." : "This environment has no keys."}
          </p>
        </div>
      ) : items.length === 0 ? (
        <p className="px-4 py-10 text-center text-sm text-muted-foreground">No keys match.</p>
      ) : (
        items.map((item) =>
          item.kind === "removed" ? (
            <RemovedRow key={`removed-${item.removed.key}`} removed={item.removed} canWrite={canWrite} onRestore={onRestore} />
          ) : (
            <KeyRow
              key={item.row.id}
              row={item.row}
              status={statuses.byId.get(item.row.id) ?? { status: "neutral", keyChanged: false, valueChanged: false, groupChanged: false }}
              canWrite={canWrite}
              groupChoices={groupChoices}
              onChange={onChange}
              onRemove={onRemove}
              onRevert={onRevert}
              onCopy={onCopy}
              autoFocus={item.row.id === focusId}
              onAutoFocused={onFocused}
            />
          )
        )
      )}
    </Surface>
  );
}
