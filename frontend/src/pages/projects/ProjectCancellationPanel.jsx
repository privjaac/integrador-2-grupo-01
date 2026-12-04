import { useCallback, useEffect, useState } from "react";
import {
  decideProjectCancellation, decideProjectResumptionCommercially,
  escalateProjectCancellationToL1, evaluateProjectCancellation, evaluateProjectCancellationCommercially,
  evaluateProjectResumption, getProjectCancellations, getProjectResumptions,
  openProjectCancellation, recordProjectCancellationEffectivity,
} from "../../api/projects";
import Button from "../../components/ui/Button";
import { ProjectTimeline } from "./ProjectEventDetails";
import { cancellationEventLabels, resumptionEventLabels } from "./projectEventLabels";
import { projectCancellationActions, projectCancellationStatus } from "./projectCancellationStatus";
import "./ProjectsPage.css";

const fieldStyle = { boxSizing: "border-box", padding: "10px 12px", background: "#0b0d1a", color: "white", border: "1px solid rgba(63,229,229,.28)", borderRadius: 6, width: "100%", font: "inherit" };
const disclosureStyle = { color: "#3fe5e5", cursor: "pointer", fontWeight: 600, padding: "6px 0" };
function FormalEscalationForm({ busy, onEscalate }) {
  const initial = { reason: "", evidence: "", source_origin: "", source_reference: "", received_at: "" };
  const [input, setInput] = useState(initial);
  const update = (event) => setInput((previous) => ({ ...previous, [event.target.name]: event.target.value }));
  const receivedAt = new Date(input.received_at);
  const isValid = Object.values(input).every((value) => value.trim()) && Number.isFinite(receivedAt.getTime());
  return <details>
    <summary style={disclosureStyle}>Escalar formalmente a L1</summary>
    <form style={{ display: "grid", gap: 10, marginTop: 10 }} onSubmit={async (event) => {
      event.preventDefault();
      if (busy || !isValid) return;
      const saved = await onEscalate({
        is_urgent: true,
        source_origin: input.source_origin.trim(),
        source_reference: input.source_reference.trim(),
        received_at: receivedAt.toISOString(),
        reason: input.reason.trim(),
        evidence: input.evidence.trim(),
      });
      if (saved) setInput(initial);
    }}>
      <p className="project-muted" style={{ margin: 0 }}>Para comunicaciones urgentes verificables. La efectividad queda bloqueada hasta una decisión L1, incluso si L2 ya autorizó.</p>
      <label>Procedencia de la comunicación<input required maxLength={200} name="source_origin" value={input.source_origin} onChange={update} style={fieldStyle} /></label>
      <label>Referencia de la comunicación<input required maxLength={200} name="source_reference" value={input.source_reference} onChange={update} style={fieldStyle} /></label>
      <label>Fecha y hora de recepción (hora local)<input required type="datetime-local" name="received_at" value={input.received_at} onChange={update} style={fieldStyle} /></label>
      <label>Motivo urgente<textarea required name="reason" value={input.reason} onChange={update} style={fieldStyle} /></label>
      <label>Evidencia del escalamiento<input required name="evidence" value={input.evidence} onChange={update} style={fieldStyle} /></label>
      <Button type="submit" disabled={busy || !isValid}>Registrar escalamiento urgente</Button>
    </form>
  </details>;
}

export default function ProjectCancellationPanel({ project, user, canRequest, canEvaluate, canResolve }) {
  const [cancellations, setCancellations] = useState([]);
  const [resumptions, setResumptions] = useState([]);
  const [scope, setScope] = useState(project.scope || "");
  const [reason, setReason] = useState("");
  const [evidence, setEvidence] = useState("");
  const [technical, setTechnical] = useState({ affected_tasks_assessment: "", obligations_assessment: "", evidence: "", l1_intervention_required: false, l1_exception_reason: "" });
  const [commercial, setCommercial] = useState({ within_l2_competence: false, commercial_consequences: "", effectivity_conditions: "", evidence: "" });
  const [decision, setDecision] = useState({ authorized: false, reason: "", evidence: "", planned_effective_at: "" });
  const [effectivity, setEffectivity] = useState({ reason: "", evidence: "" });
  const [resumptionTechnical, setResumptionTechnical] = useState({ feasibility: "", pending_work: "", evidence: "" });
  const [resumptionDecision, setResumptionDecision] = useState({ authorized: false, reason: "", conditions: "", evidence: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const [cancellationRows, resumptionRows] = await Promise.all([
        getProjectCancellations(project.id), getProjectResumptions(project.id),
      ]);
      setCancellations(cancellationRows);
      setResumptions(resumptionRows);
      setError("");
    } catch (requestError) {
      setError(requestError.userMessage || requestError.response?.data?.detail || "No se pudo cargar el historial de cancelación.");
    }
  }, [project.id]);

  useEffect(() => { refresh(); }, [refresh]);

  const current = [...cancellations].reverse().find((item) => {
    const last = item.events.at(-1)?.event_type;
    return !["denegada", "decision_l1_denegada", "efectiva"].includes(last);
  });
  const latestEvent = current?.events.at(-1);
  const cancellationStatus = projectCancellationStatus(cancellations, resumptions);
  const effectiveCancellation = cancellationStatus.current?.cancellation;
  const isEffective = Boolean(effectiveCancellation);
  const canOpenCancellation = canRequest && !current && !isEffective && project.status !== "Entregado";
  const { canReview, canEscalate, canEvaluateCommercially, canDecideCommercially, canApplyEffectivity, awaitsL1 } =
    projectCancellationActions(current?.events, { canEvaluate, canResolve, role: user?.role });
  const existingResumption = effectiveCancellation && resumptions.find((item) => item.cancellation_id === effectiveCancellation.id);
  const canEvaluateResume = user?.role === "L3" && effectiveCancellation && !existingResumption;
  const canDecideResume = user?.role === "L2" && existingResumption
    && existingResumption.events.some((event) => event.event_type === "evaluacion_tecnica")
    && !existingResumption.events.some((event) => ["decision_comercial_aprobada", "decision_comercial_denegada"].includes(event.event_type));

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
      return true;
    } catch (requestError) {
      setError(requestError.userMessage || requestError.response?.data?.detail || "No se pudo registrar la actuación.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return <article className="project-cancellation-panel project-operation-card" style={{ display: "grid", gap: 10, margin: "12px 0" }}>
    <header>
      <h3 style={{ margin: "0 0 6px" }}>Cancelación integral · {project.name}</h3>
      <p style={{ color: "#aab2c5", margin: 0 }}>Al hacerse efectiva, restringe el trabajo ordinario del alcance registrado. No cambia el estado ni cancela tareas en bloque.</p>
    </header>
    {isEffective && <p role="status" style={{ color: "#f3c969", margin: 0, padding: 10, background: "rgba(243,201,105,.08)", borderRadius: 6 }}>Cancelación efectiva vigente (expediente #{effectiveCancellation.id}): se conserva el estado ordinario «{project.status}» y el historial del proyecto.</p>}
    {cancellationStatus.resumed && <p role="status" style={{ color: "#aab2c5", margin: 0, padding: 10, background: "rgba(255,255,255,.035)", borderRadius: 6 }}>Antecedente histórico: la cancelación efectiva del expediente #{cancellationStatus.resumed.cancellation.id} fue seguida por una reanudación registrada. No representa una restricción vigente.</p>}
    {error && <p role="alert" style={{ color: "#ff718b" }}>{error}</p>}
    {canOpenCancellation && <details>
      <summary style={disclosureStyle}>Solicitar cancelación integral</summary>
      <div style={{ display: "grid", gap: 10, maxWidth: 760, marginTop: 10 }}>
      <label style={{ display: "grid", gap: 4 }}>Alcance completo vigente<textarea required value={scope} onChange={(event) => setScope(event.target.value)} style={fieldStyle} /></label>
      <label style={{ display: "grid", gap: 4 }}>Motivo<textarea required value={reason} onChange={(event) => setReason(event.target.value)} style={fieldStyle} /></label>
      <label style={{ display: "grid", gap: 4 }}>Referencia de evidencia<input required value={evidence} onChange={(event) => setEvidence(event.target.value)} style={fieldStyle} /></label>
      <Button disabled={busy || !scope.trim() || !reason.trim() || !evidence.trim()} onClick={() => run(async () => {
        await openProjectCancellation(project.id, { cancelled_scope: scope, reason, evidence });
        setReason(""); setEvidence("");
      })}>Registrar solicitud integral</Button>
      </div>
    </details>}
    {current && <section style={{ display: "grid", gap: 8, marginTop: 14, maxWidth: 760 }}>
      <div className="project-current-case">
        <strong>Expediente #{current.id} · {cancellationEventLabels[latestEvent?.event_type] || latestEvent?.event_type}</strong>
        <p className="project-muted">Alcance: {current.cancelled_scope}</p>
        <ProjectTimeline events={[latestEvent]} labels={cancellationEventLabels} />
      </div>
      {canReview && <details>
        <summary style={disclosureStyle}>Registrar evaluación técnica L3</summary>
        <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        <label style={{ display: "grid", gap: 4 }}>Consecuencias técnicas y tratamiento individual de tareas<textarea value={technical.affected_tasks_assessment} onChange={(event) => setTechnical({ ...technical, affected_tasks_assessment: event.target.value })} style={fieldStyle} /></label>
        <label style={{ display: "grid", gap: 4 }}>Obligaciones y actividades residuales<textarea value={technical.obligations_assessment} onChange={(event) => setTechnical({ ...technical, obligations_assessment: event.target.value })} style={fieldStyle} /></label>
        <label style={{ display: "grid", gap: 4 }}>Evidencia técnica<input value={technical.evidence} onChange={(event) => setTechnical({ ...technical, evidence: event.target.value })} style={fieldStyle} /></label>
        <label><input type="checkbox" checked={technical.l1_intervention_required} onChange={(event) => setTechnical({ ...technical, l1_intervention_required: event.target.checked, l1_exception_reason: "" })} /> Requiere intervención excepcional L1</label>
        {technical.l1_intervention_required && <label style={{ display: "grid", gap: 4 }}>Circunstancia técnica excepcional<textarea value={technical.l1_exception_reason} onChange={(event) => setTechnical({ ...technical, l1_exception_reason: event.target.value })} style={fieldStyle} /></label>}
        <Button disabled={busy || !technical.affected_tasks_assessment.trim() || !technical.obligations_assessment.trim() || !technical.evidence.trim() || (technical.l1_intervention_required && !technical.l1_exception_reason.trim())} onClick={() => run(async () => {
          await evaluateProjectCancellation(project.id, current.id, {
            ...technical,
            l1_exception_reason: technical.l1_intervention_required ? technical.l1_exception_reason : null,
          });
        })}>Registrar evaluación técnica L3</Button>
        </div>
      </details>}
      {canEvaluateCommercially && <div style={{ display: "grid", gap: 8 }}>
        <details>
        <summary style={disclosureStyle}>Registrar evaluación comercial L2</summary>
        <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        <label><input type="checkbox" checked={commercial.within_l2_competence} onChange={(event) => setCommercial({ ...commercial, within_l2_competence: event.target.checked })} /> La evaluación acredita que permanece dentro de la competencia ordinaria L2</label>
        <label>Consecuencias comerciales<textarea value={commercial.commercial_consequences} onChange={(event) => setCommercial({ ...commercial, commercial_consequences: event.target.value })} style={fieldStyle} /></label>
        <label>Condiciones de efectividad<textarea value={commercial.effectivity_conditions} onChange={(event) => setCommercial({ ...commercial, effectivity_conditions: event.target.value })} style={fieldStyle} /></label>
        <label>Evidencia comercial<input value={commercial.evidence} onChange={(event) => setCommercial({ ...commercial, evidence: event.target.value })} style={fieldStyle} /></label>
        <Button disabled={busy || !commercial.commercial_consequences.trim() || !commercial.effectivity_conditions.trim() || !commercial.evidence.trim()} onClick={() => run(async () => {
          await evaluateProjectCancellationCommercially(project.id, current.id, commercial);
          setCommercial({ within_l2_competence: false, commercial_consequences: "", effectivity_conditions: "", evidence: "" });
        })}>Registrar evaluación comercial y escalamiento si corresponde</Button>
        </div>
        </details>
      </div>}
      {canDecideCommercially && <div style={{ display: "grid", gap: 8 }}>
        <details>
        <summary style={disclosureStyle}>Registrar decisión ordinaria L2</summary>
        <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        <label><input type="checkbox" checked={decision.authorized} onChange={(event) => setDecision({ ...decision, authorized: event.target.checked })} /> Autorizar conforme a la evaluación comercial registrada</label>
        {decision.authorized && <label>Fecha prevista de efectividad<input type="datetime-local" value={decision.planned_effective_at} onChange={(event) => setDecision({ ...decision, planned_effective_at: event.target.value })} style={fieldStyle} /></label>}
        <label>Motivo<textarea value={decision.reason} onChange={(event) => setDecision({ ...decision, reason: event.target.value })} style={fieldStyle} /></label>
        <label>Evidencia<input value={decision.evidence} onChange={(event) => setDecision({ ...decision, evidence: event.target.value })} style={fieldStyle} /></label>
        <Button disabled={busy || !decision.reason.trim() || !decision.evidence.trim() || (decision.authorized && !decision.planned_effective_at)} onClick={() => run(async () => {
          const commercialEvent = [...current.events].reverse().find((event) => event.event_type === "evaluacion_comercial");
          await decideProjectCancellation(project.id, current.id, {
            authorized: Boolean(decision.authorized), reason: decision.reason, evidence: decision.evidence,
            commercial_consequences: decision.authorized ? commercialEvent?.data?.commercial_consequences : null,
            effectivity_conditions: decision.authorized ? commercialEvent?.data?.effectivity_conditions : null,
            planned_effective_at: decision.authorized ? new Date(decision.planned_effective_at).toISOString() : null,
          });
          setDecision({ authorized: false, reason: "", evidence: "", planned_effective_at: "" });
        })}>Registrar decisión L2</Button>
        </div>
        </details>
      </div>}
      {awaitsL1 && <p role="status" className="project-muted">Pendiente de decisión L1. Mientras tanto no se puede registrar la efectividad.</p>}
      {canEscalate && <FormalEscalationForm key={current.id} busy={busy}
        onEscalate={(payload) => run(() => escalateProjectCancellationToL1(project.id, current.id, payload))} />}
      {canApplyEffectivity && <div style={{ display: "grid", gap: 8 }}>
        <details>
        <summary style={disclosureStyle}>Registrar constancia de efectividad</summary>
        <div style={{ display: "grid", gap: 10, marginTop: 10 }}>
        <label>Motivo<textarea value={effectivity.reason} onChange={(event) => setEffectivity({ ...effectivity, reason: event.target.value })} style={fieldStyle} /></label>
        <label>Evidencia<input value={effectivity.evidence} onChange={(event) => setEffectivity({ ...effectivity, evidence: event.target.value })} style={fieldStyle} /></label>
        <Button disabled={busy || !effectivity.reason.trim() || !effectivity.evidence.trim()} onClick={() => run(async () => {
          await recordProjectCancellationEffectivity(project.id, current.id, { conditions_satisfied: true, ...effectivity });
          setEffectivity({ reason: "", evidence: "" });
        })}>Registrar cancelación efectiva</Button>
        </div>
        </details>
      </div>}
    </section>}
    {cancellations.length > 0 && <details className="project-history" style={{ borderTop: "1px solid #34394a", marginTop: 8, paddingTop: 8 }}>
      <summary style={disclosureStyle}>Historial de cancelaciones ({cancellations.length})</summary>
      {cancellations.map((item) => <section key={item.id} style={{ borderTop: "1px solid #34394a", marginTop: 12, paddingTop: 8 }}>
      <strong>Expediente #{item.id} · {item.cancelled_scope}</strong>
      <p className="project-muted">Solicitud por {item.opened_by_name} · {new Date(item.opened_at).toLocaleString()}</p>
      <p className="project-muted"><strong>Motivo inicial:</strong> {item.reason}</p>
      {item.evidence && <p className="project-muted"><strong>Evidencia inicial:</strong> {item.evidence}</p>}
      <ProjectTimeline events={item.events} labels={cancellationEventLabels} />
      </section>)}
    </details>}
    {canEvaluateResume && <details style={{ marginTop: 12 }}>
      <summary style={disclosureStyle}>Registrar evaluación técnica para reanudación · cancelación #{effectiveCancellation.id}</summary>
      <section style={{ display: "grid", gap: 8, marginTop: 10, maxWidth: 760 }}>
      <label>Viabilidad<textarea value={resumptionTechnical.feasibility} onChange={(event) => setResumptionTechnical({ ...resumptionTechnical, feasibility: event.target.value })} style={fieldStyle} /></label>
      <label>Trabajo pendiente<textarea value={resumptionTechnical.pending_work} onChange={(event) => setResumptionTechnical({ ...resumptionTechnical, pending_work: event.target.value })} style={fieldStyle} /></label>
      <label>Evidencia técnica<input value={resumptionTechnical.evidence} onChange={(event) => setResumptionTechnical({ ...resumptionTechnical, evidence: event.target.value })} style={fieldStyle} /></label>
      <Button disabled={busy || !Object.values(resumptionTechnical).every((value) => value.trim())} onClick={() => run(async () => {
        await evaluateProjectResumption(project.id, effectiveCancellation.id, resumptionTechnical);
        setResumptionTechnical({ feasibility: "", pending_work: "", evidence: "" });
      })}>Registrar evaluación técnica L3</Button>
      </section>
    </details>}
    {canDecideResume && <details style={{ marginTop: 12 }}>
      <summary style={disclosureStyle}>Registrar decisión comercial L2 · reanudación #{existingResumption.id}</summary>
      <section style={{ display: "grid", gap: 8, marginTop: 10, maxWidth: 760 }}>
      <label><input type="checkbox" checked={resumptionDecision.authorized} onChange={(event) => setResumptionDecision({ ...resumptionDecision, authorized: event.target.checked })} /> Aprobar reanudación comercial</label>
      <label>Motivo<textarea value={resumptionDecision.reason} onChange={(event) => setResumptionDecision({ ...resumptionDecision, reason: event.target.value })} style={fieldStyle} /></label>
      <label>Condiciones<textarea value={resumptionDecision.conditions} onChange={(event) => setResumptionDecision({ ...resumptionDecision, conditions: event.target.value })} style={fieldStyle} /></label>
      <label>Evidencia<input value={resumptionDecision.evidence} onChange={(event) => setResumptionDecision({ ...resumptionDecision, evidence: event.target.value })} style={fieldStyle} /></label>
      <Button disabled={busy || !resumptionDecision.reason.trim() || !resumptionDecision.conditions.trim() || !resumptionDecision.evidence.trim()} onClick={() => run(async () => {
        await decideProjectResumptionCommercially(existingResumption.id, resumptionDecision);
        setResumptionDecision({ authorized: false, reason: "", conditions: "", evidence: "" });
      })}>Registrar decisión comercial L2</Button>
      </section>
    </details>}
    {resumptions.length > 0 && <details className="project-history" style={{ borderTop: "1px solid #34394a", marginTop: 8, paddingTop: 8 }}>
      <summary style={disclosureStyle}>Historial de reanudaciones ({resumptions.length})</summary>
      {resumptions.map((item) => <section key={`resume-${item.id}`} style={{ borderTop: "1px solid #34394a", marginTop: 12, paddingTop: 8 }}>
      <strong>Reanudación #{item.id} · cancelación #{item.cancellation_id}</strong>
      <ProjectTimeline events={item.events} labels={resumptionEventLabels} />
      </section>)}
    </details>}
  </article>;
}
