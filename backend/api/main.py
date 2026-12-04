# ==============================================================================
# MAIN.PY — Punto de entrada de FastAPI
#
# Este archivo crea la aplicación FastAPI y registra todos los routers.
# Un router es un grupo de endpoints relacionados — por ejemplo, todos
# los endpoints de clientes están en routers/clients.py
#
# Cuando uvicorn arranca, busca este archivo y la variable 'app' dentro.
# Comando: uvicorn api.main:app --reload --port 8001
#          significa: en api/main.py, usa la variable 'app'
#
# FastAPI genera documentación automática en:
#   http://localhost:8001/docs     → interfaz visual para probar endpoints
#   http://localhost:8001/redoc    → documentación más formal
# ==============================================================================

import django
import os

# ------------------------------------------------------------------------------
# INICIALIZAR DJANGO ANTES QUE TODO
#
# FastAPI necesita que Django esté inicializado para poder usar los modelos
# (Client, Collaborator, etc.) desde los routers.
#
# Si no hacemos esto, cuando un router intente hacer Client.objects.all()
# Django lanzará un error porque no sabe que fue configurado.
#
# DJANGO_SETTINGS_MODULE le dice a Django dónde está su settings.py
# 'core.settings' significa: carpeta core/, archivo settings.py
# ------------------------------------------------------------------------------
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from fastapi import Depends, FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from starlette.exceptions import HTTPException as StarletteHTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.security import HTTPBearer
from django.conf import settings
from api.safe_response import SafeJSONResponse
from api.observability import install_observability
from api.dependencies import require_route_permission

# ------------------------------------------------------------------------------
# IMPORTAR TODOS LOS ROUTERS
#
# Cada router maneja un grupo de endpoints relacionados.
# Los nuevos routers client_features y cupe_log se agregan aquí.
# ------------------------------------------------------------------------------
from api.routers import (
    auth,
    clients,
    users,
    roles,
    web_types,
    web_features,
    client_features,
    cupe_log,
    projects,
    tasks,
    dashboard,
    collaborator_payments,
    notifications,
    commercial_notifications,
    elomux_platforms,
    incident_tickets,
)


# ------------------------------------------------------------------------------
# SEGURIDAD — HTTPBearer
#
# HTTPBearer le dice a FastAPI que esta API usa tokens Bearer.
# Habilita el botón 🔒 Authorize en /docs para pegar el token
# una sola vez y que todos los endpoints lo usen automáticamente.
# ------------------------------------------------------------------------------
security = HTTPBearer()


# ------------------------------------------------------------------------------
# CREAR LA APP FASTAPI
#
# title y description aparecen en la documentación automática /docs
# swagger_ui_parameters → persistAuthorization mantiene el token
# aunque recargues /docs
# ------------------------------------------------------------------------------
app = FastAPI(
    title='ELISA API',
    description='API del sistema ERP ELISA — Elomux',
    version='1.0.0',
    docs_url='/docs',
    redoc_url='/redoc',
    swagger_ui_parameters={"persistAuthorization": True},
    default_response_class=SafeJSONResponse,
)


install_observability(app)


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request, exc):
    return SafeJSONResponse(
        status_code=422,
        content={'detail': jsonable_encoder(exc.errors())},
    )


@app.exception_handler(StarletteHTTPException)
async def http_error_handler(request, exc):
    return SafeJSONResponse(status_code=exc.status_code,
                            content={'detail': exc.detail}, headers=exc.headers)


# ------------------------------------------------------------------------------
# CORS MIDDLEWARE
#
# Le dice a FastAPI qué orígenes (dominios) pueden hacer peticiones a la API.
# Sin esto, React en localhost:5173 no podría hablar con el backend.
#
# JWT viaja en Authorization; no usamos cookies de sesión entre orígenes.
# Los orígenes, métodos y headers se enumeran explícitamente.
# ------------------------------------------------------------------------------
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allow_headers=['Authorization', 'Content-Type', 'Accept'],
)

# Se agrega después de CORS para que TrustedHostMiddleware quede en la capa
# exterior y rechace hosts ajenos antes de procesar cualquier ruta.
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=settings.ALLOWED_HOSTS,
)


# ------------------------------------------------------------------------------
# REGISTRAR ROUTERS
#
# Cada router agrupa los endpoints de un módulo.
# prefix='/clients' → todos los endpoints empiezan con /clients
# tags=['Clientes']  → agrupa los endpoints en /docs
#
# URL completa: http://localhost:8001/api/auth/login
#               http://localhost:8001/api/clients/
# ------------------------------------------------------------------------------
app.include_router(
    auth.router,
    prefix='/api/auth',
    tags=['Autenticación']
)

app.include_router(
    clients.router,
    prefix='/api/clients',
    tags=['Clientes'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    users.router,
    prefix='/api/users',
    tags=['Colaboradores'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    collaborator_payments.router,
    prefix='/api/collaborators/payments',
    tags=['Pagos a colaboradores'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    roles.router,
    prefix='/api/roles',
    tags=['Roles'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    web_types.router,
    prefix='/api/web-types',
    tags=['Tipos de Web'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    web_features.router,
    prefix='/api/web-features',
    tags=['Funcionalidades'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    client_features.router,
    prefix='/api/client-features',
    tags=['Funcionalidades de Clientes'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    cupe_log.router,
    prefix='/api/cupe-log',
    tags=['Historial CUPE'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    projects.router,
    prefix='/api/projects',
    tags=['Proyectos'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    tasks.router,
    prefix='/api/tasks',
    tags=['Tareas'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    notifications.router,
    prefix='/api/notifications/internal',
    tags=['Notificaciones internas'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    commercial_notifications.router,
    prefix='/api/notifications',
    tags=['Avisos comerciales'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    incident_tickets.router,
    prefix='/api/incidents/tickets',
    tags=['Tickets de incidentes'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    dashboard.router,
    prefix='/api/dashboard',
    tags=['Dashboard'],
    dependencies=[Depends(require_route_permission)],
)

app.include_router(
    elomux_platforms.router,
    prefix='/api/elomux-platforms',
    tags=['Plataformas ELOMUX'],
    dependencies=[Depends(require_route_permission)],
)


# ------------------------------------------------------------------------------
# ENDPOINT RAÍZ — Health check
#
# Endpoint simple para verificar que la API está corriendo.
# Útil para que el servidor sepa si el backend está vivo.
#
# GET http://localhost:8001/
# Respuesta: { "status": "ok", "message": "ELISA API corriendo" }
# ------------------------------------------------------------------------------
@app.get('/')
def root():
    return {
        'status': 'ok',
        'message': 'ELISA API corriendo',
        'version': '1.0.0'
    }
