'use strict';

const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { INGESTION_LIMITS } = require('../../backend/chunker');

const MAX_DOCUMENTS = INGESTION_LIMITS.MAX_SESSION_DOCUMENTS;
const MAX_DOCUMENT_TEXT_BYTES = INGESTION_LIMITS.MAX_DOCUMENT_TEXT_BYTES;
const MAX_SESSION_TEXT_BYTES = INGESTION_LIMITS.MAX_SESSION_TEXT_BYTES;
const TIMEOUT_MS = 60000;
const EXIT_GRACE_MS = 500;

let pdfCanvasPinned = false;

function pinNativePdfCanvasOnWindows(fileName, WorkerClass) {
  if (pdfCanvasPinned || process.platform !== 'win32' || WorkerClass !== Worker) return;
  if (path.extname(fileName).toLowerCase() !== '.pdf') return;
  pdfCanvasPinned = true;
  // En Windows, cargar @napi-rs/canvas únicamente dentro de un worker_thread puede hacer
  // que el SO descargue skia.node al finalizar el worker con hilos internos activos (0xC0000005).
  // Mantener una referencia en el hilo principal evita la descarga prematura de la DLL.
  try {
    const canvasEntry = require.resolve('@napi-rs/canvas', {
      paths: [path.join(__dirname, '../../backend')]
    });
    require(canvasEntry);
  } catch {
    // Si el addon opcional no está disponible, pdf-parse aplica su respaldo habitual.
  }
}

function formatMiB(bytes) {
  const mib = bytes / (1024 * 1024);
  return mib >= 1 ? `${Number(mib.toFixed(1))} MiB` : `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

function createDocumentInspection({
  WorkerClass = Worker,
  timeoutMs = TIMEOUT_MS,
  exitGraceMs,
  maxDocuments = MAX_DOCUMENTS,
  maxTextBytes = MAX_DOCUMENT_TEXT_BYTES,
  maxSessionTextBytes = MAX_SESSION_TEXT_BYTES
} = {}) {
  const effectiveExitGraceMs = exitGraceMs !== undefined ? exitGraceMs : (WorkerClass === Worker ? EXIT_GRACE_MS : 0);
  const sessions = new WeakMap();
  let activeWorker = null;

  function getSession(sender) {
    let session = sessions.get(sender);
    if (session) return session;
    session = { documents: new Map(), totalTextBytes: 0, nextPosition: 1, closed: false, worker: null };
    sessions.set(sender, session);
    const cleanup = () => {
      session.closed = true;
      session.documents.clear();
      session.totalTextBytes = 0;
      if (session.worker) Promise.resolve(session.worker.terminate()).catch(() => {});
      if (sessions.get(sender) === session) sessions.delete(sender);
      sender.removeListener('destroyed', cleanup);
      sender.removeListener('did-start-navigation', onNavigation);
    };
    const onNavigation = (_event, _url, inPlace, isMainFrame) => {
      if (isMainFrame && !inPlace) cleanup();
    };
    sender.once('destroyed', cleanup);
    sender.on('did-start-navigation', onNavigation);
    return session;
  }

  async function inspect(request, event) {
    const sender = event.sender;
    const session = getSession(sender);
    if (session.documents.size >= maxDocuments) {
      return { status: 'error', code: 'LIMIT_REACHED', message: `Puedes inspeccionar hasta ${maxDocuments} documentos por sesión.` };
    }
    if (activeWorker) {
      return { status: 'error', code: 'BUSY', message: 'Hay otra inspección en curso. Inténtalo nuevamente.' };
    }
    pinNativePdfCanvasOnWindows(request.name, WorkerClass);
    const worker = new WorkerClass(path.join(__dirname, '../../backend/inspectionWorker.js'), {
      workerData: { name: request.name, bytes: request.bytes, maxTextBytes }
    });
    activeWorker = worker;
    session.worker = worker;
    let exited = false;
    let shouldForceTerminate = false;
    const exitPromise = new Promise((resolve) => {
      worker.once('exit', () => {
        exited = true;
        resolve(true);
      });
    });
    try {
      const result = await new Promise((resolve) => {
        let settled = false;
        const finish = value => { if (!settled) { settled = true; clearTimeout(timer); resolve(value); } };
        const timer = setTimeout(() => { shouldForceTerminate = true; finish({ error: 'TIMEOUT' }); }, timeoutMs);
        worker.once('message', finish);
        worker.once('error', () => { shouldForceTerminate = true; finish({ error: 'INSPECTION_FAILED' }); });
        worker.once('exit', () => finish({ error: 'INSPECTION_FAILED' }));
      });
      if (session.closed || sender.isDestroyed()) {
        return { status: 'error', code: 'INSPECTION_FAILED', message: 'No se pudo inspeccionar el documento.' };
      }
      if (typeof result?.text !== 'string') {
        const code = ['TIMEOUT', 'TEXT_TOO_LARGE'].includes(result?.error) ? result.error : 'INSPECTION_FAILED';
        const message = code === 'TIMEOUT'
          ? 'La inspección tardó demasiado. Inténtalo nuevamente.'
          : code === 'TEXT_TOO_LARGE'
            ? `El texto extraído supera el límite de ingesta por documento (${formatMiB(maxTextBytes)} UTF-8).`
            : 'No se pudo extraer texto legible. Revisa que el documento no esté dañado, protegido o escaneado como imagen.';
        return { status: 'error', code, message };
      }

      const byteLength = Buffer.byteLength(result.text, 'utf8');
      if (byteLength > maxTextBytes) {
        return {
          status: 'error',
          code: 'TEXT_TOO_LARGE',
          message: `El texto extraído supera el límite de ingesta por documento (${formatMiB(maxTextBytes)} UTF-8).`
        };
      }
      if (session.totalTextBytes + byteLength > maxSessionTextBytes) {
        return {
          status: 'error',
          code: 'SESSION_MEMORY_LIMIT',
          message: `El texto acumulado supera el límite de memoria por sesión (${formatMiB(maxSessionTextBytes)} UTF-8). Quita algún documento antes de agregar otro.`
        };
      }

      const rawMeta = result.metadata && typeof result.metadata === 'object' ? result.metadata : {};
      const sections = Array.isArray(rawMeta.sections) ? rawMeta.sections : [];
      const numPages = Number.isInteger(rawMeta.numPages) && rawMeta.numPages > 0 ? rawMeta.numPages : null;
      const characterCount = Number.isInteger(rawMeta.characterCount) ? rawMeta.characterCount : result.text.length;
      const position = session.nextPosition++;
      const documentId = randomUUID();

      const record = {
        documentId,
        name: request.name,
        fileName: typeof rawMeta.fileName === 'string' && rawMeta.fileName ? rawMeta.fileName : path.basename(request.name),
        extension: typeof rawMeta.extension === 'string' ? rawMeta.extension : path.extname(request.name).toLowerCase(),
        size: request.bytes.byteLength,
        position,
        text: result.text,
        fullText: result.text,
        characterCount,
        byteLength,
        encoding: typeof rawMeta.encoding === 'string' ? rawMeta.encoding : null,
        numPages,
        sectionCount: sections.length,
        sections
      };

      session.documents.set(documentId, record);
      session.totalTextBytes += byteLength;

      // Solo se devuelven metadatos seguros al renderer (nunca texto ni etiquetas internas del documento).
      return {
        status: 'ok',
        documentId,
        name: record.name,
        size: record.size,
        position: record.position,
        characterCount: record.characterCount,
        numPages: record.numPages,
        sectionCount: record.sectionCount
      };
    } finally {
      if (!exited) {
        let exitedGracefully = false;
        if (!shouldForceTerminate && !session.closed && !sender.isDestroyed() && effectiveExitGraceMs > 0) {
          let graceTimer;
          exitedGracefully = await Promise.race([
            exitPromise,
            new Promise((resolve) => {
              graceTimer = setTimeout(() => resolve(false), effectiveExitGraceMs);
              graceTimer.unref?.();
            })
          ]);
          clearTimeout(graceTimer);
        }
        if (!exited && !exitedGracefully) {
          await worker.terminate();
        }
      }
      if (activeWorker === worker) activeWorker = null;
      if (session.worker === worker) session.worker = null;
    }
  }

  function release({ documentId }, event) {
    const session = sessions.get(event.sender);
    const existing = session?.documents.get(documentId);
    if (!session || !existing) {
      return { status: 'error', code: 'NOT_FOUND', message: 'El documento ya no está disponible.' };
    }
    session.documents.delete(documentId);
    session.totalTextBytes = Math.max(0, session.totalTextBytes - (existing.byteLength || 0));
    return { status: 'ok' };
  }

  function getDocument(sender, documentId) {
    return sessions.get(sender)?.documents.get(documentId);
  }

  function getSessionStats(sender) {
    const session = sessions.get(sender);
    return {
      count: session ? session.documents.size : 0,
      totalTextBytes: session ? session.totalTextBytes : 0,
      maxDocuments,
      maxTextBytes,
      maxSessionTextBytes
    };
  }

  return { inspect, release, getDocument, getSessionStats };
}

module.exports = {
  createDocumentInspection,
  MAX_DOCUMENTS,
  MAX_DOCUMENT_TEXT_BYTES,
  MAX_SESSION_TEXT_BYTES,
  TIMEOUT_MS
};