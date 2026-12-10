import { useEffect, useState } from "react";
import {
  advanceIncidentTicket,
  assignIncidentTicket,
  createIncidentTicket,
  getIncidentOptions,
  getIncidentTickets,
} from "../../api/incidentTickets";
import { normalizeApiError } from "../../api/errorMessage";
import Button from "../../components/ui/Button";
import { useAuth } from "../../hooks/useAuth";
import { can } from "../../utils/permissions";
import "./incidentTickets.css";

const EMPTY_FORM = { title: "", module: "", description: "", priority: "" };
const PAGE_LENGTH = 20;
const ACTIONS = {
  diagnosing: "Iniciar diagnóstico",
  resolved: "Marcar resuelto",
  closed: "Cerrar ticket",
};

function dateText(value) {
  return new Date(value).toLocaleString("es-PE", { timeZone: "America/Lima" });
}

function TicketRow({ ticket, canTriage, assignees, save, pending }) {
  const [selected, setSelected] = useState("");
  const assignable = canTriage && ["open", "diagnosing"].includes(ticket.status.code);
  return (
    <tr>
      <td>
        <strong className="incident-code">{ticket.code}</strong>
        <details>
          <summary>{ticket.title}</summary>
          <p className="incident-description">{ticket.description}</p>
          <small>Reportó: {ticket.reporter.name}</small>
        </details>
      </td>
      <td>{ticket.module}</td>
      <td>
        <strong>{ticket.priority.code} · {ticket.priority.label}</strong>
        <small className="incident-secondary">{ticket.priority.response_target_minutes} min (meta de respuesta)</small>
      </td>
      <td>{ticket.status.label}</td>
      <td>{ticket.assignee?.name ?? "Sin asignar"}</td>
      <td>
        <span>{dateText(ticket.updated_at)}</span>
        <small className="incident-secondary">Registro: {dateText(ticket.created_at)}</small>
      </td>
      <td>
        {assignable && assignees.length > 0 && (
          <div className="incident-actions">
            <select
              aria-label={`Responsable de ${ticket.code}`}
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              disabled={pending}
            >
              <option value="">Selecciona responsable</option>
              {assignees.map((person) => (
                <option key={person.id} value={person.id}>{person.name}</option>
              ))}
            </select>
            <Button type="button" variant="secondary" disabled={!selected || pending}
              onClick={() => save(() => assignIncidentTicket(ticket.id, Number(selected)))}>
              Asignar
            </Button>
          </div>
        )}
        {ticket.next_status && (
          <Button type="button" variant="secondary" disabled={pending}
            onClick={() => save(() => advanceIncidentTicket(ticket.id, ticket.next_status))}>
            {ACTIONS[ticket.next_status]}
          </Button>
        )}
        {!assignable && !ticket.next_status && "—"}
      </td>
    </tr>
  );
}

export default function IncidentTicketsPage() {
  const { user } = useAuth();
  const [form, setForm] = useState(EMPTY_FORM);
  const [options, setOptions] = useState({ priorities: [], assignees: [], statuses: [] });
  const [results, setResults] = useState({ items: [], has_more: false });
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState("active");
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [optionsError, setOptionsError] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    getIncidentOptions(controller.signal)
      .then((data) => { setOptions(data); setOptionsError(""); })
      .catch((reason) => {
        if (!controller.signal.aborted) setOptionsError(reason.userMessage || normalizeApiError(reason));
      });
    return () => controller.abort();
  }, [revision]);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    const params = { active_only: filter === "active", offset, limit: PAGE_LENGTH };
    if (!["all", "active"].includes(filter)) params.status = filter;
    async function load() {
      try {
        const data = await getIncidentTickets(params, controller.signal);
        if (!controller.signal.aborted) { setResults(data); setLoadError(""); }
      } catch (reason) {
        if (!controller.signal.aborted) setLoadError(reason.userMessage || normalizeApiError(reason));
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          timer = window.setTimeout(load, 15000);
        }
      }
    }
    load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [offset, filter, revision]);

  async function save(action, isNew = false) {
    if (pending) return;
    setPending(true);
    setMessage("");
    setError("");
    try {
      const ticket = await action();
      if (isNew) {
        setForm(EMPTY_FORM);
        setFilter("active");
        setOffset(0);
      }
      setMessage(`${ticket.code}: ${isNew ? "ticket registrado" : "ticket actualizado"} (${ticket.status.label}).`);
      setRevision((current) => current + 1);
    } catch (reason) {
      setError(reason.userMessage || normalizeApiError(reason));
      setRevision((current) => current + 1);
    } finally {
      setPending(false);
    }
  }

  function input(key, value) {
    setForm((previous) => ({ ...previous, [key]: value }));
  }

  return (
    <section className="incident-page">
      <header>
        <h1>Tickets de incidentes</h1>
        <p>Reporta fallas de servicio y sigue su atención. No incluyas contraseñas, tokens ni datos de clientes.</p>
      </header>
      {message && <p role="status" className="incident-message">{message}</p>}
      {error && <p role="alert" className="incident-error">{error}</p>}
      {optionsError && <p role="alert" className="incident-error">No se cargaron las opciones: {optionsError}</p>}
      {can(user, "incidents", "report") && (
        <form className="incident-card incident-form" onSubmit={(event) => {
          event.preventDefault();
          save(() => createIncidentTicket(form), true);
        }}>
          <h2>Reportar un incidente</h2>
          <label>Título del error
            <input required maxLength={150} value={form.title} onChange={(event) => input("title", event.target.value)} />
          </label>
          <label>Módulo afectado
            <input required maxLength={80} value={form.module} onChange={(event) => input("module", event.target.value)} />
          </label>
          <label>Descripción detallada
            <textarea required rows={3} maxLength={4000} value={form.description}
              onChange={(event) => input("description", event.target.value)} />
          </label>
          <label>Prioridad
            <select required value={form.priority} onChange={(event) => input("priority", event.target.value)}>
              <option value="">Selecciona prioridad</option>
              {options.priorities.map((priority) => (
                <option key={priority.code} value={priority.code}>{priority.code} · {priority.label}</option>
              ))}
            </select>
          </label>
          <Button type="submit" disabled={pending || !options.priorities.length}>Registrar ticket</Button>
        </form>
      )}
      <section className="incident-card" aria-label="Seguimiento">
        <div className="incident-toolbar">
          <div>
            <h2>Seguimiento de tickets</h2>
            <small>Actualización cada 15 segundos. Horas de Perú. Metas de respuesta de referencia.</small>
          </div>
          <label>Estado
            <select value={filter} onChange={(event) => {
              setLoading(true);
              setOffset(0);
              setFilter(event.target.value);
            }}>
              <option value="active">Activos</option>
              <option value="all">Todos</option>
              {options.statuses.map((state) => <option key={state.code} value={state.code}>{state.label}</option>)}
            </select>
          </label>
          <Button type="button" variant="secondary" onClick={() => setRevision((current) => current + 1)}>Actualizar</Button>
        </div>
        {loadError && <p role="alert" className="incident-error">No se pudo actualizar el panel: {loadError}</p>}
        {loading ? <p role="status">Cargando tickets…</p> : (
          <div className="incident-table-wrap">
            <table>
              <thead><tr>{["Ticket", "Módulo", "Prioridad", "Estado", "Responsable", "Fechas", "Acciones"].map((title) =>
                <th scope="col" key={title}>{title}</th>)}</tr></thead>
              <tbody>
                {results.items.map((ticket) => (
                  <TicketRow key={ticket.id} ticket={ticket} assignees={options.assignees}
                    canTriage={can(user, "incidents", "triage")} save={save} pending={pending} />
                ))}
                {!results.items.length && <tr><td colSpan={7}>No hay tickets para este filtro.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {(offset > 0 || results.has_more) && (
          <nav className="incident-pagination" aria-label="Páginas de tickets">
            <Button type="button" variant="secondary" disabled={offset === 0 || loading}
              onClick={() => { setLoading(true); setOffset((current) => current - PAGE_LENGTH); }}>Anterior</Button>
            <span>Página {offset / PAGE_LENGTH + 1}</span>
            <Button type="button" variant="secondary" disabled={!results.has_more || loading}
              onClick={() => { setLoading(true); setOffset((current) => current + PAGE_LENGTH); }}>Siguiente</Button>
          </nav>
        )}
      </section>
    </section>
  );
}
