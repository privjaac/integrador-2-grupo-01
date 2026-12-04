import axiosInstance from "./axios";

const base = "/api/incidents/tickets";

export async function getIncidentOptions(signal) {
  return (await axiosInstance.get(`${base}/options`, { signal })).data;
}

export async function getIncidentTickets(params, signal) {
  return (await axiosInstance.get(`${base}/`, { params, signal })).data;
}

export async function createIncidentTicket(payload) {
  return (await axiosInstance.post(`${base}/`, payload)).data;
}

export async function assignIncidentTicket(id, assigneeId) {
  return (await axiosInstance.patch(`${base}/${id}/assignment`, { assignee_id: assigneeId })).data;
}

export async function advanceIncidentTicket(id, status) {
  return (await axiosInstance.patch(`${base}/${id}/status`, { status })).data;
}
