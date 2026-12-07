import type { AppPage } from "./route";

export type SettingsSection = { title: "Workspace" | "Server" | "Account"; items: { page: AppPage; label: string }[] };

/** What the settings sidebar offers this person. The server still checks every request. */
export function settingsMenu({ isOrg, isManager, isServerAdmin }: { isOrg: boolean; isManager: boolean; isServerAdmin: boolean }): SettingsSection[] {
  const workspace: SettingsSection["items"] = [
    { page: "settings", label: "General" },
    ...(isOrg ? ([{ page: "users", label: "Users" }, { page: "groups", label: "Groups" }] as const) : []),
    ...(isManager ? ([{ page: "tokens", label: "Service tokens" }, { page: "activity", label: "Activity log" }] as const) : []),
  ];
  const server: SettingsSection[] = isServerAdmin
    ? [{ title: "Server", items: [{ page: "server-users", label: "Users" }, { page: "server-invites", label: "Invites" }, { page: "server-activity", label: "Activity log" }] }]
    : [];
  return [{ title: "Workspace", items: workspace }, ...server, { title: "Account", items: [{ page: "sessions", label: "Sessions" }] }];
}
