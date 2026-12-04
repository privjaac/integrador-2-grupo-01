import assert from "node:assert/strict";
import test from "node:test";
import { projectCancellationActions, projectCancellationStatus } from "./projectCancellationStatus.js";

const effective = { id: 4, event_type: "efectiva", effective_at: "2026-10-27T20:00:00-05:00", occurred_at: "2026-10-27T20:01:00-05:00" };

test("a cancellation followed by a recorded resumption is historical, not currently effective", () => {
  const result = projectCancellationStatus(
    [{ id: 1, events: [effective] }],
    [{ cancellation_id: 1, events: [{ event_type: "reanudacion_registrada", occurred_at: "2026-10-28T20:00:00-05:00" }] }],
    Date.parse("2026-10-30T12:00:00-05:00"),
  );
  assert.equal(result.current, null);
  assert.equal(result.resumed.cancellation.id, 1);
});

test("an effective cancellation without a later resumption remains current", () => {
  const result = projectCancellationStatus([{ id: 1, events: [effective] }], [], Date.parse("2026-10-30T12:00:00-05:00"));
  assert.equal(result.current.cancellation.id, 1);
  assert.equal(result.resumed, null);
});

test("future effectivity is not presented as a current restriction", () => {
  const future = { ...effective, effective_at: "2026-11-01T20:00:00-05:00" };
  const result = projectCancellationStatus([{ id: 1, events: [future] }], [], Date.parse("2026-10-30T12:00:00-05:00"));
  assert.equal(result.current, null);
  assert.equal(result.resumed, null);
});

const l2 = { role: "L2", canResolve: true };
const l3 = { role: "L3", canEvaluate: true };
const submitted = { event_type: "solicitada" };
const technicallyEvaluated = { event_type: "evaluacion_tecnica" };
const commerciallyEvaluated = { event_type: "evaluacion_comercial" };
const ordinaryAuthorization = { event_type: "autorizada" };
const formallyEscalated = { event_type: "escalamiento_l1" };

test("ordinary authorization can be escalated; after escalation the L2 decision and effectivity are hidden", () => {
  const ordinary = [submitted, technicallyEvaluated, commerciallyEvaluated, ordinaryAuthorization];
  assert.equal(projectCancellationActions(ordinary, l2).canEscalate, true);
  assert.equal(projectCancellationActions(ordinary, l2).canApplyEffectivity, true);

  const escalated = [...ordinary, formallyEscalated];
  const actions = projectCancellationActions(escalated, l2);
  assert.equal(actions.canApplyEffectivity, false);
  assert.equal(actions.canDecideCommercially, false);
  assert.equal(actions.canEvaluateCommercially, false);
  assert.equal(actions.awaitsL1, true);

  const resolved = projectCancellationActions([...escalated, { event_type: "decision_l1_autorizada" }], l2);
  assert.equal(resolved.awaitsL1, false);
  assert.equal(resolved.canEscalate, false);
  assert.equal(resolved.canApplyEffectivity, true);
});

test("early formal escalation preserves both required evaluations without enabling ordinary resolution", () => {
  const early = [submitted, formallyEscalated];
  assert.equal(projectCancellationActions(early, l2).canEvaluateCommercially, false);
  assert.equal(projectCancellationActions(early, l3).canReview, true);
  assert.equal(projectCancellationActions([...early, technicallyEvaluated], l2).canEvaluateCommercially, true);
  assert.equal(projectCancellationActions([...early, technicallyEvaluated, commerciallyEvaluated], l2).canDecideCommercially, false);
});

test("formal escalation is only offered to L2 with permission on a case that is not resolved", () => {
  const ordinary = [submitted, technicallyEvaluated, commerciallyEvaluated, ordinaryAuthorization];
  assert.equal(projectCancellationActions([], l2).canEscalate, false);
  assert.equal(projectCancellationActions(ordinary, { role: "L1", canResolve: true }).canEscalate, false);
  assert.equal(projectCancellationActions(ordinary, { role: "L2", canResolve: false }).canEscalate, false);
  for (const type of ["decision_l1_denegada", "denegada", "efectiva"]) {
    assert.equal(projectCancellationActions([...ordinary, { event_type: type }], l2).canEscalate, false);
  }
});
