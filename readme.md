# ELISA

**Estructura Lógica de Información y Servicios Administrativos** es el ERP web interno de Elomux para gestionar clientes, catálogo, colaboradores y permisos, proyectos, tareas, pagos, cambios de CUPE e incidentes.

## Entrega APF4

La candidata aprobada en laboratorio incluye el flujo de incidentes (S27–S28), la corrección del escalamiento de cancelaciones y las señales de salud y métricas. El flujo de tickets se verificó con cuentas L1–L5 y una base PostgreSQL de prueba. El [corte de referencia de QA](https://github.com/privjaac/integrador-2-grupo-01/commit/c731b022a1a3343e2ff19970abc4452c5adc395e) pasó [la validación de CI](https://github.com/privjaac/integrador-2-grupo-01/actions/runs/47440317286).

| Evidencia | Estado |
| --- | --- |
| Incidentes: registro, asignación, diagnóstico, resolución y cierre | Aprobado en QA local |
| Salud de API y base, métricas y alerta P1 | Verificado en laboratorio; validar en Render |
| Restauración cifrada y conmutación entre dos instancias | Ensayo local; faltan respaldo externo automatizado, prueba en el entorno objetivo y medición integral |
| Prospectos, aprobación formal de cambios CUPE y entrega de avisos externos | No forman parte de lo validado en este corte; pendiente de acuerdo de alcance |

[GitHub Projects](https://github.com/users/privjaac/projects/5) conserva la trazabilidad del trabajo; [Actions](https://github.com/privjaac/integrador-2-grupo-01/actions) muestra los resultados por commit. Un resultado de CI no acredita despliegue ni continuidad en producción.

## Arquitectura

- `frontend/`: React, Vite y React Router. La interfaz consume la API mediante Axios.
- `backend/`: FastAPI, Django ORM y PostgreSQL. Django administra modelos y migraciones; FastAPI atiende la interfaz.
- `backend/java-notifications/`: procesador Java de vencimientos; se ejecuta aparte de la API.
- `monitoring/` y `continuity/`: configuraciones de laboratorio, scripts y criterios de verificación. No se activan por publicar el código.

## Ejecutar localmente

Se requiere Python, Node.js 22 y PostgreSQL. Para el backend, en `backend/`: crear un entorno virtual, instalar `requirements.txt`, copiar `.env.example` a `.env` y configurar una base de prueba y secretos propios. Después, ejecutar `python manage.py migrate` y `python -m uvicorn api.main:app --reload --port 8001`. En una base nueva, `python manage.py bootstrap_elisa --help` describe el alta de administración; no se debe repetir sobre una copia que ya tenga usuarios.

Para el frontend, en `frontend/`: definir `VITE_API_BASE_URL=http://localhost:8001` y `VITE_USE_MOCK=false` en un archivo de entorno no versionado; ejecutar `npm ci` y `npm run dev`. No guardar contraseñas, tokens ni respaldos en Git.

## Validación y paso a Render

GitHub Actions ejecuta las pruebas de backend en SQLite aislado y las pruebas y compilación de frontend. Los comandos son `python manage.py test clients --settings=core.test_settings`, `node --test` y `npm run build`. Para ejecutar las pruebas del backend en local, instalar también las dependencias de `backend/requirements-dev.txt`.

Para el entorno de validación de Render, seleccionar un commit aprobado de la rama oficial y usar una base PostgreSQL nueva. Restaurar solo el respaldo sanitizado autorizado, aplicar migraciones, configurar los orígenes y comprobar `/readyz` y los flujos principales. Configurar las alertas y respaldos por separado. No reutilizar secretos de QA ni habilitar una réplica hasta haber validado esa topología.

- [Incidentes S27–S28](docs/INCIDENT_TICKETS_S27_S28.md)
- [Monitoreo S29–S30](docs/MONITOREO_S29_S30.md)
- [Continuidad S31–S32](docs/ELISA_CONTINUIDAD_APF4.md)

## Flujo de trabajo e historial

Conservar las ramas de avance como referencia. Los cambios a `main` se revisan mediante pull request y CI; el equipo mantiene el criterio de una aprobación, sin usar cambios directos para eludirlo. La [línea histórica anterior de main](https://github.com/privjaac/integrador-2-grupo-01/tree/07a23e6f968e5fee0c6f7cdd538a408a255962c6) conserva el DDL v1 y el primer laboratorio de replicación. No se aplican a la base actual: la fuente del esquema vigente son las migraciones de Django de este corte.
