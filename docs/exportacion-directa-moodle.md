# Exportación directa de actividades `.h5p` a Moodle (Archivos privados)

## Resumen

El Generador H5P permite enviar cualquier paquete `.h5p` revisado y preparado directamente a la raíz de los **Archivos privados** del docente en Moodle 4.x (como **UCM Virtual**, basado en Moodle 4.5 LTS), sin necesidad de instalar plugins externos ni solicitar permisos de administrador en el LMS.

Esta capacidad utiliza exclusivamente los Web Services nativos del servicio oficial **Moodle mobile web service** (`moodle_mobile_app`), activos de serie en instancias Moodle 4.x habilitadas para la app móvil.

## Arquitectura y flujo técnico

1. **Verificación de conexión (`moodle:verify-connection` → `backend/moodleClient.js`)**
   - Invoca `POST /webservice/rest/server.php` con `wsfunction=core_webservice_get_site_info`.
   - Comprueba que el token sea válido, que el sitio permita carga de archivos (`uploadfiles`), que el usuario posea el permiso estándar `moodle/user:manageownfiles` (`usercanmanageownfiles`) y que el servicio exponga la función `core_user_add_user_private_files`.
2. **Subida en 2 pasos (`h5p:export-moodle` → `frontend/ipc/h5pGeneration.js` → `backend/moodleClient.js`)**
   - Valida que el paquete preparado en memoria (`packageId`) siga vigente respecto de la revisión confirmada del editor (`REVISION_CONFLICT` si hubo ediciones posteriores).
   - **Paso 1:** `POST /webservice/upload.php` (`multipart/form-data`) con `token`, `itemid=0`, `filepath=/` y el paquete `.h5p` en `file_1`. Moodle almacena el borrador y devuelve un `itemid` temporal.
   - **Paso 2:** `POST /webservice/rest/server.php` (`application/x-www-form-urlencoded`) con `wstoken`, `wsfunction=core_user_add_user_private_files`, `moodlewsrestformat=json` y `draftid=<itemid>`. Moodle integra el archivo en el área `user/private` sin sobrescribir ni eliminar otros archivos privados existentes.
   - El paquete preparado permanece disponible en memoria y el borrador editable no se elimina, permitiendo al docente guardar además una copia local en disco si lo desea.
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

- **Pruebas unitarias (`cd backend && npm test`):** `173/173` en verde, incluyendo `backend/tests/moodle-export.test.js` (normalización/validación de URLs y tokens, cifrado con `safeStorage`, exclusión en copias v1, subida en 2 pasos con token solo en `POST` body, bloqueo de redirecciones, clasificación de errores, cancelación por `AbortSignal`, validación de remitente/argumentos IPC, preservación de guardado local y `REVISION_CONFLICT`).
- **Validación en vivo contra Moodle 4.5.17 LTS (Docker local):**
  - Activación oficial del servicio móvil mediante `admin_setting_enablemobileservice` (equivalente a `lms.ucm.cl`).
  - Token generado por Moodle para usuario con rol docente (`editingteacher`, sin privilegios de administrador).
  - `verifyMoodleConnection` devolvió `sitename`, `release: 4.5.17`, `username` y `canUploadPrivateFiles: true`; un token inválido se clasificó como `MOODLE_TOKEN_INVALID`.
  - Subida exitosa de paquetes reales (`Cuestionario-Prueba-UCM.h5p` de `957.668` bytes y `Verdadero-Falso-UCM.h5p` de `694.324` bytes) con preservación de archivos previos y actualización segura ante nombres repetidos (`file_merge_files_from_draft_area_into_filearea`).
  - Verificación visual en navegador (Playwright Chromium) confirmando ambos paquetes en `/user/files.php` (**Archivos privados**) con icono nativo H5P (`application/zip.h5p`) y seleccionables directamente desde el **Selector de archivos → Archivos privados** al crear una actividad `mod_h5pactivity`.
- **Auditoría visual UX y regresión empaquetada:**
  - Capturas reales en Electron a `840×600` y `1280×800` en temas claro y oscuro (modal de Configuración, diálogo Just-in-Time de Moodle y Paso 3 antes y después del envío).
  - Empaquetado Linux (`npm run package:linux --prefix frontend`, confirmando inclusión de `backend/moodleClient.js`) y suite de integración empaquetada (`npm run test:packaged --prefix frontend`) en verde (`exit 0`).
