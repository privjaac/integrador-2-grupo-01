export function projectCancellationStatus(cancellations = [], resumptions = [], now = Date.now()) {
  const effective = cancellations.flatMap((cancellation) => cancellation.events
    .filter((event) => event.event_type === "efectiva" && event.effective_at)
    .map((event) => ({ cancellation, event })))
    .filter(({ event }) => new Date(event.effective_at).getTime() <= now)
    .sort((left, right) => (
      new Date(right.event.effective_at).getTime() - new Date(left.event.effective_at).getTime()
      || Number(right.event.id || 0) - Number(left.event.id || 0)
    ));

  const latest = effective[0];
  if (!latest) return { current: null, resumed: null };

  const resumption = resumptions.find((item) => (
    Number(item.cancellation_id) === Number(latest.cancellation.id)
    && item.events.some((event) => (
      event.event_type === "reanudacion_registrada"
      && new Date(event.occurred_at).getTime() > new Date(latest.event.occurred_at).getTime()
    ))
  ));

  return resumption
    ? { current: null, resumed: { ...latest, resumption } }
    : { current: latest, resumed: null };
}

export function projectCancellationActions(events = [], { canEvaluate, canResolve, role } = {}) {
  const latest = events.at(-1)?.event_type;
  const technical = events.find((event) => event.event_type === "evaluacion_tecnica");
  const commercial = events.find((event) => event.event_type === "evaluacion_comercial"
    || (event.event_type === "escalamiento_l1" && event.data?.source === "evaluacion_comercial_l2"));
  const requiresL1 = technical?.data?.l1_intervention_required === true
    || events.some((event) => event.event_type === "escalamiento_l1");
  const l2 = role === "L2" && canResolve;
  const open = latest && !["denegada", "decision_l1_denegada", "efectiva"].includes(latest);
  return {
    canReview: Boolean(canEvaluate && role === "L3" && !technical && ["solicitada", "escalamiento_l1"].includes(latest)),
    canEscalate: Boolean(l2 && open && latest !== "decision_l1_autorizada"),
    canEvaluateCommercially: Boolean(l2 && technical && !commercial && ["evaluacion_tecnica", "escalamiento_l1"].includes(latest)),
    canDecideCommercially: Boolean(l2 && latest === "evaluacion_comercial" && !requiresL1),
    canApplyEffectivity: Boolean(l2 && (latest === "decision_l1_autorizada" || (latest === "autorizada" && !requiresL1))),
    awaitsL1: Boolean(open && requiresL1 && latest !== "decision_l1_autorizada"),
  };
}
