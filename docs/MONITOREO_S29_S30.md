# Monitoreo operativo de ELISA (S29–S30)

**Estado:** configuración del candidato, no verificación de Render ni disponibilidad contractual. La prueba local y la evidencia de producción son entregables diferentes.

## API

- `GET /` sigue siendo una señal de proceso. `GET /readyz` hace un `SELECT 1` en el PostgreSQL primario y responde 200 o 503 sin publicar detalles internos; no certifica que todas las operaciones de negocio funcionen. Si la consulta no termina antes de 4 segundos, la respuesta también es 503. Solo puede haber una comprobación de BD en curso por proceso API; la sonda que coincide con otra activa devuelve 503 en lugar de acumular consultas.
- `GET /metrics` solo se activa con `ELISA_METRICS_TOKEN` de al menos 32 caracteres ASCII alfanuméricos. Devuelve 404 sin el Bearer correcto, no aparece en OpenAPI y las respuestas se marcan como no almacenables en caché. Use un secreto separado de credenciales/JWT y nunca lo incluya en el frontend.
- Métricas: conteo por método, **plantilla** de ruta y estado; histograma de duración; CPU/memoria del proceso cuando el sistema Linux los ofrece. No usar URL real, consultas, cuerpo, usuarios ni clientes como etiquetas. No agregar IDs a logs o capturas del ejercicio.
- Ejecutar un proceso Uvicorn por instancia. Esta implementación recolecta métricas en la memoria de cada proceso; si se escala, Prometheus debe recolectar cada réplica por separado y sumar los contadores **después** de calcular su tasa. El balanceador no es un target válido para contadores de varias réplicas.

## Laboratorio reproducible

1. Desde `monitoring/`, crear `secrets/` con acceso solo del propietario. Generar el token de métricas (p. ej. `openssl rand -hex 24`) y una contraseña independiente para Grafana. Guardar en `secrets/metrics-token` y `secrets/grafana-password`, respectivamente, sin mostrarlos. Si el contenedor no puede leer el archivo montado, verificar permisos del archivo sin abrir el directorio a otros usuarios. En POSIX, con el directorio en 0700 y montando **archivos individuales**, se puede dar lectura de archivo a los usuarios internos del contenedor sin conceder traversal a otros usuarios locales.
2. Levantar la API contra la BD de pruebas en el puerto 8001, con `ELISA_METRICS_TOKEN` igual a `secrets/metrics-token`. Docker debe poder acceder a la API por `host.docker.internal`: en un entorno aislado enlazar Uvicorn a una interfaz alcanzable por Docker y añadir ese nombre a `ALLOWED_HOSTS`, conservando también `localhost` si se usa para el navegador. No exponer ese puerto a Internet.
3. Exportar un nombre de administrador exclusivo para `ELISA_GRAFANA_USER` y ejecutar `docker compose up -d` desde `monitoring/`. Los puertos de los paneles se publican solo en loopback. Prometheus: 9090; Grafana: 3000; Alertmanager: 9093. En una instalación Grafana ya inicializada, cambiar la contraseña dentro de Grafana, no esperar que cambie al sustituir el archivo.
4. En `/targets` de Prometheus verificar que el target de métricas y el de la sonda están UP, y confirmar por separado `probe_success=1`. Generar tráfico de prueba y verificar CPU, RPS, p95, disponibilidad y porcentaje de 5xx en el dashboard provisionado. Una consulta a `/metrics` sin credenciales debe devolver 404.
5. Simular la caída del proceso API **solo en laboratorio**. Preservar capturas de alerta activa y resuelta, hora, resultado de la sonda y versión. La configuración de laboratorio no envía nada fuera. Para notificar a Discord, usar el ejemplo de Alertmanager con URL guardada como archivo secreto y canal de pruebas autorizado; verificar después la llegada y resolución con marcas de tiempo. No afirmar que ya se enviaron notificaciones.

La regla de tasa divide 5xx entre todas las respuestas API de la ventana y evita alertar con muestras por debajo de 20 peticiones estimadas; los 5xx de la sonda se evalúan por separado. CPU muestra núcleos equivalentes, no porcentaje del límite del contenedor. La ausencia de tráfico no es latencia cero ni prueba de calidad. Para disco/capacidad de PostgreSQL, añadir la métrica del proveedor; el proceso API no mide el disco de la base administrada.

## Uso operativo y umbrales propuestos (S29)

| Severidad orientativa | Tres eventos representativos | Respuesta |
|---|---|---|
| Informativa | Despliegue finalizado; servicio recuperado; tarea de respaldo terminada | Registrar evento, entorno, versión y hora. |
| Advertencia | p95 superior a 1 s con tráfico suficiente; pérdida de recolección de métricas; uso de almacenamiento de BD sobre el umbral acordado | Revisar métricas y logs sanitizados, descartar fallo de la herramienta y asignar seguimiento. |
| Crítica P1 | Sonda no confirma API/BD; fracción de HTTP 5xx > 5 %; servicio web público inaccesible de forma sostenida | Acusar recepción, comprobar alcance, asignar responsable, mitigar y verificar recuperación. |

No hay SLA acordado en esta configuración. La tercera advertencia y tercera crítica requieren configurar métricas del proveedor y monitor externo del sitio, respectivamente. Un webhook interno no debe ser el único canal cuando la BD se cae. Tras validar recuperación, documentar inicio, impacto, mitigación y evidencia de resolución. No interpretar HTTP 404 de métricas como caída de la API; revisar su secreto/scrape y tratarlo como degradación del monitoreo.

## Producción en Render (pasos pendientes de autorización)

1. Confirmar configuración del entorno y el corte de frontend/backend. Configurar el health check del Web Service en `/readyz` con la BD nueva, sin credenciales en la URL ni logs. Ajustar y medir la espera de adquisición de conexión (`DB_POOL_TIMEOUT`), procurando que la respuesta sea inferior a la ventana del proveedor sin introducir falsos negativos bajo carga. `DB_POOL_RECONNECT_TIMEOUT` limita cada ciclo de reconexión (10 s por defecto en ELISA) para evitar que una caída deje al pool esperando una ventana de reintentos prolongada. No es un límite absoluto de recuperación: influyen el tiempo de conexión, los ciclos de evaluación de alertas y la recuperación de la BD.
2. Instrumentar el ambiente de destino: Prometheus debe consultar el host real y autenticarse con un Bearer de solo recolección. Con una red privada y varias réplicas, usar descubrimiento por instancia; si la recolección es externa, exigir HTTPS y mantener `/metrics` protegido. Los web services Free en Render no reciben tráfico de su red privada; no asumir que `host.docker.internal` o el Compose de laboratorio sirven en Render.
3. Mantener una sonda independiente para HTTPS de la web y otra para `/readyz` de la API. Verificar que el colector sobrevive a una caída del backend; un colector que cae junto con él no puede enviar la alerta. Configurar un canal real y autorizado, y probar el envío/resolución con una alarma sintética en ese canal, sin interrumpir usuarios.
4. Evidencia: fecha/entorno/corte; target de métricas y lectura de la sonda; dashboard con datos, proceso de acuse/escalamiento y mensaje de prueba. Un fallo real de BD puede impedir registrar tickets dentro de ELISA: usar el canal operacional independiente durante la caída y registrar/relacionar el ticket al recuperarse el servicio. No unir alertas de infraestructura con tickets de usuario por automatismo no autorizado.

Referencias: [health checks en Render](https://render.com/docs/health-checks), [red privada y descubrimiento por instancia](https://render.com/docs/private-network), [receptores de Alertmanager](https://prometheus.io/docs/alerting/latest/configuration/).
