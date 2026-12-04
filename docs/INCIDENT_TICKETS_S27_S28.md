# Tickets de incidentes S27 y S28

ELISA registra fallas del servicio en PostgreSQL mediante un formulario web, una API autenticada y un panel que se actualiza cada 15 segundos. Estos tickets no son los eventos de ejecución existentes en el módulo Tareas ni se generan automáticamente a partir de alertas de monitoreo.

- Tablas: `incident_tickets`, `incident_statuses`, `incident_priorities` e `incident_ticket_events`. El solicitante y el responsable referencian colaboradores existentes.
- Al reportar: título, módulo, descripción y prioridad; código `INC-…`, estado Abierto, solicitante autenticado, fecha automática y sin responsable hasta la asignación.
- Flujo: Abierto → En diagnóstico → Resuelto → Cerrado. Es necesario asignar un responsable antes de iniciar. La base conserva un evento de creación, asignación o cambio de estado por cada operación efectiva.
- Por defecto todos los niveles pueden reportar y ver sus propios tickets. L1–L2 consultan el panel completo, asignan y cierran; responsables L1–L4 pueden atender sus tickets, sin conceder acceso a los de otros. Los roles configurados explícitamente requieren activar sus capacidades de tickets. No hay acceso anónimo ni modificación desde la interfaz de clientes externos.
- Metas de primera respuesta **propuestas**: P1 15 min (caída del servicio); P2 30 min (módulo crítico inaccesible); P3 240 min (falla con alternativa); P4 480 min (incidencia menor). No representan un SLA contractual ni un cronómetro automatizado.
- Evidencia de sustentación: en entorno con datos ficticios, registra un P1 desde `/incidentes`, anota código/fecha/prioridad, contrasta la fila con PostgreSQL, asigna a L3/L4, abre diagnóstico y resuelve; vuelve con L1/L2 para cerrarlo y localizarlo en el filtro Cerrado. La indisponibilidad total de la aplicación o de la base requiere un canal externo alternativo, porque éste es un módulo interno.

## SQL y verificación

La migración versionada `backend/clients/migrations/0038_incident_tickets.py` crea tablas, llaves y catálogos. Para exportar el DDL requerido por S28, con la configuración apuntando a PostgreSQL de pruebas, ejecuta `python manage.py sqlmigrate clients 0038` desde `backend`. El poblado de catálogos está en el paso Python de la misma migración; aplica la migración completa en lugar de pegar el DDL por separado. Nunca ejecutes ese paso directamente sobre la base de producción durante la práctica.
