import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatRoute, parseRoute } from "../dashboard/src/lib/route.js";

describe("dashboard URL route", () => {
  it("round-trips pages, projects, environments and panels, including awkward names", () => {
    const routes = [
      { page: "projects", project: null, env: null, pane: "env", id: null },
      { page: "projects", project: "shop", env: null, pane: "env", id: null },
      { page: "projects", project: "shop", env: "prod", pane: "env", id: null },
      { page: "projects", project: "my shop/ü", env: "a b#c", pane: "kubernetes", id: null },
      { page: "settings", project: null, env: null, pane: "env", id: null },
      { page: "tokens", project: null, env: null, pane: "env", id: null },
      { page: "activity", project: null, env: null, pane: "env", id: null },
      { page: "sessions", project: null, env: null, pane: "env", id: null },
      { page: "server-users", project: null, env: null, pane: "env", id: null },
      { page: "server-invites", project: null, env: null, pane: "env", id: null },
      { page: "server-activity", project: null, env: null, pane: "env", id: null },
      { page: "groups", project: null, env: null, pane: "env", id: null },
      { page: "groups", project: null, env: null, pane: "env", id: "3f2a-9c" },
      { page: "users", project: null, env: null, pane: "env", id: null },
      { page: "users", project: null, env: null, pane: "env", id: "ana maria/ü" },
    ] as const;
    for (const r of routes) assert.deepEqual(parseRoute(formatRoute(r)), r);
  });

  it("an old administration link opens the server's users", () => {
    assert.equal(parseRoute("#/admin").page, "server-users");
  });

  it("an empty, unknown or broken hash is the projects page", () => {
    const home = { page: "projects", project: null, env: null, pane: "env", id: null };
    for (const h of ["", "#", "#/", "#/nope", "#/projects/%E0%A4%A", "#/projects/p/e/bogus"]) {
      const r = parseRoute(h);
      assert.equal(r.page, "projects", h);
      assert.equal(r.pane, "env", h);
    }
    assert.deepEqual(parseRoute(""), home);
  });
});
