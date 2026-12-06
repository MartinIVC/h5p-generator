'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const JSZip = require('jszip');

const { EDITABLE_ACTIVITY_TYPES, getFormatAdapter } = require('../editor/formatAdapters');
const { createEditableActivity, toPackageItems } = require('../editor/editableActivity');
const { applyActivityEdits, getActivityIssues, confirmActivityReview, replaceActivityItem } = require('../editor/activityEdits');
const { buildH5PContent } = require('../h5pBuilder');
const { packH5PPackage } = require('../h5pPacker');
const { validateH5PPackage } = require('../h5pTemplates');
const { buildEvidenceMapFromDocuments } = require('../evidence');

const SAMPLE_EVIDENCE = buildEvidenceMapFromDocuments([
  {
    name: 'unidad1.pdf',
    text: 'Fragmento confidencial sobre protocolos de red y diseño H5P.\n\nSegundo fragmento privado sobre arquitectura cliente-servidor.',
    sections: [
      { text: 'Fragmento confidencial sobre protocolos de red y diseño H5P.', page: 2, section: null, startOffset: 0, endOffset: 60 },
      { text: 'Segundo fragmento privado sobre arquitectura cliente-servidor.', page: 5, section: null, startOffset: 62, endOffset: 124 }
    ]
  }
]).evidence;

const SAMPLE_GENERATED = {
  questionset: [
    { pregunta: '¿Qué caracteriza a HTTP?', opciones: ['Sin estado', 'Binario fijo', 'Solo local', 'Sin cabeceras'], respuestaCorrecta: 'Sin estado', retroalimentacion: 'HTTP no conserva estado por defecto.', evidenciaIds: ['E1'] },
    { pregunta: '¿Qué puerto usa HTTPS por defecto?', opciones: ['443', '21', '25', '110'], respuestaCorrecta: '443', retroalimentacion: 'HTTPS utiliza el puerto TCP 443.', evidenciaIds: ['E2'] }
  ],
  multichoice: [
    { pregunta: '¿Qué garantiza TLS?', opciones: ['Cifrado en tránsito', 'Compresión ZIP', 'Planificación CPU', 'Paginación'], respuestaCorrecta: 'Cifrado en tránsito', retroalimentacion: 'TLS cifra las comunicaciones en red.', evidenciaIds: ['E1'] }
  ],
  truefalse: [
    { afirmacion: 'TCP garantiza entrega ordenada de paquetes.', esVerdadera: true, retroalimentacionCorrecta: 'Correcto, TCP usa acuses de recibo.', retroalimentacionIncorrecta: 'TCP sí garantiza entrega ordenada.', evidenciaIds: ['E1'] }
  ],
  singlechoiceset: [
    { pregunta: '¿Qué sigla designa el sistema de nombres de dominio?', opciones: ['DNS', 'FTP', 'SSH', 'ARP'], respuestaCorrecta: 'DNS', evidenciaIds: ['E1'] },
    { pregunta: '¿Qué protocolo envía correo saliente?', opciones: ['SMTP', 'DHCP', 'ICMP', 'NTP'], respuestaCorrecta: 'SMTP', evidenciaIds: ['E2'] }
  ],
  blanks: [
    { textoAntes: 'El protocolo', respuesta: 'HTTPS', textoDespues: 'protege el tráfico web con TLS.', pista: 'Versión segura de HTTP', evidenciaIds: ['E1'] },
    { textoAntes: 'El servicio', respuesta: 'DNS', textoDespues: 'traduce nombres a direcciones IP.', pista: '', evidenciaIds: ['E2'] }
  ],
  dragtext: [
    { textoAntes: 'La capa de', respuesta: undefined, palabra: 'transporte', textoDespues: 'gestiona segmentos TCP y UDP.', pista: 'Capa 4', evidenciaIds: ['E1'] },
    { textoAntes: 'El enrutador opera en la capa de', palabra: 'red', textoDespues: 'mediante direcciones IP.', pista: '', evidenciaIds: ['E2'] }
  ],
  summary: [
    { afirmacionCorrecta: 'TLS autentica al servidor y cifra los datos.', distractores: ['TLS reemplaza a DNS en toda la red.', 'TLS impide usar HTML5 en navegadores.'], pista: 'Seguridad web', evidenciaIds: ['E1'] },
    { afirmacionCorrecta: 'TCP reenvía segmentos perdidos en tránsito.', distractores: ['TCP descarta los acuses de recibo.', 'TCP funciona únicamente por radiofrecuencia.'], pista: '', evidenciaIds: ['E2'] }
  ],
  sortparagraphs: [
    { parrafo: '1. El navegador resuelve el dominio mediante DNS.', evidenciaIds: ['E1'] },
    { parrafo: '2. Se establece el saludo TLS sobre TCP.', evidenciaIds: ['E1'] },
    { parrafo: '3. Se envía la solicitud HTTP y se recibe la respuesta.', evidenciaIds: ['E2'] }
  ],
  crossword: [
    { pista: 'Protocolo seguro sobre TLS.', palabra: 'HTTPS', evidenciaIds: ['E1'] },
    { pista: 'Protocolo de transporte confiable.', palabra: 'PROTOCOLO', evidenciaIds: ['E2'] }
  ],
  findthewords: [
    { palabra: 'protocolo', evidenciaIds: ['E1'] },
    { palabra: 'servidor', evidenciaIds: ['E1'] },
    { palabra: 'cifrado', evidenciaIds: ['E2'] }
  ],
  accordion: [
    { titulo: 'Protocolo HTTP', explicacion: 'Define peticiones y respuestas entre cliente y servidor web.', evidenciaIds: ['E1'] },
    { titulo: 'Protocolo TLS', explicacion: 'Proporciona confidencialidad e integridad sobre la red.', evidenciaIds: ['E2'] }
  ],
  flashcards: [
    { pregunta: '¿Qué función cumple DNS?', respuesta: 'Resolver nombres de dominio a IP', pista: 'Directorio de internet', evidenciaIds: ['E1'] },
    { pregunta: '¿Qué puerto estándar usa HTTP?', respuesta: '80', pista: 'Menor que 443', evidenciaIds: ['E2'] }
  ]
};

// Asegura que dragtext no lleve campo extra undefined
SAMPLE_GENERATED.dragtext.forEach(item => { delete item.respuesta; });

test('H5P-46: los 12 formatos completan roundtrip create → edit → confirm → toPackageItems → buildH5P → pack → validate sin filtrar evidencia', async () => {
  assert.equal(EDITABLE_ACTIVITY_TYPES.length, 12);

  for (const type of EDITABLE_ACTIVITY_TYPES) {
    const adapter = getFormatAdapter(type);
    const created = createEditableActivity({
      activityType: type,
      title: `Actividad ${type} editada`,
      items: SAMPLE_GENERATED[type],
      evidence: SAMPLE_EVIDENCE
    });
    assert.equal(created.activityType, type);
    assert.equal(getActivityIssues(created).length, 0, `${type} inicial sin errores`);
    assert.equal(created.items[0].evidenceStatus, 'linked');

    // Edición básica específica por formato
    const firstId = created.items[0].id;
    let edited = applyActivityEdits(created, [{ type: 'setTitle', title: `Título final ${type}` }]);
    if (type === 'summary') {
      // Añadir 3er distractor, editarlo y quitarlo de vuelta a 2 o mantenerlo en 3
      edited = applyActivityEdits(edited, [{ type: 'addDistractor', itemId: firstId }]);
      const addedDistId = edited.items[0].distractors[2].id;
      edited = applyActivityEdits(edited, [{ type: 'setOptionText', itemId: firstId, optionId: addedDistId, text: 'TLS solo cifra imágenes locales.' }]);
      assert.equal(edited.items[0].distractors.length, 3);
    } else if (type === 'blanks') {
      edited = applyActivityEdits(edited, [{ type: 'setItemText', itemId: firstId, field: 'tip', text: 'Pista ajustada' }]);
    } else if (type === 'dragtext') {
      edited = applyActivityEdits(edited, [{ type: 'setItemText', itemId: firstId, field: 'tip', text: 'Pista de capa 4' }]);
    } else if (type === 'crossword') {
      edited = applyActivityEdits(edited, [{ type: 'setItemText', itemId: firstId, field: 'word', text: 'código' }]);
      // 'código' -> CODIGO comparte O con PROTOCOLO
      assert.equal(getActivityIssues(edited).length, 0, 'crossword normaliza tildes y mantiene conectividad');
    } else if (type === 'findthewords') {
      edited = applyActivityEdits(edited, [{ type: 'setItemText', itemId: firstId, field: 'word', text: 'Cañón' }]);
    } else if (type === 'sortparagraphs') {
      edited = applyActivityEdits(edited, [{ type: 'moveItem', itemId: firstId, index: 1 }]);
    } else if (type === 'accordion') {
      edited = applyActivityEdits(edited, [{ type: 'setItemText', itemId: firstId, field: 'explanation', text: 'Explicación revisada por el docente.' }]);
    } else if (type === 'flashcards') {
      edited = applyActivityEdits(edited, [{ type: 'setItemText', itemId: firstId, field: 'answer', text: 'Traducir nombres a IP' }]);
    }

    if (adapter.isMultiItem) {
      // Probar addItem y removeItem respetando límites
      const withExtra = applyActivityEdits(edited, [{ type: 'addItem' }]);
      assert.equal(withExtra.items.length, edited.items.length + 1, `${type} permite addItem`);
      const removed = applyActivityEdits(withExtra, [{ type: 'removeItem', itemId: withExtra.items[withExtra.items.length - 1].id }]);
      assert.equal(removed.items.length, edited.items.length, `${type} permite removeItem`);
      edited = removed;
    }

    const confirmed = confirmActivityReview(edited);
    assert.equal(confirmed.reviewedRevision, confirmed.revision);

    const projected = toPackageItems(confirmed);
    assert.equal(projected.length, confirmed.items.length);
    for (const item of projected) {
      assert.equal(Object.hasOwn(item, 'evidenciaIds'), false, `${type} no exporta evidenciaIds`);
      assert.equal(Object.hasOwn(item, 'evidenceIds'), false, `${type} no exporta evidenceIds`);
    }

    const built = await buildH5PContent(type, projected, { title: confirmed.title, reviewed: true });
    const packed = await packH5PPackage(type, projected, { title: confirmed.title, reviewed: true });
    const buffer = Buffer.from(packed.bytes);
    const validation = await validateH5PPackage(buffer);
    assert.equal(validation.valid, true, `${type} paquete válido: ${JSON.stringify(validation.errors)}`);

    const zip = await JSZip.loadAsync(buffer);
    const contentJson = await zip.file('content/content.json').async('string');
    assert.equal(contentJson.includes('Fragmento confidencial'), false, `${type} no filtra extractos en content.json`);
    assert.equal(contentJson.includes('evidenceIds'), false, `${type} no filtra evidenceIds en content.json`);
    assert.equal(built.metadata.title, `Título final ${type}`);
  }
});

test('H5P-46: valida caracteres reservados, conectividad de crucigrama, duplicados y límites mínimos por formato', () => {
  // Blanks: asterisco prohibido + contexto vacío
  const blanks = createEditableActivity({ activityType: 'blanks', items: SAMPLE_GENERATED.blanks });
  const badBlanks = applyActivityEdits(blanks, [
    { type: 'setItemText', itemId: blanks.items[0].id, field: 'textBefore', text: '' },
    { type: 'setItemText', itemId: blanks.items[0].id, field: 'textAfter', text: '' },
    { type: 'setItemText', itemId: blanks.items[0].id, field: 'answer', text: 'HTTP*S' }
  ]);
  const blankIssues = getActivityIssues(badBlanks);
  assert.ok(blankIssues.some(i => i.code === 'BLANK_CONTEXT_REQUIRED'));
  assert.ok(blankIssues.some(i => i.code === 'FORBIDDEN_CHAR' && i.field === 'answer'));

  // Crossword: palabras desconectadas -> DISCONNECTED_WORDS; mínimo 2 palabras
  const cw = createEditableActivity({ activityType: 'crossword', items: SAMPLE_GENERATED.crossword });
  assert.throws(() => applyActivityEdits(cw, [{ type: 'removeItem', itemId: cw.items[0].id }]), err => err.code === 'ITEM_COUNT');
  const disconnectedCw = applyActivityEdits(cw, [
    { type: 'setItemText', itemId: cw.items[0].id, field: 'word', text: 'SOL' },
    { type: 'setItemText', itemId: cw.items[1].id, field: 'word', text: 'TREN' }
  ]);
  const cwIssues = getActivityIssues(disconnectedCw);
  assert.ok(cwIssues.some(i => i.code === 'DISCONNECTED_WORDS'));

  // Reconectar cambiando TREN -> LUNA (comparte 'L' con SOL)
  const reconnectedCw = applyActivityEdits(disconnectedCw, [
    { type: 'setItemText', itemId: cw.items[1].id, field: 'word', text: 'LUNA' }
  ]);
  assert.equal(getActivityIssues(reconnectedCw).length, 0);

  // Summary: mínimo 2, máximo 3 distractores y no puede duplicar afirmación correcta
  const sum = createEditableActivity({ activityType: 'summary', items: SAMPLE_GENERATED.summary });
  assert.throws(
    () => applyActivityEdits(sum, [{ type: 'removeDistractor', itemId: sum.items[0].id, optionId: sum.items[0].distractors[0].id }]),
    err => err.code === 'ITEM_COUNT'
  );
  const sum3 = applyActivityEdits(sum, [{ type: 'addDistractor', itemId: sum.items[0].id }]);
  assert.throws(
    () => applyActivityEdits(sum3, [{ type: 'addDistractor', itemId: sum.items[0].id }]),
    err => err.code === 'ITEM_COUNT'
  );
  const dupSum = applyActivityEdits(sum, [
    { type: 'setOptionText', itemId: sum.items[0].id, optionId: sum.items[0].distractors[0].id, text: sum.items[0].correctStatement }
  ]);
  assert.ok(getActivityIssues(dupSum).some(i => i.code === 'DUPLICATE_OPTION' && i.field === 'correctStatement'));

  // SortParagraphs: mínimo 3 párrafos y detección de duplicados
  const sp = createEditableActivity({ activityType: 'sortparagraphs', items: SAMPLE_GENERATED.sortparagraphs });
  assert.throws(() => applyActivityEdits(sp, [{ type: 'removeItem', itemId: sp.items[0].id }]), err => err.code === 'ITEM_COUNT');
  const dupSp = applyActivityEdits(sp, [
    { type: 'setItemText', itemId: sp.items[1].id, field: 'paragraph', text: sp.items[0].paragraph }
  ]);
  assert.ok(getActivityIssues(dupSp).some(i => i.code === 'DUPLICATE_ITEM' && i.field === 'paragraph'));
});

test('H5P-46: replaceActivityItem reemplaza solo el elemento destino, fusiona evidencia H5P-37 y preserva el resto intacto', () => {
  const base = createEditableActivity({
    activityType: 'flashcards',
    title: 'Repaso Redes',
    items: SAMPLE_GENERATED.flashcards,
    evidence: SAMPLE_EVIDENCE
  });
  const confirmed = confirmActivityReview(base);
  const firstId = confirmed.items[0].id;
  const secondId = confirmed.items[1].id;

  const replacement = {
    id: secondId,
    question: '¿Qué puerto usa SSH por defecto?',
    answer: '22',
    tip: 'Acceso remoto seguro'
  };
  const incomingEvidence = buildEvidenceMapFromDocuments([
    {
      name: 'unidad2.pdf',
      text: 'SSH opera en el puerto 22 con cifrado.',
      sections: [
        { text: 'SSH opera en el puerto 22 con cifrado.', page: 7, section: 'SSH', startOffset: 200, endOffset: 238 }
      ]
    }
  ]).evidence;

  const next = replaceActivityItem(confirmed, secondId, replacement, {
    incomingEvidence,
    incomingEvidenceIds: ['E1']
  });

  assert.equal(next.revision, confirmed.revision + 1);
  assert.equal(next.reviewedRevision, null);
  // Primer elemento completamente intacto
  assert.deepEqual(next.items[0], confirmed.items[0]);
  assert.equal(next.items[0].evidenceStatus, 'linked');
  // Segundo elemento reemplazado y marcado needs_review con el nuevo ID de evidencia fusionado (E3)
  assert.equal(next.items[1].id, secondId);
  assert.equal(next.items[1].question, '¿Qué puerto usa SSH por defecto?');
  assert.equal(next.items[1].evidenceStatus, 'needs_review');
  assert.deepEqual(next.items[1].evidenceIds, ['E3']);
  assert.equal(next.evidence.fragments.length, 3);
  assert.equal(next.evidence.fragments[2].id, 'E3');
  assert.equal(next.evidence.fragments[2].documentName, 'unidad2.pdf');
});
