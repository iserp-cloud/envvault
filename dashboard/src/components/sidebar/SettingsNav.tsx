import { Activity, ArrowLeft, KeyRound, Laptop, Link2, Settings, UserRound, UsersRound, type LucideIcon } from "lucide-react";
import type { AppPage } from "@/lib/route";
import type { SettingsSection } from "@/lib/settings-menu";
import { cn } from "@/lib/utils";

const ICON: Partial<Record<AppPage, LucideIcon>> = {
  settings: Settings,
  users: UserRound,
  groups: UsersRound,
  tokens: KeyRound,
  activity: Activity,
  "server-users": UserRound,
  "server-invites": Link2,
  "server-activity": Activity,
  sessions: Laptop,
};

/** The sidebar while you are in settings: it replaces the project tree, with a way back. */
export function SettingsNav({ sections, page, onNavigate }: { sections: SettingsSection[]; page: AppPage; onNavigate: (page: AppPage) => void }) {
  return (
    <nav aria-label="Settings" className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      <button type="button" onClick={() => onNavigate("projects")} className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
        <ArrowLeft className="size-4" />
        Back to projects
      </button>
      {sections.map(({ title, items }) => (
        <div key={title} className="mt-4 space-y-0.5">
          <h2 className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{title}</h2>
          {items.map((item) => {
            const Icon = ICON[item.page] ?? Settings;
            return (
              <button
                key={item.page}
                type="button"
                onClick={() => onNavigate(item.page)}
                aria-current={page === item.page ? "page" : undefined}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition-colors",
                  page === item.page ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="size-4" />
                {item.label}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
