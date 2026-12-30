# Exportación directa de actividades `.h5p` a Moodle (Ramo → Unidad y Archivos privados)

## Resumen

El Generador H5P implementa una **integración progresiva** con Moodle 4.x (validada en **Moodle 4.5.17 LTS**, misma rama que UCM Virtual) usando el mismo token personal del servicio oficial **Moodle mobile web service** (`moodle_mobile_app`):

1. **Modo directo en Ramo → Unidad / Sección** *(cuando el Moodle tiene instalado el mini-plugin liviano `moodle-plugin/local_h5pgenerator/`)*:
   - Al pulsar **Enviar a Moodle**, el docente elige **Ramo**, **Unidad / Sección**, **título** y **visibilidad** (visible de inmediato u oculta como borrador), y la aplicación crea la actividad `mod_h5pactivity` directamente lista y jugable dentro de esa unidad del curso.
   - Mantiene además la opción explícita de guardar el `.h5p` en **Archivos privados** si el docente prefiere no publicarlo aún.
2. **Modo estándar sin plugins — Archivos privados** *(respaldo automático en cualquier Moodle 4.x institucional como `lms.ucm.cl`)*:
   - Si el servidor Moodle no tiene el plugin instalado, la app lo detecta automáticamente mediante `core_webservice_get_site_info` y envía el paquete `.h5p` directamente a la raíz de **Archivos privados** sin errores ni configuraciones extra.

## Arquitectura y flujo técnico

1. **Verificación de conexión y capacidades (`moodle:verify-connection`, `moodle:get-publish-targets` → `backend/moodleClient.js`)**
   - Invoca `POST /webservice/rest/server.php` con `wsfunction=core_webservice_get_site_info`.
   - Comprueba validez del token, carga de archivos (`uploadfiles`), `usercanmanageownfiles`, presencia de `core_user_add_user_private_files` y detecta automáticamente si están expuestas `local_h5pgenerator_get_targets` y `local_h5pgenerator_publish_h5p` (`supportsDirectPublish`).
   - Cuando `supportsDirectPublish` es verdadero, `local_h5pgenerator_get_targets` retorna únicamente los cursos donde el docente posee `moodle/course:manageactivities` y `mod/h5pactivity:addinstance`, junto con sus unidades/secciones reales.
2. **Subida en 2 pasos (`h5p:export-moodle` → `frontend/ipc/h5pGeneration.js` → `backend/moodleClient.js`)**
   - Valida que el paquete preparado en memoria (`packageId`) siga vigente respecto de la revisión confirmada del editor (`REVISION_CONFLICT` si hubo ediciones posteriores).
   - **Paso 1 (común):** `POST /webservice/upload.php` (`multipart/form-data`) con `token`, `itemid=0`, `filepath=/` y el paquete `.h5p` en `file_1`. Moodle almacena el borrador y devuelve un `itemid` temporal.
   - **Paso 2A (`destination: 'course_section'`):** `POST /webservice/rest/server.php` con `wsfunction=local_h5pgenerator_publish_h5p` (`courseid`, `sectionnum`, `name`, `draftitemid`, `visible`). El plugin valida permisos del usuario sobre el curso y sobre su área borrador `.h5p`, crea la actividad mediante `add_moduleinfo()` y devuelve `activityurl` y `courseurl` (validadas por el cliente contra el mismo origen del Moodle configurado).
   - **Paso 2B (`destination: 'private_files'`):** `POST /webservice/rest/server.php` con `wsfunction=core_user_add_user_private_files` y `draftid=<itemid>`, integrando el archivo en `user/private` sin sobrescribir archivos previos.
   - En ambos modos el paquete preparado permanece en memoria y el borrador editable se conserva para que el docente pueda guardar también una copia local en disco.
   - La operación es cancelable en curso mediante `h5p:cancel-generation` (`AbortController`).

## Controles de seguridad y privacidad

- **Cifrado local de credenciales:** el token personal de Moodle se cifra en reposo mediante Electron `safeStorage` dentro de `backend/storage.js` (`settings.moodleConfig`). En Linux rechaza el proveedor inseguro `basic_text`.
- **Cero exposición al renderer:** el proceso principal solo devuelve `{ configured, baseUrl, maskedToken, siteName }` al renderer. El token en texto plano nunca cruza hacia el renderer, logs, notificaciones nativas ni mensajes de error.
- **Exclusión de copias de seguridad v1:** `backupMetadata()` en `backend/storage.js` omite por completo `settings.moodleConfig` al exportar copias y preserva la configuración local al restaurar.
- **Transporte endurecido (`backend/moodleClient.js`):**
  - Exige `https://` para cualquier servidor remoto (`http://` únicamente permitido para `localhost` y `127.0.0.1`).
  - Rechaza credenciales embebidas en la URL (`user:pass@host`) y parámetros o fragmentos.
  - Envía el token exclusivamente en el cuerpo `POST` (nunca en la cadena de consulta de la URL).
  - Bloquea redirecciones HTTP (`redirect: 'manual'`) para evitar fuga del token a otros hosts.
  - Clasifica errores en códigos y mensajes fijos en español (`MOODLE_TOKEN_INVALID`, `MOODLE_NO_PERMISSION`, `MOODLE_UPLOAD_DISABLED`, `MOODLE_FILE_TOO_LARGE`, `MOODLE_QUOTA_EXCEEDED`, `MOODLE_REDIRECT_BLOCKED`, `MOODLE_TIMEOUT`, `MOODLE_NETWORK_ERROR`, `MOODLE_CANCELLED`, etc.) sin exponer respuestas crudas del servidor.

## Guía rápida para el docente

1. **Obtener tu token personal en Moodle (una sola vez):**
   - Inicia sesión en Moodle (por ejemplo, `https://lms.ucm.cl`).
   - Abre tu menú de perfil → **Preferencias** → **Claves de seguridad**.
   - Copia la clave correspondiente a **Moodle mobile web service**.
2. **Conectar Moodle en Generador H5P:**
   - Abre **Configuración** → sección **Conexión con Moodle (LMS)** (o pulsa **Enviar a Moodle** en el Paso 3 para abrir la configuración al instante).
   - Ingresa la URL del LMS y tu token personal, pulsa **Probar conexión** y luego **Guardar conexión**.
3. **Enviar y usar el recurso en tu curso:**
   - En el Paso 3 (**Revisar y exportar**), tras confirmar y preparar la actividad, pulsa **Enviar a Moodle**.
   - Al completarse el envío, puedes abrir directamente **Abrir Archivos privados ↗** o ir a tu curso en Moodle → **Añadir una actividad o recurso** → **H5P** → *Archivo de paquete* → **Archivos privados** y seleccionar el `.h5p` en un clic.

## Validación realizada (2026-12-07)

- **Pruebas unitarias (`cd backend && npm test`):** `174/174` en verde, incluyendo `backend/tests/moodle-export.test.js` (normalización/validación de URLs y tokens, cifrado con `safeStorage`, exclusión en copias v1, detección automática con/sin plugin `local_h5pgenerator`, validación de mismo origen en URLs devueltas, subida en 2 pasos tanto a **Archivos privados** como a **Ramo → Unidad**, bloqueo de redirecciones, clasificación de errores, cancelación por `AbortSignal`, validación de remitente/argumentos IPC, preservación de guardado local y `REVISION_CONFLICT`).
- **Validación en vivo contra Moodle 4.5.17 LTS (Docker local con `scripts/moodle-local/` y `moodle-plugin/local_h5pgenerator/`):**
  - Activación oficial del servicio móvil mediante `admin_setting_enablemobileservice` y despliegue limpio del plugin `local_h5pgenerator` (`upgrade.php --non-interactive`, 0 tablas nuevas).
  - Verificación de permisos reales: `docente_prueba` (`editingteacher`) lista sus cursos y unidades y publica actividades en la unidad elegida; `estudiante_prueba` (`student`) recibe lista vacía en `get_targets` y es rechazado con `MOODLE_NO_PERMISSION` al intentar publicar.
  - Subida verificada en ambos modos:
    - **Archivos privados:** `Cuestionario-Prueba-UCM.h5p` y `Verdadero-Falso-UCM.h5p` visibles en `/user/files.php` y en el Selector de archivos de `mod_h5pactivity`.
    - **Publicación directa en Ramo → Unidad:** actividad creada en **INF-421 Módulo Integrador (Demo H5P) → Unidad 2: Seguridad y Respaldos** (`/mod/h5pactivity/view.php?id=4`), renderizada y jugable de inmediato en el reproductor nativo H5P de Moodle 4.5.17.
- **Auditoría visual UX y regresión empaquetada:**
  - Capturas reales en Electron a `840×600` y `1280×800` en temas claro y oscuro (modal de Configuración, diálogo Just-in-Time de Moodle, modal de selección **Ramo → Unidad / Archivos privados** y Paso 3 con banner ancho completo y botón **Abrir actividad en Moodle ↗**).
  - Empaquetado Linux (`npm run package:linux --prefix frontend`, confirmando inclusión de `backend/moodleClient.js`) y suite de integración empaquetada (`npm run test:packaged --prefix frontend`) en verde (`exit 0`).
