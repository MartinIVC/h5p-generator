'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const { AcademicStorage } = require('../storage');
const { buildEvidenceMapFromDocuments } = require('../evidence');
const { createEditableActivity, toPackageItems } = require('../editor/editableActivity');
const { applyActivityEdits, confirmActivityReview, getEvidenceWarnings } = require('../editor/activityEdits');
const { buildH5PContent } = require('../h5pBuilder');
const { packH5PFromPrepared } = require('../h5pPacker');

function sampleGeneratedQuestions() {
  return [
    {
      pregunta: '¿Qué produce la fotosíntesis en su fase luminosa?',
      opciones: ['ATP y NADPH', 'Solo glucosa', 'Ácido láctico', 'Etanol'],
      respuestaCorrecta: 'ATP y NADPH',
      retroalimentacion: 'En la fase luminosa se generan ATP y NADPH.',
      evidenciaIds: ['E1']
    },
    {
      pregunta: '¿En qué orgánulo ocurre la fotosíntesis?',
      opciones: ['Cloroplasto', 'Mitocondria', 'Ribosoma', 'Lisosoma'],
      respuestaCorrecta: 'Cloroplasto',
      retroalimentacion: 'Ocurre en los cloroplastos vegetales.',
      evidenciaIds: ['E2']
    }
  ];
}

test('H5P-37 CA-4: editar un elemento marca solo su evidencia como needs_review, conserva otros elementos y permite reasignar o confirmar', () => {
  const built = buildEvidenceMapFromDocuments([
    {
      name: 'biologia.pdf',
      text: 'En la fase luminosa se generan ATP y NADPH.\n\nLa fotosintesis ocurre en los cloroplastos.',
      sections: [
        { text: 'En la fase luminosa se generan ATP y NADPH.', page: 2, section: null, startOffset: 0, endOffset: 43 },
        { text: 'La fotosintesis ocurre en los cloroplastos.', page: 3, section: null, startOffset: 45, endOffset: 88 }
      ],
      metadata: { pageCount: 3, hasPageInfo: true, hasSectionInfo: false }
    }
  ]);

  const activity = createEditableActivity({
    activityType: 'questionset',
    title: 'Fotosíntesis',
    items: sampleGeneratedQuestions(),
    evidence: built.evidence
  });

  assert.equal(activity.evidence.fragments.length, 2);
  assert.deepEqual(activity.items[0].evidenceIds, ['E1']);
  assert.equal(activity.items[0].evidenceStatus, 'linked');
  assert.deepEqual(activity.items[1].evidenceIds, ['E2']);
  assert.equal(activity.items[1].evidenceStatus, 'linked');
  assert.deepEqual(getEvidenceWarnings(activity), []);

  // Editar pregunta 1 -> solo pregunta 1 pasa a needs_review; pregunta 2 sigue linked intacta.
  const edited = applyActivityEdits(activity, [
    { type: 'setItemText', itemId: activity.items[0].id, field: 'question', text: '¿Qué moléculas energéticas genera la fase luminosa?' }
  ]);
  assert.equal(edited.items[0].evidenceStatus, 'needs_review');
  assert.deepEqual(edited.items[0].evidenceIds, ['E1'], 'no borra las referencias previas');
  assert.equal(edited.items[1].evidenceStatus, 'linked');
  assert.deepEqual(edited.items[1].evidenceIds, ['E2']);
  assert.deepEqual(getEvidenceWarnings(edited), [{ itemId: edited.items[0].id, code: 'NEEDS_REVIEW' }]);

  // Reordenar conserva referencias y estados.
  const moved = applyActivityEdits(edited, [{ type: 'moveItem', itemId: edited.items[1].id, index: 0 }]);
  assert.equal(moved.items[0].id, activity.items[1].id);
  assert.equal(moved.items[0].evidenceStatus, 'linked');
  assert.equal(moved.items[1].evidenceStatus, 'needs_review');

  // Añadir nueva pregunta nace con evidencia insuficiente.
  const withAdded = applyActivityEdits(moved, [{ type: 'addItem' }]);
  assert.deepEqual(withAdded.items[2].evidenceIds, []);
  assert.equal(withAdded.items[2].evidenceStatus, 'insufficient');

  // Confirmar evidencia vigente y reasignar en la nueva pregunta.
  const confirmedEv = applyActivityEdits(withAdded, [
    { type: 'confirmItemEvidence', itemId: withAdded.items[1].id },
    { type: 'setItemEvidence', itemId: withAdded.items[2].id, evidenceIds: ['E1', 'E2'] }
  ]);
  assert.equal(confirmedEv.items[1].evidenceStatus, 'linked');
  assert.deepEqual(confirmedEv.items[2].evidenceIds, ['E1', 'E2']);
  assert.equal(confirmedEv.items[2].evidenceStatus, 'linked');
  assert.deepEqual(getEvidenceWarnings(confirmedEv), []);

  // Rechaza reasignación con ID inexistente en el catálogo.
  assert.throws(
    () => applyActivityEdits(confirmedEv, [{ type: 'setItemEvidence', itemId: confirmedEv.items[0].id, evidenceIds: ['E99'] }]),
    err => err.code === 'INVALID_EVIDENCE_REF'
  );
});

test('H5P-37 CA-5: evidencia persiste localmente (0600), sobrevive sin .h5p y queda totalmente excluida de backups y del .h5p exportado', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h5p37-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const storeFile = path.join(dir, 'academic_store.json');
  const storage = new AcademicStorage(storeFile);
  const SECRET_EXCERPT = 'EXTRACTO_PRIVADO_CONFIDENCIAL_SOLO_LOCAL_987654';
  const built = buildEvidenceMapFromDocuments([
    { name: 'privado.txt', text: `${SECRET_EXCERPT} En la fase luminosa se generan ATP y NADPH.\n\nLa fotosintesis ocurre en los cloroplastos.` }
  ]);

  const activity = createEditableActivity({
    activityType: 'questionset',
    title: 'Guía privada',
    items: sampleGeneratedQuestions().map(item => ({ ...item, evidenciaIds: ['E1'] })),
    evidence: built.evidence
  });
  const source = { activityType: 'questionset', questionCount: 2, title: 'Guía privada', instructions: '' };

  const draft = storage.saveDraft({ courseId: 'unassigned', activityType: 'questionset', questionCount: 2, prompt: '', files: [{ name: 'privado.txt' }] });
  storage.saveEditorialDraft(draft.id, { activity, source });

  // El archivo editorial en disco tiene permisos 0600 y conserva evidencia al reabrir.
  const editorialFiles = fs.readdirSync(path.join(dir, 'editorial')).filter(f => f.endsWith('.json'));
  assert.equal(editorialFiles.length, 1);
  if (process.platform !== 'win32') {
    const mode = fs.statSync(path.join(dir, 'editorial', editorialFiles[0])).mode & 0o777;
    assert.equal(mode, 0o600);
  }
  const reopenedDraft = storage.getEditorialDraft(draft.id);
  assert.equal(reopenedDraft.activity.evidence.fragments[0].excerpt.includes(SECRET_EXCERPT), true);

  // Confirmar, proyectar y empaquetar .h5p
  const confirmed = confirmActivityReview(reopenedDraft.activity);
  const projected = toPackageItems(confirmed);
  assert.equal(projected.some(item => Object.hasOwn(item, 'evidenceIds') || Object.hasOwn(item, 'evidenciaIds')), false);

  const builtH5P = await buildH5PContent('questionset', projected, { title: confirmed.title, reviewed: true });
  const { bytes: zipBuffer } = await packH5PFromPrepared(builtH5P);
  const zip = await JSZip.loadAsync(zipBuffer);
  const h5pJson = await zip.file('h5p.json').async('string');
  const contentJson = await zip.file('content/content.json').async('string');
  assert.equal(h5pJson.includes(SECRET_EXCERPT), false, 'h5p.json no debe contener extractos privados');
  assert.equal(contentJson.includes(SECRET_EXCERPT), false, 'content.json no debe contener extractos privados');
  assert.equal(contentJson.includes('evidenceIds'), false);
  assert.equal(contentJson.includes('evidenciaIds'), false);

  // Guardar proyecto exportado y reabrir aunque no exista archivo físico .h5p
  const project = storage.saveExportedProject({
    title: 'Guía privada',
    courseId: 'unassigned',
    h5pType: 'Cuestionario (H5P.QuestionSet)',
    filePath: path.join(dir, 'no-existe.h5p'),
    sourceFiles: [{ name: 'privado.txt' }],
    fileSizeBytes: zipBuffer.length
  }, { activity: confirmed, source });

  // Ni academic_store.json ni exportBackup contienen extractos privados ni evidencia interna.
  const rawStoreJson = fs.readFileSync(storeFile, 'utf8');
  assert.equal(rawStoreJson.includes(SECRET_EXCERPT), false, 'academic_store.json no debe guardar extractos');
  const backupJson = JSON.stringify(storage.createBackupPayload());
  assert.equal(backupJson.includes(SECRET_EXCERPT), false, 'backup transportable no debe incluir extractos');
  assert.equal(backupJson.includes('editorialRef'), false);

  // Reabrir proyecto sin .h5p en disco recupera la evidencia persistida.
  const reopenedProject = storage.openProjectDraft(project.id);
  assert.equal(reopenedProject.activity.evidence.fragments[0].documentName, 'privado.txt');
  assert.deepEqual(reopenedProject.activity.items[0].evidenceIds, ['E1']);
});
