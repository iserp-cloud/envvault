/**
 * Where you are in the dashboard, kept in the URL hash so a refresh (or a copied link) comes back to the same
 * place: `#/projects/<project>/<environment>/<panel>`, a settings page such as `#/settings` or `#/server-users`, `#/groups[/<id>]` or `#/users[/<username>]`. The hash never leaves the
 * browser, so project and environment names are not sent anywhere.
 */
/** Settings pages without anything to open inside them. */
const PLAIN = ["settings", "tokens", "activity", "sessions", "server-users", "server-invites", "server-activity"] as const;
export type AppPage = "projects" | "groups" | "users" | (typeof PLAIN)[number];
export type ProjectPane = "env" | "settings" | "history" | "kubernetes";

/** `id` is the open group (groups page) or person (users page). */
export type Route = { page: AppPage; project: string | null; env: string | null; pane: ProjectPane; id: string | null };

const PANES: ProjectPane[] = ["env", "settings", "history", "kubernetes"];

export function parseRoute(hash: string): Route {
  const route: Route = { page: "projects", project: null, env: null, pane: "env", id: null };
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const decode = (s: string | undefined) => {
    if (!s) return null;
    try {
      return decodeURIComponent(s);
    } catch {
      return null;
    }
  };
  if (parts[0] === "admin") return { ...route, page: "server-users" }; // links from before the split
  const plain = PLAIN.find((p) => p === parts[0]);
  if (plain) return { ...route, page: plain };
  if (parts[0] === "groups" || parts[0] === "users") return { ...route, page: parts[0], id: decode(parts[1]) };
  if (parts[0] === "projects") {
    route.project = decode(parts[1]);
    route.env = route.project ? decode(parts[2]) : null;
    const pane = parts[3] as ProjectPane | undefined;
    if (route.env && pane && PANES.includes(pane)) route.pane = pane;
  }
  return route;
}

export function formatRoute(r: Route): string {
  if (r.page === "groups" || r.page === "users") return r.id ? `#/${r.page}/${encodeURIComponent(r.id)}` : `#/${r.page}`;
  if (r.page !== "projects") return `#/${r.page}`;
  if (!r.project) return "#/projects";
  const base = `#/projects/${encodeURIComponent(r.project)}`;
  if (!r.env) return base;
  const env = `${base}/${encodeURIComponent(r.env)}`;
  return r.pane === "env" ? env : `${env}/${r.pane}`;
}
