'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { registerH5PIpcHandlers, handler } = require('../../frontend/ipc/h5pHandlers');
const id = '01234567-89ab-4cde-8fab-0123456789ab';
const requests = {
  'h5p:inspect-document': { name: 'apunte.txt', bytes: new Uint8Array([1, 2]) },
  'h5p:release-document': { documentId: id },
  'h5p:generate': { documentIds: [id], activityType: 'multiple-choice', questionCount: 3, instructions: '' },
  'h5p:cancel-generation': {},
  'h5p:save-file': { packageId: id, suggestedName: 'actividad.h5p' },
  'h5p:open-editor': { draftId: id },
  'h5p:update-editor': { sessionId: id, expectedRevision: 1, operations: [{ type: 'setTitle', title: 'Nuevo título' }] },
  'h5p:close-editor': { sessionId: id },
  'h5p:prepare-reviewed': { sessionId: id, expectedRevision: 1 },
  'h5p:regenerate-item': { sessionId: id, expectedRevision: 1, itemId: id, documentIds: [id], itemInstructions: '' },
  'h5p:resolve-regeneration': { sessionId: id, proposalId: id, decision: 'reject', expectedRevision: 1 }
};
function setup() {
  const handlers = new Map();
  registerH5PIpcHandlers({ handle: (channel, fn) => handlers.set(channel, fn) }, event => event.trusted, { inspect: async () => ({ status: 'ok', documentId: id }), release: async () => ({ status: 'ok' }) });
  return handlers;
}
test('preload conecta los métodos explícitos con los canales registrados', async () => {
  const handlers = setup();
  let api;
  const filename = path.join(__dirname, '../../frontend/preload.js');
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
    require: () => ({
      contextBridge: { exposeInMainWorld: (name, methods) => { assert.equal(name, 'academicAPI'); api = methods; } },
      ipcRenderer: { invoke: (channel, payload) => handlers.get(channel)({ trusted: true }, payload) }
    })
  }, { filename });
  for (const [method, channel] of [
    ['inspectDocument', 'h5p:inspect-document'],
    ['generateH5P', 'h5p:generate'],
    ['cancelGeneration', 'h5p:cancel-generation'],
    ['saveH5PFile', 'h5p:save-file'],
    ['openEditor', 'h5p:open-editor'],
    ['updateEditor', 'h5p:update-editor'],
    ['closeEditor', 'h5p:close-editor'],
    ['prepareReviewedH5P', 'h5p:prepare-reviewed'],
    ['regenerateEditorItem', 'h5p:regenerate-item'],
    ['resolveEditorRegeneration', 'h5p:resolve-regeneration']
  ]) {
    const result = await api[method](requests[channel]);
    assert.equal(result.status, method === 'inspectDocument' ? 'ok' : 'error');
  }
  assert.equal(typeof api.revealProjectFile, 'function');
  assert.equal(typeof api.verifyApiKey, 'function');
  assert.equal(typeof api.getNotificationSettings, 'function');
  assert.equal(typeof api.setNotificationSettings, 'function');
  assert.equal(api.ipcRenderer, undefined);
});
test('rechaza emisores y argumentos inválidos antes de acceder a servicios', async () => {
  const handlers = setup();
  for (const [channel, fn] of handlers) {
    assert.equal((await fn({ trusted: false }, requests[channel])).code, 'INVALID_SENDER');
    assert.equal((await fn({ trusted: true }, null)).code, 'INVALID_ARGUMENT');
    assert.equal((await fn({ trusted: true }, { ...requests[channel], path: '/etc/passwd' })).code, 'INVALID_ARGUMENT');
  }
  const inspect = handlers.get('h5p:inspect-document');
  for (const value of [
    { name: '../secret.txt', bytes: new Uint8Array([1]) }, { name: 'a.exe', bytes: new Uint8Array([1]) },
    { name: 'a.txt', bytes: new Uint8Array() }, { name: 'a.txt', bytes: new Uint8Array(50 * 1024 * 1024 + 1) },
    { name: 'a.txt', bytes: 'privado' }
  ]) assert.equal((await inspect({ trusted: true }, value)).code, 'INVALID_ARGUMENT');
  const generate = handlers.get('h5p:generate');
  for (const value of [
    { ...requests['h5p:generate'], documentIds: [id, id] }, { ...requests['h5p:generate'], documentIds: ['ruta'] },
    { ...requests['h5p:generate'], questionCount: 0 }, { ...requests['h5p:generate'], instructions: 'x'.repeat(10001) },
    { ...requests['h5p:generate'], title: 'x'.repeat(181) }, { ...requests['h5p:generate'], title: 'malo\nlinea' },
    { ...requests['h5p:generate'], title: 42 }
  ]) assert.equal((await generate({ trusted: true }, value)).code, 'INVALID_ARGUMENT');
  assert.equal((await generate({ trusted: true }, { ...requests['h5p:generate'], title: 'Evaluación Unidad 1' })).code, 'NOT_AVAILABLE');
  assert.equal((await handlers.get('h5p:save-file')({ trusted: true }, { packageId: id, suggestedName: '../secret' })).code, 'INVALID_ARGUMENT');
  for (const badName of ['.h5p', '   ', '   .h5p', 'actividad:1', 'actividad?1', 'actividad*1', 'actividad<1>']) {
    assert.equal((await handlers.get('h5p:save-file')({ trusted: true }, { packageId: id, suggestedName: badName })).code, 'INVALID_ARGUMENT');
  }
});
test('captura errores sin revelar excepciones ni datos privados', async () => {
  const wrapped = handler(() => true, () => true, async () => { throw new Error('clave y documento privado'); });
  assert.deepEqual(await wrapped({}, {}), { status: 'error', code: 'INTERNAL_ERROR', message: 'No se pudo completar la operación.' });
  const badSender = handler(() => { throw new Error('secreto'); }, () => true, () => {});
  assert.equal((await badSender({}, {})).code, 'INTERNAL_ERROR');
});
test('el proceso principal valida el marco y captura errores de almacenamiento de la clave', async () => {
  const handlers = new Map();
  const mainFile = path.join(__dirname, '../../frontend/index.js');
  const frame = { url: require('node:url').pathToFileURL(path.join(path.dirname(mainFile), 'index.html')).href };
  const sender = Object.assign(new (require('node:events').EventEmitter)(), { mainFrame: frame, isDestroyed: () => false });
  const win = { webContents: sender, isDestroyed: () => false };
  const revealedPaths = [];
  const openedUrls = [];
  const electron = {
    app: { commandLine: { appendSwitch() {} }, setName() {}, on() {}, whenReady: () => new Promise(() => {}) },
    BrowserWindow: { fromWebContents: candidate => candidate === sender ? win : null },
    ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
    shell: {
      showItemInFolder: p => revealedPaths.push(p),
      openExternal: async u => openedUrls.push(u)
    },
    Notification: {}, dialog: {}
  };
  const projects = [
    { id: 'proj-1', filePath: '/tmp/registrado.h5p' },
    { id: 'proj-missing', filePath: '/tmp/eliminado.h5p' },
    { id: 'proj-no-path', filePath: '' },
    { id: 'proj-shell-error', filePath: '/tmp/error-shell.h5p' }
  ];
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(mainFile, 'utf8'), {
    module, __dirname: path.dirname(mainFile), process, Buffer, AbortSignal, console,
    require: name => {
      if (name === 'electron') return {
        ...electron,
        shell: {
          ...electron.shell,
          showItemInFolder: p => {
            if (p === '/tmp/error-shell.h5p') throw new Error('fallo del gestor de archivos');
            revealedPaths.push(p);
          }
        }
      };
      if (name.endsWith(path.join('backend', 'storage.js'))) return {
        academicStorage: {
          getApiKey() { throw new Error('clave privada'); },
          getAllCourses: () => [],
          getProjects: () => projects,
          verifyFileExists: p => p === '/tmp/registrado.h5p' || p === '/tmp/error-shell.h5p'
        }
      };
      return require(name);
    }
  }, { filename: mainFile });
  module.exports.registerIpcHandlers();
  const inspect = handlers.get('h5p:inspect-document');
  const result = await inspect({ sender, senderFrame: frame }, { name: 'a.txt', bytes: new Uint8Array(Buffer.from('texto legible')) });
  assert.equal(result.status, 'ok');
  assert.equal(result.name, 'a.txt');
  assert.equal(result.text, undefined);
  // El enlace de salto (#main-content) conserva la confianza del marco local.
  frame.url = `${frame.url}#main-content`;
  assert.deepEqual(await handlers.get('academic:getCourses')({ sender, senderFrame: frame }), []);
  // Rutas arbitrarias del renderer son rechazadas; revealProjectFile resuelve por ID en main.
  assert.equal(await handlers.get('academic:verifyFileExists')({ sender, senderFrame: frame }, '/etc/passwd'), false);
  assert.equal(await handlers.get('academic:revealFile')({ sender, senderFrame: frame }, '/etc/passwd'), false);
  assert.equal(revealedPaths.length, 0);
  assert.equal((await handlers.get('academic:revealProjectFile')({ sender, senderFrame: frame }, 'proj-1')).status, 'ok');
  assert.deepEqual(revealedPaths, ['/tmp/registrado.h5p']);
  assert.equal((await handlers.get('academic:revealProjectFile')({ sender, senderFrame: frame }, 'proj-missing')).status, 'missing');
  assert.equal((await handlers.get('academic:revealProjectFile')({ sender, senderFrame: frame }, 'proj-no-path')).status, 'no_path');
  assert.equal((await handlers.get('academic:revealProjectFile')({ sender, senderFrame: frame }, 'proj-shell-error')).status, 'error');
  assert.equal((await handlers.get('academic:revealProjectFile')({ sender, senderFrame: frame }, 'desconocido')).status, 'not_found');
  // URLs externas inválidas o de esquema peligroso son rechazadas sin lanzar excepción.
  assert.equal(await handlers.get('app:openExternalUrl')({ sender, senderFrame: frame }, 'file:///etc/passwd'), false);
  assert.equal(await handlers.get('app:openExternalUrl')({ sender, senderFrame: frame }, 12345), false);
  assert.equal(await handlers.get('app:openExternalUrl')({ sender, senderFrame: frame }, 'https://aistudio.google.com/app/apikey'), true);
  assert.deepEqual(openedUrls, ['https://aistudio.google.com/app/apikey']);
  // Emisores no confiables son rechazados tanto en h5p:* como en academic:* y app:*.
  assert.equal((await inspect({ sender, senderFrame: { url: frame.url } }, requests['h5p:inspect-document'])).code, 'INVALID_SENDER');
  assert.equal((await handlers.get('llm:verify-key')({ sender, senderFrame: frame }, null)).status, 'error');
  await assert.rejects(handlers.get('academic:getCourses')({ sender: {} }), /ventana de la aplicación/);
  await assert.rejects(handlers.get('app:openExternalUrl')({ sender: {} }, 'https://example.com'), /ventana de la aplicación/);
  frame.url = 'https://example.com/';
  assert.equal((await inspect({ sender, senderFrame: frame }, requests['h5p:inspect-document'])).code, 'INVALID_SENDER');
  assert.equal((await handlers.get('llm:verify-key')({}, null)).status, 'error');
  await assert.rejects(handlers.get('academic:getCourses')({ sender, senderFrame: frame }), /ventana de la aplicación/);
});
