'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('xlsx');
const JSZip = require('jszip');
const { extractDocumentFromBuffer, extractTextFromBuffer } = require('../chunker');
const {
  MAX_EXCERPT_CHARS,
  buildEvidenceMapFromDocuments,
  buildEvidenceMapFromChunks,
  compactEvidenceCatalogForStorage,
  isValidEvidenceEnvelope,
  resolveItemEvidence,
  buildReadOnlyTraceability
} = require('../evidence');

function makeMultiPagePdf(pageTexts) {
  // Construye un PDF 1.4 válido multipágina sin dependencias externas.
  const objects = [];
  // 1: Catalog, 2: Pages, 3: Font
  const pageObjNums = pageTexts.map((_, i) => 4 + i * 2);
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pageTexts.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  pageTexts.forEach((rawText, i) => {
    const safe = String(rawText).replace(/[()\\]/g, ch => `\\${ch}`);
    const content = `BT /F1 14 Tf 72 720 Td (${safe}) Tj ET`;
    const contentObjNum = 5 + i * 2;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentObjNum} 0 R >>`);
    objects.push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
  });

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, idx) => {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(off => { pdf += `${String(off).padStart(10, '0')} 00000 n \n`; });
  return Buffer.from(`${pdf}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`, 'latin1');
}

test('H5P-37 CA-1: buildEvidenceMapFromDocuments integra el contrato de H5P-20 (PDF, MD, XLSX, PPTX y TXT sin inventar páginas)', async () => {
  const pdfBuf = makeMultiPagePdf([
    'Primera pagina sobre redes neuronales.',
    'Segunda pagina sobre retropropagacion del error.'
  ]);
  const pdfDoc = await extractDocumentFromBuffer(pdfBuf, 'redes.pdf');
  assert.equal(pdfDoc.numPages, 2);
  assert.equal(pdfDoc.sections.length, 2);
  assert.equal(pdfDoc.sections[0].kind, 'page');
  assert.equal(await extractTextFromBuffer(pdfBuf, 'redes.pdf'), pdfDoc.fullText);

  const pdfMap = buildEvidenceMapFromDocuments([pdfDoc]);
  assert.equal(pdfMap.evidence.sources[0].hasPageInfo, true);
  assert.equal(pdfMap.evidence.sources[0].pageCount, 2);
  assert.deepEqual(pdfMap.evidence.fragments.map(f => f.page), [1, 2]);
  assert.equal(pdfMap.evidence.fragments[0].section, null);

  const txtBuf = Buffer.from('Apunte plano sin paginas.\n\nSegundo parrafo sobre estadistica descriptiva.');
  const txtDoc = await extractDocumentFromBuffer(txtBuf, 'apunte.txt');
  const txtMap = buildEvidenceMapFromDocuments([txtDoc]);
  assert.equal(txtMap.evidence.sources[0].hasPageInfo, false);
  assert.equal(txtMap.evidence.sources[0].pageCount, null);
  assert.equal(txtMap.evidence.fragments[0].page, null);
  assert.equal(txtMap.evidence.fragments[0].section, null);

  const mdBuf = Buffer.from('# Unidad 1\n\nLa fotosintesis ocurre en cloroplastos.\n\n## Fase luminosa\n\nSe produce ATP y NADPH.');
  const mdDoc = await extractDocumentFromBuffer(mdBuf, 'biologia.md');
  const mdMap = buildEvidenceMapFromDocuments([mdDoc]);
  assert.equal(mdMap.evidence.sources[0].hasPageInfo, false);
  assert.equal(mdMap.evidence.sources[0].hasSectionInfo, true);
  assert.deepEqual(mdMap.evidence.fragments.map(f => f.section), ['Unidad 1', 'Fase luminosa']);
  assert.ok(mdMap.evidence.fragments.every(f => f.page === null));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Tema', 'Horas'], ['Bases de datos', 4]]), 'Planificacion');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Evaluacion', 'Peso'], ['Proyecto', '40%']]), 'Rubrica');
  const xlsxBuf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const xlsxDoc = await extractDocumentFromBuffer(xlsxBuf, 'programa.xlsx');
  const xlsxMap = buildEvidenceMapFromDocuments([xlsxDoc]);
  assert.equal(xlsxMap.evidence.sources[0].hasPageInfo, false);
  assert.equal(xlsxMap.evidence.sources[0].hasSectionInfo, true);
  assert.deepEqual(xlsxMap.evidence.fragments.map(f => f.section), ['Hoja: Planificacion', 'Hoja: Rubrica']);
  assert.ok(xlsxMap.evidence.fragments.every(f => f.page === null));

  // PPTX real de 2 diapositivas -> conserva "Diapositiva 1" y "Diapositiva 2" sin inventar páginas
  const pptxZip = new JSZip();
  pptxZip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/><Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/></Types>');
  pptxZip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/></Relationships>');
  pptxZip.file('ppt/presentation.xml', '<?xml version="1.0" encoding="UTF-8"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst></p:presentation>');
  pptxZip.file('ppt/_rels/presentation.xml.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>');
  pptxZip.file('ppt/slides/slide1.xml', '<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Introduccion a protocolos TCP</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>');
  pptxZip.file('ppt/slides/slide2.xml', '<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Control de congestion en redes</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>');
  const pptxBuf = await pptxZip.generateAsync({ type: 'nodebuffer' });
  const pptxDoc = await extractDocumentFromBuffer(pptxBuf, 'redes.pptx');
  const pptxMap = buildEvidenceMapFromDocuments([pptxDoc]);
  assert.equal(pptxMap.evidence.sources[0].hasPageInfo, false);
  assert.equal(pptxMap.evidence.sources[0].hasSectionInfo, true);
  assert.deepEqual(pptxMap.evidence.fragments.map(f => f.section), ['Diapositiva 1', 'Diapositiva 2']);
  assert.ok(pptxMap.evidence.fragments.every(f => f.page === null));
});

test('H5P-37 CA-1/CA-6: buildEvidenceMapFromDocuments y buildEvidenceMapFromChunks soportan múltiples documentos, contexto completo y RAG BM25', async () => {
  const pdfDoc = await extractDocumentFromBuffer(
    makeMultiPagePdf(['La mitosis produce dos celulas identicas.', 'La meiosis produce cuatro gametos haploides.']),
    'celula.pdf'
  );
  const txtDoc = await extractDocumentFromBuffer(
    Buffer.from('El ADN almacena informacion genetica en una doble helice.'),
    'genetica.txt'
  );

  const built = buildEvidenceMapFromDocuments([pdfDoc, txtDoc]);

  assert.equal(built.evidence.mode, 'full-context');
  assert.equal(built.evidence.sources.length, 2);
  assert.equal(built.evidence.fragments.length, 3);
  assert.deepEqual(built.evidence.fragments.map(f => f.id), ['E1', 'E2', 'E3']);
  assert.equal(built.evidence.fragments[0].page, 1);
  assert.equal(built.evidence.fragments[1].page, 2);
  assert.equal(built.evidence.fragments[2].page, null);
  assert.match(built.formattedContext, /\[E1\|S1\|p\.1\]/);
  assert.match(built.formattedContext, /\[E3\|S2\]/);
  assert.doesNotMatch(built.formattedContext, /\[E3\|S2\|p\./);
  assert.equal(isValidEvidenceEnvelope(built.evidence), true);

  // Interfaz RAG BM25 (compatible con futuro H5P-31)
  const ragBuilt = buildEvidenceMapFromChunks([
    { documentName: 'manual.pdf', page: 14, section: null, startOffset: 8200, endOffset: 8310, text: 'El protocolo TLS cifra el canal de transporte.' },
    { documentName: 'guia.md', page: null, section: 'Criptografia', startOffset: 100, endOffset: 180, text: 'SHA-256 es una funcion hash criptografica unidireccional.' }
  ]);
  assert.equal(ragBuilt.evidence.mode, 'rag-bm25');
  assert.equal(ragBuilt.evidence.fragments.length, 2);
  assert.equal(ragBuilt.evidence.fragments[0].page, 14);
  assert.equal(ragBuilt.evidence.fragments[1].page, null);
  assert.equal(ragBuilt.evidence.fragments[1].section, 'Criptografia');
  assert.equal(isValidEvidenceEnvelope(ragBuilt.evidence), true);
});

test('H5P-37 CA-5: compactEvidenceCatalogForStorage prioriza referencias activas y valida límites', () => {
  const longParagraphs = Array.from({ length: 12 }, (_, i) => `Fragmento numero ${i + 1}: ` + 'contenido academico detallado '.repeat(25)).join('\n\n');
  const built = buildEvidenceMapFromDocuments([{ name: 'extenso.txt', text: longParagraphs }]);
  assert.ok(built.evidence.fragments.length >= 6);
  const lastId = built.evidence.fragments[built.evidence.fragments.length - 1].id;

  const compacted = compactEvidenceCatalogForStorage(built.evidence, [lastId], 2400);
  assert.equal(compacted.poolTruncated, true);
  assert.ok(compacted.fragments.some(f => f.id === lastId), 'debe conservar siempre el fragmento referenciado');
  assert.equal(isValidEvidenceEnvelope(compacted), true);

  // Validación defensiva contra rutas o campos extra
  const poisoned = structuredClone(compacted);
  poisoned.sources[0].name = '../secreto/archivo.txt';
  assert.equal(isValidEvidenceEnvelope(poisoned), false);

  const oversizedExcerpt = structuredClone(compacted);
  oversizedExcerpt.fragments[0].excerpt = 'x'.repeat(MAX_EXCERPT_CHARS + 1);
  assert.equal(isValidEvidenceEnvelope(oversizedExcerpt), false);
});

test('H5P-37 CA-2/CA-3: resolveItemEvidence y buildReadOnlyTraceability separan referencias válidas e inválidas sin fabricar citas', () => {
  const built = buildEvidenceMapFromDocuments([
    { name: 'curso.txt', text: 'La eficiencia energetica reduce el consumo electrico en edificios.' }
  ]);
  const resolved = resolveItemEvidence({ evidenceIds: ['E1', 'E99'], evidenceStatus: 'linked' }, built.evidence);
  assert.equal(resolved.validFragments.length, 1);
  assert.equal(resolved.validFragments[0].id, 'E1');
  assert.deepEqual(resolved.invalidIds, ['E99']);

  const empty = resolveItemEvidence({ evidenceIds: ['E404'], evidenceStatus: 'linked' }, built.evidence);
  assert.equal(empty.status, 'insufficient');
  assert.deepEqual(empty.invalidIds, ['E404']);

  const ro = buildReadOnlyTraceability('flashcards', [{ pregunta: '¿Qué reduce la eficiencia energética?', respuesta: 'Consumo eléctrico', pista: '' }], [['E1', 'E99']], built.evidence);
  assert.equal(ro.itemEvidence[0].evidenceIds.length, 1);
  assert.deepEqual(ro.itemEvidence[0].invalidIds, ['E99']);
  assert.equal(ro.itemEvidence[0].fragments[0].documentName, 'curso.txt');
});
