'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createEditableActivity } = require('../editor/editableActivity');
const { applyActivityEdits, confirmActivityReview, getActivityIssues } = require('../editor/activityEdits');
const { AcademicStorage } = require('../storage');
const { createH5PEditor } = require('../../frontend/ipc/h5pEditor');
const { createH5PGeneration } = require('../../frontend/ipc/h5pGeneration');

const EditorState = require('../../frontend/js/editor/editorState');
const EditorAutosave = require('../../frontend/js/editor/editorAutosave');
const EditorForms = require('../../frontend/js/editor/editorForms');
const EditorAdapters = require('../../frontend/js/editor/editorAdapters');
const EditorController = require('../../frontend/js/editor/editorController');

global.window = global.window || {};
global.window.H5PEditorAdapters = EditorAdapters;
global.window.H5PEditorState = EditorState;
global.window.H5PEditorAutosave = EditorAutosave;
global.window.H5PEditorForms = EditorForms;

function createFakeDomContainer() {
  const listeners = new Map();
  const elementsById = new Map();
  let focusedId = null;

  function makeEl(id) {
    const classes = new Set();
    const attrs = new Map();
    const el = {
      id, value: "", textContent: "", innerHTML: "", disabled: false, checked: false, dataset: {},
      classList: {
        add: (...names) => names.forEach(n => classes.add(n)),
        remove: (...names) => names.forEach(n => classes.delete(n)),
        toggle: (name, force) => {
          if (force === undefined) { if (classes.has(name)) classes.delete(name); else classes.add(name); }
          else if (force) classes.add(name);
          else classes.delete(name);
        },
        contains: name => classes.has(name)
      },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: k => attrs.get(k) ?? null,
      removeAttribute: k => attrs.delete(k),
      focus: () => { focusedId = id; },
      closest: () => null, querySelector: () => null, querySelectorAll: () => []
    };
    elementsById.set(id, el);
    return el;
  }

  for (const id of [
    'editor-panel-card', 'editor-panel-title', 'editor-save-pill', 'editor-reviewed-pill',
    'editor-title-input', 'editor-title-counter', 'editor-title-error',
    'editor-issues-banner', 'editor-issues-summary', 'btn-editor-first-error',
    'editor-save-error-banner', 'editor-save-error-text', 'btn-editor-retry-save',
    'editor-progress-banner', 'editor-progress-step', 'btn-editor-cancel-prepare',
    'editor-status-banner', 'btn-editor-back-config', 'btn-editor-reveal-file',
    'btn-editor-create-another', 'btn-editor-save-file', 'btn-editor-confirm-prepare',
    'editor-statement', 'editor-statement-counter', 'editor-statement-error',
    'editor-tf-true', 'editor-tf-false', 'editor-tf-error',
    'editor-feedback-correct', 'editor-feedback-correct-counter', 'editor-feedback-correct-error',
    'editor-feedback-incorrect', 'editor-feedback-incorrect-counter', 'editor-feedback-incorrect-error',
    'editor-item-reviewed'
  ]) makeEl(id);

  return {
    dataset: {}, innerHTML: '', clientWidth: 900, getBoundingClientRect: () => ({ width: 900 }),
    addEventListener: (type, fn) => { if (!listeners.has(type)) listeners.set(type, []); listeners.get(type).push(fn); },
    querySelector: sel => (sel.startsWith('#') ? elementsById.get(sel.slice(1)) || null : null),
    querySelectorAll: () => [], contains: () => false,
    dispatch(type, event) { for (const fn of listeners.get(type) || []) fn(event); },
    getEl: id => elementsById.get(id),
    getFocusedId: () => focusedId
  };
}

function makeActivity() {
  return createEditableActivity({
    activityType: 'truefalse',
    title: 'Actividad H5P-9',
    items: [{
      afirmacion: 'El empaquetado valida el archivo antes de guardarlo.',
      esVerdadera: true,
      retroalimentacionCorrecta: 'Correcto.',
      retroalimentacionIncorrecta: 'Revisa la validación.'
    }]
  });
}

test('H5P-9: progreso accesible, cancelacion conservando contenido, ubicacion/registro y crear otra actividad', async () => {
  const container = createFakeDomContainer();
  let serverActivity = makeActivity();
  let resolvePrepare = null;
  let resolveSave = null;
  let cancelCalled = 0;
  const createdAnother = [];
  const confirmCalls = [];
  let confirmResponse = false;

  const mockApi = {
    async updateEditor({ expectedRevision, operations }) {
      if (serverActivity.revision !== expectedRevision) return { status: 'error', code: 'REVISION_CONFLICT', revision: serverActivity.revision };
      serverActivity = applyActivityEdits(serverActivity, operations);
      return { status: 'ok', activity: structuredClone(serverActivity), issues: getActivityIssues(serverActivity) };
    },
    async prepareReviewedH5P({ expectedRevision }) {
      return new Promise(resolve => {
        resolvePrepare = ({ cancelled = false } = {}) => {
          if (cancelled) return resolve({ status: 'error', code: 'GENERATION_CANCELLED' });
          if (serverActivity.revision !== expectedRevision) return resolve({ status: 'error', code: 'REVISION_CONFLICT', revision: serverActivity.revision });
          serverActivity = confirmActivityReview(serverActivity);
          resolve({ status: 'ok', packageId: 'pkg-h5p9', revision: serverActivity.revision, reviewedRevision: serverActivity.reviewedRevision, title: serverActivity.title });
        };
      });
    },
    async cancelGeneration() {
      cancelCalled++;
      if (resolvePrepare) resolvePrepare({ cancelled: true });
      return { status: 'ok', cancelled: true };
    },
    async saveH5PFile() {
      return new Promise(resolve => { resolveSave = payload => resolve(payload); });
    },
    async closeEditor() { return { status: 'ok', closed: true }; }
  };

  const controller = EditorController.createEditorController({
    container, api: mockApi,
    dialog: { isOpen: () => false, confirm: async opts => { confirmCalls.push(opts); return confirmResponse; } },
    onCreateAnother: payload => createdAnother.push(payload)
  });

  controller.mountSession({
    sessionId: '01234567-89ab-4cde-8fab-0123456789ab',
    draftId: 'draft-h5p9',
    courseId: 'curso-1',
    activity: structuredClone(serverActivity),
    issues: []
  });

  const clickAction = action => container.dispatch('click', { target: { closest: () => ({ dataset: { action }, disabled: false }) } });

  container.dispatch('input', { target: { dataset: { action: 'set-title' }, value: 'Actividad editada H5P-9' } });
  await controller.flush();

  clickAction('confirm-prepare');
  await new Promise(r => setTimeout(r, 10));
  assert.equal(controller.getState().exportState, 'preparing');
  assert.equal(container.getEl('editor-panel-card').getAttribute('aria-busy'), 'true');
  assert.equal(container.getEl('editor-progress-banner').classList.contains('hidden'), false);
  assert.equal(container.getEl('btn-editor-cancel-prepare').classList.contains('hidden'), false);
  assert.doesNotMatch(container.getEl('editor-progress-step').textContent, /%/);

  clickAction('cancel-prepare');
  await new Promise(r => setTimeout(r, 15));
  assert.equal(cancelCalled, 1);
  assert.equal(controller.getState().exportState, 'idle');
  assert.equal(controller.getState().activity.title, 'Actividad editada H5P-9');
  assert.equal(container.getFocusedId(), 'btn-editor-confirm-prepare');

  clickAction('confirm-prepare');
  await new Promise(r => setTimeout(r, 10));
  resolvePrepare({ cancelled: false });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(controller.getState().exportState, 'ready');
  assert.equal(container.getFocusedId(), 'btn-editor-save-file');

  clickAction('save-file');
  await new Promise(r => setTimeout(r, 10));
  assert.equal(controller.getState().exportState, 'saving_file');
  assert.equal(container.getEl('editor-panel-card').getAttribute('aria-busy'), 'true');
  assert.equal(container.getEl('editor-progress-banner').classList.contains('hidden'), false);
  assert.equal(container.getEl('btn-editor-cancel-prepare').classList.contains('hidden'), true);
  assert.equal(container.getEl('editor-status-banner').textContent, '');

  resolveSave({
    status: 'ok', fileName: 'actividad-h5p9.h5p', folderName: 'Documentos',
    fileSaved: true, projectSaved: false, projectId: null, draftRemoved: false, draftId: 'draft-h5p9'
  });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(controller.getState().exportState, 'exported_warning');
  assert.equal(container.getEl('editor-status-banner').dataset.state, 'warning');
  assert.match(container.getEl('editor-status-banner').textContent, /actividad-h5p9\.h5p/);
  assert.match(container.getEl('editor-status-banner').textContent, /Documentos/);
  assert.match(container.getEl('editor-status-banner').textContent, /borrador editable se conservó/i);
  assert.equal(container.getEl('btn-editor-create-another').classList.contains('hidden'), false);

  confirmResponse = false;
  clickAction('create-another');
  await new Promise(r => setTimeout(r, 15));
  assert.equal(confirmCalls.length, 1);
  assert.equal(createdAnother.length, 0);
  assert.ok(controller.getSessionId());

  clickAction('save-file');
  await new Promise(r => setTimeout(r, 10));
  resolveSave({
    status: 'ok', fileName: 'actividad-h5p9.h5p', folderName: 'Evaluaciones',
    fileSaved: true, projectSaved: true, projectId: 'proj-h5p9', draftRemoved: true, draftId: 'draft-h5p9'
  });
  await new Promise(r => setTimeout(r, 15));
  assert.equal(controller.getState().exportState, 'exported');
  assert.equal(controller.getSessionId(), null);
  assert.match(container.getEl('editor-status-banner').textContent, /actividad-h5p9\.h5p/);
  assert.match(container.getEl('editor-status-banner').textContent, /Evaluaciones/);
  assert.match(container.getEl('editor-status-banner').textContent, /registrado en tus proyectos/i);
  assert.equal(container.getEl('btn-editor-create-another').classList.contains('hidden'), false);
  assert.equal(container.getFocusedId(), 'btn-editor-reveal-file');

  clickAction('create-another');
  await new Promise(r => setTimeout(r, 15));
  assert.equal(confirmCalls.length, 1);
  assert.deepEqual(createdAnother, [{ courseId: 'curso-1', origin: 'wizard' }]);
});

test('H5P-9: saveH5PFile real devuelve folderName sin rutas absolutas y maneja carpeta raíz', async t => {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'h5p9-folder-'));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));
  const nestedDir = path.join(baseDir, 'Evaluaciones');
  fs.mkdirSync(nestedDir, { recursive: true });
  const storage = new AcademicStorage(path.join(baseDir, 'academic_store.json'));
  storage.getApiKey = () => 'clave-sintetica';
  const editor = createH5PEditor({ storage });
  const owner = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const DOC_ID = '01234567-89ab-4cde-8fab-0123456789ab';
  const doc = { name: 'guia.pdf', text: 'Material docente para verificar folderName en guardado.' };

  let targetFilePath = path.join(nestedDir, 'quiz-h5p9.h5p');
  const generation = createH5PGeneration({
    inspection: { getDocument: (s, id) => (s === owner && id === DOC_ID ? doc : undefined) },
    storage,
    dialog: { showSaveDialog: async () => ({ canceled: false, filePath: targetFilePath }) },
    BrowserWindow: { fromWebContents: () => ({}) },
    app: { getPath: () => baseDir },
    fileSystem: fsp,
    generate: async () => [{
      afirmacion: 'El guardado atómico evita archivos incompletos.',
      esVerdadera: true,
      retroalimentacionCorrecta: 'Correcto.',
      retroalimentacionIncorrecta: 'Revisa el material.'
    }],
    editor
  });

  async function preparePackage(title) {
    const course = storage.getAllCourses()[0] || storage.saveCourse({ name: 'Informática' });
    const draft = storage.saveDraft({ courseId: course.id, courseName: course.name, activityType: 'truefalse', questionCount: 1 });
    const opened = await editor.openEditor({ draftId: draft.id }, { sender: owner });
    const gen = await generation.generateH5P({
      documentIds: [DOC_ID], activityType: 'truefalse', questionCount: 1,
      instructions: '', title, sessionId: opened.sessionId
    }, { sender: owner });
    assert.equal(gen.status, 'ok');
    const prep = await generation.prepareReviewed({ sessionId: opened.sessionId, expectedRevision: gen.activity.revision }, { sender: owner });
    assert.equal(prep.status, 'ok');
    return { course, prep };
  }

  // 1) Guardado normal en carpeta anidada: expone solo "Evaluaciones", nunca baseDir completo
  const first = await preparePackage('Prueba carpeta');
  const saved = await generation.saveH5PFile({
    packageId: first.prep.packageId, suggestedName: 'quiz-h5p9', courseId: first.course.id
  }, { sender: owner });
  assert.equal(saved.status, 'ok');
  assert.equal(saved.fileName, 'quiz-h5p9.h5p');
  assert.equal(saved.folderName, 'Evaluaciones');
  assert.equal(saved.folderName.includes(path.sep), false);
  assert.equal(saved.folderName.includes(baseDir), false);

  // 2) Fallo de registro en storage: sigue retornando folderName seguro junto a projectSaved: false
  const second = await preparePackage('Prueba aviso registro');
  targetFilePath = path.join(nestedDir, 'aviso-h5p9.h5p');
  const origSaveProject = storage.saveExportedProject;
  storage.saveExportedProject = () => { throw new Error('disk full'); };
  try {
    const warned = await generation.saveH5PFile({
      packageId: second.prep.packageId, suggestedName: 'aviso-h5p9', courseId: second.course.id
    }, { sender: owner });
    assert.equal(warned.status, 'ok');
    assert.equal(warned.projectSaved, false);
    assert.equal(warned.fileName, 'aviso-h5p9.h5p');
    assert.equal(warned.folderName, 'Evaluaciones');
  } finally {
    storage.saveExportedProject = origSaveProject;
  }

  // 3) Archivo guardado en raíz del sistema: folderName se degrada a '' sin error
  const rootPath = path.join(path.parse(baseDir).root, 'raiz-h5p9.h5p');
  const fakeFs = {
    mkdtemp: async () => path.join(baseDir, '.tmp-root-test'),
    writeFile: async () => {},
    rename: async () => {},
    rm: async () => {}
  };
  const rootGen = createH5PGeneration({
    inspection: { getDocument: (s, id) => (s === owner && id === DOC_ID ? doc : undefined) },
    storage,
    dialog: { showSaveDialog: async () => ({ canceled: false, filePath: rootPath }) },
    BrowserWindow: { fromWebContents: () => ({}) },
    app: { getPath: () => baseDir },
    fileSystem: fakeFs,
    generate: async () => [{
      afirmacion: 'Raíz válida.', esVerdadera: true,
      retroalimentacionCorrecta: 'Sí.', retroalimentacionIncorrecta: 'No.'
    }],
    editor
  });
  const course = storage.getAllCourses()[0];
  const rootDraft = storage.saveDraft({ courseId: course.id, courseName: course.name, activityType: 'truefalse', questionCount: 1 });
  const rootOpened = await editor.openEditor({ draftId: rootDraft.id }, { sender: owner });
  const rootG = await rootGen.generateH5P({
    documentIds: [DOC_ID], activityType: 'truefalse', questionCount: 1,
    instructions: '', title: 'Prueba raíz', sessionId: rootOpened.sessionId
  }, { sender: owner });
  const rootPrep = await rootGen.prepareReviewed({ sessionId: rootOpened.sessionId, expectedRevision: rootG.activity.revision }, { sender: owner });
  const rootSaved = await rootGen.saveH5PFile({
    packageId: rootPrep.packageId, suggestedName: 'raiz-h5p9', courseId: course.id
  }, { sender: owner });
  assert.equal(rootSaved.status, 'ok');
  assert.equal(rootSaved.fileName, 'raiz-h5p9.h5p');
  assert.equal(rootSaved.folderName, '');
});

test('H5P-9: handleCreateAnother aborta si cambia la sesión mientras espera confirmación', async () => {
  const container = createFakeDomContainer();
  const createdAnother = [];
  let resolveConfirm = null;
  let closeCalls = 0;

  const mockApi = {
    async updateEditor({ expectedRevision, operations }) {
      const next = applyActivityEdits(makeActivity(), operations);
      return { status: 'ok', activity: next, issues: getActivityIssues(next) };
    },
    async closeEditor() {
      closeCalls++;
      return { status: 'ok', closed: true };
    }
  };

  const controller = EditorController.createEditorController({
    container,
    api: mockApi,
    dialog: {
      isOpen: () => Boolean(resolveConfirm),
      confirm: () => new Promise(resolve => { resolveConfirm = resolve; })
    },
    onCreateAnother: payload => createdAnother.push(payload)
  });

  controller.mountSession({
    sessionId: '11111111-1111-4111-8111-111111111111',
    draftId: 'draft-a',
    courseId: 'curso-a',
    activity: makeActivity(),
    issues: []
  });

  const clickCreateAnother = () => container.dispatch('click', {
    target: { closest: () => ({ dataset: { action: 'create-another' }, disabled: false }) }
  });

  clickCreateAnother();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(typeof resolveConfirm, 'function');

  // Mientras la confirmación sigue abierta, se monta otra sesión (cambia contextToken)
  controller.mountSession({
    sessionId: '22222222-2222-4222-8222-222222222222',
    draftId: 'draft-b',
    courseId: 'curso-b',
    activity: makeActivity(),
    issues: []
  });

  const finishConfirm = resolveConfirm;
  resolveConfirm = null;
  finishConfirm(true);
  await new Promise(r => setTimeout(r, 15));

  assert.equal(closeCalls, 0);
  assert.equal(createdAnother.length, 0);
  assert.equal(controller.getSessionId(), '22222222-2222-4222-8222-222222222222');
});
