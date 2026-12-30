'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AcademicStorage } = require('../storage');
const { buildEvidenceMapFromDocuments, buildReadOnlyTraceability } = require('../evidence');
const { createEditableActivity } = require('../editor/editableActivity');
const { createH5PEditor } = require('../../frontend/ipc/h5pEditor');
const { createH5PGeneration } = require('../../frontend/ipc/h5pGeneration');
const { registerH5PIpcHandlers } = require('../../frontend/ipc/h5pHandlers');
const EditorState = require('../../frontend/js/editor/editorState');
const EditorEvidence = require('../../frontend/js/editor/editorEvidence');
const EditorForms = require('../../frontend/js/editor/editorForms');

test('H5P-37 CA-3: editorEvidence renderiza ubicación real, extracto, incertidumbre explícita, fuente ausente y resumen Paso 2', () => {
  const built = buildEvidenceMapFromDocuments([
    {
      name: 'apuntes.pdf',
      text: 'Pagina uno sobre algoritmos.\n\nPagina dos sobre complejidad O(n log n).',
      sections: [
        { text: 'Pagina uno sobre algoritmos.', page: 1, section: null, startOffset: 0, endOffset: 28 },
        { text: 'Pagina dos sobre complejidad O(n log n).', page: 2, section: null, startOffset: 30, endOffset: 70 }
      ],
      metadata: { pageCount: 2, hasPageInfo: true, hasSectionInfo: false }
    },
    {
      name: 'notas.docx',
      text: 'Primer bloque en Word sin paginacion.\n\nSegundo bloque en Word sobre grafos.',
      sections: [{ text: 'Primer bloque en Word sin paginacion.\n\nSegundo bloque en Word sobre grafos.', page: null, section: null, startOffset: 0, endOffset: 75 }],
      metadata: { pageCount: null, hasPageInfo: false, hasSectionInfo: false }
    }
  ]);

  const activity = createEditableActivity({
    activityType: 'questionset',
    title: 'Algoritmos',
    items: [
      {
        pregunta: '¿Qué complejidad tiene MergeSort?',
        opciones: ['O(n log n)', 'O(1)', 'O(n^3)', 'O(2^n)'],
        respuestaCorrecta: 'O(n log n)',
        retroalimentacion: 'MergeSort tiene complejidad O(n log n).',
        evidenciaIds: ['E2']
      },
      {
        pregunta: '¿Qué estructura modela nodos y aristas?',
        opciones: ['Grafo', 'Pila', 'Cola', 'Vector'],
        respuestaCorrecta: 'Grafo',
        retroalimentacion: 'Los grafos modelan nodos y aristas.',
        evidenciaIds: ['E3']
      }
    ],
    evidence: built.evidence
  });

  // 1. Con archivo cargado en sesión (PDF con página real)
  const stateLive = EditorState.createEditorState({
    sessionId: 's1',
    draftId: 'd1',
    activity,
    liveSourceNames: ['apuntes.pdf']
  });
  const htmlLive = EditorForms.renderEditorTemplate(stateLive);
  assert.match(htmlLive, /Evidencia documental/);
  assert.match(htmlLive, /Pág\. 2/);
  assert.match(htmlLive, /Pagina dos sobre complejidad O\(n log n\)\./);
  assert.match(htmlLive, /Ver en fuente/);
  assert.match(htmlLive, /no garantiza fidelidad semántica/i);

  // 2. Sin archivo cargado (ej. DOCX reabierto desde borrador): muestra extracto, sin página inventada y contexto vecino
  stateLive.activeItemId = activity.items[1].id;
  const htmlDocx = EditorEvidence.renderEvidenceSectionHtml(stateLive, activity.items[1], false);
  assert.match(htmlDocx, /notas\.docx/);
  assert.match(htmlDocx, /Sin numeración de página/);
  assert.match(htmlDocx, /Archivo original no cargado en esta sesión/);
  assert.match(htmlDocx, /Ver contexto guardado/);
  assert.doesNotMatch(htmlDocx, /Pág\./);

  // 3. Al editar pregunta 1, estado pasa optimistamente a needs_review sin afectar pregunta 2
  const edited = EditorState.applyOptimisticOperation(activity, {
    type: 'setItemText',
    itemId: activity.items[0].id,
    field: 'question',
    text: '¿Cuál es la cota asintótica de MergeSort?'
  });
  assert.equal(edited.activity.items[0].evidenceStatus, 'needs_review');
  assert.equal(edited.activity.items[1].evidenceStatus, 'linked');
  const htmlNeedsReview = EditorEvidence.renderEvidenceSectionHtml(
    EditorState.createEditorState({ sessionId: 's1', draftId: 'd1', activity: edited.activity }),
    edited.activity.items[0],
    false
  );
  assert.match(htmlNeedsReview, /Pendiente de revisión/);
  assert.match(htmlNeedsReview, /Confirmar evidencia vigente/);
  assert.match(htmlNeedsReview, /Reasignar evidencia/);

  // 4. Resumen de solo lectura en Paso 2 para los 9 formatos sin editor Paso 3
  const ro = buildReadOnlyTraceability(
    'flashcards',
    [{ pregunta: '¿Qué complejidad tiene MergeSort?', respuesta: 'O(n log n)', pista: '' }],
    [['E2']],
    built.evidence
  );
  const step2Html = EditorEvidence.renderReadOnlyTraceabilityHtml(ro, { liveSourceNames: new Set(['apuntes.pdf']) });
  assert.match(step2Html, /Trazabilidad del contenido generado \(1\/1 con evidencia/);
  assert.match(step2Html, /Pág\. 2/);
  assert.match(step2Html, /ningún extracto ni referencia interna se incluirá en el archivo/);
});

test('H5P-37 CA-4/CA-5: canales IPC rechazan referencias inválidas y permiten setItemEvidence / confirmItemEvidence', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h5p37-ipc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const storage = new AcademicStorage(path.join(dir, 'academic_store.json'));
  storage.getApiKey = () => 'AIzaSyFakeKeyForTests123456';
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const docId = '11111111-1111-4111-8111-111111111111';
  const doc = {
    name: 'clase.md',
    text: '# Tema A\n\nContenido A detallado.\n\n# Tema B\n\nContenido B detallado.',
    sections: [
      { text: '# Tema A\n\nContenido A detallado.', page: null, section: 'Tema A', startOffset: 0, endOffset: 32 },
      { text: '# Tema B\n\nContenido B detallado.', page: null, section: 'Tema B', startOffset: 34, endOffset: 66 }
    ],
    metadata: { extension: 'md', charCount: 66, pageCount: null, hasPageInfo: false, hasSectionInfo: true }
  };

  const editor = createH5PEditor({ storage });
  const generation = createH5PGeneration({
    inspection: { getDocument: (s, id) => (s === sender && id === docId ? doc : undefined) },
    storage,
    dialog: {},
    BrowserWindow: { fromWebContents: () => ({}) },
    app: { getPath: () => dir },
    editor,
    generate: async (_ctx, _key, _ins, _count, opts) => {
      assert.ok(opts.validEvidenceIds instanceof Set);
      assert.equal(opts.validEvidenceIds.has('E1'), true);
      assert.equal(opts.validEvidenceIds.has('E2'), true);
      if (opts.activityType === 'flashcards') {
        return [{ pregunta: '¿Qué cubre Tema A?', respuesta: 'Contenido A', pista: '', evidenciaIds: ['E1'] }];
      }
      return [{
        afirmacion: 'El Tema A aborda Contenido A.',
        esVerdadera: true,
        retroalimentacionCorrecta: 'Correcto según Tema A.',
        retroalimentacionIncorrecta: 'Revisa el apartado Tema A.',
        evidenciaIds: ['E1']
      }];
    }
  });

  const handlers = new Map();
  registerH5PIpcHandlers(
    { handle: (channel, fn) => handlers.set(channel, fn) },
    () => true,
    { inspect: async () => ({}), release: async () => ({}) },
    generation,
    editor
  );

  // 1. Formato MVP (TrueFalse) a través de IPC
  const draft = storage.saveDraft({ courseId: 'unassigned', activityType: 'truefalse', questionCount: 1 });
  const opened = await handlers.get('h5p:open-editor')({ sender }, { draftId: draft.id });
  assert.equal(opened.status, 'ok');

  const generated = await handlers.get('h5p:generate')({ sender }, {
    documentIds: [docId],
    activityType: 'truefalse',
    questionCount: 1,
    instructions: '',
    sessionId: opened.sessionId
  });
  assert.equal(generated.status, 'ok');
  assert.equal(generated.kind, 'editable');
  assert.equal(generated.activity.evidence.fragments[0].section, 'Tema A');
  assert.deepEqual(generated.activity.items[0].evidenceIds, ['E1']);
  assert.deepEqual(generated.evidenceWarnings, []);

  const itemId = generated.activity.items[0].id;

  // Rechaza formato inválido en IPC (INVALID_ARGUMENT) y referencia inexistente en dominio (INVALID_EVIDENCE_REF)
  const badFormat = await handlers.get('h5p:update-editor')({ sender }, {
    sessionId: opened.sessionId,
    expectedRevision: generated.activity.revision,
    operations: [{ type: 'setItemEvidence', itemId, evidenceIds: ['BAD'] }]
  });
  assert.equal(badFormat.code, 'INVALID_ARGUMENT');

  const badRef = await handlers.get('h5p:update-editor')({ sender }, {
    sessionId: opened.sessionId,
    expectedRevision: generated.activity.revision,
    operations: [{ type: 'setItemEvidence', itemId, evidenceIds: ['E99'] }]
  });
  assert.equal(badRef.code, 'INVALID_EVIDENCE_REF');

  // Editar afirmación marca needs_review; luego confirmar evidencia restablece linked y reasignar a E2 actualiza
  const edited = await handlers.get('h5p:update-editor')({ sender }, {
    sessionId: opened.sessionId,
    expectedRevision: generated.activity.revision,
    operations: [{ type: 'setItemText', itemId, field: 'statement', text: 'El Tema A y B se tratan en el documento.' }]
  });
  assert.equal(edited.status, 'ok');
  assert.equal(edited.activity.items[0].evidenceStatus, 'needs_review');
  assert.equal(edited.evidenceWarnings.length, 1);

  const reassigned = await handlers.get('h5p:update-editor')({ sender }, {
    sessionId: opened.sessionId,
    expectedRevision: edited.activity.revision,
    operations: [{ type: 'setItemEvidence', itemId, evidenceIds: ['E1', 'E2'] }]
  });
  assert.equal(reassigned.status, 'ok');
  assert.deepEqual(reassigned.activity.items[0].evidenceIds, ['E1', 'E2']);
  assert.equal(reassigned.activity.items[0].evidenceStatus, 'linked');
  assert.deepEqual(reassigned.evidenceWarnings, []);

  // 2. Formato expandido (Flashcards, H5P-46) ahora entra al editor Paso 3 con trazabilidad editable completa
  const fcDraft = storage.saveDraft({ courseId: 'unassigned', activityType: 'flashcards', questionCount: 1 });
  const fcOpened = await handlers.get('h5p:open-editor')({ sender }, { draftId: fcDraft.id });
  assert.equal(fcOpened.status, 'ok');

  const fcGen = await handlers.get('h5p:generate')({ sender }, {
    documentIds: [docId],
    activityType: 'flashcards',
    questionCount: 1,
    instructions: '',
    sessionId: fcOpened.sessionId
  });
  assert.equal(fcGen.status, 'ok');
  assert.equal(fcGen.kind, 'editable');
  assert.equal(fcGen.activity.evidence.fragments[0].section, 'Tema A');
  assert.deepEqual(fcGen.activity.items[0].evidenceIds, ['E1']);
  assert.equal(fcGen.activity.items[0].evidenceStatus, 'linked');
  assert.deepEqual(fcGen.evidenceWarnings, []);
});
