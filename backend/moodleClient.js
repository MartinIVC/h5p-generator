'use strict';

const { hasZipSignature } = require('./h5pPacker');

const VERIFY_TIMEOUT_MS = 15000;
const UPLOAD_TIMEOUT_MS = 45000;
const MAX_URL_LENGTH = 2048;
const TOKEN_PATTERN = /^[a-zA-Z0-9]{16,128}$/;
const DIRECT_PUBLISH_FUNCTIONS = Object.freeze([
  'local_h5pgenerator_get_targets',
  'local_h5pgenerator_publish_h5p'
]);

const MOODLE_ERROR_MESSAGES = Object.freeze({
  INVALID_URL: 'La dirección de Moodle no es válida. Usa una URL completa como https://lms.ucm.cl.',
  INSECURE_URL: 'Por seguridad, Moodle debe usar HTTPS (solo se admite HTTP en localhost o 127.0.0.1 para pruebas locales).',
  INVALID_TOKEN: 'El token de Moodle no tiene un formato válido. Copia el token alfanumérico desde Preferencias > Claves de seguridad.',
  MOODLE_NOT_CONFIGURED: 'Primero configura la conexión con tu Moodle en Configuración.',
  SECURE_STORAGE_UNAVAILABLE: 'El almacenamiento seguro de credenciales no está disponible en este equipo.',
  MOODLE_TOKEN_INVALID: 'El token de Moodle fue rechazado o expiró. Verifica tu clave en Preferencias > Claves de seguridad.',
  MOODLE_NO_PERMISSION: 'Tu cuenta o token de Moodle no tiene permiso para subir o publicar actividades en este destino.',
  MOODLE_UPLOAD_DISABLED: 'Este servicio web de Moodle no tiene habilitada la subida de archivos.',
  MOODLE_QUOTA_EXCEEDED: 'No hay espacio suficiente en tus Archivos privados de Moodle para guardar esta actividad.',
  MOODLE_FILE_TOO_LARGE: 'El archivo .h5p supera el tamaño máximo de subida permitido por este Moodle.',
  MOODLE_REDIRECT_BLOCKED: 'La dirección de Moodle devolvió una redirección inesperada. Verifica la URL exacta del sitio.',
  MOODLE_DIRECT_PUBLISH_UNAVAILABLE: 'Este servidor Moodle no tiene instalado el complemento local_h5pgenerator para publicar directo en una unidad. Puedes enviar la actividad a tus Archivos privados.',
  MOODLE_INVALID_TARGET: 'El curso o la unidad seleccionados ya no están disponibles en Moodle.',
  MOODLE_UNAVAILABLE: 'Los servicios web de Moodle no están disponibles en la dirección indicada.',
  MOODLE_NETWORK_ERROR: 'No se pudo conectar con Moodle. Revisa la dirección y tu conexión de red.',
  MOODLE_TIMEOUT: 'Moodle tardó demasiado en responder. Inténtalo nuevamente.',
  MOODLE_CANCELLED: 'Envío a Moodle cancelado.',
  MOODLE_UPLOAD_FAILED: 'No se pudo completar el envío del archivo .h5p a Moodle.'
});

function moodleError(code) {
  const safeCode = Object.hasOwn(MOODLE_ERROR_MESSAGES, code) ? code : 'MOODLE_UPLOAD_FAILED';
  const err = new Error(MOODLE_ERROR_MESSAGES[safeCode]);
  err.code = safeCode;
  return err;
}

function isLoopbackHost(hostname) {
  const lower = String(hostname || '').toLowerCase();
  return lower === 'localhost' || lower === '127.0.0.1';
}

function normalizeMoodleBaseUrl(rawUrl) {
  if (typeof rawUrl !== 'string') throw moodleError('INVALID_URL');
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw moodleError('INVALID_URL');
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw moodleError('INVALID_URL');
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw moodleError('INVALID_URL');
  }

  if (parsed.protocol === 'http:') {
    if (!isLoopbackHost(parsed.hostname)) {
      throw moodleError('INSECURE_URL');
    }
  } else if (parsed.protocol !== 'https:') {
    throw moodleError('INVALID_URL');
  }

  if (!parsed.hostname) {
    throw moodleError('INVALID_URL');
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '');
  return `${parsed.origin}${normalizedPath}`;
}

function validateMoodleToken(rawToken) {
  if (typeof rawToken !== 'string') throw moodleError('INVALID_TOKEN');
  const trimmed = rawToken.trim();
  if (!TOKEN_PATTERN.test(trimmed)) {
    throw moodleError('INVALID_TOKEN');
  }
  return trimmed;
}

function sanitizeH5PFileName(suggestedName) {
  const raw = typeof suggestedName === 'string' ? suggestedName.trim() : '';
  const withoutExt = raw.replace(/\.h5p$/i, '').trim();
  const cleaned = withoutExt
    .replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return 'actividad-h5p.h5p';
  }
  return `${cleaned}.h5p`;
}

function classifyMoodleException(payload) {
  const errorCode = String(payload?.errorcode || '').toLowerCase();
  const exception = String(payload?.exception || '').toLowerCase();
  const errortype = String(payload?.errortype || '').toLowerCase();

  if (errorCode === 'invalidtoken' || errorCode === 'requireloginerror' || errorCode === 'invalidlogin') {
    return 'MOODLE_TOKEN_INVALID';
  }
  if (errortype === 'fileoversized' || errorCode === 'maxbytes' ||
      errorCode === 'upload_error_ini_size' || errorCode === 'upload_error_form_size') {
    return 'MOODLE_FILE_TOO_LARGE';
  }
  if (errorCode === 'maxareabytes' || errorCode === 'userquota') {
    return 'MOODLE_QUOTA_EXCEEDED';
  }
  if (errorCode === 'nopermissions' || errorCode === 'required_capability_exception' ||
      exception === 'required_capability_exception') {
    return 'MOODLE_NO_PERMISSION';
  }
  if (exception === 'webservice_access_exception' || errorCode === 'accessexception') {
    const msg = String(payload?.message || '').toLowerCase();
    if (msg.includes('upload')) return 'MOODLE_UPLOAD_DISABLED';
    return 'MOODLE_NO_PERMISSION';
  }
  if (errorCode === 'servicenotavailable' || errorCode === 'webservicenotenabled' || errorCode === 'enablewsdescription') {
    return 'MOODLE_UNAVAILABLE';
  }
  return 'MOODLE_UPLOAD_FAILED';
}

async function safeMoodleFetch(url, init, { timeoutMs, signal, fetchImpl = globalThis.fetch } = {}) {
  if (typeof fetchImpl !== 'function') {
    throw moodleError('MOODLE_NETWORK_ERROR');
  }
  if (signal?.aborted) {
    throw moodleError('MOODLE_CANCELLED');
  }

  const timeoutController = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    timeoutController.abort();
  }, timeoutMs);

  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutController.signal])
    : timeoutController.signal;

  try {
    const response = await fetchImpl(url, {
      ...init,
      redirect: 'manual',
      signal: combinedSignal
    });

    if (response.status >= 300 && response.status < 400) {
      throw moodleError('MOODLE_REDIRECT_BLOCKED');
    }
    if (response.status === 401 || response.status === 403) {
      throw moodleError('MOODLE_TOKEN_INVALID');
    }
    if (response.status === 404) {
      throw moodleError('MOODLE_UNAVAILABLE');
    }
    if (response.status === 413) {
      throw moodleError('MOODLE_FILE_TOO_LARGE');
    }
    if (response.status >= 500) {
      throw moodleError('MOODLE_UNAVAILABLE');
    }
    if (!response.ok) {
      throw moodleError('MOODLE_UPLOAD_FAILED');
    }

    return response;
  } catch (error) {
    if (error && typeof error.code === 'string' && Object.hasOwn(MOODLE_ERROR_MESSAGES, error.code)) {
      throw error;
    }
    if (signal?.aborted) {
      throw moodleError('MOODLE_CANCELLED');
    }
    if (timedOut) {
      throw moodleError('MOODLE_TIMEOUT');
    }
    throw moodleError('MOODLE_NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }
}

async function parseJsonSafe(response) {
  let rawText;
  try {
    rawText = await response.text();
  } catch {
    throw moodleError('MOODLE_UNAVAILABLE');
  }
  try {
    return JSON.parse(rawText);
  } catch {
    throw moodleError('MOODLE_UNAVAILABLE');
  }
}

async function callMoodleRest(baseUrl, token, wsfunction, extraParams = {}, opts = {}) {
  const body = new URLSearchParams({
    wstoken: token,
    wsfunction,
    moodlewsrestformat: 'json'
  });
  for (const [k, v] of Object.entries(extraParams)) {
    body.set(k, String(v));
  }

  const response = await safeMoodleFetch(`${baseUrl}/webservice/rest/server.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' },
    body: body.toString()
  }, opts);

  const data = await parseJsonSafe(response);
  if (data && typeof data === 'object' && !Array.isArray(data) && (data.exception || data.errorcode)) {
    throw moodleError(classifyMoodleException(data));
  }
  return data;
}

/**
 * Verifica conectividad, validez del token y permisos para subir a Archivos privados en Moodle.
 */
async function verifyMoodleConnection({ baseUrl, token, signal, fetchImpl } = {}) {
  const normalizedUrl = normalizeMoodleBaseUrl(baseUrl);
  const validToken = validateMoodleToken(token);

  const info = await callMoodleRest(normalizedUrl, validToken, 'core_webservice_get_site_info', {}, {
    timeoutMs: VERIFY_TIMEOUT_MS,
    signal,
    fetchImpl
  });

  if (!info || typeof info !== 'object' || Array.isArray(info) || typeof info.sitename !== 'string') {
    throw moodleError('MOODLE_UNAVAILABLE');
  }
  if (info.uploadfiles === 0 || info.uploadfiles === false) {
    throw moodleError('MOODLE_UPLOAD_DISABLED');
  }
  if (info.usercanmanageownfiles === false) {
    throw moodleError('MOODLE_NO_PERMISSION');
  }
  let supportsDirectPublish = false;
  if (Array.isArray(info.functions) && info.functions.length > 0) {
    const hasPrivateFilesFn = info.functions.some(fn => fn && fn.name === 'core_user_add_user_private_files');
    if (!hasPrivateFilesFn) {
      throw moodleError('MOODLE_NO_PERMISSION');
    }
    supportsDirectPublish = DIRECT_PUBLISH_FUNCTIONS.every(
      requiredFn => info.functions.some(fn => fn && fn.name === requiredFn)
    );
  }

  return {
    status: 'ok',
    baseUrl: normalizedUrl,
    siteName: info.sitename.trim().slice(0, 140),
    release: typeof info.release === 'string' ? info.release.trim().slice(0, 40) : '',
    username: typeof info.username === 'string' ? info.username.trim().slice(0, 80) : '',
    canUploadPrivateFiles: true,
    supportsDirectPublish
  };
}

function assertSameOriginMoodleUrl(candidateUrl, normalizedBaseUrl, fallbackPath) {
  const fallback = `${normalizedBaseUrl}${fallbackPath}`;
  if (typeof candidateUrl !== 'string' || !candidateUrl.trim()) return fallback;
  try {
    const expected = new URL(normalizedBaseUrl);
    const actual = new URL(candidateUrl.trim());
    if (actual.origin === expected.origin && (actual.protocol === 'https:' || actual.protocol === 'http:')) {
      return actual.href;
    }
  } catch {
    // Usar URL determinista del propio servidor configurado.
  }
  return fallback;
}

async function uploadDraftPackage({ normalizedUrl, validToken, bytes, fileName, signal, fetchImpl }) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0 || !hasZipSignature(bytes)) {
    throw moodleError('MOODLE_UPLOAD_FAILED');
  }

  const safeFileName = sanitizeH5PFileName(fileName);

  // Subir al área draft del usuario mediante multipart POST (token solo en cuerpo, nunca en query).
  const form = new FormData();
  form.set('token', validToken);
  form.set('itemid', '0');
  form.set('filepath', '/');
  form.set('file_1', new Blob([bytes], { type: 'application/zip' }), safeFileName);

  const uploadResponse = await safeMoodleFetch(`${normalizedUrl}/webservice/upload.php`, {
    method: 'POST',
    body: form
  }, {
    timeoutMs: UPLOAD_TIMEOUT_MS,
    signal,
    fetchImpl
  });

  const uploadData = await parseJsonSafe(uploadResponse);
  if (uploadData && typeof uploadData === 'object' && !Array.isArray(uploadData) && (uploadData.exception || uploadData.errorcode || uploadData.error)) {
    throw moodleError(classifyMoodleException(uploadData));
  }
  if (!Array.isArray(uploadData) || uploadData.length === 0) {
    throw moodleError('MOODLE_UPLOAD_FAILED');
  }

  const firstFile = uploadData[0];
  if (!firstFile || typeof firstFile !== 'object') {
    throw moodleError('MOODLE_UPLOAD_FAILED');
  }
  if (firstFile.error || firstFile.errortype) {
    throw moodleError(classifyMoodleException(firstFile));
  }

  const draftItemId = Number(firstFile.itemid);
  if (!Number.isInteger(draftItemId) || draftItemId <= 0) {
    throw moodleError('MOODLE_UPLOAD_FAILED');
  }

  const uploadedName = typeof firstFile.filename === 'string' && firstFile.filename.trim()
    ? firstFile.filename.trim()
    : safeFileName;

  return { draftItemId, uploadedName };
}

/**
 * Consulta si el Moodle configurado admite publicación directa en cursos/unidades (`local_h5pgenerator`)
 * y, de ser así, retorna la lista de cursos y secciones donde el usuario puede añadir actividades H5P.
 */
async function getMoodlePublishTargets({ baseUrl, token, signal, fetchImpl } = {}) {
  const verification = await verifyMoodleConnection({ baseUrl, token, signal, fetchImpl });
  if (!verification.supportsDirectPublish) {
    return {
      status: 'ok',
      baseUrl: verification.baseUrl,
      siteName: verification.siteName,
      supportsDirectPublish: false,
      courses: []
    };
  }

  const validToken = validateMoodleToken(token);
  const raw = await callMoodleRest(verification.baseUrl, validToken, 'local_h5pgenerator_get_targets', {}, {
    timeoutMs: VERIFY_TIMEOUT_MS,
    signal,
    fetchImpl
  });

  const rawCourses = Array.isArray(raw?.courses) ? raw.courses : [];
  const courses = rawCourses
    .filter(c => c && Number.isSafeInteger(Number(c.id)) && Number(c.id) > 0)
    .slice(0, 200)
    .map(c => {
      const rawSections = Array.isArray(c.sections) ? c.sections : [];
      const sections = rawSections
        .filter(s => s && Number.isSafeInteger(Number(s.sectionnum)) && Number(s.sectionnum) >= 0)
        .slice(0, 100)
        .map(s => ({
          sectionNum: Number(s.sectionnum),
          name: typeof s.name === 'string' && s.name.trim()
            ? s.name.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160)
            : (Number(s.sectionnum) === 0 ? 'General' : `Sección ${Number(s.sectionnum)}`),
          visible: Boolean(s.visible)
        }));
      return {
        id: Number(c.id),
        shortname: typeof c.shortname === 'string' ? c.shortname.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 80) : '',
        fullname: typeof c.fullname === 'string' ? c.fullname.replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 180) : `Curso #${Number(c.id)}`,
        sections
      };
    });

  return {
    status: 'ok',
    baseUrl: verification.baseUrl,
    siteName: verification.siteName,
    supportsDirectPublish: true,
    courses
  };
}

/**
 * Sube un paquete `.h5p` validado a la raíz `/` de los Archivos privados del docente en Moodle:
 * 1) POST /webservice/upload.php (área draft)
 * 2) POST /webservice/rest/server.php?wsfunction=core_user_add_user_private_files
 */
async function uploadH5PToMoodlePrivateFiles({ baseUrl, token, bytes, fileName, signal, fetchImpl } = {}) {
  const normalizedUrl = normalizeMoodleBaseUrl(baseUrl);
  const validToken = validateMoodleToken(token);

  const { draftItemId, uploadedName } = await uploadDraftPackage({
    normalizedUrl,
    validToken,
    bytes,
    fileName,
    signal,
    fetchImpl
  });

  // Paso 2: consolidar el archivo desde draft a Archivos privados (raíz /).
  await callMoodleRest(normalizedUrl, validToken, 'core_user_add_user_private_files', {
    draftid: draftItemId
  }, {
    timeoutMs: UPLOAD_TIMEOUT_MS,
    signal,
    fetchImpl
  });

  return {
    status: 'ok',
    mode: 'private_files',
    baseUrl: normalizedUrl,
    fileName: uploadedName,
    privateFilesUrl: `${normalizedUrl}/user/files.php`
  };
}

/**
 * Sube un paquete `.h5p` validado y lo publica directamente como actividad `mod_h5pactivity`
 * en el curso y unidad elegidos (requiere plugin `local_h5pgenerator` en Moodle).
 */
async function publishH5PToMoodleCourse({
  baseUrl,
  token,
  bytes,
  fileName,
  courseId,
  sectionNum,
  activityName,
  visible = true,
  intro = '',
  signal,
  fetchImpl
} = {}) {
  const normalizedUrl = normalizeMoodleBaseUrl(baseUrl);
  const validToken = validateMoodleToken(token);

  const numericCourseId = Number(courseId);
  const numericSectionNum = Number(sectionNum);
  if (!Number.isSafeInteger(numericCourseId) || numericCourseId <= 0 ||
      !Number.isSafeInteger(numericSectionNum) || numericSectionNum < 0) {
    throw moodleError('MOODLE_INVALID_TARGET');
  }

  const cleanName = typeof activityName === 'string'
    ? activityName.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 255)
    : '';
  const finalName = cleanName || sanitizeH5PFileName(fileName).replace(/\.h5p$/i, '');

  const { draftItemId, uploadedName } = await uploadDraftPackage({
    normalizedUrl,
    validToken,
    bytes,
    fileName,
    signal,
    fetchImpl
  });

  let created;
  try {
    created = await callMoodleRest(normalizedUrl, validToken, 'local_h5pgenerator_publish_h5p', {
      courseid: numericCourseId,
      sectionnum: numericSectionNum,
      name: finalName,
      draftitemid: draftItemId,
      visible: visible ? '1' : '0',
      intro: typeof intro === 'string' ? intro.trim().slice(0, 500) : ''
    }, {
      timeoutMs: UPLOAD_TIMEOUT_MS,
      signal,
      fetchImpl
    });
  } catch (error) {
    if (error?.code === 'MOODLE_NO_PERMISSION') {
      throw error;
    }
    throw error;
  }

  const cmid = Number(created?.cmid);
  const instanceId = Number(created?.instanceid);
  if (!Number.isSafeInteger(cmid) || cmid <= 0) {
    throw moodleError('MOODLE_UPLOAD_FAILED');
  }

  const activityUrl = assertSameOriginMoodleUrl(created?.activityurl, normalizedUrl, `/mod/h5pactivity/view.php?id=${cmid}`);
  const courseUrl = assertSameOriginMoodleUrl(created?.courseurl, normalizedUrl, `/course/view.php?id=${numericCourseId}#section-${numericSectionNum}`);

  return {
    status: 'ok',
    mode: 'course_section',
    baseUrl: normalizedUrl,
    fileName: uploadedName,
    cmid,
    instanceId: Number.isSafeInteger(instanceId) && instanceId > 0 ? instanceId : 0,
    courseId: numericCourseId,
    sectionNum: numericSectionNum,
    activityName: typeof created?.name === 'string' && created.name.trim() ? created.name.trim() : finalName,
    visible: Boolean(created?.visible ?? visible),
    activityUrl,
    courseUrl
  };
}

module.exports = {
  MOODLE_ERROR_MESSAGES,
  DIRECT_PUBLISH_FUNCTIONS,
  normalizeMoodleBaseUrl,
  validateMoodleToken,
  sanitizeH5PFileName,
  verifyMoodleConnection,
  getMoodlePublishTargets,
  uploadH5PToMoodlePrivateFiles,
  publishH5PToMoodleCourse
};
