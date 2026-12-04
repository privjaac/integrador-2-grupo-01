"""Operational probes and bounded-label Prometheus metrics for ELISA."""
import hmac
import os
from threading import Lock
from time import perf_counter

from anyio import move_on_after, to_thread

from django.db import DatabaseError, InterfaceError, close_old_connections, connections
from fastapi import FastAPI, Request, Response
from prometheus_client import CollectorRegistry, Counter, Histogram, ProcessCollector
from prometheus_client.exposition import CONTENT_TYPE_LATEST, generate_latest

from api.safe_response import SafeJSONResponse

_METHODS = frozenset(('GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'))
_READINESS_TIMEOUT_SECONDS = 4
_EXCLUDED = frozenset(('/metrics', '/docs', '/redoc', '/openapi.json'))


class RequestMetrics:
    """Use only known HTTP methods and server-defined route templates as labels."""
    def __init__(self, app, requests, latency):
        self.app = app
        self.requests = requests
        self.latency = latency

    async def __call__(self, scope, receive, send):
        if scope['type'] != 'http' or scope.get('path') in _EXCLUDED:
            await self.app(scope, receive, send)
            return

        start = perf_counter()
        status = 500

        async def record_status(message):
            nonlocal status
            if message['type'] == 'http.response.start':
                status = message['status']
            await send(message)

        try:
            await self.app(scope, receive, record_status)
        finally:
            method = scope.get('method')
            if method not in _METHODS:
                method = 'OTHER'
            route = getattr(scope.get('route'), 'path', 'unmatched')
            self.requests.labels(method, route, str(status)).inc()
            self.latency.labels(method, route).observe(perf_counter() - start)


def _ready() -> bool:
    """Check the primary database, without leaking connection details."""
    close_old_connections()
    try:
        with connections['default'].cursor() as cursor:
            cursor.execute('SELECT 1')
            return cursor.fetchone() == (1,)
    except (DatabaseError, InterfaceError):
        return False
    finally:
        close_old_connections()


def install_observability(app: FastAPI) -> None:
    # A network stall must not hold the response or accumulate DB queries.
    # Acquire the gate in the worker and release it only after Django returns.
    query_gate = Lock()

    def readiness_query() -> bool:
        if not query_gate.acquire(blocking=False):
            return False
        try:
            return _ready()
        finally:
            query_gate.release()

    @app.get('/readyz', include_in_schema=False)
    async def readiness() -> SafeJSONResponse:
        available = False
        with move_on_after(_READINESS_TIMEOUT_SECONDS):
            available = await to_thread.run_sync(readiness_query, abandon_on_cancel=True)
        if not available:
            return SafeJSONResponse({'status': 'unavailable'}, status_code=503,
                                    headers={'Cache-Control': 'no-store'})
        return SafeJSONResponse({'status': 'ready'}, headers={'Cache-Control': 'no-store'})

    # Default off, and never use a JWT or application credential as collector secret.
    token = os.environ.get('ELISA_METRICS_TOKEN', '')
    if len(token) < 32 or not token.isascii() or not token.isalnum():
        return

    registry = CollectorRegistry()
    ProcessCollector(registry=registry)
    requests = Counter(
        'elisa_http_requests_total', 'Number of HTTP requests.',
        ('method', 'route', 'status'), registry=registry,
    )
    latency = Histogram(
        'elisa_http_request_duration_seconds', 'Wall time of HTTP requests.',
        ('method', 'route'), registry=registry,
        buckets=(.005, .01, .025, .05, .1, .25, .3, .5, .75, 1, 2.5, 5, 10),
    )
    app.add_middleware(RequestMetrics, requests=requests, latency=latency)

    @app.get('/metrics', include_in_schema=False)
    def metrics(request: Request) -> Response:
        expected = f'Bearer {token}'.encode('ascii')
        authorization = request.headers.get('authorization', '').encode('latin-1')
        if not hmac.compare_digest(authorization, expected):
            return Response(status_code=404, headers={'Cache-Control': 'no-store'})
        return Response(
            content=generate_latest(registry),
            headers={'Content-Type': CONTENT_TYPE_LATEST, 'Cache-Control': 'no-store'},
        )
