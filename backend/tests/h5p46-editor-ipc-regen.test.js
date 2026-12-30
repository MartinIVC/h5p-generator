'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const { AcademicStorage } = require('../storage');
const { createH5PEditor } = require('../../frontend/ipc/h5pEditor');
const { createH5PGeneration } = require('../../frontend/ipc/h5pGeneration');
const { registerH5PIpcHandlers } = require('../../frontend/ipc/h5pHandlers');

function createSender() {
  return Object.assign(new EventEmitter(), { isDestroyed: () => false });
}

function makeLargeBlock(topic, sentence, repeatCount) {
  const lines = [];
  for (let i = 1; i <= repeatCount; i++) {
    lines.push(`${topic} bloque ${i}: ${sentence}`);
  }
  return lines.join('\n');
}

function setupIpcEnv(t, { docsMap, generate, regenerateSingleItem } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h5p46-ipc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const storage = new AcademicStorage(path.join(dir, 'academic_store.json'));
  storage.getApiKey = () => 'AIzaSyFakeKeyForTests123456';
  const sender = createSender();

  const editor = createH5PEditor({ storage });
  const generation = createH5PGeneration({
    inspection: { getDocument: (s, id) => (s === sender ? docsMap.get(id) : undefined) },
    storage,
    dialog: {},
    BrowserWindow: { fromWebContents: () => ({}) },
    app: { getPath: () => dir },
    editor,
    generate,
    regenerateSingleItem
  });

  const handlers = new Map();
  registerH5PIpcHandlers(
    { handle: (channel, fn) => handlers.set(channel, fn) },
    event => event.trusted === true,
    { inspect: async () => ({ status: 'ok' }), release: async () => ({ status: 'ok' }) },
    generation,
    editor
  );
  const trustedEvent = { sender, trusted: true };
  return { dir, storage, editor, generation, handlers, sender, trustedEvent };
}

test('H5P-46 IPC: validar rechazo (0 escrituras en disco), aceptación atómica con fusión H5P-37 e invalidación de revisión previa', async t => {
  const docId = randomUUID();
  const docsMap = new Map([[docId, {
    name: 'apuntes-redes.md',
    text: '# Protocolos\n\nHTTP es un protocolo sin estado.\n\n# Seguridad\n\nTLS cifra el tráfico en tránsito.',
    sections: [
      { text: '# Protocolos\n\nHTTP es un protocolo sin estado.', page: null, section: 'Protocolos', startOffset: 0, endOffset: 48 },
      { text: '# Seguridad\n\nTLS cifra el tráfico en tránsito.', page: null, section: 'Seguridad', startOffset: 50, endOffset: 98 }
    ],
    metadata: { extension: 'md', charCount: 98, pageCount: null, hasPageInfo: false, hasSectionInfo: true }
  }]]);

  let regenCalls = 0;
  const { storage, handlers, trustedEvent } = setupIpcEnv(t, {
    docsMap,
    generate: async () => [
      { pregunta: '¿Qué es HTTP?', respuesta: 'Protocolo sin estado', pista: 'Web', evidenciaIds: ['E1'] },
      { pregunta: '¿Qué hace TLS?', respuesta: 'Cifra el tráfico', pista: 'Seguridad', evidenciaIds: ['E2'] }
    ],
    regenerateSingleItem: async (_type, _ctx, _key, params) => {
      regenCalls++;
      return {
        pregunta: `¿Qué garantiza TLS en tránsito? (propuesta ${regenCalls})`,
        respuesta: 'Confidencialidad e integridad',
        pista: params.itemInstructions || 'Capa de transporte',
        evidenciaIds: ['E2']
      };
    }
  });

  // 1. Crear borrador y generar actividad Flashcards (2 tarjetas)
  const draft = storage.saveDraft({ courseId: 'unassigned', activityType: 'flashcards', questionCount: 2, files: [{ name: 'apuntes-redes.md' }] });
  const opened = await handlers.get('h5p:open-editor')(trustedEvent, { draftId: draft.id });
  assert.equal(opened.status, 'ok');

  const generated = await handlers.get('h5p:generate')(trustedEvent, {
    documentIds: [docId],
    activityType: 'flashcards',
    questionCount: 2,
    instructions: 'Nivel inicial',
    sessionId: opened.sessionId
  });
  assert.equal(generated.status, 'ok');
  assert.equal(generated.kind, 'editable');

  const item1 = generated.activity.items[0];
  const item2 = generated.activity.items[1];

  // 2. Editar manualmente tarjeta #1 y preparar .h5p para probar invalidación posterior
  const edited = await handlers.get('h5p:update-editor')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: generated.activity.revision,
    operations: [{ type: 'setItemText', itemId: item1.id, field: 'answer', text: 'Protocolo web sin estado (editado)' }]
  });
  assert.equal(edited.status, 'ok');
  const preparedBefore = await handlers.get('h5p:prepare-reviewed')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: edited.activity.revision
  });
  assert.equal(preparedBefore.status, 'ok');

  // Espiar escrituras en disco
  let saveDraftWrites = 0;
  const origSaveEditorial = storage.saveEditorialDraft.bind(storage);
  storage.saveEditorialDraft = (...args) => { saveDraftWrites++; return origSaveEditorial(...args); };

  // 3. Solicitar regeneración de tarjeta #2 -> 0 escrituras en disco mientras está pendiente
  const prop1 = await handlers.get('h5p:regenerate-item')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: edited.activity.revision,
    itemId: item2.id,
    documentIds: [docId],
    itemInstructions: 'Destaca confidencialidad'
  });
  assert.equal(prop1.status, 'ok');
  assert.ok(prop1.proposalId);
  assert.equal(prop1.proposedEvidence.length, 1);
  assert.equal(prop1.proposedEvidence[0].section, 'Seguridad');
  assert.equal(saveDraftWrites, 0);

  // 4. Descartar propuesta -> 0 escrituras en disco, revisión intacta
  const rejected = await handlers.get('h5p:resolve-regeneration')(trustedEvent, {
    sessionId: opened.sessionId,
    proposalId: prop1.proposalId,
    decision: 'reject',
    expectedRevision: edited.activity.revision
  });
  assert.equal(rejected.status, 'ok');
  assert.equal(rejected.decision, 'rejected');
  assert.equal(saveDraftWrites, 0);

  // Reintentar resolver propuesta descartada -> PROPOSAL_NOT_FOUND
  const staleResolve = await handlers.get('h5p:resolve-regeneration')(trustedEvent, {
    sessionId: opened.sessionId,
    proposalId: prop1.proposalId,
    decision: 'accept',
    expectedRevision: edited.activity.revision
  });
  assert.equal(staleResolve.code, 'PROPOSAL_NOT_FOUND');

  // 5. Solicitar nueva propuesta y ACEPTAR -> 1 escritura atómica, preserva tarjeta #1, invalida .h5p previo
  const prop2 = await handlers.get('h5p:regenerate-item')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: edited.activity.revision,
    itemId: item2.id,
    documentIds: [docId],
    itemInstructions: 'Enfoca integridad'
  });
  assert.equal(prop2.status, 'ok');
  assert.equal(saveDraftWrites, 0);

  const accepted = await handlers.get('h5p:resolve-regeneration')(trustedEvent, {
    sessionId: opened.sessionId,
    proposalId: prop2.proposalId,
    decision: 'accept',
    expectedRevision: edited.activity.revision
  });
  assert.equal(accepted.status, 'ok');
  assert.equal(accepted.decision, 'accepted');
  assert.equal(saveDraftWrites, 1);
  assert.equal(accepted.activity.revision, edited.activity.revision + 1);
  assert.equal(accepted.activity.reviewedRevision, null);

  // Tarjeta #1 conserva edición manual intacta; tarjeta #2 reemplazada y marcada needs_review
  assert.equal(accepted.activity.items[0].answer, 'Protocolo web sin estado (editado)');
  assert.equal(accepted.activity.items[1].id, item2.id);
  assert.equal(accepted.activity.items[1].answer, 'Confidencialidad e integridad');
  assert.equal(accepted.activity.items[1].evidenceStatus, 'needs_review');

  // El .h5p preparado antes de aceptar ya quedó invalidado (REVISION_CONFLICT)
  const saveStale = await handlers.get('h5p:save-file')(trustedEvent, {
    packageId: preparedBefore.packageId,
    suggestedName: 'repaso'
  });
  assert.equal(saveStale.code, 'REVISION_CONFLICT');
});

test('H5P-46 IPC: rechaza argumentos inválidos, OTHER_ITEMS_INVALID en crucigrama y REVISION_CONFLICT si se edita en paralelo', async t => {
  const docId = randomUUID();
  const docsMap = new Map([[docId, { name: 'glosario.txt', text: 'PROTOCOLO y SERVIDOR en redes.' }]]);
  const { storage, handlers, trustedEvent } = setupIpcEnv(t, {
    docsMap,
    generate: async () => [
      { pista: 'Reglas de red', palabra: 'PROTOCOLO', evidenciaIds: ['E1'] },
      { pista: 'Equipo que atiende peticiones', palabra: 'SERVIDOR', evidenciaIds: ['E1'] }
    ],
    regenerateSingleItem: async () => ({
      pista: 'Unidad de datos',
      palabra: 'PAQUETE',
      evidenciaIds: ['E1']
    })
  });

  const draft = storage.saveDraft({ courseId: 'unassigned', activityType: 'crossword', questionCount: 2 });
  const opened = await handlers.get('h5p:open-editor')(trustedEvent, { draftId: draft.id });
  const gen = await handlers.get('h5p:generate')(trustedEvent, {
    documentIds: [docId],
    activityType: 'crossword',
    questionCount: 2,
    instructions: '',
    sessionId: opened.sessionId
  });
  const [w1, w2] = gen.activity.items;

  // Validación estricta de argumentos IPC
  const badLen = await handlers.get('h5p:regenerate-item')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: gen.activity.revision,
    itemId: w2.id,
    documentIds: [docId],
    itemInstructions: 'x'.repeat(501)
  });
  assert.equal(badLen.code, 'INVALID_ARGUMENT');

  const badDecision = await handlers.get('h5p:resolve-regeneration')(trustedEvent, {
    sessionId: opened.sessionId,
    proposalId: randomUUID(),
    decision: 'force',
    expectedRevision: gen.activity.revision
  });
  assert.equal(badDecision.code, 'INVALID_ARGUMENT');

  // Si otra palabra del crucigrama es inválida ("123"), regenerar w2 retorna OTHER_ITEMS_INVALID
  const broken = await handlers.get('h5p:update-editor')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: gen.activity.revision,
    operations: [{ type: 'setItemText', itemId: w1.id, field: 'word', text: '123' }]
  });
  const blocked = await handlers.get('h5p:regenerate-item')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: broken.activity.revision,
    itemId: w2.id,
    documentIds: [docId],
    itemInstructions: ''
  });
  assert.equal(blocked.code, 'OTHER_ITEMS_INVALID');

  // Reparar w1 -> regeneración procede; si se edita w1 antes de aceptar -> propuesta limpiada (PROPOSAL_NOT_FOUND / REVISION_CONFLICT)
  const fixed = await handlers.get('h5p:update-editor')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: broken.activity.revision,
    operations: [{ type: 'setItemText', itemId: w1.id, field: 'word', text: 'PROTOCOLO' }]
  });
  const prop = await handlers.get('h5p:regenerate-item')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: fixed.activity.revision,
    itemId: w2.id,
    documentIds: [docId],
    itemInstructions: ''
  });
  assert.equal(prop.status, 'ok');
  await handlers.get('h5p:update-editor')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: fixed.activity.revision,
    operations: [{ type: 'setTitle', title: 'Cambio concurrente' }]
  });
  const conflict = await handlers.get('h5p:resolve-regeneration')(trustedEvent, {
    sessionId: opened.sessionId,
    proposalId: prop.proposalId,
    decision: 'accept',
    expectedRevision: fixed.activity.revision
  });
  assert.equal(conflict.code, 'PROPOSAL_NOT_FOUND');
});

test('H5P-46 + H5P-31: regeneración individual en documento extenso (>220.000 chars) usa ragWorker, detecta NO_RELEVANT_CONTEXT y admite global-stratified', async t => {
  const docId = randomUUID();
  const largeText = [
    '# Unidad 1: Redes',
    makeLargeBlock('Redes', 'El enrutamiento BGP intercambia prefijos entre sistemas autónomos.', 1600),
    '# Unidad 2: Criptografía',
    makeLargeBlock('Cripto', 'Las curvas elípticas permiten firmas digitales compactas y seguras.', 1600)
  ].join('\n\n');
  assert.ok(largeText.length > 220000);

  const docsMap = new Map([[docId, {
    name: 'manual-extenso.md',
    text: largeText,
    fullText: largeText,
    extension: '.md',
    sections: [],
    metadata: { extension: 'md', charCount: largeText.length, pageCount: null, hasPageInfo: false, hasSectionInfo: false }
  }]]);

  let capturedMode = '';
  const { storage, handlers, trustedEvent } = setupIpcEnv(t, {
    docsMap,
    generate: async () => [
      { titulo: 'BGP', explicacion: 'Intercambia rutas entre sistemas autónomos.', evidenciaIds: ['E1'] }
    ],
    regenerateSingleItem: async (_type, _ctx, _key, _params, opts) => {
      capturedMode = opts.contextMode;
      const firstId = Array.from(opts.validEvidenceIds)[0];
      return {
        titulo: 'Firmas con curvas elípticas',
        explicacion: 'Permiten autenticación compacta.',
        evidenciaIds: firstId ? [firstId] : []
      };
    }
  });

  const draft = storage.saveDraft({ courseId: 'unassigned', activityType: 'accordion', questionCount: 1 });
  const opened = await handlers.get('h5p:open-editor')(trustedEvent, { draftId: draft.id });
  const gen = await handlers.get('h5p:generate')(trustedEvent, {
    documentIds: [docId],
    activityType: 'accordion',
    questionCount: 1,
    instructions: '',
    sessionId: opened.sessionId
  });
  assert.equal(gen.status, 'ok');
  const panelId = gen.activity.items[0].id;

  // Instrucción sin coincidencias en documento extenso -> NO_RELEVANT_CONTEXT
  const noMatch = await handlers.get('h5p:regenerate-item')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: gen.activity.revision,
    itemId: panelId,
    documentIds: [docId],
    itemInstructions: 'Mitología vikinga de Islandia medieval'
  });
  assert.equal(noMatch.code, 'NO_RELEVANT_CONTEXT');

  // Reintento explícito con contextMode: 'global-stratified' -> éxito vía ragWorker
  const globalOk = await handlers.get('h5p:regenerate-item')(trustedEvent, {
    sessionId: opened.sessionId,
    expectedRevision: gen.activity.revision,
    itemId: panelId,
    documentIds: [docId],
    itemInstructions: 'Mitología vikinga de Islandia medieval',
    contextMode: 'global-stratified'
  });
  assert.equal(globalOk.status, 'ok');
  assert.equal(capturedMode, 'rag-bm25');
  assert.equal(globalOk.proposedItem.title, 'Firmas con curvas elípticas');
});
