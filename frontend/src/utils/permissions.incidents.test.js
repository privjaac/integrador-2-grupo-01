import assert from "node:assert/strict";
import { test } from "node:test";
import { can, canAccessRoute, getAccessibleRoutes } from "./permissions.js";

test("each legacy collaborator role may open the incident panel and report", () => {
  for (const role of ["L1", "L2", "L3", "L4", "L5"]) {
    assert.equal(canAccessRoute({ role }, "/incidentes"), true);
    assert.equal(getAccessibleRoutes({ role }).includes("/incidentes"), true);
    assert.equal(can({ role }, "incidents", "report"), true);
  }
  assert.equal(canAccessRoute(null, "/incidentes"), false);
});

test("incident management respects both level ceiling and an explicit role subset", () => {
  assert.equal(can({ role: "L2" }, "incidents", "triage"), true);
  assert.equal(can({ role: "L3" }, "incidents", "triage"), false);
  assert.equal(can({ role: "L5" }, "incidents", "work"), false);
  assert.equal(canAccessRoute({ role: "L2", permissions: [] }, "/incidentes"), false);
  const readonly = { role: "L4", permissions: ["incidents.view"] };
  assert.equal(canAccessRoute(readonly, "/incidentes"), true);
  assert.equal(can(readonly, "incidents", "report"), false);
});
