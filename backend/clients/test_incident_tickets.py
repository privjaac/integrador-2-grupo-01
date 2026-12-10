from importlib import import_module
from types import SimpleNamespace

from django.apps import apps
from django.db import connection
from django.test import SimpleTestCase, TransactionTestCase
from fastapi.testclient import TestClient

from api.main import app
from api.router import DatabaseCleanupRoute
from api.routers.auth import hash_password
from clients.models import Collaborator, IncidentTicket, IncidentTicketEvent, Role


class IncidentDatabaseLifecycleTests(SimpleTestCase):
    def test_incident_routes_return_connections_to_the_pool(self):
        routes = [route for route in app.routes
                  if getattr(route, 'path', '').startswith('/api/incidents/tickets/')]
        self.assertTrue(routes)
        for route in routes:
            with self.subTest(path=route.path, methods=route.methods):
                self.assertIsInstance(route, DatabaseCleanupRoute)



class IncidentTicketTests(TransactionTestCase):
    base = '/api/incidents/tickets'
    valid = {
        'title': 'No carga el catálogo',
        'module': 'Catálogo',
        'description': 'El catálogo no carga al consultar los productos.',
        'priority': 'P1',
    }

    def setUp(self):
        self.client_api = TestClient(app)
        self.addCleanup(self.client_api.close)
        # TransactionTestCase can flush seeded rows between tests.
        seed = import_module('clients.migrations.0038_incident_tickets').seed_incident_catalogs
        from clients.models import IncidentStatus
        if not IncidentStatus.objects.exists():
            seed(apps, SimpleNamespace(connection=connection))
        password_hash = hash_password('ticket-test-password')
        self.people, self.headers = {}, {}
        for key, level, permissions in [
            ('operator', 'L5', None),
            ('other', 'L5', None),
            ('manager', 'L2', None),
            ('engineer', 'L3', None),
            ('restricted', 'L4', ['incidents.view']),
        ]:
            person = Collaborator.objects.create(
                first_name=key,
                last_name='Test',
                document_number=f'TICKET-{key}',
                email=f'ticket-{key}@example.test',
                username=f'ticket-{key}',
                password_hash=password_hash,
                role=Role.objects.create(name=f'Ticket {key}', level=level, permissions=permissions),
            )
            self.people[key] = person
            login = self.client_api.post('/api/auth/login', json={
                'username': person.username, 'password': 'ticket-test-password',
            })
            self.assertEqual(login.status_code, 200, login.text)
            self.headers[key] = {'Authorization': f"Bearer {login.json()['access_token']}"}

    def create_ticket(self, key='operator', payload=None):
        return self.client_api.post(f'{self.base}/', headers=self.headers[key], json=payload or self.valid)

    def ids(self, key, **params):
        response = self.client_api.get(f'{self.base}/', headers=self.headers[key], params=params)
        self.assertEqual(response.status_code, 200, response.text)
        return [row['id'] for row in response.json()['items']]

    def change(self, key, ticket_id, route, payload):
        return self.client_api.patch(
            f'{self.base}/{ticket_id}/{route}', headers=self.headers[key], json=payload,
        )

    def assert_result(self, response, status):
        self.assertEqual(response.status_code, status, response.text)
        return response.json()

    def test_report_persists_initial_state_priority_reporter_and_time(self):
        response = self.assert_result(self.create_ticket(), 201)
        self.assertRegex(response['code'], r'^INC-[0-9A-F]{32}$')
        self.assertEqual(response['status'], {'code': 'open', 'label': 'Abierto'})
        self.assertEqual(response['priority']['code'], 'P1')
        self.assertIsNotNone(response['created_at'])
        self.assertIsNone(response['assignee'])
        ticket = IncidentTicket.objects.get(pk=response['id'])
        self.assertEqual(ticket.reporter_id, self.people['operator'].id)
        self.assertEqual(ticket.description, self.valid['description'])
        self.assertTrue(IncidentTicketEvent.objects.filter(
            ticket=ticket, status_id='open', actor=self.people['operator'],
        ).exists())
        second = self.assert_result(self.create_ticket(), 201)
        self.assertNotEqual(response['code'], second['code'])

    def test_visibility_and_capabilities(self):
        response = self.assert_result(self.create_ticket(), 201)
        id_ = response['id']
        self.assertEqual(self.ids('operator'), [id_])
        self.assertEqual(self.ids('other'), [])
        self.assertEqual(self.ids('engineer'), [])
        self.assertEqual(self.ids('manager'), [id_])
        self.assert_result(self.client_api.get(f'{self.base}/'), 401)
        self.assert_result(self.create_ticket('restricted'), 403)
        self.assert_result(self.change('operator', id_, 'assignment', {
            'assignee_id': self.people['engineer'].id,
        }), 403)
        self.assert_result(self.change('engineer', id_, 'status', {'status': 'diagnosing'}), 404)
        opts = self.assert_result(self.client_api.get(
            f'{self.base}/options', headers=self.headers['operator'],
        ), 200)
        self.assertEqual(opts['assignees'], [])

    def test_assignment_and_forward_only_workflow(self):
        id_ = self.assert_result(self.create_ticket(), 201)['id']
        self.assert_result(self.change('manager', id_, 'status', {'status': 'diagnosing'}), 409)
        self.assert_result(self.change('manager', id_, 'assignment', {
            'assignee_id': self.people['restricted'].id,
        }), 422)
        self.assert_result(self.change('manager', id_, 'assignment', {
            'assignee_id': self.people['engineer'].id,
        }), 200)
        self.assertEqual(self.ids('engineer'), [id_])
        self.assert_result(self.change('engineer', id_, 'status', {'status': 'resolved'}), 409)
        self.assert_result(self.change('engineer', id_, 'status', {'status': 'diagnosing'}), 200)
        self.assert_result(self.change('engineer', id_, 'status', {'status': 'resolved'}), 200)
        self.assert_result(self.change('engineer', id_, 'status', {'status': 'closed'}), 403)
        self.assert_result(self.change('manager', id_, 'status', {'status': 'closed'}), 200)
        self.assert_result(self.change('manager', id_, 'assignment', {
            'assignee_id': self.people['manager'].id,
        }), 409)
        self.assertEqual(self.ids('manager'), [])
        self.assertEqual(self.ids('manager', status='closed'), [id_])
        self.assertEqual(IncidentTicketEvent.objects.filter(ticket_id=id_).count(), 5)

    def test_invalid_content_and_client_supplied_state_are_refused(self):
        for changes in [
            {'title': '  '}, {'priority': 'P5'}, {'description': '<b>Falla</b>'},
            {'description': 'x' * 4001}, {'status': 'closed'}, {'reporter_id': 22},
        ]:
            with self.subTest(fields=list(changes)):
                self.assert_result(self.create_ticket(payload={**self.valid, **changes}), 422)
        self.assertEqual(IncidentTicket.objects.count(), 0)
