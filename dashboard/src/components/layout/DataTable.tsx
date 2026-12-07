import type { ReactNode } from "react";
import { Surface } from "@/components/ui/card";

/** A bordered table whose rows open something: small text, a header row, hover. */
export function Table({ columns, children }: { columns: { label: string; className?: string }[]; children: ReactNode }) {
  return (
    <Surface className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left text-xs font-medium text-muted-foreground">
            {columns.map((c) => <th key={c.label} className={`px-4 py-2.5 ${c.className ?? ""}`}>{c.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y">{children}</tbody>
      </table>
    </Surface>
  );
}

/** A row that is a link to its detail page. */
export function Row({ onOpen, children }: { onOpen: () => void; children: ReactNode }) {
  return (
    <tr tabIndex={0} role="link" onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}
      className="cursor-pointer hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none">
      {children}
    </tr>
  );
}
