import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";

type Props = {
  title: string;
  description?: ReactNode;
  back?: { label: string; onClick: () => void };
  /** A picture or initials beside the title. */
  media?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
};

/** Every settings screen: full width like a project, with the same title size and side padding. */
export function Page({ title, description, back, media, action, children }: Props) {
  return (
    <div className="flex w-full flex-col gap-5 px-6 py-5">
      <header className="flex flex-wrap items-end gap-3 border-b pb-4">
        <div className="grid min-w-0 gap-1">
          {back && (
            <button type="button" onClick={back.onClick} className="mb-1 flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ArrowLeft className="size-3.5" /> {back.label}
            </button>
          )}
          <div className="flex items-center gap-3">
            {media}
            <div className="grid min-w-0 gap-1">
              <h1 className="truncate text-xl font-semibold tracking-tight">{title}</h1>
              {description && <div className="text-sm text-muted-foreground">{description}</div>}
            </div>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-2">{action}</div>
      </header>
      {children}
    </div>
  );
}

/** What a screen shows when there is nothing to list yet. */
export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="rounded-xl border border-dashed bg-card p-8 text-center text-sm text-muted-foreground">{children}</p>;
}
