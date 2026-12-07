'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Worker } = require('node:worker_threads');
const { generateQuestionsFromChunk, regenerateSingleActivityItem, MAX_SOURCE_CHARS, MAX_EVIDENCE_CONTEXT_CHARS, RESPONSE_REASONS } = require('../../backend/llmClient');
const { normalizeSpanishWord } = require('../../backend/activityValidation');
const { ACTIVITY_SPECS, resolveActivityType, isValidActivityCount } = require('../../backend/prompts');
const { writeH5PFile } = require('../../backend/h5pPacker');
const { uploadH5PToMoodlePrivateFiles, publishH5PToMoodleCourse, MOODLE_ERROR_MESSAGES } = require('../../backend/moodleClient');
const { buildReadOnlyTraceability } = require('../../backend/evidence');
const { RAG_LIMITS, computeTotalRawChars, selectContextForGeneration } = require('../../backend/rag/contextSelector');
const { EDITABLE_ACTIVITY_TYPES, getFormatAdapter } = require('../../backend/editor/formatAdapters');
const { createEditableActivity, createEditableItemFromGenerated, toPackageItems } = require('../../backend/editor/editableActivity');
const { confirmActivityReview } = require('../../backend/editor/activityEdits');

const EDITABLE_TYPES = new Set(EDITABLE_ACTIVITY_TYPES);

const messages = {
  DOCUMENT_NOT_FOUND: 'Los documentos ya no están disponibles. Vuelve a seleccionarlos.',
  SOURCE_TOO_LARGE: 'El texto seleccionado supera el presupuesto máximo de 200.000 caracteres para envío a Gemini. Reduce los archivos seleccionados o divide el material.',
  NO_RELEVANT_CONTEXT: 'No encontramos fragmentos del material extenso que coincidan con los términos de tus instrucciones. Ajusta las palabras clave o usa cobertura global del material.',
  MISSING_KEY: 'Configura una clave de Gemini antes de generar.',
  SECURE_STORAGE_UNAVAILABLE: 'No se pudo acceder al almacenamiento seguro de claves en este equipo.',
  API_KEY_INVALID: 'La clave de Gemini no es válida.',
  API_ACCESS_DENIED: 'Gemini denegó el acceso. Revisa los permisos del proyecto en Google AI Studio.',
  MODEL_UNAVAILABLE: 'No hay un modelo de Gemini disponible para generar la actividad.',
  QUOTA: 'Gemini ha alcanzado el límite de solicitudes. Inténtalo más tarde.',
  INVALID_RESPONSE: 'Gemini no devolvió contenido válido para la actividad. Inténtalo nuevamente.',
  GENERATION_FAILED: 'No se pudo completar la generación. Inténtalo nuevamente.',
  NETWORK_ERROR: 'No se pudo conectar con Gemini. Comprueba tu conexión.',
  SERVICE_UNAVAILABLE: 'Gemini no está disponible en este momento. Inténtalo más tarde.',
  API_REQUEST_FAILED: 'Gemini rechazó la solicitud. Revisa la configuración y el acceso al modelo.',
  GENERATION_TIMEOUT: 'Gemini no respondió a tiempo. Inténtalo más tarde.',
  GENERATION_CANCELLED: 'La generación fue cancelada.',
  PACKAGE_FAILED: 'Se generó el contenido, pero no se pudo preparar el archivo H5P.',
  NOT_FOUND: 'La actividad preparada ya no está disponible. Vuelve a generarla.',
  INVALID_COURSE: 'El ramo seleccionado ya no está disponible.',
  UNSUPPORTED_TYPE: 'El tipo de actividad o la cantidad solicitada no están disponibles.',
  BUSY: 'Hay una operación en curso. Espera a que termine.',
  SAVE_FAILED: 'No se pudo guardar el archivo. Inténtalo nuevamente.',
  SESSION_NOT_FOUND: 'La sesión de edición ya no está activa. Vuelve a abrir la actividad.',
  NO_EDITABLE_CONTENT: 'Todavía no hay contenido generado para editar en esta sesión.',
  EDITOR_SESSION_REQUIRED: 'Esta actividad requiere abrir una sesión del editor antes de generar.',
  PERSISTENCE_FAILED: 'No se pudo guardar el borrador editable. Conserva esta ventana abierta e inténtalo de nuevo.',
  REVISION_CONFLICT: 'La actividad cambió desde tu última lectura. Actualiza antes de continuar.',
  INVALID_CONTENT: 'La actividad tiene campos pendientes o con errores. Corrige los errores antes de exportar.',
  DRAFT_NOT_FOUND: 'El borrador solicitado ya no está disponible.',
  EDITORIAL_TOO_LARGE: 'El contenido de la actividad supera el tamaño máximo permitido.',
  ITEM_NOT_FOUND: 'El elemento que intentas regenerar ya no existe.',
  PROPOSAL_NOT_FOUND: 'La propuesta de regeneración ya no está vigente. Solicita una nueva si lo necesitas.',
  OTHER_ITEMS_INVALID: 'Corrige primero las palabras inválidas de los otros elementos del crucigrama antes de regenerar este elemento.',
  ...MOODLE_ERROR_MESSAGES,
  SECURE_STORAGE_UNAVAILABLE: 'No se pudo acceder al almacenamiento seguro de claves en este equipo.'
};
const fail = code => ({ status: 'error', code, message: messages[code] });

function resolveGenerationConfig(rawActivityType) {
  const canonical = resolveActivityType(rawActivityType);
  if (!canonical) return null;
  const spec = ACTIVITY_SPECS[canonical];
  const projectLabel = rawActivityType === 'multiple-choice'
    ? 'Cuestionario de opción múltiple'
    : spec.projectLabel;
  return { workerType: canonical, projectLabel, spec };
}

function resolveDefaultSaveDirectory(app) {
  for (const key of ['documents', 'home']) {
    try {
      const dir = app?.getPath?.(key);
      if (typeof dir === 'string' && dir) return dir;
    } catch {}
  }
  return os.homedir();
}

const NATIVE_NOTIFICATIONS = {
  GENERATION_READY: 'Actividad H5P lista para guardar.',
  EDITABLE_READY: 'Actividad H5P lista para revisar.',
  GENERATION_ERROR: 'No se pudo completar la generación H5P.',
  SAVE_COMPLETE: 'Archivo H5P guardado.',
  MOODLE_EXPORT_COMPLETE: 'Actividad H5P enviada a tus Archivos privados de Moodle.',
  MOODLE_PUBLISH_COMPLETE: 'Actividad H5P publicada en tu curso de Moodle.'
};

function createH5PGeneration({ inspection, storage, dialog, BrowserWindow, app, generate = generateQuestionsFromChunk, regenerateSingleItem = regenerateSingleActivityItem, uploadToMoodle = uploadH5PToMoodlePrivateFiles, publishToMoodleCourse = publishH5PToMoodleCourse, WorkerClass = Worker, RagWorkerClass = Worker, ragOptions = null, fileSystem = fs, notify = () => {}, editor = null }) {
  const sessions = new WeakMap();
  editor?.onSessionInvalidated?.((editorSession, reason) => {
    const winSession = sessions.get(editorSession.sender);
    if (!winSession || !winSession.package) return;
    if (winSession.package.editorSessionId !== editorSession.id) return;
    if (reason === 'content-changed' || reason === 'regenerated') {
      winSession.stalePackageIds.add(winSession.package.id);
    }
    winSession.package = null;
  });
  function sendNativeNotification(event, body) {
    if (typeof notify !== 'function' || typeof body !== 'string' || !body) return;
    try {
      notify(event, body);
    } catch {
      // El aviso visible dentro de la aplicación sigue disponible.
    }
  }
  function sessionFor(sender) {
    let session = sessions.get(sender);
    if (session) return session;
    session = { closed: false, busy: false, package: null, stalePackageIds: new Set(), abort: new AbortController(), requestAbort: null, worker: null };
    sessions.set(sender, session);
    const close = () => {
      session.closed = true; session.package = null; session.stalePackageIds.clear();
      session.requestAbort?.abort(); session.requestAbort = null;
      session.abort.abort();
      if (session.worker) Promise.resolve(session.worker.terminate()).catch(() => {});
      if (sessions.get(sender) === session) sessions.delete(sender);
      sender.removeListener('destroyed', close); sender.removeListener('did-start-navigation', navigation);
    };
    const navigation = (_event, _url, inPlace, isMainFrame) => { if (isMainFrame && !inPlace) close(); };
    sender.once('destroyed', close); sender.on('did-start-navigation', navigation);
    return session;
  }
  async function buildPackage(items, session, activityType = 'questionset', title, { reviewed = false } = {}) {
    const workerData = reviewed
      ? { activityType, items, title, reviewed: true }
      : { questions: items, items, activityType, title };
    const worker = new WorkerClass(path.join(__dirname, '../../backend/h5pPackageWorker.js'), {
      workerData
    });
    session.worker = worker;
    try {
      return await new Promise((resolve, reject) => {
        let done = false;
        const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
        const timer = setTimeout(() => finish(new Error('timeout')), 60000);
        worker.once('message', value => value?.bytes ? finish(null, Buffer.from(value.bytes)) : finish(new Error('worker')));
        worker.once('error', () => finish(new Error('worker')));
        worker.once('exit', () => finish(new Error('worker')));
      });
    } finally { await worker.terminate(); session.worker = null; }
  }
  function prepareContextSelection(documents, request) {
    const serializedDocs = documents.map(doc => ({
      name: doc.name,
      fileName: doc.fileName || doc.name,
      extension: doc.extension || '',
      fullText: typeof doc.fullText === 'string' ? doc.fullText : doc.text,
      numPages: Number.isInteger(doc.numPages) ? doc.numPages : null,
      sections: Array.isArray(doc.sections) ? doc.sections : []
    }));
    const options = {
      ...(ragOptions && typeof ragOptions === 'object' ? ragOptions : {}),
      instructions: request.instructions,
      contextMode: request.contextMode === 'global-stratified' ? 'global-stratified' : 'auto'
    };
    const totalChars = computeTotalRawChars(serializedDocs);
    const workerThreshold = Number.isInteger(options.directFullThreshold)
      ? options.directFullThreshold
      : RAG_LIMITS.DIRECT_FULL_THRESHOLD;
    const useWorker = totalChars > workerThreshold || options.contextMode === 'global-stratified';
    return { serializedDocs, options, useWorker };
  }
  async function runContextSelectionWorker(serializedDocs, options, session) {
    const worker = new RagWorkerClass(path.join(__dirname, '../../backend/ragWorker.js'), {
      workerData: { documents: serializedDocs, options }
    });
    session.worker = worker;
    try {
      const value = await new Promise((resolve, reject) => {
        let done = false;
        const finish = (error, result) => { if (done) return; done = true; clearTimeout(timer); error ? reject(error) : resolve(result); };
        const timer = setTimeout(() => finish(new Error('GENERATION_TIMEOUT')), 30000);
        worker.once('message', msg => msg && typeof msg === 'object' ? finish(null, msg) : finish(new Error('GENERATION_FAILED')));
        worker.once('error', () => finish(new Error('GENERATION_FAILED')));
        worker.once('exit', () => finish(new Error('GENERATION_FAILED')));
      });
      if (value?.status === 'ok' && value.evidenceBuild && !(value.evidenceBuild.validIds instanceof Set)) {
        value.evidenceBuild.validIds = new Set(Array.isArray(value.evidenceBuild.validIds) ? value.evidenceBuild.validIds : []);
      }
      return value;
    } finally {
      await Promise.resolve(worker.terminate()).catch(() => {});
      if (session.worker === worker) session.worker = null;
    }
  }
  async function generateH5P(request, event) {
    const sender = event.sender;
    const session = sessionFor(sender);
    if (session.busy) return fail('BUSY');
    const activityConfig = resolveGenerationConfig(request.activityType);
    if (!activityConfig || !isValidActivityCount(activityConfig.workerType, request.questionCount)) {
      return fail('UNSUPPORTED_TYPE');
    }
    const isEditableType = EDITABLE_TYPES.has(activityConfig.workerType);
    const hasSessionId = typeof request.sessionId === 'string';
    if (!isEditableType && hasSessionId) return fail('UNSUPPORTED_TYPE');
    if (isEditableType && !hasSessionId) return fail('EDITOR_SESSION_REQUIRED');
    const useEditorialRoute = isEditableType;
    if (useEditorialRoute) {
      const editorSession = editor?.getSession?.(sender, request.sessionId);
      if (!editorSession) return fail('SESSION_NOT_FOUND');
      if (editorSession.busy) return fail('BUSY');
    }
    const documents = request.documentIds.map(id => inspection.getDocument(sender, id));
    if (documents.some(doc => !doc)) return fail('DOCUMENT_NOT_FOUND');
    session.busy = true;
    if (useEditorialRoute) editor.setSessionBusy(sender, request.sessionId, true);
    const requestAbort = new AbortController();
    session.requestAbort = requestAbort;
    try {
      let key;
      try { key = storage.getApiKey(); } catch { return fail('SECURE_STORAGE_UNAVAILABLE'); }
      if (!key) return fail('MISSING_KEY');

      const preparedContext = prepareContextSelection(documents, request);
      const selection = preparedContext.useWorker
        ? await runContextSelectionWorker(preparedContext.serializedDocs, preparedContext.options, session)
        : selectContextForGeneration(preparedContext.serializedDocs, preparedContext.options);
      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      if (session.closed || sender.isDestroyed() || request.documentIds.some((id, i) => inspection.getDocument(sender, id) !== documents[i])) return fail('DOCUMENT_NOT_FOUND');
      if (selection?.status === 'insufficient_match') {
        return { ...fail('NO_RELEVANT_CONTEXT'), contextSummary: selection.summary || null };
      }
      if (selection?.status !== 'ok' || !selection.evidenceBuild) {
        return fail('GENERATION_FAILED');
      }
      const evidenceBuild = selection.evidenceBuild;
      const contextSummary = selection.summary || null;
      if (evidenceBuild.rawChars > MAX_SOURCE_CHARS || evidenceBuild.formattedContext.length > MAX_EVIDENCE_CONTEXT_CHARS) {
        return fail('SOURCE_TOO_LARGE');
      }

      const items = await generate(evidenceBuild.formattedContext, key, request.instructions, request.questionCount, {
        signal: AbortSignal.any([session.abort.signal, requestAbort.signal]),
        activityType: activityConfig.workerType,
        validEvidenceIds: evidenceBuild.validIds,
        contextMode: selection.mode
      });
      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      if (session.closed || sender.isDestroyed() || request.documentIds.some((id, i) => inspection.getDocument(sender, id) !== documents[i])) return fail('DOCUMENT_NOT_FOUND');
      const safeTitle = typeof request.title === 'string' && request.title.trim() ? request.title.trim() : undefined;
      const sourceFiles = documents
        .map(doc => (typeof doc?.name === 'string' && doc.name.trim() ? { name: doc.name.trim().slice(0, 255) } : null))
        .filter(Boolean);
      if (useEditorialRoute) {
        if (!editor?.getSession?.(sender, request.sessionId)) return fail('SESSION_NOT_FOUND');
        let editableActivity;
        try {
          editableActivity = createEditableActivity({
            activityType: activityConfig.workerType,
            title: safeTitle,
            items,
            evidence: evidenceBuild.evidence
          });
        } catch {
          if (!session.closed && !sender.isDestroyed()) sendNativeNotification(event, NATIVE_NOTIFICATIONS.GENERATION_ERROR);
          return fail('INVALID_RESPONSE');
        }
        const saved = editor.saveGeneratedContent(sender, request.sessionId, {
          activity: editableActivity,
          source: {
            activityType: activityConfig.workerType,
            questionCount: request.questionCount,
            title: safeTitle || null,
            instructions: request.instructions
          },
          sourceFiles
        });
        if (saved.status !== 'ok') {
          if (!session.closed && !sender.isDestroyed()) sendNativeNotification(event, NATIVE_NOTIFICATIONS.GENERATION_ERROR);
          return saved;
        }
        sendNativeNotification(event, NATIVE_NOTIFICATIONS.EDITABLE_READY);
        return {
          status: 'ok',
          kind: 'editable',
          sessionId: saved.sessionId,
          draftId: saved.draftId,
          courseId: saved.courseId,
          limits: saved.limits,
          formatLimits: saved.formatLimits,
          activity: saved.activity,
          issues: saved.issues,
          evidenceWarnings: saved.evidenceWarnings,
          source: saved.source,
          sourceFiles: saved.sourceFiles,
          questionCount: saved.activity.items.length,
          contextSummary
        };
      }
      // Para formatos directos (previos a H5P-46), extrae la trazabilidad de solo lectura
      // y elimina evidenciaIds antes de enviar los ítems al worker de empaquetado .h5p.
      const evidenceByIndex = Array.isArray(items)
        ? items.map(item => (Array.isArray(item?.evidenciaIds) ? item.evidenciaIds : []))
        : [];
      const packageItems = Array.isArray(items)
        ? items.map(item => {
          if (!item || typeof item !== 'object' || Array.isArray(item) || !Object.hasOwn(item, 'evidenciaIds')) {
            return item;
          }
          const copy = { ...item };
          delete copy.evidenciaIds;
          return copy;
        })
        : items;
      let bytes;
      try { bytes = await buildPackage(packageItems, session, activityConfig.workerType, safeTitle); }
      catch {
        if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
        if (!session.closed && !sender.isDestroyed()) sendNativeNotification(event, NATIVE_NOTIFICATIONS.GENERATION_ERROR);
        return fail('PACKAGE_FAILED');
      }
      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      if (session.closed || sender.isDestroyed() || request.documentIds.some((id, i) => inspection.getDocument(sender, id) !== documents[i])) return fail('DOCUMENT_NOT_FOUND');
      const packageId = randomUUID();
      session.package = { id: packageId, bytes, h5pType: activityConfig.projectLabel, sourceFiles };
      const traceability = buildReadOnlyTraceability(activityConfig.workerType, packageItems, evidenceByIndex, evidenceBuild.evidence);
      sendNativeNotification(event, NATIVE_NOTIFICATIONS.GENERATION_READY);
      return { status: 'ok', kind: 'package', packageId, questionCount: packageItems.length, traceability, contextSummary };
    } catch (error) {
      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      const code = ['API_KEY_INVALID', 'API_ACCESS_DENIED', 'MODEL_UNAVAILABLE', 'QUOTA', 'INVALID_RESPONSE', 'NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'API_REQUEST_FAILED', 'GENERATION_TIMEOUT', 'GENERATION_CANCELLED'].includes(error?.message) ? error.message : 'GENERATION_FAILED';
      if (!session.closed && !sender.isDestroyed() && code !== 'GENERATION_CANCELLED') {
        sendNativeNotification(event, NATIVE_NOTIFICATIONS.GENERATION_ERROR);
      }
      if (code === 'INVALID_RESPONSE' && Object.hasOwn(RESPONSE_REASONS, error.reason)) {
        return { ...fail(code), reason: error.reason, message: `No se pudo validar la actividad. ${RESPONSE_REASONS[error.reason]}` };
      }
      return fail(code);
    } finally {
      if (useEditorialRoute) editor?.setSessionBusy?.(sender, request.sessionId, false);
      if (session.requestAbort === requestAbort) session.requestAbort = null;
      session.busy = false;
    }
  }
  async function prepareReviewed(request, event) {
    const sender = event.sender;
    const session = sessionFor(sender);
    if (session.busy) return fail('BUSY');
    const editorSession = editor?.getSession?.(sender, request.sessionId);
    if (!editorSession) return fail('SESSION_NOT_FOUND');
    if (editorSession.busy) return fail('BUSY');
    if (!editorSession.activity || !editorSession.source) return fail('NO_EDITABLE_CONTENT');
    if (editorSession.activity.revision !== request.expectedRevision) {
      return { ...fail('REVISION_CONFLICT'), revision: editorSession.activity.revision };
    }

    let confirmedActivity;
    try {
      confirmedActivity = confirmActivityReview(editorSession.activity);
    } catch (error) {
      if (error?.code === 'INVALID_CONTENT') {
        return { ...fail('INVALID_CONTENT'), issues: error.issues || [] };
      }
      return fail('INVALID_CONTENT');
    }

    let projectedItems;
    try {
      projectedItems = toPackageItems(confirmedActivity);
    } catch {
      return fail('INVALID_CONTENT');
    }

    const activityConfig = resolveGenerationConfig(confirmedActivity.activityType);
    if (!activityConfig) return fail('UNSUPPORTED_TYPE');

    session.busy = true;
    editor.setSessionBusy(sender, request.sessionId, true);
    const requestAbort = new AbortController();
    session.requestAbort = requestAbort;
    try {
      const saved = editor.saveConfirmedActivity(sender, request.sessionId, confirmedActivity);
      if (saved.status !== 'ok') return saved;

      let bytes;
      try {
        bytes = await buildPackage(projectedItems, session, confirmedActivity.activityType, confirmedActivity.title, { reviewed: true });
      } catch {
        if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
        if (!session.closed && !sender.isDestroyed()) sendNativeNotification(event, NATIVE_NOTIFICATIONS.GENERATION_ERROR);
        return fail('PACKAGE_FAILED');
      }

      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      if (session.closed || sender.isDestroyed()) return fail('SESSION_NOT_FOUND');
      const currentEditor = editor.getSession(sender, request.sessionId);
      if (!currentEditor) return fail('SESSION_NOT_FOUND');
      if (currentEditor.activity?.revision !== confirmedActivity.revision ||
          currentEditor.activity?.reviewedRevision !== confirmedActivity.revision) {
        return { ...fail('REVISION_CONFLICT'), revision: currentEditor.activity?.revision };
      }

      const packageId = randomUUID();
      session.package = {
        id: packageId,
        bytes,
        h5pType: activityConfig.projectLabel,
        sourceFiles: Array.isArray(currentEditor.sourceFiles) ? [...currentEditor.sourceFiles] : [],
        editorSessionId: currentEditor.id,
        draftId: currentEditor.draftId,
        revision: confirmedActivity.revision,
        editorialSnapshot: structuredClone({
          activity: confirmedActivity,
          source: currentEditor.source
        })
      };

      return {
        status: 'ok',
        packageId,
        sessionId: currentEditor.id,
        revision: confirmedActivity.revision,
        reviewedRevision: confirmedActivity.reviewedRevision,
        questionCount: confirmedActivity.items.length,
        title: confirmedActivity.title
      };
    } finally {
      editor?.setSessionBusy?.(sender, request.sessionId, false);
      if (session.requestAbort === requestAbort) session.requestAbort = null;
      session.busy = false;
    }
  }
  async function cancelGeneration(_request, event) {
    const session = sessions.get(event.sender);
    if (!session || session.closed) return { status: 'ok', cancelled: false };
    const hadActive = Boolean(session.requestAbort || session.worker);
    if (session.requestAbort) session.requestAbort.abort();
    if (session.worker) Promise.resolve(session.worker.terminate()).catch(() => {});
    return { status: 'ok', cancelled: hadActive };
  }
  function verifyPackageCurrent(pkg, sender, session, packageId) {
    if (!session || session.closed || sender.isDestroyed() || session.package?.id !== packageId) {
      return session?.stalePackageIds?.has(packageId) ? 'REVISION_CONFLICT' : 'NOT_FOUND';
    }
    if (pkg.editorSessionId) {
      const editorSession = editor?.getSession?.(sender, pkg.editorSessionId);
      if (!editorSession) return 'NOT_FOUND';
      if (editorSession.activity?.revision !== pkg.revision ||
          editorSession.activity?.reviewedRevision !== pkg.revision) {
        return 'REVISION_CONFLICT';
      }
    }
    return null;
  }
  async function saveH5PFile(request, event) {
    const sender = event.sender;
    const session = sessions.get(sender);
    if (!session || session.closed) return fail('NOT_FOUND');
    if (session.package?.id !== request.packageId) {
      return fail(session.stalePackageIds?.has(request.packageId) ? 'REVISION_CONFLICT' : 'NOT_FOUND');
    }
    if (session.busy) return fail('BUSY');
    const pkg = session.package;
    const preDialogError = verifyPackageCurrent(pkg, sender, session, request.packageId);
    if (preDialogError) return fail(preDialogError);
    const editorCourseId = pkg.editorSessionId ? editor?.getSession?.(sender, pkg.editorSessionId)?.courseId : null;
    const courseId = request.courseId || editorCourseId || 'unassigned';
    if (courseId !== 'unassigned' && !storage.getCourseById(courseId)) return fail('INVALID_COURSE');
    session.busy = true;
    try {
      const proposed = request.suggestedName.trim().replace(/\.h5p$/i, '').trim() + '.h5p';
      const choice = await dialog.showSaveDialog(BrowserWindow.fromWebContents(sender), {
        title: 'Guardar actividad H5P', defaultPath: path.join(resolveDefaultSaveDirectory(app), proposed),
        filters: [{ name: 'Actividad H5P', extensions: ['h5p'] }]
      });
      if (choice.canceled || !choice.filePath) return { status: 'cancelled' };
      const postDialogError = verifyPackageCurrent(pkg, sender, session, request.packageId);
      if (postDialogError) return fail(postDialogError);
      if (!/\.h5p$/i.test(choice.filePath)) {
        return { status: 'error', code: 'SAVE_FAILED', message: 'El archivo debe conservar la extensión .h5p.' };
      }
      const filePath = choice.filePath;
      let abortReason = null;
      try {
        await writeH5PFile(pkg.bytes, filePath, {
          fileSystem,
          checkBeforeRename: () => {
            abortReason = verifyPackageCurrent(pkg, sender, session, request.packageId);
            return abortReason === null;
          }
        });
      } catch (error) {
        if (error?.code === 'WRITE_ABORTED') return fail(abortReason || 'NOT_FOUND');
        return fail('SAVE_FAILED');
      }
      let projectSaved = true;
      let projectId = null;
      const projectInput = {
        title: path.basename(filePath, path.extname(filePath)),
        courseId,
        h5pType: pkg.h5pType || 'Cuestionario de opción múltiple',
        filePath,
        sourceFiles: Array.isArray(pkg.sourceFiles) ? pkg.sourceFiles : [],
        fileSizeBytes: pkg.bytes.length
      };
      try {
        const savedProject = pkg.editorialSnapshot
          ? storage.saveExportedProject(projectInput, pkg.editorialSnapshot)
          : storage.saveProject(projectInput);
        if (typeof savedProject?.id === 'string' && savedProject.id) projectId = savedProject.id;
      } catch { projectSaved = false; }

      if (pkg.editorialSnapshot) {
        let draftRemoved = false;
        if (projectSaved) {
          if (pkg.draftId && typeof storage.deleteDraft === 'function') {
            try {
              draftRemoved = Boolean(storage.deleteDraft(pkg.draftId));
            } catch {
              draftRemoved = false;
            }
          }
          if (session.package?.id === request.packageId) session.package = null;
          if (pkg.editorSessionId) editor?.closeSessionById?.(pkg.editorSessionId, 'exported');
        }
        sendNativeNotification(event, NATIVE_NOTIFICATIONS.SAVE_COMPLETE);
        return {
          status: 'ok',
          fileName: path.basename(filePath),
          folderName: path.basename(path.dirname(filePath)) || '',
          fileSaved: true,
          projectSaved,
          projectId,
          draftRemoved,
          draftId: pkg.draftId || null
        };
      }

      sendNativeNotification(event, NATIVE_NOTIFICATIONS.SAVE_COMPLETE);
      return { status: 'ok', fileName: path.basename(filePath), folderName: path.basename(path.dirname(filePath)) || '', fileSaved: true, projectSaved, projectId };
    } catch { return fail('SAVE_FAILED'); }
    finally { session.busy = false; }
  }
  async function regenerateItem(request, event) {
    const sender = event.sender;
    const session = sessionFor(sender);
    if (session.busy) return fail('BUSY');
    const editorSession = editor?.getSession?.(sender, request.sessionId);
    if (!editorSession) return fail('SESSION_NOT_FOUND');
    if (editorSession.busy) return fail('BUSY');
    if (!editorSession.activity || !editorSession.source) return fail('NO_EDITABLE_CONTENT');
    if (editorSession.activity.revision !== request.expectedRevision) {
      return { ...fail('REVISION_CONFLICT'), revision: editorSession.activity.revision };
    }

    const activity = editorSession.activity;
    const itemIndex = activity.items.findIndex(item => item.id === request.itemId);
    if (itemIndex < 0) return fail('ITEM_NOT_FOUND');

    const adapter = getFormatAdapter(activity.activityType);
    const otherEditableItems = activity.items.filter((_, idx) => idx !== itemIndex);
    if (activity.activityType === 'crossword') {
      const invalidOther = otherEditableItems.some(entry => !normalizeSpanishWord(entry.word, { uppercase: true }));
      if (invalidOther) return fail('OTHER_ITEMS_INVALID');
    }

    const documents = request.documentIds.map(id => inspection.getDocument(sender, id));
    if (documents.some(doc => !doc)) return fail('DOCUMENT_NOT_FOUND');

    const baseInstructions = typeof editorSession.source.instructions === 'string' ? editorSession.source.instructions : '';
    const itemInstructions = typeof request.itemInstructions === 'string' ? request.itemInstructions.trim() : '';
    const combinedQueryInstructions = [baseInstructions, itemInstructions].filter(Boolean).join('\n');

    session.busy = true;
    editor.setSessionBusy(sender, request.sessionId, true);
    const requestAbort = new AbortController();
    session.requestAbort = requestAbort;
    try {
      let key;
      try { key = storage.getApiKey(); } catch { return fail('SECURE_STORAGE_UNAVAILABLE'); }
      if (!key) return fail('MISSING_KEY');

      const preparedContext = prepareContextSelection(documents, {
        instructions: combinedQueryInstructions,
        contextMode: request.contextMode === 'global-stratified' ? 'global-stratified' : 'auto'
      });
      const selection = preparedContext.useWorker
        ? await runContextSelectionWorker(preparedContext.serializedDocs, preparedContext.options, session)
        : selectContextForGeneration(preparedContext.serializedDocs, preparedContext.options);

      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      if (session.closed || sender.isDestroyed() || request.documentIds.some((id, i) => inspection.getDocument(sender, id) !== documents[i])) {
        return fail('DOCUMENT_NOT_FOUND');
      }
      if (selection?.status === 'insufficient_match') {
        return { ...fail('NO_RELEVANT_CONTEXT'), contextSummary: selection.summary || null };
      }
      if (selection?.status !== 'ok' || !selection.evidenceBuild) {
        return fail('GENERATION_FAILED');
      }

      const evidenceBuild = selection.evidenceBuild;
      if (evidenceBuild.rawChars > MAX_SOURCE_CHARS || evidenceBuild.formattedContext.length > MAX_EVIDENCE_CONTEXT_CHARS) {
        return fail('SOURCE_TOO_LARGE');
      }

      const currentItemSummary = adapter.summarizeForPrompt(activity.items[itemIndex]);
      const otherItemsSummary = otherEditableItems.map(entry => adapter.summarizeForPrompt(entry));

      const regenerated = await regenerateSingleItem(activity.activityType, evidenceBuild.formattedContext, key, {
        instructions: baseInstructions,
        itemInstructions,
        totalCount: activity.items.length,
        itemIndex,
        currentItem: currentItemSummary,
        otherItems: otherItemsSummary
      }, {
        signal: AbortSignal.any([session.abort.signal, requestAbort.signal]),
        validEvidenceIds: evidenceBuild.validIds,
        contextMode: selection.mode
      });

      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      if (session.closed || sender.isDestroyed() || request.documentIds.some((id, i) => inspection.getDocument(sender, id) !== documents[i])) {
        return fail('DOCUMENT_NOT_FOUND');
      }
      const currentEditor = editor.getSession(sender, request.sessionId);
      if (!currentEditor || !currentEditor.activity) return fail('SESSION_NOT_FOUND');
      if (currentEditor.activity.revision !== request.expectedRevision) {
        return { ...fail('REVISION_CONFLICT'), revision: currentEditor.activity.revision };
      }

      const incomingEvidenceIds = Array.isArray(regenerated?.evidenciaIds) ? [...regenerated.evidenciaIds] : [];
      let proposedItem;
      try {
        proposedItem = createEditableItemFromGenerated(activity.activityType, regenerated, {
          preserveId: request.itemId
        });
      } catch {
        return fail('INVALID_RESPONSE');
      }

      const proposalId = randomUUID();
      const pending = {
        proposalId,
        itemId: request.itemId,
        baseRevision: currentEditor.activity.revision,
        proposedItem,
        incomingEvidence: evidenceBuild.evidence,
        incomingEvidenceIds,
        createdAt: Date.now()
      };
      const storedPending = editor.setPendingRegeneration(sender, request.sessionId, pending);
      if (storedPending.status !== 'ok') return storedPending;

      const fragById = new Map(evidenceBuild.evidence.fragments.map(frag => [frag.id, frag]));
      const proposedEvidence = incomingEvidenceIds.map(id => fragById.get(id)).filter(Boolean);

      return {
        status: 'ok',
        proposalId,
        sessionId: currentEditor.id,
        itemId: request.itemId,
        baseRevision: currentEditor.activity.revision,
        currentItem: structuredClone(currentEditor.activity.items[itemIndex]),
        proposedItem: structuredClone(proposedItem),
        proposedEvidence,
        contextSummary: selection.summary || null
      };
    } catch (error) {
      if (requestAbort.signal.aborted && !session.closed) return fail('GENERATION_CANCELLED');
      const code = ['API_KEY_INVALID', 'API_ACCESS_DENIED', 'MODEL_UNAVAILABLE', 'QUOTA', 'INVALID_RESPONSE', 'NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'API_REQUEST_FAILED', 'GENERATION_TIMEOUT', 'GENERATION_CANCELLED'].includes(error?.message)
        ? error.message
        : 'GENERATION_FAILED';
      if (code === 'INVALID_RESPONSE' && Object.hasOwn(RESPONSE_REASONS, error.reason)) {
        return { ...fail(code), reason: error.reason, message: `No se pudo validar la propuesta regenerada. ${RESPONSE_REASONS[error.reason]}` };
      }
      return fail(code);
    } finally {
      editor?.setSessionBusy?.(sender, request.sessionId, false);
      if (session.requestAbort === requestAbort) session.requestAbort = null;
      session.busy = false;
    }
  }
  async function exportToMoodle(request, event) {
    const sender = event.sender;
    const session = sessions.get(sender);
    if (!session || session.closed) return fail('NOT_FOUND');
    if (session.package?.id !== request.packageId) {
      return fail(session.stalePackageIds?.has(request.packageId) ? 'REVISION_CONFLICT' : 'NOT_FOUND');
    }
    if (session.busy) return fail('BUSY');
    const pkg = session.package;
    const currentError = verifyPackageCurrent(pkg, sender, session, request.packageId);
    if (currentError) return fail(currentError);

    let creds;
    try {
      creds = typeof storage?.getMoodleCredentials === 'function' ? storage.getMoodleCredentials() : null;
    } catch {
      return fail('SECURE_STORAGE_UNAVAILABLE');
    }
    if (!creds || !creds.baseUrl || !creds.token) {
      return fail('MOODLE_NOT_CONFIGURED');
    }

    const destination = request.destination === 'course_section' ? 'course_section' : 'private_files';

    session.busy = true;
    const requestAbort = new AbortController();
    session.requestAbort = requestAbort;
    try {
      const combinedSignal = AbortSignal.any([session.abort.signal, requestAbort.signal]);

      if (destination === 'course_section') {
        const published = await publishToMoodleCourse({
          baseUrl: creds.baseUrl,
          token: creds.token,
          bytes: pkg.bytes,
          fileName: request.suggestedName,
          courseId: request.courseId,
          sectionNum: request.sectionNum,
          activityName: request.activityName || request.suggestedName,
          visible: request.visible !== false,
          signal: combinedSignal
        });
        if (requestAbort.signal.aborted && !session.closed) return fail('MOODLE_CANCELLED');
        if (session.closed || sender.isDestroyed()) return fail('NOT_FOUND');

        sendNativeNotification(event, NATIVE_NOTIFICATIONS.MOODLE_PUBLISH_COMPLETE);
        return {
          status: 'ok',
          mode: 'course_section',
          fileName: published.fileName,
          baseUrl: published.baseUrl,
          cmid: published.cmid,
          instanceId: published.instanceId,
          courseId: published.courseId,
          sectionNum: published.sectionNum,
          activityName: published.activityName,
          visible: published.visible,
          activityUrl: published.activityUrl,
          courseUrl: published.courseUrl,
          siteName: creds.siteName || ''
        };
      }

      const uploaded = await uploadToMoodle({
        baseUrl: creds.baseUrl,
        token: creds.token,
        bytes: pkg.bytes,
        fileName: request.suggestedName,
        signal: combinedSignal
      });
      if (requestAbort.signal.aborted && !session.closed) return fail('MOODLE_CANCELLED');
      if (session.closed || sender.isDestroyed()) return fail('NOT_FOUND');

      sendNativeNotification(event, NATIVE_NOTIFICATIONS.MOODLE_EXPORT_COMPLETE);
      return {
        status: 'ok',
        mode: 'private_files',
        fileName: uploaded.fileName,
        baseUrl: uploaded.baseUrl,
        privateFilesUrl: uploaded.privateFilesUrl,
        siteName: creds.siteName || ''
      };
    } catch (error) {
      if (requestAbort.signal.aborted && !session.closed) return fail('MOODLE_CANCELLED');
      const code = typeof error?.code === 'string' && Object.hasOwn(messages, error.code)
        ? error.code
        : 'MOODLE_UPLOAD_FAILED';
      return fail(code);
    } finally {
      if (session.requestAbort === requestAbort) session.requestAbort = null;
      session.busy = false;
    }
  }
  async function resolveRegeneration(request, event) {
    const sender = event.sender;
    const session = sessionFor(sender);
    if (session.busy) return fail('BUSY');
    if (!editor?.resolvePendingRegeneration) return fail('SESSION_NOT_FOUND');
    return editor.resolvePendingRegeneration(sender, request.sessionId, {
      proposalId: request.proposalId,
      decision: request.decision,
      expectedRevision: request.expectedRevision
    });
  }
  return { generateH5P, prepareReviewed, cancelGeneration, saveH5PFile, exportToMoodle, regenerateItem, resolveRegeneration };
}
module.exports = { createH5PGeneration };
