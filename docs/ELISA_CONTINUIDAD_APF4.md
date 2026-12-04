# ELISA: evidencia de continuidad S31–S32

Este entorno de **laboratorio local** permite ejecutar una práctica de caída de un proceso API y restauración PostgreSQL. Es distinto del entorno de Render. No configura recursos de Render, no acepta su conexión de BD y **no demuestra** protección contra la pérdida de un host o región: las dos API, el balanceador y la base de práctica siguen en una sola máquina. Los resultados parciales de laboratorio nativo no sustituyen la práctica completa.

## 1. Topología y arranque

En Docker Engine/Compose v2 para Linux o Docker Desktop con WSL, levantar PostgreSQL 18 de laboratorio, un migrador de ejecución única, dos réplicas de la imagen FastAPI y HAProxy. HAProxy comprueba `/readyz` en cada réplica y publica solo `127.0.0.1:18080`. PostgreSQL no publica puertos. El segundo PostgreSQL, para restauración, se crea solo bajo el perfil `restore`, sin volúmenes ni puertos de host y en una red distinta. No usar datos ni secretos reales.

Desde la raíz:

```sh
umask 077
printf 'ELISA_LAB_SECRET=%s\nELISA_LAB_DB_PASSWORD=%s\n' \
  "$(openssl rand -hex 32)" "$(openssl rand -hex 24)" > continuity/.env
sh continuity/lab.sh config --quiet
sh continuity/lab.sh up -d --build
curl --fail -i http://127.0.0.1:18080/readyz
sh continuity/lab.sh ps
```

El script restringe el proyecto y la configuración de Compose y requiere un contexto Docker local por socket. Ejecutar en una estación dedicada, no apuntar el propio Docker a un servidor remoto. Si `/readyz` responde 503, comprobar primero el migrador y PostgreSQL. No usar la ruta raíz como sustituto. Para una demostración funcional, ejecutar el frontend de ELISA aparte con `VITE_USE_MOCK=false` y `VITE_API_BASE_URL=http://127.0.0.1:18080`, con autorización de su origen local. Crear usuarios/datos ficticios siguiendo el procedimiento de pruebas aprobado.

## 2. Medición de caída y conmutación de una API

Verificar el mismo commit en ambas réplicas. La prueba exige primero respuestas 200 de las dos réplicas y después detiene **solo `api-1` del proyecto local**, mantiene peticiones al balanceador, registra respuestas y vuelve a iniciar el nodo al acabar. Reporta respuestas fallidas, segundos desde la orden de caída hasta tres respuestas correctas consecutivas de `api-2` y el tiempo hasta observar confirmada la salida del primer nodo. Adjuntar los logs de HAProxy que muestran salida y reincorporación. No extrapolar a disponibilidad mensual ni al tiempo de recuperación de un desastre.

```sh
mkdir -p continuity/evidence
python3 continuity/probe-failover.py > continuity/evidence/failover.json
sh continuity/lab.sh logs --no-color --since 5m proxy > continuity/evidence/failover-proxy.log
curl --fail -i http://127.0.0.1:18080/readyz
```

Una transición no demuestra cero errores: revisar `failed_requests` y registrar los fallos observados. Para una prueba funcional adicional, ejecutar durante la conmutación solo lecturas autenticadas sobre datos ficticios; el chequeo de salud anterior no prueba que se pueda completar una transacción.

## 3. Respaldo programado, cifrado y fuera del host

El respaldo anterior B5 es una fuente de datos inicial para una candidata autorizada; **no acredita** respaldo periódico ni restauración en Render. Este guion prueba un respaldo nuevo con datos sintéticos. Requiere OpenSSL con CMS/AES-256-GCM, AWS CLI y una cuenta con acceso al prefijo de un bucket S3 externo al host de laboratorio. Aprovisionar la cuenta y el destino solo tras autorización. Usar credenciales de alcance mínimo: escritura del prefijo para respaldar, lectura para restaurar; no dar permiso de borrar al job. Verificar fuera de banda la huella SHA-256 del certificado público de cifrado en DER; reservar su clave privada al custodio de restauración. Usar un certificado RSA dedicado al laboratorio. Nunca colocar llaves en Git, capturas ni el cron.

Antes de programar: configurar el prefijo, verificar su acceso y registrar una primera corrida. El job crea un marcador sintético, hace `pg_dump` y cifra en flujo; únicamente guarda temporalmente ciphertext y SHA-256. Sube ambos al destino externo con nombres distintos por ejecución; no borra respaldos. Si el proveedor ofrece versionado/inmutabilidad, configurarlos y verificar la retención fuera de este script; fijar, por ejemplo, la propuesta de 30 días de S31. Verificar subida **y** descarga; el checksum verifica integridad del archivo descargado, no reemplaza acceso restringido o firma ni convierte por sí solo el bucket en copia inmutable.

```sh
export ELISA_LAB_BACKUP_PREFIX=s3://BUCKET/prefijo-laboratorio
export ELISA_LAB_BACKUP_CERT=/ruta/segura/elisa-backup-cert.pem
export ELISA_LAB_BACKUP_CERT_SHA256=HUELLA_SHA256_DER_VERIFICADA
umask 077
mkdir -p continuity/evidence
bash continuity/backup.sh backup >> continuity/evidence/backup.log
```

Para automatizar, configurar esas variables no secretas y la identidad del proceso en un entorno restringido de cron. Agendar una ejecución diaria a las 02:00 según la zona del host (validar la zona; S31 propone hora Perú). Ejemplo de línea **para un crontab cuyo host esté configurado en esa zona**, ajustando las rutas y el PATH:

```cron
0 2 * * * flock -n /ruta/segura/elisa-backup.lock /bin/bash /ruta/repositorio/continuity/backup.sh backup >> /ruta/segura/elisa-backup.log 2>&1
```

El reloj, salida del job, objeto, fecha, tamaño y hash deben quedar registrados. Confirmar que la salida no contiene secretos. Un programa diario no garantiza el RPO: comprobar que se ejecutó correctamente y que la copia es recuperable antes de declararlo. La política 3-2-1-1-0 requiere inventario de tres copias en dos medios, externa, inmutable y verificada; no se demuestra solamente por tener un bucket y el dump B5.

## 4. Restauración aislada y medición

Usar solo un archivo propio generado por el job, nunca un dump de origen no confiable. Después de completar un backup, simular una transacción posterior llamando a `sh continuity/mark.sh` y registrar el último ID y fecha UTC **antes del incidente simulado**. Desde el contexto autorizado de restauración, pasar el nombre exacto del archivo que registró el backup. El script comprueba SHA-256 y descifrado antes de crear un PostgreSQL aislado, rechaza un sandbox preexistente, no permite configurar otro destino, verifica que esté vacío y aplica `pg_restore --single-transaction --exit-on-error`. No descarga, confía ni aplica credenciales de Render.

```sh
sh continuity/mark.sh
export ELISA_LAB_RESTORE_KEY=/ruta/segura/elisa-restore-key.pem
bash continuity/backup.sh restore elisa-lab-AAAAMMDDThhmmssZ-XXXXXXXXXXXX.dump.cms
```

Guardar el resultado SQL y del job. El script comprueba que haya migraciones y que se pueda consultar la tabla de marcadores, y reporta segundos de restauración y de sandbox más restauración. Para el informe, anotar además el lapso desde la declaración hasta la validación de servicio, incluyendo obtención del respaldo, arranque y pruebas funcionales; **ese** lapso es el RTO observado de la práctica completa. Comparar el último marcador de origen anterior al incidente con el último restaurado para cuantificar pérdida de datos (segundos y filas sintéticas); registrar también la antigüedad del último marcador recuperado respecto del momento del incidente. Después de recoger evidencia, un operador puede retirar explícitamente el contenedor desechable del perfil `restore` si necesita preparar otra prueba. El job no sobrescribe ni borra la BD existente.

## 5. Evidencia parcial ya ejecutada

El 4 de diciembre de 2026 se ensayaron componentes en un laboratorio **nativo por loopback**, sin Docker, destino externo ni Render:

- [Conmutación nativa](../continuity/evidence-native/failover.json): HAProxy 3.0 y dos procesos FastAPI/Uvicorn sirvieron `/readyz` contra una BD PostgreSQL 18.6 de prueba, con 6 respuestas basales en cada réplica. Se terminó abruptamente solo el primer proceso de prueba. Tras la orden pasaron 2.039 s hasta tres éxitos consecutivos del segundo; hubo 23 respuestas exitosas y 2 fallidas durante el muestreo posterior (no fue cero interrupción). La prueba usó la configuración HAProxy de este repositorio adaptada solo a puertos/hosts locales, no la orquestación Docker.
- [Restauración nativa](../continuity/evidence-native/restore.txt): se cifró un dump real y se restauró en un segundo cluster nuevo. Descifrado y `pg_restore` tardaron 279 ms; se comprobaron 56 registros de migraciones y el marcador incluido. Se perdió intencionalmente el marcador posterior (2.197 s entre los dos), no el dato anterior a la copia. No se midió el RTO de recuperación completa.

## 6. Matriz de evidencias para la ficha

| Criterio | Meta/criterio propuesto | Evidencia a adjuntar | Resultado medido |
|---|---|---|---|
| BIA/DRP S31 | BD RPO 24 h y RTO 120 min; API RTO 150 min; integral 180 min, sujetos a revisión del equipo | Tabla de procesos afectados, responsables, registro UTC y verificación | Pendiente de ejercicio integral |
| Alta disponibilidad API S32 | Dos nodos activos y continuidad medible al perder uno | Respuestas identificadas, JSON de muestras, errores y logs HAProxy | Prueba nativa parcial; pendiente la ejecución reproducible completa |
| Backups S32 | Job diario, cifrado, externo y retención aprobada | Horario, salida, prueba de descarga, hash, alcance y política del bucket | Pendiente de cuenta/destino autorizados y prueba real |
| Restore y RPO/RTO | Sandbox nuevo, sin errores; validar esquema y datos representativos | Salida del restore, conteos, marcas UTC y tiempos; agregar prueba funcional | Prueba nativa parcial; pendiente prueba desde destino externo y RTO integral |
| Producción Render | Monitoreo real de la API/BD, responsables y alertas verificadas sin generar una caída deliberada | Evidencia fechada del dominio público, panel, alertas y reglas de escalamiento | Sin cambios en Render |

**Decisión de entorno.** Si el docente acepta el laboratorio, documentar explícitamente que el failover protege una API de prueba y hacer las verificaciones de disponibilidad no disruptivas en Render. Si exige dos réplicas en Render, presupuestar el plan que admita escalado y verificar cada instancia según la configuración efectiva; la redundancia de API sigue sin equivaler a redundancia PostgreSQL. No trasladar este Compose ni la orden de detener nodos al servicio productivo.
