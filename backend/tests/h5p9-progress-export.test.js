'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createEditableActivity } = require('../editor/editableActivity');
const { applyActivityEdits, confirmActivityReview, getActivityIssues } = require('../editor/activityEdits');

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
