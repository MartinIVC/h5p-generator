'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const { extractDocumentWithMetadata } = require('../chunker');
const { buildEvidenceMapFromDocuments, buildEvidenceMapFromChunks, resolveItemEvidence } = require('../evidence');
const { validateActivityItemsWithEvidence } = require('../activityValidation');
const { createEditableActivity } = require('../editor/editableActivity');

function makeSyntheticPdf(pages) {
  const objs = [];
  const pageObjNums = pages.map((_, i) => 4 + i * 2);
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  pages.forEach((raw, i) => {
    const safe = String(raw).replace(/[()\\]/g, ch => `\\${ch}`);
    const stream = `BT /F1 8 Tf 36 720 Td (${safe}) Tj ET`;
    const contentNum = 5 + i * 2;
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentNum} 0 R >>`);
    objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  });
  let pdf = '%PDF-1.4\n';
  const offs = [0];
  objs.forEach((o, idx) => { offs.push(Buffer.byteLength(pdf, 'latin1')); pdf += `${idx + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${offs.length}\n0000000000 65535 f \n`;
  offs.slice(1).forEach(off => { pdf += `${String(off).padStart(10, '0')} 00000 n \n`; });
  return Buffer.from(`${pdf}trailer\n<< /Size ${offs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

test('H5P-37 CA-7: evaluación con corpus sintético multi-formato (PDF, MD, XLSX, TXT) verifica respaldo trazable y límites semánticos', async () => {
  // Corpus sintético universitario con matices causales (inspirado en hallazgo H5P-14).
  const pdf = await extractDocumentWithMetadata(
    makeSyntheticPdf([
      'La correlacion observada entre horas de estudio y rendimiento puede asociarse a habitos previos, sin probar causalidad directa.',
      'En pruebas controladas, la practica espaciada mostro mejor retencion a cuatro semanas que el estudio concentrado en una sola noche.'
    ]),
    'metodologia.pdf'
  );
  const md = await extractDocumentWithMetadata(
    Buffer.from('# Evaluacion formativa\n\nLa retroalimentacion oportuna orienta la correccion antes de la calificacion final.\n\n## Rubricas\n\nUna rubrica explicita criterios y niveles de logro observables.'),
    'didactica.md'
  );
  const txt = await extractDocumentWithMetadata(
    Buffer.from('El muestreo aleatorio simple busca reducir el sesgo de seleccion cuando el marco muestral es completo.'),
    'estadistica.txt'
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Estrategia', 'Horizonte'],
    ['Practica espaciada', '4 semanas']
  ]), 'Resultados');
  const xlsx = await extractDocumentWithMetadata(XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }), 'datos.xlsx');

  const fullMap = buildEvidenceMapFromDocuments([
    { name: 'metodologia.pdf', ...pdf },
    { name: 'didactica.md', ...md },
    { name: 'estadistica.txt', ...txt },
    { name: 'datos.xlsx', ...xlsx }
  ]);

  // Verifica procedencia real por tipo de fuente (sin inventar páginas en MD/TXT/XLSX)
  assert.equal(fullMap.evidence.sources.length, 4);
  const pdfFrags = fullMap.evidence.fragments.filter(f => f.documentName === 'metodologia.pdf');
  const mdFrags = fullMap.evidence.fragments.filter(f => f.documentName === 'didactica.md');
  const txtFrags = fullMap.evidence.fragments.filter(f => f.documentName === 'estadistica.txt');
  const xlsxFrags = fullMap.evidence.fragments.filter(f => f.documentName === 'datos.xlsx');

  assert.deepEqual(pdfFrags.map(f => f.page), [1, 2]);
  assert.equal(mdFrags.every(f => f.page === null), true);
  assert.deepEqual(mdFrags.map(f => f.section), ['Evaluacion formativa', 'Rubricas']);
  assert.equal(txtFrags.every(f => f.page === null && f.section === null), true);
  assert.equal(xlsxFrags.every(f => f.page === null && f.section === 'Hoja: Resultados'), true);

  // Caso A: reactivo fiel respaldado en múltiples documentos (PDF p.2 + XLSX Hoja Resultados)
  const faithfulPayload = [
    {
      pregunta: '¿Qué estrategia mostró mayor retención a cuatro semanas en pruebas controladas?',
      opciones: ['Práctica espaciada', 'Estudio concentrado en una noche', 'Lectura pasiva única', 'Memorización sin pausa'],
      respuestaCorrecta: 'Práctica espaciada',
      retroalimentacion: 'Tanto la página 2 de metodologia.pdf como la hoja Resultados de datos.xlsx reportan mejor retención a cuatro semanas con práctica espaciada.',
      evidenciaIds: [pdfFrags[1].id, xlsxFrags[0].id]
    },
    {
      // Caso B (límite semántico CA-2/CA-7): ID sintácticamente válido (E1 existe), pero afirmación extrapola causalidad.
      // La validación estructural acepta el ID porque existe en el contexto; la revisión humana en el editor es indispensable.
      pregunta: '¿Qué demuestra la correlación entre horas de estudio y rendimiento?',
      opciones: ['Causalidad directa garantizada', 'Asociación que no prueba causalidad directa', 'Ausencia de hábitos previos', 'Error de medición'],
      respuestaCorrecta: 'Causalidad directa garantizada',
      retroalimentacion: 'La correlación garantiza causalidad directa.',
      evidenciaIds: [pdfFrags[0].id]
    }
  ];

  const validated = validateActivityItemsWithEvidence('questionset', faithfulPayload, 2, fullMap.validIds);
  assert.equal(validated.items.length, 2);

  const editable = createEditableActivity({
    activityType: 'questionset',
    title: 'Evaluación sintética H5P-37',
    items: validated.items.map((item, i) => ({ ...item, evidenciaIds: validated.evidenceByIndex[i] })),
    evidence: fullMap.evidence
  });

  // En el Caso A, el docente puede verificar ambos fragmentos exactos (PDF p.2 + XLSX Hoja: Resultados)
  const resolvedA = resolveItemEvidence(editable.items[0], editable.evidence);
  assert.equal(resolvedA.validFragments.length, 2);
  assert.equal(resolvedA.validFragments[0].page, 2);
  assert.equal(resolvedA.validFragments[1].section, 'Hoja: Resultados');

  // En el Caso B, el extracto original de p.1 expone inmediatamente la contradicción ("sin probar causalidad directa")
  const resolvedB = resolveItemEvidence(editable.items[1], editable.evidence);
  assert.equal(resolvedB.validFragments.length, 1);
  assert.match(resolvedB.validFragments[0].excerpt, /sin probar causalidad directa/i);

  // Caso C: la misma evidencia funciona vía ruta RAG BM25 (chunks recuperados)
  const ragMap = buildEvidenceMapFromChunks([
    { documentName: 'metodologia.pdf', page: 2, section: null, startOffset: pdfFrags[1].startOffset, endOffset: pdfFrags[1].endOffset, text: pdfFrags[1].excerpt },
    { documentName: 'estadistica.txt', page: null, section: null, startOffset: 0, endOffset: txtFrags[0].excerpt.length, text: txtFrags[0].excerpt }
  ]);
  const ragValidated = validateActivityItemsWithEvidence('truefalse', [{
    afirmacion: 'El muestreo aleatorio simple busca reducir el sesgo de selección cuando el marco muestral es completo.',
    esVerdadera: true,
    retroalimentacionCorrecta: 'Coincide con el apunte estadistica.txt.',
    retroalimentacionIncorrecta: 'Revisa el fragmento sobre muestreo aleatorio simple.',
    evidenciaIds: ['E2']
  }], 1, ragMap.validIds);
  assert.equal(ragValidated.evidenceByIndex[0][0], 'E2');
  assert.equal(ragMap.evidence.fragments[1].page, null);
});
