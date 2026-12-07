import assert from "node:assert/strict";
import { test } from "node:test";
import { accessByProject } from "../dashboard/src/lib/group-access";

const envs = [
  { project: "api", name: "dev" },
  { project: "api", name: "prod" },
  { project: "web", name: "dev" },
];

test("a person's access is listed per project with a count for each permission", () => {
  const groups = [
    { id: "1", name: "readers", permissions: { api: { dev: ["read" as const], prod: ["read" as const] } }, members: ["ann"] },
    { id: "2", name: "writers", permissions: { api: { dev: ["read" as const, "update" as const, "delete" as const] } }, members: ["ann"] },
  ];
  assert.deepEqual(accessByProject("ann", groups, envs), [
    {
      project: "api",
      envs: [
        { name: "dev", read: true, update: true, delete: true },
        { name: "prod", read: true, update: false, delete: false },
      ],
      counts: { read: 2, update: 1, delete: 1 },
    },
  ]);
});

test("someone in no group has no access", () => {
  assert.deepEqual(accessByProject("bob", [], envs), []);
});
