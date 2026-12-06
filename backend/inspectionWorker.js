'use strict';

const { parentPort, workerData } = require('node:worker_threads');
// Las bibliotecas de extracción pueden emitir mensajes que contienen datos del archivo.
console.log = console.warn = console.error = () => {};
const { extractDocumentFromBuffer, INGESTION_LIMITS } = require('./chunker');

(async () => {
  try {
    const maxTextBytes = Number.isFinite(workerData?.maxTextBytes)
      ? workerData.maxTextBytes
      : INGESTION_LIMITS.MAX_DOCUMENT_TEXT_BYTES;
    const doc = await extractDocumentFromBuffer(workerData.bytes, workerData.name, { maxTextBytes });
    parentPort.postMessage({
      text: doc.fullText,
      metadata: {
        fileName: doc.fileName,
        extension: doc.extension,
        encoding: doc.encoding,
        characterCount: doc.characterCount,
        byteLength: doc.byteLength,
        sourceByteLength: doc.sourceByteLength,
        numPages: doc.numPages,
        sectionCount: doc.sectionCount,
        sections: doc.sections
      }
    });
  } catch (error) {
    if (error?.code === 'TEXT_TOO_LARGE') {
      parentPort.postMessage({ error: 'TEXT_TOO_LARGE' });
    } else {
      parentPort.postMessage({ error: 'INSPECTION_FAILED' });
    }
  }
})();