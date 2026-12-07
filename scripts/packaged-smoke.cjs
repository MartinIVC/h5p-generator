'use strict';
// Se ejecuta únicamente en una copia temporal del paquete, nunca se distribuye.
const { app, BrowserWindow, dialog, shell, Notification, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const directory = process.env.H5P_TEST_DIRECTORY;
assert.ok(directory);
app.setPath('userData', path.join(directory, 'profile'));
app.setPath('sessionData', path.join(directory, 'session'));
// En gestores de ventanas en mosaico, otra ventana puede cubrir el proceso de prueba.
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
const storage = require('./backend/storage').academicStorage;
storage.getApiKey = () => 'synthetic-test-key';
storage.getApiKeyStatus = () => ({ hasKey: true, maskedKey: 'test' });
let networkMode = 'ok';
let dialogMode = 'cancel';
let keyStatusGate;
let saveDialogGate;
let rejectCancellation = false;
const handleIpc = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handleIpc(channel, async (...args) => {
  if (channel === 'academic:getApiKeyStatus' && keyStatusGate) await keyStatusGate;
  if (channel === 'h5p:cancel-generation' && rejectCancellation) {
    rejectCancellation = false;
    return { status: 'error', code: 'INTERNAL_ERROR' };
  }
  return handler(...args);
});
let fetchCalls = 0;
let transientFailures = 0;
let invalidResponses = 0;
let notificationsSupported = true;
let simulatedFocused = true;
const nativeNotifications = [];
const revealedFiles = [];
Notification.isSupported = () => notificationsSupported;
Notification.prototype.show = function () {
  nativeNotifications.push({ title: this.title, body: this.body });
};
shell.showItemInFolder = target => { revealedFiles.push(target); };
let saveTargetFileName = 'output.h5p';
const questions = [{ pregunta: '¿Qué conserva la integridad?', opciones: ['A) Exactitud', 'B) Publicidad', 'C) Velocidad', 'D) Color'], respuestaCorrecta: 'A) Exactitud', retroalimentacion: 'La integridad protege la exactitud de la información.' }];
global.fetch = async (url, options) => {
  assert.match(url, /^https:\/\/generativelanguage.googleapis.com\//);
  assert.equal(options.headers['x-goog-api-key'], 'synthetic-test-key');
  fetchCalls++;
  if (networkMode === 'slow') {
    await new Promise((_, reject) => {
      const abort = () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      if (options.signal?.aborted) abort();
      else options.signal?.addEventListener('abort', abort, { once: true });
    });
  }
  if (networkMode === 'fallback' && url.includes('/gemini-3.5-flash-lite:')) return { ok: false, status: 404 };
  if (networkMode === 'unavailable') return { ok: false, status: 404 };
  if (networkMode === 'service503') return { ok: false, status: 503 };
  if (networkMode === 'transient' && transientFailures++ < 2) return { ok: false, status: 503 };
  if (networkMode === 'offline') throw new Error('private network error');
  if (networkMode === 'quota') return { ok: false, status: 429 };
  const parsedBody = JSON.parse(options.body);
  const schema = parsedBody.generationConfig.responseJsonSchema;
  const count = schema?.minItems || 1;
  const rawRequired = schema?.items?.required || [];
  const wantsEvidence = rawRequired.includes('evidenciaIds');
  const required = rawRequired.filter(key => key !== 'evidenciaIds');
  const promptText = JSON.stringify(parsedBody.contents || '');
  const systemText = JSON.stringify(parsedBody.systemInstruction || '');
  const isSingleRegen = systemText.includes('ÚNICAMENTE un elemento individual');
  const hasE2 = promptText.includes('[E2|');
  const effectiveCount = networkMode === 'invalid' && invalidResponses++ === 0 ? count - 1 : count;
  let values;
  if (required.includes('afirmacion') && required.includes('esVerdadera')) {
    values = Array.from({ length: effectiveCount }, () => ({
      afirmacion: isSingleRegen ? 'Afirmación regenerada sobre integridad.' : 'La integridad exige exactitud de los datos.',
      esVerdadera: true,
      retroalimentacionCorrecta: 'Retroalimentación inicial correcta.',
      retroalimentacionIncorrecta: 'Retroalimentación inicial incorrecta.'
    }));
  } else if (required.includes('respuesta') && required.includes('pista') && !required.includes('textoAntes')) {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      pregunta: isSingleRegen ? '¿Qué protege la integridad regenerada?' : `¿Qué garantiza la integridad ${i + 1}?`,
      respuesta: isSingleRegen ? 'Exactitud regenerada' : `Exactitud ${i + 1}`,
      pista: isSingleRegen ? 'Pista regenerada' : `Pista ${i + 1}`
    }));
  } else if (required.includes('textoAntes') && required.includes('respuesta')) {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      textoAntes: isSingleRegen ? 'Enunciado regenerado sobre' : `Enunciado ${i + 1} sobre`,
      respuesta: isSingleRegen ? 'confidencialidad' : 'exactitud',
      textoDespues: 'en sistemas.',
      pista: 'Clave'
    }));
  } else if (required.includes('textoAntes') && required.includes('palabra')) {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      textoAntes: isSingleRegen ? 'El principio regenerado protege la' : `El principio ${i + 1} protege la`,
      palabra: isSingleRegen ? 'exactitud' : 'integridad',
      textoDespues: 'de los datos.',
      pista: 'Concepto'
    }));
  } else if (required.includes('afirmacionCorrecta')) {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      afirmacionCorrecta: isSingleRegen ? 'Idea correcta regenerada' : `Idea correcta ${i + 1}`,
      distractores: isSingleRegen ? ['Distractor regenerado A', 'Distractor regenerado B'] : [`Distractor A ${i + 1}`, `Distractor B ${i + 1}`],
      pista: ''
    }));
  } else if (required.includes('parrafo')) {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      parrafo: isSingleRegen ? 'Paso regenerado del procedimiento.' : `Paso ${i + 1} del procedimiento.`
    }));
  } else if (required.includes('pista') && required.includes('palabra')) {
    values = isSingleRegen
      ? [{ pista: 'Palabra clave compartida', palabra: 'CLAVE' }]
      : [
          { pista: 'Conjunto de información', palabra: 'DATOS' },
          { pista: 'Conexiones entre nodos', palabra: 'REDES' }
        ].slice(0, effectiveCount);
  } else if (required.length === 1 && required[0] === 'palabra') {
    values = isSingleRegen
      ? [{ palabra: 'seguridad' }]
      : [
          { palabra: 'datos' },
          { palabra: 'redes' },
          { palabra: 'clave' }
        ].slice(0, effectiveCount);
  } else if (required.includes('titulo') && required.includes('explicacion')) {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      titulo: isSingleRegen ? 'Concepto regenerado' : `Concepto ${i + 1}`,
      explicacion: isSingleRegen ? 'Explicación regenerada del concepto.' : `Explicación detallada del concepto ${i + 1}.`
    }));
  } else if (required.includes('pregunta') && required.includes('opciones') && !required.includes('retroalimentacion')) {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      pregunta: isSingleRegen ? 'Pregunta regenerada' : `Pregunta ${i + 1}`,
      opciones: ['A) Exactitud', 'B) Publicidad', 'C) Velocidad', 'D) Color'],
      respuestaCorrecta: 'A) Exactitud'
    }));
  } else {
    values = Array.from({ length: effectiveCount }, (_, i) => ({
      ...questions[0],
      pregunta: isSingleRegen ? 'Pregunta regenerada por Gemini' : `Pregunta ${i + 1}`,
      retroalimentacion: isSingleRegen ? 'Retroalimentación regenerada.' : `${questions[0].retroalimentacion} Pregunta ${i + 1}.`
    }));
  }
  if (wantsEvidence) {
    values = values.map((entry, idx) => ({
      ...entry,
      evidenciaIds: [hasE2 && idx % 2 === 1 ? 'E2' : 'E1']
    }));
  }
  return { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(values) }] } }] }) };
};
const backupPath = path.join(directory, 'private-backup-name.json');
let cancelBackupSelection = false;
dialog.showOpenDialog = async () => cancelBackupSelection ? { canceled: true } : { filePaths: [backupPath] };
dialog.showSaveDialog = async (_window, options) => {
  if (saveDialogGate) return saveDialogGate;
  if (dialogMode === 'cancel') return { canceled: true };
  if (options.defaultPath.endsWith('.json')) return { filePath: backupPath };
  return { filePath: path.join(directory, dialogMode === 'failure' ? `missing/${saveTargetFileName}` : saveTargetFileName) };
};

function assertNoListeners() {
  // Verifica sockets TCP LISTEN de main, renderer y procesos auxiliares.
  const sockets = new Set();
  for (const { pid } of app.getAppMetrics()) {
    let descriptors;
    try { descriptors = fs.readdirSync(`/proc/${pid}/fd`); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    for (const fd of descriptors) {
      try {
        const match = fs.readlinkSync(`/proc/${pid}/fd/${fd}`).match(/^socket:\[(\d+)\]$/);
        if (match) sockets.add(match[1]);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    for (const row of fs.readFileSync(table, 'utf8').trim().split('\n').slice(1)) {
      const columns = row.trim().split(/\s+/);
      assert.ok(!(columns[3] === '0A' && sockets.has(columns[9])), 'La aplicación abrió un puerto TCP de escucha');
    }
  }
}
function buildSyntheticPdfBytes() {
  const stream = 'BT /F1 18 Tf 24 120 Td (Hola PDF Canvas) Tj ET\n';
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}endstream\nendobj\n`
  ];
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'));
    out += obj;
  }
  const xrefPos = Buffer.byteLength(out, 'utf8');
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Array.from(Buffer.from(out, 'utf8'));
}
let window;
app.once('browser-window-created', (_event, win) => {
  window = win;
  win.isFocused = () => simulatedFocused;
  // El compositor puede cubrir la ventana de pruebas mientras PDF.js pinta en canvas.
  win.webContents.setBackgroundThrottling(false);
  win.webContents.once('did-finish-load', () => run().catch(error => { console.error(error); app.exit(1); }));
});
require('./frontend/index');
async function run() {
  assert.equal(app.isPackaged, true);
  assertNoListeners();
  const preferences = window.webContents.getLastWebPreferences();
  assert.equal(preferences.contextIsolation, true);
  assert.equal(preferences.nodeIntegration, false);
  assert.equal(preferences.sandbox, true);
  const evaluate = expression => window.webContents.executeJavaScript(expression);
  const invoke = (method, request) => evaluate(`window.academicAPI.${method}(${JSON.stringify(request)})`);
  const waitFor = async expression => {
    const deadline = Date.now() + 15000;
    while (!(await evaluate(expression))) {
      if (Date.now() > deadline) throw new Error(`Tiempo agotado: ${expression}`);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  const measureContrast = selectorPairs => evaluate(`(() => {
    const parseRgb = str => {
      const nums = str.match(/\\d+(\\.\\d+)?/g).slice(0, 3).map(Number);
      return str.startsWith('color(srgb') ? nums.map(n => n * 255) : nums;
    };
    const lum = rgb => {
      const f = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
    };
    const ratio = (a, b) => {
      const l1 = lum(a), l2 = lum(b);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };
    const prevLight = document.documentElement.classList.contains('light');
    const prevDark = document.documentElement.classList.contains('dark');
    const style = document.createElement('style');
    style.textContent = '*, *::before, *::after { transition: none !important; animation: none !important; }';
    document.head.appendChild(style);
    document.documentElement.getBoundingClientRect();
    try {
      const pairs = ${JSON.stringify(selectorPairs)};
      const measure = mode => {
        document.documentElement.classList.remove('light', 'dark');
        document.documentElement.classList.add(mode);
        const out = {};
        for (const [key, fgSel, bgSel] of pairs) {
          const fg = document.querySelector(fgSel);
          const bg = document.querySelector(bgSel || fgSel);
          out[key] = ratio(parseRgb(getComputedStyle(fg).color), parseRgb(getComputedStyle(bg).backgroundColor));
        }
        return out;
      };
      return { dark: measure('dark'), light: measure('light') };
    } finally {
      style.remove();
      document.documentElement.classList.toggle('light', prevLight);
      document.documentElement.classList.toggle('dark', prevDark);
    }
  })()`);
  assert.deepEqual(await evaluate('[typeof require, typeof process, typeof window.academicAPI.ipcRenderer]'), ['undefined', 'undefined', 'undefined']);
  assert.equal(await invoke('verifyFileExists', '/etc/passwd'), false);
  assert.equal(await invoke('openExternalUrl', 'file:///etc/passwd'), false);
  assert.equal((await invoke('verifyApiKey', 'synthetic-test-key')).status, 'valid');
  // H5P-34 (BUG-22): clave malformada -> invalid sin red; doble 503 -> error (no unavailable)
  const beforeMalformed = fetchCalls;
  assert.equal((await invoke('verifyApiKey', 'AIza con espacio')).status, 'invalid');
  assert.equal(fetchCalls, beforeMalformed);
  networkMode = 'service503';
  const beforeDouble503 = fetchCalls;
  assert.equal((await invoke('verifyApiKey', 'synthetic-test-key')).status, 'error');
  assert.equal(fetchCalls - beforeDouble503, 2);
  networkMode = 'fallback';
  const beforeVerify = fetchCalls;
  await evaluate('window.configManager.openSettingsModal()');
  await waitFor('Boolean(document.getElementById("btn-verify-api-key"))');
  await evaluate('document.getElementById("btn-verify-api-key").click()');
  await waitFor('document.getElementById("api-key-verification").textContent === "Clave válida."');
  assert.equal(fetchCalls - beforeVerify, 2);
  await evaluate('document.getElementById("btn-close-settings-modal").click()');
  networkMode = 'ok';
  assert.equal((await invoke('inspectDocument', { name: '../private.txt', bytes: [1] })).code, 'INVALID_ARGUMENT');
  const inspect = text => evaluate(`window.academicAPI.inspectDocument({name:'sample.txt',bytes:new TextEncoder().encode(${JSON.stringify(text)})})`);
  assert.equal((await inspect('   ')).code, 'INSPECTION_FAILED');
  const inspected = await inspect('Material sintético: integridad significa exactitud de la información.');
  assert.equal(inspected.status, 'ok');
  // Navegación in-place vía skip-link (#main-content): no debe invalidar confianza IPC ni limpiar documentos.
  await evaluate('document.querySelector(".skip-link").click()');
  await waitFor('window.location.hash === "#main-content"');
  assert.equal(Array.isArray(await invoke('getCourses')), true);
  // H5P-46: los 12 formatos y alias legados exigen sesión editorial antes de generar.
  const callsBeforeMvpGuard = fetchCalls;
  for (const [reqType, reqCount] of [
    ['questionset', 1], ['multichoice', 1], ['truefalse', 1], ['question-set', 1], ['multiple-choice', 1],
    ['singlechoiceset', 1], ['blanks', 1], ['dragtext', 1], ['summary', 1], ['sortparagraphs', 3],
    ['crossword', 2], ['findthewords', 3], ['accordion', 1], ['flashcards', 1]
  ]) {
    assert.equal((await invoke('generateH5P', { documentIds: [inspected.documentId], activityType: reqType, questionCount: reqCount, instructions: '' })).code, 'EDITOR_SESSION_REQUIRED', reqType);
  }
  assert.equal(fetchCalls, callsBeforeMvpGuard);

  // Ruta editorial (H5P-46): reintentos, respaldo de modelo, cuota, 20 ítems, prepareReviewed y guardado.
  const ipcDraft = await invoke('saveDraft', { courseId: 'unassigned', activityType: 'singlechoiceset', questionCount: 1, files: [{ name: 'sample.txt', size: 64, lastModified: 1 }] });
  const ipcOpened = await invoke('openEditor', { draftId: ipcDraft.id });
  assert.equal(ipcOpened.status, 'ok');
  const request = { documentIds: [inspected.documentId], activityType: 'singlechoiceset', questionCount: 1, instructions: '', sessionId: ipcOpened.sessionId };
  const before = fetchCalls;
  assert.equal((await invoke('generateH5P', { ...request, extra: 'invalid' })).code, 'INVALID_ARGUMENT');
  assert.equal(fetchCalls, before);
  networkMode = 'offline';
  assert.equal((await invoke('generateH5P', request)).code, 'NETWORK_ERROR');
  networkMode = 'quota';
  assert.equal((await invoke('generateH5P', request)).code, 'QUOTA');
  networkMode = 'transient';
  const callsBeforeRecovery = fetchCalls;
  assert.equal((await invoke('generateH5P', request)).status, 'ok');
  assert.equal(fetchCalls - callsBeforeRecovery, 3);
  networkMode = 'unavailable';
  assert.equal((await invoke('generateH5P', request)).code, 'MODEL_UNAVAILABLE');
  networkMode = 'fallback';
  const beforeFallback = fetchCalls;
  const generated = await invoke('generateH5P', request);
  assert.equal(generated.status, 'ok');
  assert.equal(generated.kind, 'editable');
  assert.equal(fetchCalls - beforeFallback, 2);
  networkMode = 'ok';
  const prepared1 = await invoke('prepareReviewedH5P', { sessionId: ipcOpened.sessionId, expectedRevision: generated.activity.revision });
  assert.equal(prepared1.status, 'ok');
  const save = { packageId: prepared1.packageId, suggestedName: 'actividad' };
  assert.equal((await invoke('saveH5PFile', { packageId: prepared1.packageId, suggestedName: '.h5p' })).code, 'INVALID_ARGUMENT');
  assert.equal((await invoke('saveH5PFile', { packageId: prepared1.packageId, suggestedName: 'actividad:1' })).code, 'INVALID_ARGUMENT');
  assert.equal((await invoke('saveH5PFile', save)).status, 'cancelled');
  assert.equal(fs.existsSync(path.join(directory, 'output.h5p')), false);
  dialogMode = 'failure';
  assert.equal((await invoke('saveH5PFile', save)).code, 'SAVE_FAILED');
  dialogMode = 'ok';
  const saved = await invoke('saveH5PFile', save);
  assert.equal(saved.status, 'ok');
  assert.equal(saved.projectSaved, true);
  assert.equal(typeof saved.projectId, 'string');
  const JSZip = require('./backend/node_modules/jszip');
  const zip = await JSZip.loadAsync(fs.readFileSync(path.join(directory, 'output.h5p')));
  const content = JSON.parse(await zip.file('content/content.json').async('string'));
  assert.equal(content.choices[0].answers[0], '<p>Exactitud</p>');
  const unassignedAfterFirstSave = await invoke('getProjects', 'unassigned');
  assert.equal(unassignedAfterFirstSave.length, 1);
  assert.equal(unassignedAfterFirstSave[0].id, saved.projectId);
  assert.equal(unassignedAfterFirstSave[0].fileExists, true);
  assert.deepEqual(unassignedAfterFirstSave[0].sourceFiles, [{ name: 'sample.txt' }]);
  const ipcDraft20 = await invoke('saveDraft', { courseId: 'unassigned', activityType: 'singlechoiceset', questionCount: 20, files: [{ name: 'sample.txt', size: 64, lastModified: 1 }] });
  const ipcOpened20 = await invoke('openEditor', { draftId: ipcDraft20.id });
  networkMode = 'invalid';
  const beforeCorrection = fetchCalls;
  const twenty = await invoke('generateH5P', { ...request, sessionId: ipcOpened20.sessionId, questionCount: 20 });
  assert.equal(twenty.status, 'ok'); assert.equal(twenty.questionCount, 20);
  assert.equal(fetchCalls - beforeCorrection, 2);
  const prep20 = await invoke('prepareReviewedH5P', { sessionId: ipcOpened20.sessionId, expectedRevision: twenty.activity.revision });
  assert.equal(prep20.status, 'ok');
  assert.equal((await invoke('saveH5PFile', { packageId: prep20.packageId, suggestedName: 'veinte' })).status, 'ok');
  // H5P-22: sobrescribir la misma ruta actualiza el registro sin duplicar proyectos
  assert.equal((await invoke('getProjects', 'unassigned')).length, 1);
  const recoveredZip = await JSZip.loadAsync(fs.readFileSync(path.join(directory, 'output.h5p')));
  const recoveredContent = JSON.parse(await recoveredZip.file('content/content.json').async('string'));
  assert.equal(recoveredContent.choices.length, 20);
  for (const choice of recoveredContent.choices) {
    assert.equal(choice.answers.length, 4);
  }
  // H5P-46: los 9 formatos expandidos generan contenido editable con sesión abierta y empaquetan vía prepareReviewedH5P.
  networkMode = 'ok';
  for (const [edType, edCount] of [
    ['singlechoiceset', 2], ['blanks', 2], ['dragtext', 2], ['summary', 2],
    ['sortparagraphs', 3], ['crossword', 2], ['findthewords', 3], ['accordion', 2], ['flashcards', 2]
  ]) {
    const d = await invoke('saveDraft', { courseId: 'unassigned', activityType: edType, questionCount: edCount, files: [] });
    const o = await invoke('openEditor', { draftId: d.id });
    assert.equal(o.status, 'ok', edType);
    const edRes = await invoke('generateH5P', {
      documentIds: [inspected.documentId],
      activityType: edType,
      questionCount: edCount,
      instructions: '',
      sessionId: o.sessionId
    });
    assert.equal(edRes.status, 'ok', edType);
    assert.equal(edRes.kind, 'editable', edType);
    assert.equal(edRes.questionCount, edCount, edType);
    const prepRes = await invoke('prepareReviewedH5P', { sessionId: o.sessionId, expectedRevision: edRes.activity.revision });
    assert.equal(prepRes.status, 'ok', edType);
    await invoke('closeEditor', { sessionId: o.sessionId });
    await invoke('deleteDraft', d.id);
  }
  const relDraft = await invoke('saveDraft', { courseId: 'unassigned', activityType: 'singlechoiceset', questionCount: 1, files: [] });
  const relOpened = await invoke('openEditor', { draftId: relDraft.id });
  assert.equal((await invoke('releaseDocument', inspected.documentId)).status, 'ok');
  assert.equal((await invoke('generateH5P', { ...request, sessionId: relOpened.sessionId })).code, 'DOCUMENT_NOT_FOUND');
  await invoke('closeEditor', { sessionId: relOpened.sessionId });
  await invoke('deleteDraft', relDraft.id);
  // Segundo renderer local: los UUID de otro propietario no son utilizables.
  const other = new BrowserWindow({ show: false, webPreferences: { preload: path.join(__dirname, 'frontend/preload.js'), contextIsolation: true, nodeIntegration: false } });
  await other.loadFile(path.join(__dirname, 'frontend/index.html'));
  assert.equal((await other.webContents.executeJavaScript(`window.academicAPI.saveH5PFile(${JSON.stringify(save)})`)).code, 'NOT_FOUND');
  await other.loadURL('data:text/html,untrusted');
  assert.equal((await other.webContents.executeJavaScript('window.academicAPI.verifyApiKey("synthetic-test-key")')).status, 'error');
  assert.equal((await other.webContents.executeJavaScript(`window.academicAPI.saveH5PFile(${JSON.stringify(save)})`)).code, 'INVALID_SENDER');
  await assert.rejects(() => other.webContents.executeJavaScript('window.academicAPI.getCourses()'));
  other.destroy();
  // Recorre también la interfaz real: z-index, IME, vista previa parcial, visor PDF en <canvas>, aislamiento de borradores, contraste WCAG AA y cancelación.
  window.setSize(840, 600);
  // H5P-35 (BUG-16) + H5P-27: .ui-message-region por encima de modales, botón de cierre accesible y contraste WCAG AA en éxito y error
  await evaluate(`window.uiMessage('Aviso visible sobre modales', 'success'); window.uiMessage('Aviso de error visible', 'error');`);
  assert.equal(await evaluate(`(() => {
    const region = document.querySelector('.ui-message-region');
    const modal = document.getElementById('preview-modal');
    return Number(getComputedStyle(region).zIndex) > Number(getComputedStyle(modal).zIndex);
  })()`), true);
  const toastContrast = await measureContrast([
    ['success', '.ui-message-success'],
    ['error', '.ui-message-error']
  ]);
  assert.ok(toastContrast.light.success >= 4.5, `Contraste insuficiente en .ui-message-success (light): ${toastContrast.light.success}`);
  assert.ok(toastContrast.dark.success >= 4.5, `Contraste insuficiente en .ui-message-success (dark): ${toastContrast.dark.success}`);
  assert.ok(toastContrast.light.error >= 4.5, `Contraste insuficiente en .ui-message-error (light): ${toastContrast.light.error}`);
  assert.ok(toastContrast.dark.error >= 4.5, `Contraste insuficiente en .ui-message-error (dark): ${toastContrast.dark.error}`);
  await evaluate(`document.querySelectorAll('.ui-message-close').forEach(btn => btn.click())`);
  await waitFor('document.querySelectorAll(".ui-message").length === 0');
  // H5P-35 (BUG-19): buscador de Home preserva el nodo <input> al escribir (IME-safe)
  await invoke('saveCourse', { name: 'Arquitectura de Computadores', code: 'INF-245', term: '2026-1', section: '1' });
  await evaluate('window.coursesManager.navigateToHome()');
  await waitFor('Boolean(document.getElementById("search-courses-input"))');
  assert.equal(await evaluate(`(() => {
    const input = document.getElementById('search-courses-input');
    input.value = 'Arqui';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return document.getElementById('search-courses-input') === input;
  })()`), true);
  await evaluate(`window.coursesManager.startProjectCreation('unassigned')`);
  assert.equal(await evaluate('document.getElementById("btn-next-step").disabled'), true);
  // H5P-36: el campo de instrucciones ya no reside en Paso 1 (#panel-upload)
  assert.equal(await evaluate('document.querySelector("#panel-upload #upload-prompt-input")'), null);
  // H5P-35 (BUG-18): vista previa parcial a 512 KiB y exclusión de archivos rechazados en el visor
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['A'.repeat(600 * 1024)], 'extenso.txt', { type: 'text/plain' }));
    transfer.items.add(new File(['bin'], 'rechazado.exe', { type: 'application/octet-stream' }));
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('[data-action="preview"]').click();
  })()`);
  await waitFor('Boolean(document.querySelector(".preview-text-notice"))');
  assert.equal(await evaluate('document.getElementById("preview-counter").textContent'), '1 / 1');
  assert.equal(await evaluate('document.querySelector(".preview-text-content code").textContent.length <= 512 * 1024'), true);
  await evaluate('window.previewManager.close(); window.uploadManager.clearFiles();');
  // H5P-32 (BUG-00): visor PDF en <canvas> con PDF.js sin iframe blob:
  const pdfBytes = buildSyntheticPdfBytes();
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(${JSON.stringify(pdfBytes)})], 'guia.pdf', { type: 'application/pdf' }));
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('[data-action="preview"]').click();
  })()`);
  await waitFor('Boolean(document.querySelector(".preview-pdf-canvas")?.width > 0) && document.getElementById("pdf-page-indicator")?.textContent?.includes("1 / 1")');
  assert.equal(await evaluate('document.querySelectorAll(".preview-iframe").length'), 0);
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
  await waitFor('!window.previewManager.isOpen() && document.getElementById("preview-body").innerHTML === ""');
  // H5P-33 (BUG-06): iniciar un nuevo proyecto en el mismo ramo no hereda archivos ni prompt del borrador anterior.
  await evaluate(`window.coursesManager.startProjectCreation('unassigned')`);
  assert.equal(await evaluate('window.uploadManager.getAllFiles().length'), 0);
  assert.equal(await evaluate('window.uploadManager.getPrompt()'), '');
  assert.equal(await evaluate('document.getElementById("btn-next-step").disabled'), true);
  await evaluate(`(() => {
    const file = new File(['Material sintético sobre integridad.'], 'ui.txt', {type:'text/plain', lastModified: 1700000000000});
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
    // Volver a agregar exactamente el mismo archivo informa sin duplicar avisos
    const dupTransfer = new DataTransfer();
    dupTransfer.items.add(new File(['Material sintético sobre integridad.'], 'ui.txt', {type:'text/plain', lastModified: 1700000000000}));
    input.files = dupTransfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
    input.files = dupTransfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  assert.equal(await evaluate('Array.from(document.querySelectorAll(".ui-message-text")).filter(el => el.textContent.includes("ya está en la lista")).length'), 1);
  await waitFor('!document.getElementById("btn-next-step").disabled');
  await evaluate(`document.getElementById('btn-next-step').click()`);
  await waitFor('Boolean(document.getElementById("question-count"))');
  assert.equal(await evaluate('document.activeElement.id'), 'selector-title');
  assert.equal(await evaluate('Array.from(document.querySelectorAll(".ui-message-success .ui-message-text")).some(el => el.textContent.includes("Documento inspeccionado"))'), true);
  // Verificar de forma síncrona (sin carrera con el gestor de ventanas) que el ancho del Paso 1 y del Paso 2 coinciden
  const measureStepWidths = () => evaluate(`(() => {
    const panelUpload = document.getElementById('panel-upload');
    const panelSelector = document.getElementById('panel-selector');
    const step2Rect = document.getElementById('activity-selector-card').getBoundingClientRect();
    const step2PanelRect = panelSelector.getBoundingClientRect();
    panelSelector.classList.add('hidden');
    panelUpload.classList.remove('hidden');
    const step1Rect = panelUpload.querySelector('.upload-card-wrapper').getBoundingClientRect();
    const step1PanelRect = panelUpload.getBoundingClientRect();
    panelUpload.classList.add('hidden');
    panelSelector.classList.remove('hidden');
    return {
      innerWidth: window.innerWidth,
      step1: step1Rect.width,
      step2: step2Rect.width,
      panel1: step1PanelRect.width,
      panel2: step2PanelRect.width
    };
  })()`);
  const widthsInitial = await measureStepWidths();
  assert.ok(Math.abs(widthsInitial.step1 - widthsInitial.step2) <= 1, `Ancho Paso 1 (${widthsInitial.step1}) != Paso 2 (${widthsInitial.step2}) en ancho ${widthsInitial.innerWidth}`);
  assert.ok(Math.abs(widthsInitial.step2 - widthsInitial.panel2) <= 1, `Paso 2 (${widthsInitial.step2}) no llena .step-panel (${widthsInitial.panel2})`);
  window.setSize(840, 600);
  await new Promise(resolve => setTimeout(resolve, 60));
  const widths840 = await measureStepWidths();
  assert.ok(Math.abs(widths840.step1 - widths840.step2) <= 1, `Ancho Paso 1 (${widths840.step1}) != Paso 2 (${widths840.step2}) en 840x600 (innerWidth=${widths840.innerWidth})`);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  // H5P-36 + H5P-35 (BUG-20): instrucciones con maxlength=10000 y contador en Paso 2 (#panel-selector)
  assert.equal(await evaluate('document.querySelector("#panel-selector #upload-prompt-input").maxLength'), 10000);
  await evaluate(`(() => {
    const prompt = document.getElementById('upload-prompt-input');
    prompt.value = 'Enfoca las preguntas en arquitectura.';
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.match(await evaluate('document.getElementById("upload-prompt-counter").textContent'), /37 \/ 10\.000/);
  assert.equal(await evaluate('window.uploadManager.getPrompt()'), 'Enfoca las preguntas en arquitectura.');
  // Verificar alineación horizontal de Cantidad y Nombre (en ancho > 700 px) y uniformidad de cabecera en las 12 tarjetas
  const step2Alignment = await evaluate(`(() => {
    const countRect = document.getElementById('question-count').getBoundingClientRect();
    const nameRect = document.getElementById('h5p-name').getBoundingClientRect();
    const topHeights = Array.from(document.querySelectorAll('.activity-card-top')).map(el => el.getBoundingClientRect().height);
    return {
      innerWidth: window.innerWidth,
      inputTopDiff: Math.abs(countRect.top - nameRect.top),
      cardTopSpread: Math.max(...topHeights) - Math.min(...topHeights)
    };
  })()`);
  if (step2Alignment.innerWidth > 700) {
    assert.ok(step2Alignment.inputTopDiff <= 1, `Desalineación entre #question-count y #h5p-name: ${step2Alignment.inputTopDiff}px`);
  }
  assert.ok(step2Alignment.cardTopSpread <= 2, `Alturas irregulares en .activity-card-top: ${step2Alignment.cardTopSpread}px`);
  // CA-4 + H5P-16: botón Generar Evaluación deshabilitado antes de elegir formato y 12 formatos activos con filtros por categoría
  assert.equal(await evaluate('document.getElementById("btn-generate-h5p").disabled'), true);
  assert.equal(await evaluate('document.querySelectorAll(".activity-type-card").length'), 12);
  assert.equal(await evaluate('document.querySelectorAll(".activity-type-card.is-upcoming").length'), 0);
  await evaluate('document.querySelector(\'.activity-category-tab[data-category-filter="study"]\').click()');
  assert.equal(await evaluate('document.querySelectorAll(".activity-type-card:not(.hidden)").length'), 2);
  await evaluate('document.querySelector(\'.activity-category-tab[data-category-filter="practice"]\').click()');
  assert.equal(await evaluate('document.querySelectorAll(".activity-type-card:not(.hidden)").length'), 6);
  await evaluate('document.querySelector(\'.activity-category-tab[data-category-filter="evaluation"]\').click()');
  assert.equal(await evaluate('document.querySelectorAll(".activity-type-card:not(.hidden)").length'), 4);
  await evaluate('document.querySelector(\'.activity-category-tab[data-category-filter="all"]\').click()');
  assert.equal(await evaluate('document.querySelectorAll(".activity-type-card:not(.hidden)").length'), 12);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  // D1 + CA-1/CA-2: Opción Múltiple fija cantidad en 1, bloquea botones rápidos y habilita generación
  await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="multichoice"]\').click()');
  assert.equal(await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="multichoice"]\').classList.contains("selected")'), true);
  assert.equal(await evaluate('document.getElementById("question-count").value'), '1');
  assert.equal(await evaluate('document.getElementById("question-count").disabled'), true);
  assert.equal(await evaluate('document.querySelector(\'.btn-quick-count[data-count="3"]\').disabled'), true);
  assert.equal(await evaluate('document.getElementById("btn-generate-h5p").disabled'), false);
  assert.equal(await evaluate('window.uploadManager.getActivityType()'), 'multichoice');
  // CA-4: deseleccionar tarjeta vuelve a deshabilitar Generar Evaluación
  await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="multichoice"]\').click()');
  assert.equal(await evaluate('document.getElementById("btn-generate-h5p").disabled'), true);
  assert.equal(await evaluate('window.uploadManager.getActivityType()'), null);
  // H5P-16: probar generación y guardado de un formato del catálogo ampliado (Tarjetas didácticas) con título en h5p.json
  await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="flashcards"]\').click()');
  assert.equal(await evaluate('window.uploadManager.getActivityType()'), 'flashcards');
  // H5P-35 (BUG-17): verificar contraste WCAG AA (>= 4.5:1) en modo claro y oscuro en Paso 2
  const contrastCheck = await measureContrast([
    ['libRatio', '.activity-type-card.selected .activity-card-library'],
    ['descRatio', '.activity-type-card.selected .activity-card-desc', '.activity-type-card.selected']
  ]);
  assert.ok(contrastCheck.light.libRatio >= 4.5, `Contraste insuficiente en .activity-card-library (light): ${contrastCheck.light.libRatio}`);
  assert.ok(contrastCheck.light.descRatio >= 4.5, `Contraste insuficiente en .activity-card-desc seleccionada (light): ${contrastCheck.light.descRatio}`);
  assert.ok(contrastCheck.dark.libRatio >= 4.5, `Contraste insuficiente en .activity-card-library (dark): ${contrastCheck.dark.libRatio}`);
  assert.ok(contrastCheck.dark.descRatio >= 4.5, `Contraste insuficiente en .activity-card-desc seleccionada (dark): ${contrastCheck.dark.descRatio}`);
  // H5P-35 (BUG-20): aviso visible cuando el formato seleccionado queda oculto bajo otra pestaña
  await evaluate('document.querySelector(\'.activity-category-tab[data-category-filter="evaluation"]\').click()');
  assert.equal(await evaluate('document.getElementById("selected-format-hidden-notice").classList.contains("hidden")'), false);
  await evaluate('document.getElementById("btn-show-selected-format").click()');
  assert.equal(await evaluate('document.querySelector(\'.activity-category-tab[data-category-filter="study"]\').classList.contains("selected")'), true);
  await evaluate('document.querySelector(\'.activity-category-tab[data-category-filter="all"]\').click()');
  // H5P-35 (BUG-20): vaciar #question-count deshabilita botón sin disparar alert inmediato
  await evaluate(`(() => {
    const el = document.getElementById('question-count');
    el.value = '';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  assert.equal(await evaluate('document.getElementById("btn-generate-h5p").disabled'), true);
  assert.notEqual(await evaluate('document.getElementById("generation-status").getAttribute("role")'), 'alert');
  await evaluate('document.querySelector(\'.btn-quick-count[data-count="3"]\').click()');
  await evaluate('document.getElementById("h5p-name").value = "Tarjetas INF-421"');
  await evaluate('document.getElementById("btn-generate-h5p").click()');
  // H5P-46: Tarjetas didácticas ahora abre directamente el Paso 3 editable (#panel-export)
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.getElementById("editor-flashcard-question"))');
  await evaluate('document.getElementById("btn-editor-confirm-prepare").click()');
  await waitFor('!document.getElementById("btn-editor-save-file").classList.contains("hidden")');
  dialogMode = 'ok';
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").textContent.includes("registrado en tus proyectos")');
  const directSavedMsg = await evaluate('document.getElementById("editor-status-banner").textContent');
  assert.match(directSavedMsg, /output\.h5p/);
  assert.match(directSavedMsg, new RegExp(path.basename(directory).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.equal(directSavedMsg.includes(directory), false);
  // H5P-22: botón "Ver en carpeta" en Paso 3 localiza el archivo recién guardado
  assert.equal(await evaluate('document.getElementById("btn-editor-reveal-file").classList.contains("hidden")'), false);
  assert.equal(await evaluate('document.getElementById("btn-editor-create-another").classList.contains("hidden")'), false);
  const revealsBeforeDirect = revealedFiles.length;
  await evaluate('document.getElementById("btn-editor-reveal-file").click()');
  await waitFor(`true`);
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(revealedFiles.length, revealsBeforeDirect + 1);
  assert.equal(revealedFiles[revealedFiles.length - 1], path.join(directory, 'output.h5p'));
  const savedAfterUi = await invoke('getProjects', 'unassigned');
  assert.equal(savedAfterUi.length, 1);
  assert.deepEqual(savedAfterUi[0].sourceFiles, [{ name: 'ui.txt' }]);
  assert.equal(savedAfterUi[0].fileExists, true);
  const flashcardsZip = await JSZip.loadAsync(fs.readFileSync(path.join(directory, 'output.h5p')));
  const flashcardsMeta = JSON.parse(await flashcardsZip.file('h5p.json').async('string'));
  const flashcardsContent = JSON.parse(await flashcardsZip.file('content/content.json').async('string'));
  assert.equal(flashcardsMeta.mainLibrary, 'H5P.Flashcards');
  assert.equal(flashcardsMeta.title, 'Tarjetas INF-421');
  assert.equal(flashcardsContent.cards.length, 3);
  assert.equal(fs.readdirSync(directory).some(name => name.startsWith('.h5p-work-')), false);

  // H5P-9: "Crear otra actividad" reinicia limpio al Paso 1 conservando el ramo y moviendo el foco a #btn-trigger-upload
  await evaluate('document.getElementById("btn-editor-create-another").click()');
  await waitFor('!document.getElementById("panel-upload").classList.contains("hidden")');
  assert.equal(await evaluate('document.activeElement?.id'), 'btn-trigger-upload');
  assert.equal(await evaluate('window.uploadManager.getAllFiles().length'), 0);
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['Material sintético sobre integridad.'], 'ui.txt', {type:'text/plain', lastModified: 1700000000000}));
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await waitFor('!document.getElementById("btn-next-step").disabled');
  await evaluate(`document.getElementById('btn-next-step').click()`);
  await waitFor('!document.getElementById("panel-selector").classList.contains("hidden") && Boolean(document.getElementById("question-count"))');

  // CA-1/CA-2/CA-3: Cuestionario habilita botones rápidos 3/5/10 y selector 1..20
  await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="flashcards"]\').click()');
  const flashcardsPlaceholder = await evaluate('document.getElementById("upload-prompt-input").placeholder');
  await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="questionset"]\').click()');
  const questionsetPlaceholder = await evaluate('document.getElementById("upload-prompt-input").placeholder');
  assert.notEqual(flashcardsPlaceholder, questionsetPlaceholder);
  assert.equal(await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="questionset"]\').classList.contains("selected")'), true);
  assert.equal(await evaluate('document.getElementById("question-count").disabled'), false);
  await evaluate('document.querySelector(\'.btn-quick-count[data-count="3"]\').click()');
  assert.equal(await evaluate('document.getElementById("question-count").value'), '3');
  assert.equal(await evaluate('window.uploadManager.getQuestionCount()'), 3);
  await evaluate('document.getElementById("question-count").focus()');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
  await waitFor('document.activeElement.id === "h5p-name"');
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
  await waitFor('document.activeElement.id === "upload-prompt-input"');
  // Usar singlechoiceset para las comprobaciones de cancelación y notificaciones H5P-27/H5P-33/H5P-36.
  await evaluate('document.querySelector(\'.activity-type-card[data-activity-type="singlechoiceset"]\').click()');
  // Cancelar antes de enviar la solicitud no llama a Gemini.
  const callsBeforeEarlyCancel = fetchCalls;
  let resolveKeyStatus;
  keyStatusGate = new Promise(resolve => { resolveKeyStatus = resolve; });
  await evaluate('document.getElementById("btn-generate-h5p").click()');
  await waitFor('document.getElementById("generation-progress-step").textContent.includes("Comprobando")');
  await evaluate('document.getElementById("btn-cancel-generation").click()');
  await waitFor('document.getElementById("generation-status").textContent.includes("cancelada")');
  resolveKeyStatus();
  keyStatusGate = null;
  await invoke('getApiKeyStatus');
  assert.equal(fetchCalls, callsBeforeEarlyCancel);
  assert.equal(await evaluate('document.getElementById("btn-generate-h5p").disabled'), false);

  // H5P-27: notificaciones nativas solo en segundo plano, respetando soporte del SO y preferencia del usuario, sin duplicar banners ni filtrar datos sensibles
  nativeNotifications.length = 0;
  simulatedFocused = false;
  notificationsSupported = true;
  networkMode = 'offline';
  await evaluate('document.getElementById("question-count").value = 1; document.getElementById("btn-generate-h5p").click()');
  await waitFor('document.getElementById("generation-status").getAttribute("role") === "alert"');
  assert.equal(await evaluate('document.getElementById("generation-status").getAttribute("aria-live")'), 'assertive');
  assert.equal(await evaluate('document.getElementById("generation-status").dataset.state'), 'error');
  assert.deepEqual(nativeNotifications.map(item => item.body), ['No se pudo completar la generación H5P.']);
  const errorStatusContrast = await measureContrast([['status', '#generation-status']]);
  assert.ok(errorStatusContrast.light.status >= 4.5, `Contraste insuficiente en #generation-status error (light): ${errorStatusContrast.light.status}`);
  assert.ok(errorStatusContrast.dark.status >= 4.5, `Contraste insuficiente en #generation-status error (dark): ${errorStatusContrast.dark.status}`);
  // H5P-33 (BUG-08) + H5P-36 + H5P-27: durante la generación no se duplica progreso en #generation-status; cancelar no dispara aviso nativo y usa role="status".
  networkMode = 'slow';
  await evaluate('document.getElementById("btn-generate-h5p").click()');
  await waitFor('!document.getElementById("generation-progress").classList.contains("hidden") && Boolean(document.getElementById("btn-cancel-generation"))');
  assert.equal(await evaluate('document.getElementById("generation-progress").getAttribute("role")'), 'status');
  assert.equal(await evaluate('document.getElementById("generation-status").textContent'), '');
  assert.equal(await evaluate('document.getElementById("upload-prompt-input").disabled'), true);
  await new Promise(resolve => setTimeout(resolve, 1300));
  assert.equal(await evaluate('document.getElementById("generation-progress-step").textContent'), 'Generando contenido editable con Gemini…');
  rejectCancellation = true;
  await evaluate('document.getElementById("btn-cancel-generation").click()');
  await waitFor('document.getElementById("generation-progress-step").textContent.includes("No se pudo solicitar")');
  assert.equal(await evaluate('document.getElementById("btn-cancel-generation").disabled'), false);
  await evaluate('document.getElementById("btn-cancel-generation").click()');
  await waitFor('document.getElementById("generation-status").textContent.includes("cancelada")');
  assert.equal(await evaluate('document.getElementById("generation-status").getAttribute("role")'), 'status');
  assert.equal(await evaluate('document.getElementById("generation-status").getAttribute("aria-live")'), 'polite');
  assert.equal(await evaluate('document.getElementById("upload-prompt-input").disabled'), false);
  assert.equal(nativeNotifications.length, 1);
  networkMode = 'ok';
  await evaluate('document.getElementById("btn-generate-h5p").click()');
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.getElementById("btn-editor-confirm-prepare"))');
  assert.equal(nativeNotifications.length, 2);
  assert.equal(nativeNotifications[1].body, 'Actividad H5P lista para revisar.');
  // H5P-27 CA-5: desactivar notificaciones del sistema desde Opciones silencia avisos nativos pero conserva avisos visibles en la UI
  await evaluate('window.configManager.openSettingsModal()');
  await waitFor('Boolean(document.querySelector(\'input[name="system-notifications"][value="disabled"]\'))');
  await evaluate('document.querySelector(\'input[name="system-notifications"][value="disabled"]\').click()');
  await waitFor('document.getElementById("notifications-preference-status").textContent.includes("desactivadas")');
  assert.deepEqual(await invoke('getNotificationSettings'), { enabled: false, supported: true });
  await evaluate('document.getElementById("btn-close-settings-modal").click()');
  await evaluate('document.getElementById("btn-editor-confirm-prepare").click()');
  await waitFor('!document.getElementById("btn-editor-save-file").classList.contains("hidden")');
  assert.equal(nativeNotifications.length, 2);
  // Reactivar preferencia en Opciones y probar guardado cancelado (sin aviso nativo) vs guardado exitoso (con aviso nativo sin secretos)
  await evaluate('window.configManager.openSettingsModal()');
  await waitFor('Boolean(document.querySelector(\'input[name="system-notifications"][value="enabled"]\'))');
  await evaluate('document.querySelector(\'input[name="system-notifications"][value="enabled"]\').click()');
  await waitFor('document.getElementById("notifications-preference-status").textContent.includes("activadas")');
  await evaluate('document.getElementById("btn-close-settings-modal").click()');
  dialogMode = 'cancel';
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").textContent.includes("cancelado")');
  assert.equal(nativeNotifications.length, 2);
  dialogMode = 'ok';
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").textContent.includes("registrado en tus proyectos")');
  assert.equal(nativeNotifications.length, 3);
  assert.equal(nativeNotifications[2].body, 'Archivo H5P guardado.');
  assert.doesNotMatch(JSON.stringify(nativeNotifications), /synthetic-test-key|integridad|output\.h5p|ui\.txt|Tarjetas/i);
  // H5P-27 CA-5: simular SO sin soporte de notificaciones nativas -> Opciones informa estado y bloquea radios
  notificationsSupported = false;
  await evaluate('window.configManager.openSettingsModal()');
  await waitFor('document.querySelector(\'input[name="system-notifications"][value="enabled"]\')?.disabled === true');
  assert.match(await evaluate('document.getElementById("notifications-preference-desc").textContent'), /no están disponibles/i);
  await evaluate('document.getElementById("btn-close-settings-modal").click()');
  notificationsSupported = true;
  simulatedFocused = true;
  // H5P-36: reanudar borrador con prompt guardado restaura las instrucciones al entrar al Paso 2, e iniciar nuevo proyecto las aísla
  const draftWithPrompt = await evaluate(`window.coursesManager.saveDraft({
    courseId: 'unassigned',
    courseName: 'Proyecto sin ramo',
    prompt: 'Instrucciones restauradas desde borrador',
    activityType: 'singlechoiceset',
    questionCount: 3,
    files: [{ name: 'ui.txt', size: 36, lastModified: Date.now() }]
  })`);
  await evaluate(`window.coursesManager.startProjectCreation('unassigned', ${JSON.stringify(draftWithPrompt)})`);
  assert.match(await evaluate('document.getElementById("draft-resume-files").textContent'), /Paso 2/);
  assert.equal(await evaluate('window.uploadManager.getPrompt()'), 'Instrucciones restauradas desde borrador');
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(['Material sintético sobre integridad.'], 'ui.txt', {type:'text/plain'}));
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', {bubbles:true}));
  })()`);
  await waitFor('document.getElementById("draft-save-status").textContent.includes("Borrador guardado")');
  assert.ok((await invoke('getDrafts')).some(draft => draft.id === draftWithPrompt.id && draft.files.length === 1));
  await evaluate('document.getElementById("btn-next-step").click()');
  await waitFor('!document.getElementById("panel-selector").classList.contains("hidden") && Boolean(document.getElementById("upload-prompt-input"))');
  assert.equal(await evaluate('document.getElementById("upload-prompt-input").value'), 'Instrucciones restauradas desde borrador');
  assert.match(await evaluate('document.getElementById("upload-prompt-counter").textContent'), /40 \/ 10\.000/);
  const saveExportedOrig = storage.saveExportedProject;
  storage.saveExportedProject = () => { throw new Error('private project error'); };
  await evaluate('document.getElementById("h5p-name").value = "private-activity"; document.getElementById("btn-generate-h5p").click()');
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.getElementById("btn-editor-confirm-prepare"))');
  await evaluate('document.getElementById("btn-editor-confirm-prepare").click()');
  await waitFor('!document.getElementById("btn-editor-save-file").classList.contains("hidden")');
  dialogMode = 'ok';
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").dataset.state === "warning"');
  const warning = await evaluate('document.getElementById("editor-status-banner").textContent');
  assert.match(warning, /guardado.*Aviso/);
  assert.match(warning, /output\.h5p/);
  assert.match(warning, new RegExp(path.basename(directory).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(warning, /private/i);
  assert.equal(warning.includes(directory), false);
  assert.ok(fs.existsSync(path.join(directory, 'output.h5p')));
  for (const [theme, ratios] of Object.entries(await measureContrast([['warning', '#editor-status-banner']]))) {
    assert.ok(ratios.warning >= 4.5, `Contraste de advertencia (${theme}): ${ratios.warning}`);
  }
  storage.saveExportedProject = saveExportedOrig;

  let resolveSaveDialog;
  saveDialogGate = new Promise(resolve => { resolveSaveDialog = resolve; });
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('!document.getElementById("editor-progress-banner").classList.contains("hidden") && document.getElementById("editor-panel-card").getAttribute("aria-busy") === "true"');
  assert.equal(await evaluate('document.getElementById("btn-editor-cancel-prepare").classList.contains("hidden")'), true);
  assert.equal(await evaluate('document.getElementById("editor-status-banner").textContent'), '');
  const nextDraft = await evaluate(`window.coursesManager.saveDraft({
    courseId: 'unassigned', prompt: 'Nuevo borrador', files: []
  })`);
  await evaluate(`window.coursesManager.startProjectCreation('unassigned', ${JSON.stringify(nextDraft)});
    document.getElementById('btn-trigger-upload').focus();
    window.h5pTestFocus = document.activeElement;
    true;`);
  resolveSaveDialog({ filePath: path.join(directory, 'output.h5p') });
  saveDialogGate = null;
  await waitFor('Array.from(document.querySelectorAll(".ui-message-text")).some(el => el.textContent.includes("registrado en tus proyectos"))');
  assert.ok((await invoke('getDrafts')).some(draft => draft.id === nextDraft.id));
  assert.equal(await evaluate('document.activeElement === window.h5pTestFocus'), true);
  assert.equal(await evaluate('window.uploadManager.getPrompt()'), 'Nuevo borrador');
  assert.ok(fs.existsSync(path.join(directory, 'output.h5p')));
  await evaluate(`window.coursesManager.startProjectCreation('unassigned')`);
  assert.equal(await evaluate('window.uploadManager.getAllFiles().length'), 0);
  assert.equal(await evaluate('window.uploadManager.getPrompt()'), '');
  await evaluate(`(() => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([], 'private-empty.txt'));
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    document.getElementById('btn-next-step').click();
  })()`);
  await waitFor('document.getElementById("upload-summary-info").getAttribute("role") === "alert"');
  const inspectionError = await evaluate('document.getElementById("upload-summary-info").textContent');
  assert.match(inspectionError, /documento 1/);
  assert.doesNotMatch(inspectionError, /private-empty/);
  // H5P-22: tarjeta de proyecto muestra material fuente, "Ver en carpeta" localiza el archivo y comunica su ausencia posterior
  await evaluate(`window.coursesManager.navigateToCourseDetail('unassigned')`);
  await waitFor('Boolean(document.querySelector(".project-card .btn-reveal-project"))');
  assert.match(await evaluate('document.querySelector(".project-sources-info")?.textContent || ""'), /1 documento base/);
  assert.equal(await evaluate('document.querySelector(".project-sources-info")?.getAttribute("title")'), 'ui.txt');
  assert.equal(await evaluate('document.querySelectorAll(".project-missing-notice").length'), 0);
  const revealsBeforeCard = revealedFiles.length;
  await evaluate('document.querySelector(".project-card .btn-reveal-project").click()');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(revealedFiles.length, revealsBeforeCard + 1);
  // Eliminar el archivo en disco y verificar detección reactiva, aviso accesible, foco y contraste WCAG AA
  fs.unlinkSync(path.join(directory, 'output.h5p'));
  await evaluate('document.querySelector(".project-card .btn-reveal-project").click()');
  await waitFor('Boolean(document.querySelector(".project-card.is-file-missing .project-missing-notice"))');
  assert.equal(revealedFiles.length, revealsBeforeCard + 1);
  assert.equal(await evaluate('document.activeElement?.classList.contains("btn-reveal-project")'), true);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  const missingContrast = await measureContrast([['notice', '.project-missing-notice']]);
  assert.ok(missingContrast.light.notice >= 4.5, `Contraste insuficiente en .project-missing-notice (light): ${missingContrast.light.notice}`);
  assert.ok(missingContrast.dark.notice >= 4.5, `Contraste insuficiente en .project-missing-notice (dark): ${missingContrast.dark.notice}`);
  await evaluate('window.coursesManager.navigateToHome()');
  await evaluate('document.getElementById("btn-library-create-course").click()');
  await evaluate('document.getElementById("input-course-name").value = "Ramo sintético"; document.getElementById("btn-save-course").click()');
  await waitFor('Array.from(document.querySelectorAll(".ui-message-text")).some(el => el.textContent === "Ramo creado.")');
  const testCourse = (await invoke('getCourses')).find(course => course.name === 'Ramo sintético');
  assert.ok(testCourse);
  await evaluate(`window.coursesManager.navigateToCourseDetail(${JSON.stringify(testCourse.id)})`);
  await evaluate('document.getElementById("btn-detail-edit-course").click()');
  await evaluate('document.getElementById("input-course-name").value = "Ramo actualizado sintético"; document.getElementById("btn-save-course").click()');
  await waitFor('Array.from(document.querySelectorAll(".ui-message-text")).some(el => el.textContent === "Ramo actualizado.")');

  await evaluate('window.configManager.openSettingsModal()');
  const press = (keyCode, modifiers = []) => {
    const resolved = keyCode === 'Enter' ? 'Return' : keyCode;
    window.webContents.sendInputEvent({ type: 'keyDown', keyCode: resolved, modifiers });
    if (resolved === 'Return') window.webContents.sendInputEvent({ type: 'char', keyCode: '\r', modifiers });
    window.webContents.sendInputEvent({ type: 'keyUp', keyCode: resolved, modifiers });
  };
  await evaluate("document.querySelectorAll('.ui-message-close').forEach(btn => btn.click())");
  await waitFor('!document.querySelector(".ui-message")');
  await evaluate(`window.uiMessage('Aviso de prueba en opciones', 'error');
    document.getElementById('btn-close-settings-modal-footer').focus();`);
  press('Tab');
  await waitFor('document.activeElement.closest("[aria-modal=true]") && document.activeElement.matches(".ui-message-close")');
  await evaluate(`for (const message of ['Segundo aviso', 'Tercer aviso', 'Cuarto aviso']) window.uiMessage(message);`);
  assert.equal(await evaluate('document.querySelectorAll(".ui-message").length'), 3);
  assert.match(await evaluate('document.activeElement.parentElement.textContent'), /Aviso de prueba/);
  assert.equal(await evaluate(`(() => {
    const dialog = document.querySelector('#modal-settings [aria-modal=true]');
    const footer = dialog.querySelector('footer').getBoundingClientRect();
    const messages = dialog.querySelector('.ui-message-region').getBoundingClientRect();
    return footer.bottom <= messages.top && messages.bottom <= innerHeight;
  })()`), true);
  press('Tab', ['shift']);
  await waitFor('document.activeElement.id === "btn-close-settings-modal-footer"');
  press('Tab');
  await waitFor('document.activeElement.matches(".ui-message-close")');
  press('Enter');
  await waitFor('!Array.from(document.querySelectorAll(".ui-message-text")).some(el => el.textContent === "Aviso de prueba en opciones")');
  assert.equal(await evaluate('Boolean(document.activeElement.closest("#modal-settings"))'), true);

  dialogMode = 'cancel';
  await evaluate('document.getElementById("btn-export-backup").click()');
  await waitFor('document.getElementById("backup-operation-status").textContent.includes("cancelada")');
  dialogMode = 'ok';
  await evaluate('document.getElementById("btn-export-backup").click()');
  await waitFor('document.getElementById("backup-operation-status").textContent.includes("Copia creada")');
  assert.doesNotMatch(await evaluate('document.getElementById("backup-operation-status").textContent'), /private-backup/);
  assert.ok(fs.existsSync(backupPath));
  cancelBackupSelection = true;
  await evaluate('document.getElementById("btn-preview-backup").click()');
  await waitFor('document.getElementById("backup-operation-status").textContent.includes("Selección de copia cancelada")');
  cancelBackupSelection = false;
  await evaluate('document.getElementById("btn-preview-backup").click()');
  await waitFor('document.activeElement.id === "btn-merge-backup"');
  await evaluate('document.getElementById("btn-merge-backup").click()');
  await waitFor('document.getElementById("modal-settings").classList.contains("hidden") && Array.from(document.querySelectorAll(".ui-message-success")).some(el => el.textContent.includes("Copia restaurada"))');

  // =========================================================================
  // H5P-30 FASE 13: Integración Electron real de QuestionSet, MultiChoice y TrueFalse
  // =========================================================================
  const uploadSyntheticTxtToStep2 = async (fileName = 'h5p30.txt') => {
    await evaluate(`window.coursesManager.startProjectCreation('unassigned')`);
    await waitFor('!document.getElementById("panel-upload").classList.contains("hidden")');
    await evaluate(`(() => {
      const file = new File(['Material sintético para editor H5P-30.'], ${JSON.stringify(fileName)}, { type: 'text/plain', lastModified: 1700000001000 });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const input = document.getElementById('upload-file-input');
      input.files = transfer.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    })()`);
    await waitFor('!document.getElementById("btn-next-step").disabled');
    await evaluate('document.getElementById("btn-next-step").click()');
    await waitFor('!document.getElementById("panel-selector").classList.contains("hidden") && Boolean(document.getElementById("question-count"))');
  };

  // 1) QuestionSet: generar 2 preguntas, editar, reordenar, reiniciar ventana, recuperar desde borrador y exportar
  window.setSize(840, 600);
  await uploadSyntheticTxtToStep2('qs-material.txt');
  await evaluate(`(() => {
    document.querySelector('.activity-type-card[data-activity-type="questionset"]').click();
    const count = document.getElementById('question-count');
    count.value = '2';
    count.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('h5p-name').value = 'Cuestionario H5P-30';
    document.getElementById('btn-generate-h5p').click();
  })()`);
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.getElementById("editor-title-input"))');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  // Verificar layout de 3 columnas [Preguntas | Pregunta | Fuentes] en ventana amplia y modo compacto (< 760 px)
  window.setSize(1280, 760);
  await waitFor('document.getElementById("panel-export").getBoundingClientRect().width >= 940');
  const threeColCheck = await evaluate(`(() => {
    const sidebar = document.querySelector('.editor-question-sidebar').getBoundingClientRect();
    const form = document.getElementById('editor-form-card').getBoundingClientRect();
    const sources = document.getElementById('editor-evidence-slot').getBoundingClientRect();
    return sidebar.right <= form.left + 2 && form.right <= sources.left + 2 && Math.abs(form.top - sources.top) < 8;
  })()`);
  assert.equal(threeColCheck, true, 'El panel Fuentes debe renderizarse en columna lateral derecha en ancho amplio');
  window.setSize(840, 600);
  await waitFor('window.innerWidth <= 860');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  // Verificar modo compacto (< 560 px de panel) y modo amplio (>= 560 px de panel, incluyendo media pantalla 955 px y 840×600)
  const layoutCheck = await evaluate(`(() => {
    const panel = document.getElementById('panel-export');
    const card = document.getElementById('editor-panel-card');
    const initialWidth = panel.getBoundingClientRect().width;
    const initialMatches = card.classList.contains('is-compact') === (initialWidth < 560);
    panel.style.maxWidth = '500px';
    window.editorManager.syncCompactMode();
    const compactActive = card.classList.contains('is-compact');
    const compactNavVisible = getComputedStyle(card.querySelector('.editor-compact-nav')).display !== 'none';
    const compactPillsCount = card.querySelectorAll('.editor-compact-pill').length;
    const sidebarHiddenInCompact = getComputedStyle(card.querySelector('.editor-question-sidebar')).display === 'none';
    panel.style.maxWidth = '';
    window.editorManager.syncCompactMode();
    return { initialMatches, compactActive, compactNavVisible, compactPillsCount, sidebarHiddenInCompact };
  })()`);
  assert.equal(layoutCheck.initialMatches, true);
  assert.equal(layoutCheck.compactActive, true);
  assert.equal(layoutCheck.compactNavVisible, true);
  assert.equal(layoutCheck.compactPillsCount, 2);
  assert.equal(layoutCheck.sidebarHiddenInCompact, true);
  const editorContrast = await measureContrast([
    ['savePill', '#editor-save-pill'],
    ['titleInput', '#editor-title-input'],
    ['confirmBtn', '#btn-editor-confirm-prepare'],
    ['evidenceExcerpt', '.editor-evidence-excerpt'],
    ['evidencePill', '#editor-evidence-status-pill']
  ]);
  assert.ok(editorContrast.light.savePill >= 4.5, `Contraste #editor-save-pill (light): ${editorContrast.light.savePill}`);
  assert.ok(editorContrast.dark.savePill >= 4.5, `Contraste #editor-save-pill (dark): ${editorContrast.dark.savePill}`);
  assert.ok(editorContrast.light.titleInput >= 4.5, `Contraste #editor-title-input (light): ${editorContrast.light.titleInput}`);
  assert.ok(editorContrast.dark.titleInput >= 4.5, `Contraste #editor-title-input (dark): ${editorContrast.dark.titleInput}`);
  assert.ok(editorContrast.light.evidenceExcerpt >= 4.5, `Contraste .editor-evidence-excerpt (light): ${editorContrast.light.evidenceExcerpt}`);
  assert.ok(editorContrast.dark.evidenceExcerpt >= 4.5, `Contraste .editor-evidence-excerpt (dark): ${editorContrast.dark.evidenceExcerpt}`);
  assert.ok(editorContrast.light.evidencePill >= 4.5, `Contraste #editor-evidence-status-pill (light): ${editorContrast.light.evidencePill}`);
  assert.ok(editorContrast.dark.evidencePill >= 4.5, `Contraste #editor-evidence-status-pill (dark): ${editorContrast.dark.evidencePill}`);
  assert.match(await evaluate('document.getElementById("editor-evidence-section").textContent'), /qs-material\.txt/);
  assert.match(await evaluate('document.getElementById("editor-evidence-section").textContent'), /Sin numeración de página/);

  // Editar Pregunta 1 (enunciado, feedback y seleccionar opción B como correcta), luego pasar a Pregunta 2 y subirla al índice 0
  await evaluate(`(() => {
    const q = document.getElementById('editor-question');
    q.value = 'Pregunta 1 editada por docente';
    q.dispatchEvent(new Event('input', { bubbles: true }));
    const fb = document.getElementById('editor-feedback');
    fb.value = 'Retroalimentación corregida para P1.';
    fb.dispatchEvent(new Event('input', { bubbles: true }));
    const radios = document.querySelectorAll('input[name="editor-correct-option"]');
    radios[1].checked = true;
    radios[1].dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await evaluate('window.editorManager.flush()');
  await evaluate(`(() => {
    const navBtns = document.querySelectorAll('.editor-question-nav-btn');
    if (navBtns.length >= 2 && getComputedStyle(document.querySelector('.editor-question-sidebar')).display !== 'none') {
      navBtns[1].click();
    } else {
      document.getElementById('btn-editor-next-item').click();
    }
  })()`);
  await waitFor('document.getElementById("editor-active-item-heading").textContent.includes("Pregunta 2 de 2")');
  await evaluate('document.getElementById("btn-editor-move-up").click()');
  await waitFor('document.getElementById("editor-active-item-heading").textContent.includes("Pregunta 1 de 2") && document.getElementById("editor-question").value === "Pregunta 2"');
  await evaluate('window.editorManager.flush()');
  await waitFor('document.getElementById("editor-save-pill").dataset.saveState === "saved"');

  // Reiniciar el renderer (recarga real) y restaurar desde "Abrir editor" en Borradores guardados
  await new Promise(resolve => {
    window.webContents.once('did-finish-load', resolve);
    window.webContents.reload();
  });
  await waitFor('Boolean(document.querySelector(".btn-open-draft-editor"))');
  await evaluate('document.querySelector(".btn-open-draft-editor").click()');
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && document.getElementById("editor-question")?.value === "Pregunta 2"');
  // Comprobar que tras reiniciar se conservaron el orden y la edición de la segunda pregunta
  await evaluate(`(() => {
    const navBtns = document.querySelectorAll('.editor-question-nav-btn');
    if (navBtns.length >= 2 && getComputedStyle(document.querySelector('.editor-question-sidebar')).display !== 'none') {
      navBtns[1].click();
    } else {
      document.getElementById('btn-editor-next-item').click();
    }
  })()`);
  await waitFor('document.getElementById("editor-question")?.value === "Pregunta 1 editada por docente"');
  assert.equal(await evaluate('document.getElementById("editor-feedback").value'), 'Retroalimentación corregida para P1.');
  // H5P-37: tras recargar (archivo original no cargado), P1 sigue en needs_review con extracto persistido y visor de contexto guardado.
  assert.equal(await evaluate('document.getElementById("editor-evidence-status-pill")?.dataset.evidenceStatus'), 'needs_review');
  assert.match(await evaluate('document.getElementById("editor-evidence-section").textContent'), /Archivo original no cargado en esta sesión/);
  await evaluate('document.querySelector("[data-action=open-evidence-source]").click()');
  await waitFor('!document.getElementById("preview-modal").classList.contains("hidden") && Boolean(document.querySelector(".preview-context-fragment.is-cited"))');
  await evaluate('document.getElementById("btn-close-preview").click()');
  await waitFor('document.getElementById("preview-modal").classList.contains("hidden")');
  // Confirmar evidencia vigente en P1 -> pasa a linked y permite exportar sin diálogo de advertencia.
  await evaluate('document.getElementById("btn-editor-confirm-evidence").click()');
  await waitFor('document.getElementById("editor-evidence-status-pill")?.dataset.evidenceStatus === "linked"');
  await evaluate('window.editorManager.flush()');

  // Confirmar, preparar y guardar QuestionSet
  saveTargetFileName = 'questionset-edited.h5p';
  dialogMode = 'ok';
  await evaluate('document.getElementById("btn-editor-confirm-prepare").click()');
  await waitFor('!document.getElementById("btn-editor-save-file").classList.contains("hidden")');
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").dataset.state === "success" && document.getElementById("editor-status-banner").textContent.includes("registrado en tus proyectos")');

  const qsZipPath = path.join(directory, 'questionset-edited.h5p');
  const qsZip = await JSZip.loadAsync(fs.readFileSync(qsZipPath));
  const qsMetaRaw = await qsZip.file('h5p.json').async('string');
  const qsContentRaw = await qsZip.file('content/content.json').async('string');
  assert.equal(qsMetaRaw.includes('Material sintético para editor H5P-30'), false);
  assert.equal(qsContentRaw.includes('Material sintético para editor H5P-30'), false);
  assert.equal(qsContentRaw.includes('evidenceIds'), false);
  assert.equal(qsContentRaw.includes('evidenciaIds'), false);
  const qsMeta = JSON.parse(qsMetaRaw);
  const qsContent = JSON.parse(qsContentRaw);
  assert.equal(qsMeta.mainLibrary, 'H5P.QuestionSet');
  assert.equal(qsMeta.title, 'Cuestionario H5P-30');
  assert.equal(qsContent.questions.length, 2);
  assert.equal(qsContent.questions[0].params.question, '<p>Pregunta 2</p>');
  assert.equal(qsContent.questions[1].params.question, '<p>Pregunta 1 editada por docente</p>');
  assert.deepEqual(qsContent.questions[1].params.answers.map(a => a.correct), [false, true, false, false]);
  assert.equal(qsContent.questions[1].params.overallFeedback[0].feedback, 'Retroalimentación corregida para P1.');

  // Eliminar el .h5p en disco y verificar que el proyecto sigue pudiendo reabrirse en el editor local
  fs.unlinkSync(qsZipPath);
  await evaluate('window.coursesManager.navigateToCourseDetail("unassigned")');
  await waitFor('Boolean(document.querySelector(".project-card .btn-open-project-editor"))');
  await evaluate('document.querySelector(".project-card .btn-open-project-editor").click()');
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && document.getElementById("editor-question")?.value === "Pregunta 2"');
  await evaluate('window.coursesManager.navigateToHome()');
  await waitFor('!document.getElementById("panel-home").classList.contains("hidden")');

  // 2) MultiChoice: generar, renombrar la alternativa correcta conservando selección, restaurar y exportar
  await uploadSyntheticTxtToStep2('mc-material.txt');
  await evaluate(`(() => {
    document.querySelector('.activity-type-card[data-activity-type="multichoice"]').click();
    document.getElementById('h5p-name').value = 'Reactivo MultiChoice H5P-30';
    document.getElementById('btn-generate-h5p').click();
  })()`);
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && document.querySelector("[data-form-type=choice]") !== null');
  assert.equal(await evaluate('document.querySelector(".editor-question-sidebar")'), null);
  await evaluate(`(() => {
    const checkedRadio = document.querySelector('input[name="editor-correct-option"]:checked');
    const optInput = document.getElementById('editor-option-' + checkedRadio.value);
    optInput.value = 'A) Exactitud verificada';
    optInput.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evaluate('window.editorManager.flush()');
  await waitFor('document.getElementById("editor-save-pill").dataset.saveState === "saved"');
  // Navegar a Home y recuperar desde borrador exacto
  const mcDraftId = await evaluate('window.editorManager.getDraftId()');
  await evaluate('window.coursesManager.navigateToHome()');
  await waitFor(`Boolean(document.querySelector('.btn-open-draft-editor[data-draft-id="${mcDraftId}"]'))`);
  await evaluate(`document.querySelector('.btn-open-draft-editor[data-draft-id="${mcDraftId}"]').click()`);
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && document.getElementById("editor-title-input")?.value === "Reactivo MultiChoice H5P-30"');

  saveTargetFileName = 'multichoice-edited.h5p';
  // MultiChoice fue editado sin confirmar evidencia -> aparece diálogo transparente de confirmación antes de empaquetar.
  await evaluate('document.getElementById("btn-editor-confirm-prepare").click()');
  await waitFor('!document.getElementById("modal-confirm-dialog").classList.contains("hidden") && Boolean(document.getElementById("ui-confirm-accept"))');
  await evaluate('document.getElementById("ui-confirm-accept").click()');
  await waitFor('!document.getElementById("btn-editor-save-file").classList.contains("hidden")');
  dialogMode = 'cancel';
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").textContent.includes("cancelado")');
  dialogMode = 'ok';
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").dataset.state === "success"');

  const mcZip = await JSZip.loadAsync(fs.readFileSync(path.join(directory, 'multichoice-edited.h5p')));
  const mcMeta = JSON.parse(await mcZip.file('h5p.json').async('string'));
  const mcContent = JSON.parse(await mcZip.file('content/content.json').async('string'));
  assert.equal(mcMeta.mainLibrary, 'H5P.MultiChoice');
  assert.equal(mcMeta.title, 'Reactivo MultiChoice H5P-30');
  assert.equal(mcContent.answers[0].text, '<div>A) Exactitud verificada</div>');
  assert.equal(mcContent.answers[0].correct, true);
  assert.equal(mcContent.answers.filter(a => a.correct).length, 1);

  // 3) TrueFalse: cambiar a false, editar ambos feedbacks, probar "Ir al primer error", fallo de registro y exportar
  await uploadSyntheticTxtToStep2('tf-material.txt');
  await evaluate(`(() => {
    document.querySelector('.activity-type-card[data-activity-type="truefalse"]').click();
    document.getElementById('h5p-name').value = 'Afirmación TrueFalse H5P-30';
    document.getElementById('btn-generate-h5p').click();
  })()`);
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && document.querySelector("[data-form-type=truefalse]") !== null');
  await evaluate(`(() => {
    const stmt = document.getElementById('editor-statement');
    stmt.value = 'Afirmación corregida como falsa.';
    stmt.dispatchEvent(new Event('input', { bubbles: true }));
    const radioFalse = document.getElementById('editor-tf-false');
    radioFalse.checked = true;
    radioFalse.dispatchEvent(new Event('change', { bubbles: true }));
    const fbOk = document.getElementById('editor-feedback-correct');
    fbOk.value = 'Bien: la afirmación es falsa.';
    fbOk.dispatchEvent(new Event('input', { bubbles: true }));
    const fbBad = document.getElementById('editor-feedback-incorrect');
    fbBad.value = '';
    fbBad.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  // Contenido inválido bloquea confirmación y "Ir al primer error" enfoca #editor-feedback-incorrect
  assert.equal(await evaluate('document.getElementById("btn-editor-confirm-prepare").disabled'), true);
  assert.equal(await evaluate('document.getElementById("editor-issues-banner").classList.contains("hidden")'), false);
  await evaluate('document.getElementById("btn-editor-first-error").click()');
  assert.equal(await evaluate('document.activeElement.id'), 'editor-feedback-incorrect');
  await evaluate(`(() => {
    const fbBad = document.getElementById('editor-feedback-incorrect');
    fbBad.value = 'Error: revisa por qué es falsa.';
    fbBad.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evaluate('window.editorManager.flush()');
  await waitFor('document.getElementById("editor-save-pill").dataset.saveState === "saved"');
  // Navegar a Home y restaurar TrueFalse desde borrador exacto
  const tfDraftId = await evaluate('window.editorManager.getDraftId()');
  await evaluate('window.coursesManager.navigateToHome()');
  await waitFor(`Boolean(document.querySelector('.btn-open-draft-editor[data-draft-id="${tfDraftId}"]'))`);
  await evaluate(`document.querySelector('.btn-open-draft-editor[data-draft-id="${tfDraftId}"]').click()`);
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && document.getElementById("editor-tf-false")?.checked === true');

  // Confirmar evidencia tras edición de TrueFalse y forzar fallo de registro tras escribir archivo
  await evaluate('document.getElementById("btn-editor-confirm-evidence").click()');
  await waitFor('document.getElementById("editor-evidence-status-pill")?.dataset.evidenceStatus === "linked"');
  await evaluate('window.editorManager.flush()');
  saveTargetFileName = 'truefalse-edited.h5p';
  const origSaveExported = storage.saveExportedProject;
  storage.saveExportedProject = () => { throw new Error('fallo simulado de registro'); };
  await evaluate('document.getElementById("btn-editor-confirm-prepare").click()');
  await waitFor('!document.getElementById("btn-editor-save-file").classList.contains("hidden")');
  dialogMode = 'ok';
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").dataset.state === "warning"');
  assert.equal(fs.existsSync(path.join(directory, 'truefalse-edited.h5p')), true);
  storage.saveExportedProject = origSaveExported;
  // Reintentar guardado y registro exitoso
  await evaluate('document.getElementById("btn-editor-save-file").click()');
  await waitFor('document.getElementById("editor-status-banner").dataset.state === "success"');

  const tfZip = await JSZip.loadAsync(fs.readFileSync(path.join(directory, 'truefalse-edited.h5p')));
  const tfMeta = JSON.parse(await tfZip.file('h5p.json').async('string'));
  const tfContent = JSON.parse(await tfZip.file('content/content.json').async('string'));
  assert.equal(tfMeta.mainLibrary, 'H5P.TrueFalse');
  assert.equal(tfMeta.title, 'Afirmación TrueFalse H5P-30');
  assert.equal(tfContent.correct, 'false');
  assert.match(tfContent.question, /Afirmación corregida como falsa\./);
  assert.equal(tfContent.behaviour.feedbackOnCorrect, 'Bien: la afirmación es falsa.');
  assert.equal(tfContent.behaviour.feedbackOnWrong, 'Error: revisa por qué es falsa.');
  saveTargetFileName = 'output.h5p';

  // =========================================================================
  // H5P-37: PDF multipágina (salto a pág. 2), reasignación de evidencia y trazabilidad Paso 2
  // =========================================================================
  const makeTwoPagePdfBase64 = () => {
    const p1 = 'BT /F1 14 Tf 72 720 Td (Pagina uno sobre redes locales.) Tj ET';
    const p2 = 'BT /F1 14 Tf 72 720 Td (Pagina dos sobre protocolos cifrados TLS.) Tj ET';
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
      `<< /Length ${p1.length} >>\nstream\n${p1}\nendstream`,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents 7 0 R >>',
      `<< /Length ${p2.length} >>\nstream\n${p2}\nendstream`
    ];
    let pdf = '%PDF-1.4\n';
    const offs = [0];
    objs.forEach((o, i) => { offs.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = Buffer.byteLength(pdf, 'latin1');
    pdf += `xref\n0 ${offs.length}\n0000000000 65535 f \n`;
    offs.slice(1).forEach(off => { pdf += `${String(off).padStart(10, '0')} 00000 n \n`; });
    return Buffer.from(`${pdf}trailer\n<< /Size ${offs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1').toString('base64');
  };

  await evaluate(`window.coursesManager.startProjectCreation('unassigned')`);
  await waitFor('!document.getElementById("panel-upload").classList.contains("hidden")');
  await evaluate(`(() => {
    const raw = atob(${JSON.stringify(makeTwoPagePdfBase64())});
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const pdfFile = new File([bytes], 'guia-multipagina.pdf', { type: 'application/pdf', lastModified: 1700000002000 });
    const transfer = new DataTransfer();
    transfer.items.add(pdfFile);
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('!document.getElementById("btn-next-step").disabled');
  await evaluate('document.getElementById("btn-next-step").click()');
  await waitFor('!document.getElementById("panel-selector").classList.contains("hidden")');

  // H5P-46 + H5P-37: Flashcards ahora abre Paso 3 editable con trazabilidad Pág. 2, salto al visor PDF y regeneración individual comparativa
  await evaluate(`(() => {
    document.querySelector('.activity-type-card[data-activity-type="flashcards"]').click();
    const count = document.getElementById('question-count');
    count.value = '2';
    count.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btn-generate-h5p').click();
  })()`);
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.getElementById("editor-flashcard-question"))');
  // Editar Tarjeta 1 manualmente para comprobar que regenerar Tarjeta 2 la preserva intacta
  await evaluate(`(() => {
    const q1 = document.getElementById('editor-flashcard-question');
    q1.value = 'Pregunta tarjeta 1 editada manual';
    q1.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await evaluate('window.editorManager.flush()');
  // Pasar a Tarjeta 2 -> tiene evidencia E2 (Pág. 2) y salto directo a página 2 / 2 del PDF
  await evaluate(`(() => {
    const navBtns = document.querySelectorAll('.editor-question-nav-btn');
    if (navBtns.length >= 2 && getComputedStyle(document.querySelector('.editor-question-sidebar')).display !== 'none') {
      navBtns[1].click();
    } else {
      document.getElementById('btn-editor-next-item').click();
    }
  })()`);
  await waitFor('document.getElementById("editor-active-item-heading").textContent.includes("Tarjeta 2 de 2")');
  assert.match(await evaluate('document.getElementById("editor-evidence-section").textContent'), /Pág\. 2/);
  await evaluate('document.querySelector("[data-action=open-evidence-source][data-evidence-id=E2]").click()');
  await waitFor('!document.getElementById("preview-modal").classList.contains("hidden") && (document.getElementById("pdf-page-indicator")?.textContent || "").includes("2 / 2")');
  assert.match(await evaluate('document.querySelector(".preview-evidence-banner")?.textContent || ""'), /Pág\. 2/);
  await evaluate('document.getElementById("btn-close-preview").click()');
  await waitFor('document.getElementById("preview-modal").classList.contains("hidden")');

  // H5P-46: Regeneración individual con vista comparativa -> primero DESCARTAR, luego ACEPTAR
  await evaluate('document.getElementById("btn-editor-regenerate-item").click()');
  await waitFor('!document.getElementById("modal-confirm-dialog").classList.contains("hidden") && Boolean(document.getElementById("regen-btn-submit"))');
  assert.match(await evaluate('document.getElementById("regen-modal-body").textContent'), /guia-multipagina\.pdf/);
  await evaluate(`(() => {
    const instr = document.getElementById('regen-item-instructions');
    instr.value = 'Hazla más concreta';
    instr.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('regen-btn-submit').click();
  })()`);
  await waitFor('Boolean(document.getElementById("regen-btn-accept")) && Boolean(document.getElementById("regen-btn-reject"))');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  const regenContrast = await measureContrast([
    ['diffBadge', '.regen-diff-badge'],
    ['proposedVal', '.regen-compare-col.is-proposed .regen-col-value', '.regen-compare-col.is-proposed']
  ]);
  for (const [theme, ratios] of Object.entries(regenContrast)) {
    assert.ok(ratios.diffBadge >= 4.5, `Contraste .regen-diff-badge (${theme}): ${ratios.diffBadge}`);
    assert.ok(ratios.proposedVal >= 4.5, `Contraste .regen-col-value propuesta (${theme}): ${ratios.proposedVal}`);
  }
  // Descartar conserva la tarjeta actual sin cambios
  await evaluate('document.getElementById("regen-btn-reject").click()');
  await waitFor('document.getElementById("modal-confirm-dialog").classList.contains("hidden")');
  assert.equal(await evaluate('document.getElementById("editor-flashcard-answer").value'), 'Exactitud 2');

  // Volver a abrir y ACEPTAR -> actualiza solo Tarjeta 2, marca needs_review y preserva Tarjeta 1 editada
  await evaluate('document.getElementById("btn-editor-regenerate-item").click()');
  await waitFor('Boolean(document.getElementById("regen-btn-submit"))');
  await evaluate('document.getElementById("regen-btn-submit").click()');
  await waitFor('Boolean(document.getElementById("regen-btn-accept"))');
  await evaluate('document.getElementById("regen-btn-accept").click()');
  await waitFor('document.getElementById("modal-confirm-dialog").classList.contains("hidden") && document.getElementById("editor-flashcard-answer")?.value === "Exactitud regenerada"');
  assert.equal(await evaluate('document.getElementById("editor-evidence-status-pill")?.dataset.evidenceStatus'), 'needs_review');
  // Comprobar que Tarjeta 1 conservó su edición manual
  await evaluate(`(() => {
    const navBtns = document.querySelectorAll('.editor-question-nav-btn');
    if (navBtns.length >= 2 && getComputedStyle(document.querySelector('.editor-question-sidebar')).display !== 'none') {
      navBtns[0].click();
    } else {
      document.getElementById('btn-editor-prev-item').click();
    }
  })()`);
  await waitFor('document.getElementById("editor-flashcard-question")?.value === "Pregunta tarjeta 1 editada manual"');

  // Volver a Paso 2 y comprobar reasignación de evidencia en QuestionSet + edición de Summary (3er distractor) y Blanks (vista previa)
  await evaluate('document.getElementById("btn-editor-back-config").click()');
  await waitFor('!document.getElementById("panel-selector").classList.contains("hidden")');

  // Probar Summary con 3er distractor y Blanks en Paso 3
  await evaluate(`(() => {
    document.querySelector('.activity-type-card[data-activity-type="summary"]').click();
    const count = document.getElementById('question-count');
    count.value = '2';
    count.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btn-generate-h5p').click();
  })()`);
  await waitFor('!document.getElementById("modal-confirm-dialog").classList.contains("hidden") && Boolean(document.getElementById("ui-confirm-accept"))');
  await evaluate('document.getElementById("ui-confirm-accept").click()');
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.getElementById("btn-editor-add-distractor"))');
  await evaluate('document.getElementById("btn-editor-add-distractor").click()');
  await waitFor('document.querySelectorAll(".editor-distractor-row").length === 3');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);
  await evaluate('document.getElementById("btn-editor-back-config").click()');
  await waitFor('!document.getElementById("panel-selector").classList.contains("hidden")');

  // Formato editable (QuestionSet) sobre el mismo PDF multipágina: reasignar evidencia E1 + E2 mediante el modal selector
  await evaluate(`(() => {
    document.querySelector('.activity-type-card[data-activity-type="questionset"]').click();
    const count = document.getElementById('question-count');
    count.value = '2';
    count.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btn-generate-h5p').click();
  })()`);
  await waitFor('!document.getElementById("modal-confirm-dialog").classList.contains("hidden") && Boolean(document.getElementById("ui-confirm-accept"))');
  await evaluate('document.getElementById("ui-confirm-accept").click()');
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.getElementById("btn-editor-reassign-evidence"))');
  await evaluate('document.getElementById("btn-editor-reassign-evidence").click()');
  await waitFor('Boolean(document.getElementById("evidence-pick-E2"))');
  await evaluate(`(() => {
    const cb = document.getElementById('evidence-pick-E2');
    cb.checked = true;
    cb.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await evaluate('document.getElementById("evidence-picker-save").click()');
  await waitFor('document.querySelectorAll("#editor-evidence-section [data-evidence-card]").length === 2');
  await evaluate('window.editorManager.flush()');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);

  // =========================================================================
  // H5P-31: corpus extenso (>220.000 chars), UX Paso 1/2, NO_RELEVANT_CONTEXT + cobertura global y ragWorker real
  // =========================================================================
  await evaluate(`window.coursesManager.startProjectCreation('unassigned')`);
  await waitFor('!document.getElementById("panel-upload").classList.contains("hidden")');
  await evaluate(`(() => {
    const unit1 = '# Unidad 1: Algoritmos\\n\\n' + 'El algoritmo Quicksort ordena arreglos mediante partición recursiva con pivote en tiempo promedio n log n.\\n\\n'.repeat(1050);
    const unit2 = '# Unidad 2: Criptografía\\n\\n' + 'Las firmas digitales con curvas elípticas verifican autenticidad e integridad de documentos académicos.\\n\\n'.repeat(1050);
    const hugeFile = new File([unit1 + '\\n\\n' + unit2], 'manual-extenso.md', { type: 'text/markdown', lastModified: 1700000003000 });
    const transfer = new DataTransfer();
    transfer.items.add(hugeFile);
    const input = document.getElementById('upload-file-input');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await waitFor('!document.getElementById("btn-next-step").disabled');
  await evaluate('document.getElementById("btn-next-step").click()');
  await waitFor('!document.getElementById("panel-selector").classList.contains("hidden") && Boolean(document.getElementById("selector-context-banner"))');
  assert.equal(await evaluate('document.getElementById("selector-context-banner").dataset.mode'), 'rag');
  assert.match(await evaluate('document.getElementById("selector-context-banner").textContent'), /Recuperación textual local \(BM25\)/);

  // Volver al Paso 1 muestra el conteo real de caracteres inspeccionados en la tarjeta del archivo
  await evaluate('document.getElementById("btn-back-to-material").click()');
  await waitFor('!document.getElementById("panel-upload").classList.contains("hidden")');
  assert.match(await evaluate('document.querySelector(".file-item-size")?.textContent || ""'), /caracteres/);
  await evaluate('document.getElementById("btn-next-step").click()');
  await waitFor('!document.getElementById("panel-selector").classList.contains("hidden")');

  // Consulta sin coincidencias en >220k chars -> NO_RELEVANT_CONTEXT, banner ancho completo y botón de cobertura global
  await evaluate(`(() => {
    document.querySelector('.activity-type-card[data-activity-type="questionset"]').click();
    const count = document.getElementById('question-count');
    count.value = '2';
    count.dispatchEvent(new Event('input', { bubbles: true }));
    const prompt = document.getElementById('upload-prompt-input');
    prompt.value = 'Enfócate en arqueología mesopotámica y escritura cuneiforme.';
    prompt.dispatchEvent(new Event('input', { bubbles: true }));
    document.getElementById('btn-generate-h5p').click();
  })()`);
  await waitFor('document.getElementById("generation-status").dataset.state === "error" && !document.getElementById("generation-fallback-bar").classList.contains("hidden")');
  assert.match(await evaluate('document.getElementById("generation-status").textContent'), /No encontramos fragmentos/);
  assert.equal(await evaluate('document.activeElement?.id'), 'btn-retry-global-coverage');

  // Comprobar que #generation-status ocupa todo el ancho de la tarjeta (sin recorte de 62ch)
  const bannerWidths = await evaluate(`(() => {
    const statusW = document.getElementById('generation-status').getBoundingClientRect().width;
    const fieldsW = document.querySelector('.generation-fields').getBoundingClientRect().width;
    return { statusW: Math.round(statusW), fieldsW: Math.round(fieldsW) };
  })()`);
  assert.ok(Math.abs(bannerWidths.statusW - bannerWidths.fieldsW) <= 4, `Ancho #generation-status desalineado: ${JSON.stringify(bannerWidths)}`);

  // Contraste WCAG AA en la franja de estrategia y la barra de respaldo global
  const ragContrast = await measureContrast([
    ['contextPill', '#selector-context-banner .selector-context-pill'],
    ['contextText', '#selector-context-banner .selector-context-text', '#selector-context-banner'],
    ['fallbackHint', '#generation-fallback-bar .generation-fallback-hint', '#generation-fallback-bar']
  ]);
  for (const [theme, ratios] of Object.entries(ragContrast)) {
    assert.ok(ratios.contextPill >= 4.5, `Contraste .selector-context-pill (${theme}): ${ratios.contextPill}`);
    assert.ok(ratios.contextText >= 4.5, `Contraste .selector-context-text (${theme}): ${ratios.contextText}`);
    assert.ok(ratios.fallbackHint >= 4.5, `Contraste .generation-fallback-hint (${theme}): ${ratios.fallbackHint}`);
  }

  // Reintento explícito con 1 clic ("Generar con cobertura global") -> ragWorker real + Paso 3 con badge Recuperación textual (BM25)
  await evaluate('document.getElementById("btn-retry-global-coverage").click()');
  await waitFor('!document.getElementById("panel-export").classList.contains("hidden") && Boolean(document.querySelector(".editor-evidence-mode-tag"))');
  assert.match(await evaluate('document.querySelector(".editor-evidence-mode-tag")?.textContent || ""'), /Recuperación textual \(BM25\)/);
  await evaluate('window.editorManager.flush()');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'), true);

  assertNoListeners();
  console.log('PASS: paquete Linux, aislamiento, preload/IPC, workers, RAG híbrido H5P-31 (>220k chars, NO_RELEVANT_CONTEXT + cobertura global, banner ancho completo), editor H5P-30 + 12 formatos y regeneración individual H5P-46 (comparación, descarte, aceptación preservando ediciones, Summary 3er distractor) + trazabilidad H5P-37 (PDF multipágina, reasignación, contexto local sin fuente, .h5p limpio), errores, recuperación tras reinicio, guardado, registro, permisos por ventana y ausencia de puertos TCP de escucha. Interfaz a 840 × 600 y contraste WCAG AA comprobados. Gemini y diálogo simulados.');
  app.exit(0);
}
