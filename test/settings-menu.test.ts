import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { settingsMenu } from "../dashboard/src/lib/settings-menu.js";

const pages = (who: Parameters<typeof settingsMenu>[0]) => Object.fromEntries(settingsMenu(who).map((s) => [s.title, s.items.map((i) => i.page)]));

describe("settings menu", () => {
  it("gives an organization admin who runs the server everything", () => {
    assert.deepEqual(pages({ isOrg: true, isManager: true, isServerAdmin: true }), {
      Workspace: ["settings", "users", "groups", "tokens", "activity"],
      Server: ["server-users", "server-invites", "server-activity"],
      Account: ["sessions"],
    });
  });

  it("keeps tokens, activity and the server from a plain member", () => {
    assert.deepEqual(pages({ isOrg: true, isManager: false, isServerAdmin: false }), {
      Workspace: ["settings", "users", "groups"],
      Account: ["sessions"],
    });
  });

  it("has no users or groups in a personal workspace", () => {
    assert.deepEqual(pages({ isOrg: false, isManager: true, isServerAdmin: false }).Workspace, ["settings", "tokens", "activity"]);
  });
});
