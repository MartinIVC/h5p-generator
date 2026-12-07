'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { EDITABLE_ACTIVITY_TYPES } = require('../editor/formatAdapters');
const { createEditableActivity } = require('../editor/editableActivity');
const Adapters = require('../../frontend/js/editor/editorAdapters');
const State = require('../../frontend/js/editor/editorState');
const Forms = require('../../frontend/js/editor/editorForms');
const Regen = require('../../frontend/js/editor/editorRegeneration');

const SAMPLE_ITEMS = {
  questionset: [
    { pregunta: '¿Qué es HTTP?', opciones: ['Protocolo web', 'Lenguaje', 'Disco', 'Monitor'], respuestaCorrecta: 'Protocolo web', retroalimentacion: 'Protocolo de aplicación.' }
  ],
  multichoice: [
    { pregunta: '¿Qué es TLS?', opciones: ['Cifrado', 'Audio', 'Video', 'Fuente'], respuestaCorrecta: 'Cifrado', retroalimentacion: 'Cifra comunicaciones.' }
  ],
  truefalse: [
    { afirmacion: 'TCP es confiable.', esVerdadera: true, retroalimentacionCorrecta: 'Correcto.', retroalimentacionIncorrecta: 'Sí lo es.' }
  ],
  singlechoiceset: [
    { pregunta: '¿Puerto HTTPS?', opciones: ['443', '80', '21', '22'], respuestaCorrecta: '443' }
  ],
  blanks: [
    { textoAntes: 'El puerto', respuesta: '443', textoDespues: 'es de HTTPS.', pista: 'Seguro' }
  ],
  dragtext: [
    { textoAntes: 'El protocolo', palabra: 'TCP', textoDespues: 'ordena segmentos.', pista: '' }
  ],
  summary: [
    { afirmacionCorrecta: 'DNS resuelve dominios.', distractores: ['DNS cifra discos.', 'DNS compila Java.'], pista: '' }
  ],
  sortparagraphs: [
    { parrafo: 'Paso 1: solicitud DNS.' },
    { parrafo: 'Paso 2: saludo TLS.' },
    { parrafo: 'Paso 3: respuesta HTTP.' }
  ],
  crossword: [
    { pista: 'Protocolo web', palabra: 'HTTP' },
    { pista: 'Transporte confiable', palabra: 'PROTOCOLO' }
  ],
  findthewords: [
    { palabra: 'protocolo' },
    { palabra: 'servidor' },
    { palabra: 'cifrado' }
  ],
  accordion: [
    { titulo: 'HTTP', explicacion: 'Protocolo cliente-servidor.' }
  ],
  flashcards: [
    { pregunta: '¿Qué hace DNS?', respuesta: 'Resuelve dominios', pista: 'Nombres' }
  ]
};

test('H5P-46 UI: editorForms renderiza los 12 formatos con botón Regenerar elemento, controles específicos y límites de cardinalidad', () => {
  for (const type of EDITABLE_ACTIVITY_TYPES) {
    const adapter = Adapters.getAdapter(type);
    const activity = createEditableActivity({
      activityType: type,
      title: `Demo ${type}`,
      items: SAMPLE_ITEMS[type]
    });
    const state = State.createEditorState({ sessionId: 'sess-1', activity });
    const html = Forms.renderEditorTemplate(state);

    // Todos los 12 formatos incluyen el botón de regenerar elemento y su campo principal
    assert.match(html, /id="btn-editor-regenerate-item"/, `${type} incluye botón regenerar`);
    const primaryId = adapter.primaryFieldSelector.replace(/^#/, '');
    assert.ok(html.includes(`id="${primaryId}"`), `${type} renderiza campo principal ${primaryId}`);

    if (adapter.isMultiItem) {
      assert.match(html, /class="editor-question-sidebar"/, `${type} muestra barra lateral multi-ítem`);
      assert.match(html, /id="btn-editor-add-item"/, `${type} muestra + Añadir`);
      if (activity.items.length <= adapter.minCount) {
        assert.match(html, /id="btn-editor-remove-item"[^>]*disabled/, `${type} deshabilita Eliminar en mínimo ${adapter.minCount}`);
      }
    } else {
      assert.doesNotMatch(html, /class="editor-question-sidebar"/, `${type} es formato de 1 elemento sin barra lateral`);
    }
  }

  // Controles específicos clave
  const blanksHtml = Forms.renderEditorTemplate(State.createEditorState({
    sessionId: 's', activity: createEditableActivity({ activityType: 'blanks', title: 'B', items: SAMPLE_ITEMS.blanks })
  }));
  assert.match(blanksHtml, /id="editor-cloze-preview"/);
  assert.match(blanksHtml, /class="editor-cloze-blank">443<\/mark>/);

  const summaryHtml = Forms.renderEditorTemplate(State.createEditorState({
    sessionId: 's', activity: createEditableActivity({ activityType: 'summary', title: 'S', items: SAMPLE_ITEMS.summary })
  }));
  assert.match(summaryHtml, /id="btn-editor-add-distractor"/);

  const cwHtml = Forms.renderEditorTemplate(State.createEditorState({
    sessionId: 's', activity: createEditableActivity({ activityType: 'crossword', title: 'C', items: SAMPLE_ITEMS.crossword })
  }));
  assert.match(cwHtml, /id="editor-word-normalized-preview">En cuadrícula: HTTP</);
  assert.doesNotMatch(cwHtml, /id="btn-editor-move-up"/);
  assert.doesNotMatch(cwHtml, /id="btn-editor-move-down"/);

  const ftwState = State.createEditorState({
    sessionId: 's', activity: createEditableActivity({ activityType: 'findthewords', title: 'Sopa', items: SAMPLE_ITEMS.findthewords })
  });
  ftwState.isCompact = true;
  const ftwHtml = Forms.renderEditorTemplate(ftwState);
  assert.doesNotMatch(ftwHtml, /id="btn-editor-move-up"/);
  assert.match(ftwHtml, /class="editor-compact-pill is-active"/);
  assert.equal(Forms.COMPACT_BREAKPOINT_PX, 560);

  const scsHtml = Forms.renderEditorTemplate(State.createEditorState({
    sessionId: 's', activity: createEditableActivity({ activityType: 'singlechoiceset', title: 'SC', items: SAMPLE_ITEMS.singlechoiceset })
  }));
  assert.doesNotMatch(scsHtml, /id="editor-feedback"/);
});

test('H5P-46 UI: editorState valida errores locales y getFirstIssueTarget apunta a selectores existentes en todos los formatos', () => {
  // Crossword desconectado apunta a #editor-word del elemento desconectado
  const cw = createEditableActivity({
    activityType: 'crossword',
    title: 'Crucigrama',
    items: [
      { pista: 'Astro', palabra: 'SOL' },
      { pista: 'Estrella', palabra: 'SOLAR' }
    ]
  });
  const editedCw = State.applyOptimisticOperation(cw, { type: 'setItemText', itemId: cw.items[1].id, field: 'word', text: 'TREN' }).activity;
  const cwState = State.createEditorState({ sessionId: 's', activity: editedCw });
  assert.ok(cwState.issues.some(i => i.code === 'DISCONNECTED_WORDS'));
  const target = State.getFirstIssueTarget(cwState);
  assert.equal(target.selector, '#editor-word');
  assert.equal(target.itemId, cw.items[1].id);

  // Blanks con asterisco apunta a #editor-cloze-target
  const blanks = createEditableActivity({ activityType: 'blanks', title: 'Blanks', items: SAMPLE_ITEMS.blanks });
  const badBlanks = State.applyOptimisticOperation(blanks, { type: 'setItemText', itemId: blanks.items[0].id, field: 'answer', text: 'a*b' }).activity;
  const blanksState = State.createEditorState({ sessionId: 's', activity: badBlanks });
  assert.equal(State.getFirstIssueTarget(blanksState).selector, '#editor-cloze-target');
});

test('H5P-46 UI: editorRegeneration renderiza configuración (con/sin fuentes), progreso, comparación diff y escapa HTML', () => {
  const missingSourcesHtml = Regen.renderRegenConfigHtml({
    activityType: 'flashcards',
    itemIndex: 0,
    totalCount: 3,
    activeSourceNames: [],
    rememberedSourceFiles: [{ name: 'guia<1>.pdf' }],
    errorMessage: 'Sin coincidencias',
    allowGlobalFallback: true
  });
  assert.match(missingSourcesHtml, /id="btn-regen-attach-files"/);
  assert.match(missingSourcesHtml, /guia&lt;1&gt;\.pdf/);
  assert.match(missingSourcesHtml, /id="btn-regen-retry-global"/);

  const readySourcesHtml = Regen.renderRegenConfigHtml({
    activityType: 'summary',
    itemIndex: 1,
    totalCount: 4,
    activeSourceNames: ['clase.pdf'],
    itemInstructions: 'Más breve'
  });
  assert.match(readySourcesHtml, /clase\.pdf/);
  assert.doesNotMatch(readySourcesHtml, /id="btn-regen-attach-files"/);

  const progressHtml = Regen.renderRegenProgressHtml('Generando alternativa…');
  assert.match(progressHtml, /Generando alternativa…/);

  const compareHtml = Regen.renderRegenComparisonHtml({
    activityType: 'crossword',
    itemIndex: 0,
    totalCount: 2,
    currentItem: { clue: 'Pista vieja <script>', word: 'HTTP' },
    proposedItem: { clue: 'Pista nueva', word: 'HTTPS' },
    proposedEvidence: [{ id: 'E1', documentName: 'redes.pdf', page: 3, section: null, startOffset: 0, endOffset: 50, excerpt: 'HTTPS usa TLS.' }]
  });
  assert.match(compareHtml, /Pista vieja &lt;script&gt;/);
  assert.doesNotMatch(compareHtml, /<script>/);
  assert.match(compareHtml, /Modificado/);
  assert.match(compareHtml, /redes\.pdf/);
  assert.match(compareHtml, /Pág\. 3/);
});
