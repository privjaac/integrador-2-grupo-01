from uuid import uuid4

from django.db import transaction
from django.db.models import Q
from fastapi import Depends, HTTPException, Query

from api.dependencies import get_current_user
from api.router import APIRouter
from api.role_permissions import effective_permissions
from api.schemas.incident_tickets import (
    IncidentTicketAssignment,
    IncidentTicketCreate,
    IncidentTicketTransition,
    StatusCode,
)
from clients.models import Collaborator, IncidentPriority, IncidentStatus, IncidentTicket, IncidentTicketEvent

router = APIRouter()
NEXT_STATUS = {'open': 'diagnosing', 'diagnosing': 'resolved', 'resolved': 'closed'}


def person_row(person):
    if person is None:
        return None
    return {'id': person.id, 'name': f'{person.first_name} {person.last_name}'.strip()}


def can_triage(user):
    return 'incidents.triage' in user['permissions']


def can_transition(ticket, user):
    if not ticket.assignee_id or not NEXT_STATUS.get(ticket.status_id):
        return False
    if can_triage(user):
        return True
    return (
        ticket.status_id in {'open', 'diagnosing'}
        and ticket.assignee_id == user['collaborator_id']
        and 'incidents.work' in user['permissions']
    )


def ticket_row(ticket, user):
    return {
        'id': ticket.id,
        'code': ticket.code,
        'title': ticket.title,
        'module': ticket.module,
        'description': ticket.description,
        'status': {'code': ticket.status_id, 'label': ticket.status.label},
        'priority': {
            'code': ticket.priority_id,
            'label': ticket.priority.label,
            'response_target_minutes': ticket.priority.response_target_minutes,
        },
        'reporter': person_row(ticket.reporter),
        'assignee': person_row(ticket.assignee),
        'created_at': ticket.created_at.isoformat(),
        'updated_at': ticket.updated_at.isoformat(),
        'next_status': NEXT_STATUS[ticket.status_id] if can_transition(ticket, user) else None,
    }


def scoped_tickets(user):
    rows = IncidentTicket.objects.all()
    if not can_triage(user):
        scope = Q(reporter_id=user['collaborator_id'])
        if 'incidents.work' in user['permissions']:
            scope |= Q(assignee_id=user['collaborator_id'])
        rows = rows.filter(scope)
    return rows


def projected_tickets(rows):
    return rows.select_related('priority', 'status', 'reporter', 'assignee')


def get_ticket_for_update(ticket_id, user):
    ticket = scoped_tickets(user).select_for_update().filter(pk=ticket_id).first()
    if ticket is None:
        raise HTTPException(status_code=404, detail='Ticket no encontrado')
    return ticket


def record_event(ticket, user):
    IncidentTicketEvent.objects.create(
        ticket=ticket,
        actor_id=user['collaborator_id'],
        status_id=ticket.status_id,
        assignee_id=ticket.assignee_id,
    )


def available_assignees():
    personnel = Collaborator.objects.filter(
        is_active=True, role__is_active=True,
    ).select_related('role').order_by('first_name', 'last_name', 'id')
    return (
        person for person in personnel
        if {'incidents.view', 'incidents.work'} <= set(effective_permissions(person.role))
    )


@router.get('/options')
def get_incident_ticket_options(user: dict = Depends(get_current_user)):
    return {
        'priorities': list(IncidentPriority.objects.values('code', 'label', 'response_target_minutes')),
        'statuses': list(IncidentStatus.objects.values('code', 'label')),
        'assignees': [person_row(person) for person in available_assignees()] if can_triage(user) else [],
    }


@router.get('/')
def list_incident_tickets(
    active_only: bool = True,
    status: StatusCode | None = None,
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    user: dict = Depends(get_current_user),
):
    rows = scoped_tickets(user)
    if status:
        rows = rows.filter(status_id=status)
    elif active_only:
        rows = rows.exclude(status_id='closed')
    selected = projected_tickets(rows)[offset:offset + limit + 1]
    ordered = list(selected)
    return {'items': [ticket_row(row, user) for row in ordered[:limit]], 'has_more': len(ordered) > limit}


@router.post('/', status_code=201)
def create_incident_ticket(payload: IncidentTicketCreate, user: dict = Depends(get_current_user)):
    with transaction.atomic():
        ticket = IncidentTicket.objects.create(
            code=f'INC-{uuid4().hex.upper()}',
            title=payload.title,
            module=payload.module,
            description=payload.description,
            priority_id=payload.priority,
            status_id='open',
            reporter_id=user['collaborator_id'],
        )
        record_event(ticket, user)
    return ticket_row(ticket, user)


@router.patch('/{ticket_id}/assignment')
def assign_incident_ticket(
    ticket_id: int, payload: IncidentTicketAssignment, user: dict = Depends(get_current_user),
):
    with transaction.atomic():
        ticket = get_ticket_for_update(ticket_id, user)
        if ticket.status_id not in {'open', 'diagnosing'}:
            raise HTTPException(status_code=409, detail='No se puede reasignar un ticket resuelto o cerrado')
        person = Collaborator.objects.select_related('role').filter(
            pk=payload.assignee_id, is_active=True, role__is_active=True,
        ).first()
        if person is None or not {'incidents.view', 'incidents.work'} <= set(effective_permissions(person.role)):
            raise HTTPException(status_code=422, detail='El responsable no está habilitado para atender tickets')
        if ticket.assignee_id != person.id:
            ticket.assignee = person
            ticket.save(update_fields=['assignee', 'updated_at'])
            record_event(ticket, user)
    return ticket_row(ticket, user)


@router.patch('/{ticket_id}/status')
def advance_incident_ticket(
    ticket_id: int, payload: IncidentTicketTransition, user: dict = Depends(get_current_user),
):
    with transaction.atomic():
        ticket = get_ticket_for_update(ticket_id, user)
        if not can_triage(user) and (
            'incidents.work' not in user['permissions'] or ticket.assignee_id != user['collaborator_id']
        ):
            raise HTTPException(status_code=403, detail='Solo el responsable o coordinación puede avanzar el ticket')
        if not can_triage(user) and payload.status == 'closed':
            raise HTTPException(status_code=403, detail='Solo coordinación puede cerrar el ticket')
        if not can_transition(ticket, user) or NEXT_STATUS.get(ticket.status_id) != payload.status:
            raise HTTPException(status_code=409, detail='El ticket necesita responsable y debe avanzar en orden')
        ticket.status_id = payload.status
        ticket.save(update_fields=['status', 'updated_at'])
        record_event(ticket, user)
    return ticket_row(ticket, user)
