import os
from threading import Event
from unittest.mock import patch

from django.db import OperationalError
from django.test import SimpleTestCase
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from api import observability
from core import settings as primary_settings


class ObservabilityTests(SimpleTestCase):
    def build_client(self, token=''):
        app = FastAPI()
        with patch.dict(os.environ, {'ELISA_METRICS_TOKEN': token}):
            observability.install_observability(app)

        @app.get('/example/{identifier}')
        def example(identifier: str):
            if identifier == 'error-test':
                raise HTTPException(500, 'test only')
            return {'identifier': identifier}

        return TestClient(app)

    def test_readiness_checks_primary_database_without_leaking_errors(self):
        client = self.build_client()
        with patch.object(observability, 'connections') as connections, patch.object(
            observability, 'close_old_connections'
        ):
            connection = connections.__getitem__.return_value
            cursor = connection.cursor.return_value.__enter__.return_value
            cursor.fetchone.return_value = (1,)
            response = client.get('/readyz')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {'status': 'ready'})
            cursor.execute.assert_called_once_with('SELECT 1')
            connections.__getitem__.assert_called_once_with('default')

            connection.cursor.side_effect = OperationalError('private config must not leak')
            response = client.get('/readyz')
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.json(), {'status': 'unavailable'})
            self.assertEqual(response.headers['cache-control'], 'no-store')
            self.assertNotIn('private', response.text)

    def test_readiness_times_out_without_parallel_database_queries(self):
        client = self.build_client()
        entered = Event()
        release = Event()
        returned = Event()

        def stalled():
            entered.set()
            release.wait(2)
            returned.set()
            return True

        with patch.object(observability, '_READINESS_TIMEOUT_SECONDS', .05), patch.object(
            observability, '_ready', side_effect=stalled
        ) as probe:
            try:
                self.assertEqual(client.get('/readyz').status_code, 503)
                self.assertTrue(entered.is_set())
                self.assertFalse(returned.is_set())
                self.assertEqual(client.get('/readyz').status_code, 503)
                probe.assert_called_once()
            finally:
                release.set()
                self.assertTrue(returned.wait(1))

    def test_primary_and_replica_use_the_configured_pool_retry_window(self):
        with patch.object(primary_settings, 'DB_POOL_RECONNECT_TIMEOUT', 17):
            primary = primary_settings._pool_options('DB_WRITE', 1, 5)['pool']
            replica = primary_settings._pool_options('DB_READ', 2, 10)['pool']
        self.assertEqual(primary['reconnect_timeout'], 17)
        self.assertEqual(replica['reconnect_timeout'], 17)
        self.assertEqual(primary['timeout'], primary_settings.DB_POOL_TIMEOUT)

    def test_metrics_disabled_without_valid_configuration(self):
        self.assertEqual(self.build_client().get('/metrics').status_code, 404)
        self.assertEqual(self.build_client('short').get('/metrics').status_code, 404)

    def test_metrics_protected_and_record_only_safe_route_labels(self):
        token = 'A' * 32
        client = self.build_client(token)
        self.assertEqual(client.get('/metrics').status_code, 404)
        self.assertEqual(client.get('/metrics', headers={'Authorization': 'Bearer wrong'}).status_code, 404)
        self.assertEqual(client.get('/example/test-record-438?q=customer-name').status_code, 200)
        self.assertEqual(client.get('/example/error-test').status_code, 500)
        self.assertEqual(client.get('/unknown-private-string').status_code, 404)
        response = client.get('/metrics', headers={'Authorization': 'Bearer ' + token})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['cache-control'], 'no-store')
        self.assertIn('text/plain', response.headers['content-type'])
        self.assertIn('elisa_http_requests_total{method="GET",route="/example/{identifier}",status="200"} 1.0', response.text)
        self.assertIn('elisa_http_requests_total{method="GET",route="/example/{identifier}",status="500"} 1.0', response.text)
        self.assertIn('elisa_http_requests_total{method="GET",route="unmatched",status="404"} 1.0', response.text)
        self.assertIn('elisa_http_request_duration_seconds_bucket', response.text)
        for value in (token, 'test-record-438', 'customer-name', 'unknown-private-string', 'error-test', '/metrics'):
            self.assertNotIn(value, response.text)
