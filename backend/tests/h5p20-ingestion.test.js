'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const JSZip = require('jszip');
const XLSX = require('xlsx');
const {
  extractDocumentFromBuffer,
  INGESTION_LIMITS,
  SUPPORTED_EXTENSIONS
} = require('../chunker');
const {
  createDocumentInspection,
  MAX_DOCUMENTS,
  MAX_DOCUMENT_TEXT_BYTES,
  MAX_SESSION_TEXT_BYTES
} = require('../../frontend/ipc/documentInspection');
const { createH5PGeneration } = require('../../frontend/ipc/h5pGeneration');
const { MAX_SOURCE_CHARS } = require('../llmClient');

function createSender() {
  return Object.assign(new EventEmitter(), { isDestroyed: () => false });
}

function buildPdf(pageTexts) {
  const objects = [];
  const pageIds = [];
  objects.push('<< /Type /Catalog /Pages 2 0 R >>');
  objects.push(''); // placeholder para /Pages
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  pageTexts.forEach((text, i) => {
    const pageId = 4 + i * 2;
    const contentId = 5 + i * 2;
    pageIds.push(`${pageId} 0 R`);
    const safe = text.replace(/([()\\])/g, '\\$1');
    const stream = safe ? `BT /F1 16 Tf 72 720 Td (${safe}) Tj ET` : '';
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    objects.push(`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`);
  });

  objects[1] = `<< /Type /Pages /Kids [${pageIds.join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((obj, idx) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  return Buffer.from(`${pdf}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}

async function buildMinimalDocx(text) {
  const zip = new JSZip();
  zip.file('[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    '</Types>');
  zip.file('_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    '</Relationships>');
  zip.file('word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
  return zip.generateAsync({ type: 'nodebuffer' });
}

class FastMockWorker extends EventEmitter {
  constructor(_script, { workerData }) {
    super();
    const text = Buffer.from(workerData.bytes).toString('utf8');
    setImmediate(() => {
      if (Buffer.byteLength(text, 'utf8') > workerData.maxTextBytes) {
        this.emit('message', { error: 'TEXT_TOO_LARGE' });
        return;
      }
      this.emit('message', {
        text,
        metadata: {
          fileName: workerData.name,
          extension: '.txt',
          encoding: 'utf-8',
          characterCount: text.length,
          byteLength: Buffer.byteLength(text, 'utf8'),
          sourceByteLength: workerData.bytes.byteLength,
          numPages: null,
          sectionCount: 0,
          sections: []
        }
      });
    });
  }
  terminate() { return Promise.resolve(); }
}

describe('H5P-20: Ingesta de texto completo, metadatos reales y límites explícitos', () => {
  it('expone las 13 extensiones soportadas y los límites efectivos coherentes', () => {
    assert.equal(SUPPORTED_EXTENSIONS.length, 13);
    assert.equal(INGESTION_LIMITS.MAX_FILE_BYTES, 50 * 1024 * 1024);
    assert.equal(MAX_DOCUMENT_TEXT_BYTES, 5 * 1024 * 1024);
    assert.equal(MAX_DOCUMENTS, 20);
    assert.equal(MAX_SESSION_TEXT_BYTES, 20 * 1024 * 1024);
    assert.equal(MAX_SOURCE_CHARS, 200000);
  });

  it('extrae metadatos y secciones reales de PDF multipágina y rechaza PDF escaneado sin texto', async () => {
    const multiPdf = buildPdf(['Primera pagina de algoritmos', 'Segunda pagina de estructuras']);
    const doc = await extractDocumentFromBuffer(multiPdf, 'guia-unidad1.pdf');

    assert.equal(doc.fileName, 'guia-unidad1.pdf');
    assert.equal(doc.extension, '.pdf');
    assert.equal(doc.encoding, null);
    assert.equal(doc.numPages, 2);
    assert.equal(doc.sectionCount, 2);
    assert.equal(doc.characterCount, doc.fullText.length);
    assert.equal(doc.sections[0].kind, 'page');
    assert.equal(doc.sections[0].index, 1);
    assert.equal(doc.sections[1].index, 2);
    assert.match(doc.fullText.slice(doc.sections[0].startOffset, doc.sections[0].endOffset), /Primera pagina de algoritmos/);
    assert.match(doc.fullText.slice(doc.sections[1].startOffset, doc.sections[1].endOffset), /Segunda pagina de estructuras/);

    // PDF sin capa de texto (escaneado o en blanco) debe rechazarse explícitamente.
    const scannedPdf = buildPdf(['']);
    await assert.rejects(
      extractDocumentFromBuffer(scannedPdf, 'escaneado.pdf'),
      err => err.code === 'UNREADABLE_DOCUMENT' && /escaneado/i.test(err.message)
    );
  });

  it('conserva hojas reales en XLSX y nunca inventa páginas en DOCX, RTF ni texto plano', async () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Tema', 'Horas'], ['Redes', '4']]), 'Unidad 1');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Tema', 'Horas'], ['Seguridad', '6']]), 'Unidad 2');
    const xlsxBuffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    const xlsxDoc = await extractDocumentFromBuffer(xlsxBuffer, 'planificacion.xlsx');
    assert.equal(xlsxDoc.numPages, null);
    assert.equal(xlsxDoc.sectionCount, 2);
    assert.equal(xlsxDoc.sections[0].kind, 'sheet');
    assert.equal(xlsxDoc.sections[0].label, 'Unidad 1');
    assert.equal(xlsxDoc.sections[1].label, 'Unidad 2');
    assert.match(xlsxDoc.fullText.slice(xlsxDoc.sections[1].startOffset, xlsxDoc.sections[1].endOffset), /Seguridad,6/);

    const docxBuffer = await buildMinimalDocx('Apunte oficial de Ingenieria de Software en formato DOCX.');
    const docxDoc = await extractDocumentFromBuffer(docxBuffer, 'apunte.docx');
    assert.equal(docxDoc.numPages, null);
    assert.equal(docxDoc.sectionCount, 0);
    assert.match(docxDoc.fullText, /Ingenieria de Software/);

    const rtfBuffer = Buffer.from('{\\rtf1\\ansi\\deff0 Contenido docente en formato RTF valido para pruebas.}', 'ascii');
    const rtfDoc = await extractDocumentFromBuffer(rtfBuffer, 'resumen.rtf');
    assert.equal(rtfDoc.numPages, null);
    assert.match(rtfDoc.fullText, /Contenido docente en formato RTF/);

    const txtDoc = await extractDocumentFromBuffer(Buffer.from('Evaluación de diagnóstico inicial.', 'utf8'), 'diagnostico.txt');
    assert.equal(txtDoc.numPages, null);
    assert.equal(txtDoc.encoding, 'utf-8');
    assert.equal(txtDoc.characterCount, txtDoc.fullText.length);
  });

  it('distingue ingesta extensa (>200.000 caracteres) del presupuesto de Gemini sin truncamiento silencioso', async () => {
    const longText = 'Contenido academico extenso sobre bases de datos. '.repeat(5000).trim(); // > 240.000 chars (< 5 MiB)
    assert.ok(longText.length > MAX_SOURCE_CHARS);

    const inspection = createDocumentInspection();
    const owner = createSender();
    const inspected = await inspection.inspect(
      { name: 'libro-completo.txt', bytes: new Uint8Array(Buffer.from(longText, 'utf8')) },
      { sender: owner }
    );

    assert.equal(inspected.status, 'ok');
    assert.equal(inspected.characterCount, longText.length);
    assert.equal(inspected.numPages, null);
    assert.equal(inspected.position, 1);
    assert.equal(inspected.text, undefined);

    const stored = inspection.getDocument(owner, inspected.documentId);
    assert.equal(stored.fullText.length, longText.length);
    assert.equal(stored.characterCount, longText.length);

    let geminiCalled = false;
    const generation = createH5PGeneration({
      inspection,
      storage: { getApiKey: () => 'AIza-clave-prueba' },
      generate: async () => { geminiCalled = true; return []; }
    });

    const genResult = await generation.generateH5P(
      {
        documentIds: [inspected.documentId],
        activityType: 'singlechoiceset',
        questionCount: 1,
        instructions: ''
      },
      { sender: owner }
    );

    assert.equal(geminiCalled, false);
    assert.equal(genResult.status, 'error');
    assert.equal(genResult.code, 'SOURCE_TOO_LARGE');
    assert.match(genResult.message, /200\.000/);
  });

  it('aplica límite de texto por documento (TEXT_TOO_LARGE), límite de 20 documentos y tope de memoria por sesión', async () => {
    // 1. Límite de texto por documento en worker real
    const tightDocInspection = createDocumentInspection({ maxTextBytes: 1024 });
    const s1 = createSender();
    const tooLarge = await tightDocInspection.inspect(
      { name: 'gigante.txt', bytes: new Uint8Array(Buffer.from('A'.repeat(2048), 'utf8')) },
      { sender: s1 }
    );
    assert.equal(tooLarge.status, 'error');
    assert.equal(tooLarge.code, 'TEXT_TOO_LARGE');
    assert.equal(tightDocInspection.getSessionStats(s1).count, 0);

    // 2. Múltiples fuentes, posiciones correlativas y tope de 20 documentos por sesión
    const fastInspection = createDocumentInspection({ WorkerClass: FastMockWorker });
    const s2 = createSender();
    const ids = [];
    for (let i = 1; i <= MAX_DOCUMENTS; i++) {
      const res = await fastInspection.inspect(
        { name: `fuente-${i}.txt`, bytes: new Uint8Array(Buffer.from(`Documento numero ${i} valido.`, 'utf8')) },
        { sender: s2 }
      );
      assert.equal(res.status, 'ok');
      assert.equal(res.position, i);
      ids.push(res.documentId);
    }
    assert.equal(fastInspection.getSessionStats(s2).count, 20);
    const overLimit = await fastInspection.inspect(
      { name: 'fuente-21.txt', bytes: new Uint8Array(Buffer.from('Documento extra', 'utf8')) },
      { sender: s2 }
    );
    assert.equal(overLimit.status, 'error');
    assert.equal(overLimit.code, 'LIMIT_REACHED');

    // 3. Tope de memoria agregada por sesión y liberación con release()
    const memInspection = createDocumentInspection({
      WorkerClass: FastMockWorker,
      maxTextBytes: 1000,
      maxSessionTextBytes: 1500
    });
    const s3 = createSender();
    const first = await memInspection.inspect(
      { name: 'parte1.txt', bytes: new Uint8Array(Buffer.from('B'.repeat(900), 'utf8')) },
      { sender: s3 }
    );
    assert.equal(first.status, 'ok');
    assert.equal(memInspection.getSessionStats(s3).totalTextBytes, 900);

    const blocked = await memInspection.inspect(
      { name: 'parte2.txt', bytes: new Uint8Array(Buffer.from('C'.repeat(900), 'utf8')) },
      { sender: s3 }
    );
    assert.equal(blocked.status, 'error');
    assert.equal(blocked.code, 'SESSION_MEMORY_LIMIT');
    assert.equal(memInspection.getSessionStats(s3).count, 1);

    // Al liberar el primer documento se recupera la memoria y ahora cabe el segundo.
    assert.equal(memInspection.release({ documentId: first.documentId }, { sender: s3 }).status, 'ok');
    assert.equal(memInspection.getSessionStats(s3).totalTextBytes, 0);

    const second = await memInspection.inspect(
      { name: 'parte2.txt', bytes: new Uint8Array(Buffer.from('C'.repeat(900), 'utf8')) },
      { sender: s3 }
    );
    assert.equal(second.status, 'ok');
    assert.equal(second.position, 2);
    assert.equal(memInspection.getSessionStats(s3).totalTextBytes, 900);

    // Al cerrar ventana se libera toda la memoria de la sesión.
    s3.emit('destroyed');
    assert.equal(memInspection.getSessionStats(s3).count, 0);
    assert.equal(memInspection.getSessionStats(s3).totalTextBytes, 0);
  });
});