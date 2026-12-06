'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const { selectContextForGeneration } = require('./rag/contextSelector');

try {
  const result = selectContextForGeneration(workerData?.documents, workerData?.options || {});
  if (result?.status === 'ok' && result.evidenceBuild?.validIds instanceof Set) {
    parentPort.postMessage({
      ...result,
      evidenceBuild: {
        ...result.evidenceBuild,
        validIds: Array.from(result.evidenceBuild.validIds)
      }
    });
  } else {
    parentPort.postMessage(result);
  }
} catch {
  // Nunca serializa texto de documentos ni detalles de excepciones internas.
  parentPort.postMessage({ status: 'error', code: 'GENERATION_FAILED' });
}
