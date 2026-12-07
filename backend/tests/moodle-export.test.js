'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const {
  normalizeMoodleBaseUrl,
  validateMoodleToken,
  sanitizeH5PFileName,
  verifyMoodleConnection,
  getMoodlePublishTargets,
  uploadH5PToMoodlePrivateFiles,
  publishH5PToMoodleCourse
} = require('../moodleClient');
const { AcademicStorage } = require('../storage');
const { packH5PPackage } = require('../h5pPacker');
const { createEditableActivity } = require('../editor/editableActivity');
const { createH5PEditor } = require('../../frontend/ipc/h5pEditor');
const { createH5PGeneration } = require('../../frontend/ipc/h5pGeneration');
const { registerH5PIpcHandlers } = require('../../frontend/ipc/h5pHandlers');

const SAMPLE_TOKEN = 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4';

function createFakeSender() {
  const sender = new EventEmitter();
  sender.isDestroyed = () => false;
  sender.getURL = () => 'file:///app/frontend/index.html';
  return sender;
}

function startMockMoodleServer(handler) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const rawBody = Buffer.concat(chunks);
      try {
        await handler(req, rawBody, res);
      } catch (err) {
        res.statusCode = 500;
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(r => server.close(r))
      });
    });
    server.on('error', reject);
  });
}

test('moodleClient: normaliza URLs seguras y rechaza HTTP remoto, credenciales y esquemas inválidos', () => {
  assert.equal(normalizeMoodleBaseUrl('https://lms.ucm.cl/'), 'https://lms.ucm.cl');
  assert.equal(normalizeMoodleBaseUrl('https://campus.uni.cl/moodle///'), 'https://campus.uni.cl/moodle');
  assert.equal(normalizeMoodleBaseUrl('http://127.0.0.1:8088/'), 'http://127.0.0.1:8088');
  assert.equal(normalizeMoodleBaseUrl('http://localhost:8088'), 'http://localhost:8088');

  assert.throws(() => normalizeMoodleBaseUrl('http://lms.ucm.cl'), { code: 'INSECURE_URL' });
  assert.throws(() => normalizeMoodleBaseUrl('http://192.168.1.50/moodle'), { code: 'INSECURE_URL' });
  assert.throws(() => normalizeMoodleBaseUrl('file:///etc/passwd'), { code: 'INVALID_URL' });
  assert.throws(() => normalizeMoodleBaseUrl('javascript:alert(1)'), { code: 'INVALID_URL' });
  assert.throws(() => normalizeMoodleBaseUrl('https://user:pass@lms.ucm.cl'), { code: 'INVALID_URL' });
  assert.throws(() => normalizeMoodleBaseUrl('https://lms.ucm.cl/?token=123'), { code: 'INVALID_URL' });
  assert.throws(() => normalizeMoodleBaseUrl('https://lms.ucm.cl/#hash'), { code: 'INVALID_URL' });

  assert.equal(validateMoodleToken(`  ${SAMPLE_TOKEN}  `), SAMPLE_TOKEN);
  assert.throws(() => validateMoodleToken('short'), { code: 'INVALID_TOKEN' });
  assert.throws(() => validateMoodleToken('bad token with spaces 12345'), { code: 'INVALID_TOKEN' });

  assert.equal(sanitizeH5PFileName('Mi Actividad: Unidad 1'), 'Mi Actividad Unidad 1.h5p');
  assert.equal(sanitizeH5PFileName('..'), 'actividad-h5p.h5p');
  assert.equal(sanitizeH5PFileName('quiz.h5p'), 'quiz.h5p');
});

test('AcademicStorage: cifra el token Moodle con safeStorage, permite actualizar URL sin perder token y lo excluye de copias v1', async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'h5p-moodle-storage-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

  const storePath = path.join(tmpDir, 'academic_store.json');
  const storage = new AcademicStorage(storePath);

  // Inyectar safeStorage cifrado simulado en la instancia
  storage._encryptString = plain => ({ isEncrypted: true, payload: Buffer.from(`ENC:${plain}`, 'utf8').toString('base64') });
  storage._decryptString = env => {
    assert.equal(env.isEncrypted, true);
    const decoded = Buffer.from(env.payload, 'base64').toString('utf8');
    assert.equal(decoded.startsWith('ENC:'), true);
    return decoded.slice(4);
  };

  assert.deepEqual(storage.getMoodleConfigStatus(), { configured: false, baseUrl: '', maskedToken: '', siteName: '', supportsDirectPublish: false });
  assert.equal(storage.getMoodleCredentials(), null);

  const saved = storage.saveMoodleConfig({
    baseUrl: 'https://lms.ucm.cl/',
    token: SAMPLE_TOKEN,
    siteName: 'UCM Virtual'
  });
  assert.equal(saved.configured, true);
  assert.equal(saved.baseUrl, 'https://lms.ucm.cl');
  assert.equal(saved.siteName, 'UCM Virtual');
  assert.equal(saved.maskedToken.includes('••••'), true);
  assert.equal(saved.maskedToken.includes(SAMPLE_TOKEN), false);

  // El archivo en disco nunca contiene el token en claro
  const rawDisk = await fs.readFile(storePath, 'utf8');
  assert.equal(rawDisk.includes(SAMPLE_TOKEN), false);

  // Actualizar solo URL conserva token cifrado existente
  const updated = storage.saveMoodleConfig({
    baseUrl: 'https://campus.ucm.cl',
    siteName: 'Campus UCM'
  });
  assert.equal(updated.baseUrl, 'https://campus.ucm.cl');
  assert.equal(storage.getMoodleCredentials().token, SAMPLE_TOKEN);

  // Copias de seguridad portables v1 jamás incluyen moodleConfig ni el token
  const backupJson = JSON.stringify(storage.createBackupPayload());
  assert.equal(backupJson.includes('moodleConfig'), false);
  assert.equal(backupJson.includes(SAMPLE_TOKEN), false);
  assert.equal(backupJson.includes('campus.ucm.cl'), false);

  // Eliminar configuración
  const removed = storage.removeMoodleConfig();
  assert.equal(removed.configured, false);
  assert.equal(storage.getMoodleCredentials(), null);
});

test('moodleClient: verifica conexión, sube .h5p en 2 pasos con token solo en POST body y clasifica errores', async t => {
  const seenRequests = [];
  let mode = 'ok';

  const srv = await startMockMoodleServer(async (req, rawBody, res) => {
    seenRequests.push({ method: req.method, url: req.url, contentType: req.headers['content-type'] || '', body: rawBody });
    // Nunca debe viajar el token en la query string
    assert.equal(req.url.includes(SAMPLE_TOKEN), false, 'El token nunca debe incluirse en la URL');

    if (mode === 'redirect') {
      res.statusCode = 302;
      res.setHeader('Location', 'http://evil.example/steal');
      res.end();
      return;
    }

    if (req.url === '/webservice/rest/server.php') {
      const params = new URLSearchParams(rawBody.toString('utf8'));
      const fn = params.get('wsfunction');
      res.setHeader('Content-Type', 'application/json');
      if (mode === 'invalidtoken') {
        res.end(JSON.stringify({ exception: 'moodle_exception', errorcode: 'invalidtoken', message: 'Invalid token' }));
        return;
      }
      if (fn === 'core_webservice_get_site_info') {
        if (mode === 'upload_disabled') {
          res.end(JSON.stringify({ sitename: 'UCM', release: '4.5', username: 'doc', uploadfiles: 0, usercanmanageownfiles: true }));
          return;
        }
        if (mode === 'no_ownfiles') {
          res.end(JSON.stringify({ sitename: 'UCM', release: '4.5', username: 'doc', uploadfiles: 1, usercanmanageownfiles: false }));
          return;
        }
        res.end(JSON.stringify({
          sitename: 'UCM Virtual',
          release: '4.5.17 (Build: 20261207)',
          username: 'docente_prueba',
          uploadfiles: 1,
          usercanmanageownfiles: true,
          functions: [{ name: 'core_user_add_user_private_files', version: '2024100717' }]
        }));
        return;
      }
      if (fn === 'core_user_add_user_private_files') {
        if (mode === 'quota') {
          res.end(JSON.stringify({ exception: 'moodle_exception', errorcode: 'maxareabytes', message: 'Quota exceeded' }));
          return;
        }
        assert.equal(params.get('draftid'), '424242');
        assert.equal(params.get('wstoken'), SAMPLE_TOKEN);
        res.end('null');
        return;
      }
    }

    if (req.url === '/webservice/upload.php') {
      res.setHeader('Content-Type', 'application/json');
      if (mode === 'oversized') {
        res.end(JSON.stringify([{ errortype: 'fileoversized', error: 'Too large' }]));
        return;
      }
      const bodyStr = rawBody.toString('latin1');
      assert.equal(bodyStr.includes(SAMPLE_TOKEN), true);
      assert.equal(bodyStr.includes('PK\x03\x04'), true);
      res.end(JSON.stringify([{
        component: 'user',
        contextid: 15,
        userid: '3',
        filearea: 'draft',
        filename: 'actividad-prueba.h5p',
        filepath: '/',
        itemid: 424242
      }]));
      return;
    }

    res.statusCode = 404;
    res.end();
  });
  t.after(() => srv.close());

  // 1. Verificación exitosa
  const verified = await verifyMoodleConnection({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN });
  assert.equal(verified.status, 'ok');
  assert.equal(verified.siteName, 'UCM Virtual');
  assert.equal(verified.canUploadPrivateFiles, true);

  // 2. Empaquetar un .h5p real y subirlo en 2 pasos
  const packed = await packH5PPackage('truefalse', [{
    afirmacion: 'La confidencialidad restringe el acceso a personas autorizadas.',
    esVerdadera: true,
    retroalimentacionCorrecta: 'Correcto.',
    retroalimentacionIncorrecta: 'Incorrecto.'
  }], { title: 'Actividad Prueba' });

  const uploaded = await uploadH5PToMoodlePrivateFiles({
    baseUrl: srv.baseUrl,
    token: SAMPLE_TOKEN,
    bytes: packed.bytes,
    fileName: 'actividad-prueba.h5p'
  });
  assert.equal(uploaded.status, 'ok');
  assert.equal(uploaded.fileName, 'actividad-prueba.h5p');
  assert.equal(uploaded.privateFilesUrl, `${srv.baseUrl}/user/files.php`);

  // 3. Clasificación de errores y bloqueo de redirecciones
  mode = 'invalidtoken';
  await assert.rejects(() => verifyMoodleConnection({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN }), { code: 'MOODLE_TOKEN_INVALID' });

  mode = 'upload_disabled';
  await assert.rejects(() => verifyMoodleConnection({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN }), { code: 'MOODLE_UPLOAD_DISABLED' });

  mode = 'no_ownfiles';
  await assert.rejects(() => verifyMoodleConnection({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN }), { code: 'MOODLE_NO_PERMISSION' });

  mode = 'redirect';
  await assert.rejects(() => verifyMoodleConnection({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN }), { code: 'MOODLE_REDIRECT_BLOCKED' });

  mode = 'oversized';
  await assert.rejects(() => uploadH5PToMoodlePrivateFiles({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN, bytes: packed.bytes, fileName: 'x.h5p' }), { code: 'MOODLE_FILE_TOO_LARGE' });

  mode = 'quota';
  await assert.rejects(() => uploadH5PToMoodlePrivateFiles({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN, bytes: packed.bytes, fileName: 'x.h5p' }), { code: 'MOODLE_QUOTA_EXCEEDED' });

  // 4. Cancelación por AbortSignal
  mode = 'ok';
  const ac = new AbortController();
  ac.abort();
  await assert.rejects(() => uploadH5PToMoodlePrivateFiles({
    baseUrl: srv.baseUrl,
    token: SAMPLE_TOKEN,
    bytes: packed.bytes,
    fileName: 'x.h5p',
    signal: ac.signal
  }), { code: 'MOODLE_CANCELLED' });
});

test('IPC h5p:export-moodle: valida remitente/argumentos, envía sin destruir el paquete preparado y conserva guardado local', async t => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'h5p-moodle-ipc-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));

  const storage = new AcademicStorage(path.join(tmpDir, 'academic_store.json'));
  storage._encryptString = plain => ({ isEncrypted: true, payload: Buffer.from(`ENC:${plain}`, 'utf8').toString('base64') });
  storage._decryptString = env => Buffer.from(env.payload, 'base64').toString('utf8').slice(4);
  const course = storage.saveCourse({ name: 'Seguridad Informática', code: 'INF-421', term: '2026-2' });

  const editor = createH5PEditor({ storage });
  let uploadCalls = 0;
  const notifications = [];
  const generation = createH5PGeneration({
    inspection: { getDocument: () => null },
    storage,
    dialog: {
      showSaveDialog: async () => ({ canceled: false, filePath: path.join(tmpDir, 'local-copy.h5p') })
    },
    BrowserWindow: { fromWebContents: () => ({}) },
    app: { getPath: () => tmpDir },
    notify: (_event, body) => notifications.push(body),
    uploadToMoodle: async ({ baseUrl, token, bytes, fileName }) => {
      uploadCalls++;
      assert.equal(baseUrl, 'https://lms.ucm.cl');
      assert.equal(token, SAMPLE_TOKEN);
      assert.equal(bytes.byteLength > 1000, true);
      return {
        status: 'ok',
        baseUrl,
        fileName: `${fileName.replace(/\.h5p$/i, '')}.h5p`,
        privateFilesUrl: `${baseUrl}/user/files.php`
      };
    },
    editor
  });

  const handlers = new Map();
  const ipcMain = { handle: (channel, fn) => handlers.set(channel, fn) };
  const sender = createFakeSender();
  const isTrusted = event => event?.sender === sender;
  registerH5PIpcHandlers(ipcMain, isTrusted, { inspect: async () => ({}), release: async () => ({}) }, generation, editor);

  // Crear borrador editable y prepararlo
  const draft = storage.saveDraft({ courseId: course.id, activityType: 'truefalse', questionCount: 1, prompt: '' });
  const opened = await handlers.get('h5p:open-editor')({ sender }, { draftId: draft.id });
  assert.equal(opened.status, 'ok');
  const activity = createEditableActivity({
    activityType: 'truefalse',
    title: 'Prueba Moodle Directo',
    items: [{
      afirmacion: 'Las copias aisladas reducen el riesgo de daño simultáneo.',
      esVerdadera: true,
      retroalimentacionCorrecta: 'Correcto.',
      retroalimentacionIncorrecta: 'Incorrecto.'
    }]
  });
  const setEditable = editor.saveGeneratedContent(sender, opened.sessionId, {
    activity,
    source: {
      activityType: 'truefalse',
      questionCount: 1,
      title: 'Prueba Moodle Directo',
      instructions: ''
    },
    sourceFiles: []
  });
  assert.equal(setEditable.status, 'ok');

  const prepared = await handlers.get('h5p:prepare-reviewed')({ sender }, {
    sessionId: opened.sessionId,
    expectedRevision: activity.revision
  });
  assert.equal(prepared.status, 'ok');

  const exportHandler = handlers.get('h5p:export-moodle');

  // Remitente no confiable y argumentos inválidos
  assert.equal((await exportHandler({ sender: createFakeSender() }, { packageId: prepared.packageId, suggestedName: 'ok' })).code, 'INVALID_SENDER');
  assert.equal((await exportHandler({ sender }, { packageId: prepared.packageId, suggestedName: '../malo' })).code, 'INVALID_ARGUMENT');
  assert.equal((await exportHandler({ sender }, { packageId: prepared.packageId, suggestedName: 'ok', extra: 1 })).code, 'INVALID_ARGUMENT');

  // Sin Moodle configurado -> MOODLE_NOT_CONFIGURED
  const notConfigured = await exportHandler({ sender }, { packageId: prepared.packageId, suggestedName: 'Prueba Moodle Directo' });
  assert.equal(notConfigured.code, 'MOODLE_NOT_CONFIGURED');

  // Guardar configuración Moodle y exportar
  storage.saveMoodleConfig({ baseUrl: 'https://lms.ucm.cl', token: SAMPLE_TOKEN, siteName: 'UCM Virtual' });
  const exported = await exportHandler({ sender }, { packageId: prepared.packageId, suggestedName: 'Prueba Moodle Directo' });
  assert.equal(exported.status, 'ok');
  assert.equal(exported.siteName, 'UCM Virtual');
  assert.equal(exported.privateFilesUrl, 'https://lms.ucm.cl/user/files.php');
  assert.equal(JSON.stringify(exported).includes(SAMPLE_TOKEN), false);
  assert.equal(uploadCalls, 1);
  assert.equal(notifications.some(n => n.includes('Archivos privados de Moodle') && !n.includes(SAMPLE_TOKEN)), true);

  // El paquete sigue vigente en memoria -> el docente puede guardar además la copia local en disco
  const savedLocal = await handlers.get('h5p:save-file')({ sender }, {
    packageId: prepared.packageId,
    suggestedName: 'local-copy',
    courseId: course.id
  });
  assert.equal(savedLocal.status, 'ok');
  assert.equal(savedLocal.fileSaved, true);
  assert.equal(savedLocal.projectSaved, true);

  // Si se edita un nuevo borrador después de preparar el paquete, exportar el paquete obsoleto debe devolver REVISION_CONFLICT
  const draft2 = storage.saveDraft({ courseId: course.id, activityType: 'truefalse', questionCount: 1, prompt: '' });
  const opened2 = await handlers.get('h5p:open-editor')({ sender }, { draftId: draft2.id });
  assert.equal(opened2.status, 'ok');
  const set2 = editor.saveGeneratedContent(sender, opened2.sessionId, {
    activity,
    source: { activityType: 'truefalse', questionCount: 1, title: 'Prueba Revision', instructions: '' },
    sourceFiles: []
  });
  assert.equal(set2.status, 'ok');
  const prepared2 = await handlers.get('h5p:prepare-reviewed')({ sender }, {
    sessionId: opened2.sessionId,
    expectedRevision: activity.revision
  });
  assert.equal(prepared2.status, 'ok');
  const edited = await handlers.get('h5p:update-editor')({ sender }, {
    sessionId: opened2.sessionId,
    expectedRevision: prepared2.revision,
    operations: [{ type: 'setTitle', title: 'Título editado sin reempaquetar' }]
  });
  assert.equal(edited.status, 'ok');
  const staleRes = await exportHandler({ sender }, { packageId: prepared2.packageId, suggestedName: 'Prueba Revision' });
  assert.equal(staleRes.code, 'REVISION_CONFLICT');
  assert.equal(uploadCalls, 1);
});

test('moodleClient + IPC: detecta plugin local_h5pgenerator, lista cursos/unidades, publica directo en unidad y conserva respaldo a Archivos privados', async t => {
  let pluginEnabled = false;
  let spoofedOrigin = false;
  let lastPublishParams = null;

  const srv = await startMockMoodleServer(async (req, bodyBuf, res) => {
    assert.equal(req.url.includes(SAMPLE_TOKEN), false, 'El token nunca debe viajar en la URL');
    res.setHeader('Content-Type', 'application/json');

    if (req.url === '/webservice/upload.php') {
      res.end(JSON.stringify([{ itemid: 7771, filename: 'actividad-curso.h5p' }]));
      return;
    }

    if (req.url === '/webservice/rest/server.php') {
      const params = new URLSearchParams(bodyBuf.toString('utf8'));
      const fn = params.get('wsfunction');
      if (fn === 'core_webservice_get_site_info') {
        const fns = [{ name: 'core_user_add_user_private_files' }];
        if (pluginEnabled) {
          fns.push({ name: 'local_h5pgenerator_get_targets' }, { name: 'local_h5pgenerator_publish_h5p' });
        }
        res.end(JSON.stringify({
          sitename: 'Moodle UCM Demo',
          release: '4.5.17',
          username: 'docente_prueba',
          uploadfiles: 1,
          usercanmanageownfiles: true,
          functions: fns
        }));
        return;
      }
      if (fn === 'local_h5pgenerator_get_targets') {
        assert.equal(pluginEnabled, true, 'No debe invocar get_targets si el plugin no está anunciado');
        res.end(JSON.stringify({
          courses: [{
            id: 3,
            shortname: 'INF421',
            fullname: 'INF-421 Módulo Integrador',
            sections: [
              { sectionnum: 0, name: 'General', visible: true },
              { sectionnum: 2, name: 'Unidad 2: Seguridad', visible: true }
            ]
          }]
        }));
        return;
      }
      if (fn === 'local_h5pgenerator_publish_h5p') {
        lastPublishParams = Object.fromEntries(params.entries());
        res.end(JSON.stringify({
          cmid: 91,
          instanceid: 44,
          courseid: Number(params.get('courseid')),
          sectionnum: Number(params.get('sectionnum')),
          name: params.get('name'),
          visible: params.get('visible') === '1',
          activityurl: spoofedOrigin ? 'https://evil.example/phish' : `http://127.0.0.1:${srv.baseUrl.split(':').pop()}/mod/h5pactivity/view.php?id=91`,
          courseurl: spoofedOrigin ? 'https://evil.example/course' : `http://127.0.0.1:${srv.baseUrl.split(':').pop()}/course/view.php?id=3#section-2`
        }));
        return;
      }
    }
    res.statusCode = 404;
    res.end('{}');
  });
  t.after(() => srv.close());

  // 1. Sin plugin -> supportsDirectPublish: false (sin error y sin llamar get_targets)
  const noPlugin = await getMoodlePublishTargets({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN });
  assert.equal(noPlugin.status, 'ok');
  assert.equal(noPlugin.supportsDirectPublish, false);
  assert.deepEqual(noPlugin.courses, []);

  // 2. Con plugin -> lista cursos/unidades y publica directo validando mismo origen
  pluginEnabled = true;
  const withPlugin = await getMoodlePublishTargets({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN });
  assert.equal(withPlugin.supportsDirectPublish, true);
  assert.equal(withPlugin.courses.length, 1);
  assert.equal(withPlugin.courses[0].sections[1].sectionNum, 2);

  const packed = await packH5PPackage('truefalse', [{
    afirmacion: 'La publicación directa crea la actividad en la sección elegida.',
    esVerdadera: true,
    retroalimentacionCorrecta: 'Correcto.',
    retroalimentacionIncorrecta: 'Incorrecto.'
  }], { title: 'Actividad Unidad 2' });

  spoofedOrigin = true;
  const published = await publishH5PToMoodleCourse({
    baseUrl: srv.baseUrl,
    token: SAMPLE_TOKEN,
    bytes: packed.bytes,
    fileName: 'Actividad Unidad 2.h5p',
    courseId: 3,
    sectionNum: 2,
    activityName: 'Evaluación Unidad 2',
    visible: false
  });
  assert.equal(published.status, 'ok');
  assert.equal(published.mode, 'course_section');
  assert.equal(published.cmid, 91);
  assert.equal(published.visible, false);
  assert.equal(lastPublishParams.draftitemid, '7771');
  assert.equal(lastPublishParams.visible, '0');
  // URL externa maliciosa reemplazada por URL segura del propio origen configurado
  assert.equal(published.activityUrl, `${srv.baseUrl}/mod/h5pactivity/view.php?id=91`);
  assert.equal(published.courseUrl, `${srv.baseUrl}/course/view.php?id=3#section-2`);

  // 3. IPC h5p:export-moodle con destination: 'course_section'
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'h5p-moodle-direct-ipc-'));
  t.after(() => fs.rm(tmpDir, { recursive: true, force: true }));
  const storage = new AcademicStorage(path.join(tmpDir, 'academic_store.json'));
  storage._encryptString = plain => ({ isEncrypted: true, payload: Buffer.from(`ENC:${plain}`, 'utf8').toString('base64') });
  storage._decryptString = env => Buffer.from(env.payload, 'base64').toString('utf8').slice(4);
  storage.saveMoodleConfig({ baseUrl: srv.baseUrl, token: SAMPLE_TOKEN, siteName: 'Moodle UCM Demo', supportsDirectPublish: true });
  assert.equal(storage.getMoodleConfigStatus().supportsDirectPublish, true);

  const localCourse = storage.saveCourse({ name: 'Módulo Integrador', code: 'INF-421', term: '2026-2' });
  const draft = storage.saveDraft({ courseId: localCourse.id, activityType: 'truefalse', questionCount: 1, prompt: '' });
  const editor = createH5PEditor({ storage });
  const notifications = [];
  const generation = createH5PGeneration({
    inspection: { getDocument: () => null },
    storage,
    dialog: { showSaveDialog: async () => ({ canceled: true }) },
    BrowserWindow: { fromWebContents: () => ({}) },
    app: { getPath: () => tmpDir },
    notify: (_event, body) => notifications.push(body),
    editor
  });
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  const sender = createFakeSender();
  registerH5PIpcHandlers(ipcMain, ev => ev?.sender === sender, { inspect: async () => ({}), release: async () => ({}) }, generation, editor);

  const opened = await handlers.get('h5p:open-editor')({ sender }, { draftId: draft.id });
  const activity = createEditableActivity({
    activityType: 'truefalse',
    title: 'Quiz Seguridad',
    items: [{ afirmacion: 'HTTPS cifra el transporte.', esVerdadera: true, retroalimentacionCorrecta: 'Sí.', retroalimentacionIncorrecta: 'No.' }]
  });
  editor.saveGeneratedContent(sender, opened.sessionId, {
    activity,
    source: { activityType: 'truefalse', questionCount: 1, title: 'Quiz Seguridad', instructions: '' },
    sourceFiles: []
  });
  const prepared = await handlers.get('h5p:prepare-reviewed')({ sender }, { sessionId: opened.sessionId, expectedRevision: activity.revision });
  const exportHandler = handlers.get('h5p:export-moodle');

  // Argumentos inválidos para course_section
  assert.equal((await exportHandler({ sender }, { packageId: prepared.packageId, suggestedName: 'ok', destination: 'course_section' })).code, 'INVALID_ARGUMENT');
  assert.equal((await exportHandler({ sender }, { packageId: prepared.packageId, suggestedName: 'ok', destination: 'course_section', courseId: -1, sectionNum: 0 })).code, 'INVALID_ARGUMENT');
  assert.equal((await exportHandler({ sender }, { packageId: prepared.packageId, suggestedName: 'ok', destination: 'private_files', courseId: 3 })).code, 'INVALID_ARGUMENT');

  spoofedOrigin = false;
  const res = await exportHandler({ sender }, {
    packageId: prepared.packageId,
    suggestedName: 'Quiz Seguridad',
    destination: 'course_section',
    courseId: 3,
    sectionNum: 2,
    activityName: 'Quiz Seguridad Unidad 2',
    visible: true
  });
  assert.equal(res.status, 'ok');
  assert.equal(res.mode, 'course_section');
  assert.equal(res.cmid, 91);
  assert.equal(res.activityUrl, `${srv.baseUrl}/mod/h5pactivity/view.php?id=91`);
  assert.equal(JSON.stringify(res).includes(SAMPLE_TOKEN), false);
  assert.equal(notifications.some(n => n.includes('curso de Moodle') && !n.includes(SAMPLE_TOKEN)), true);
});
