/**
 * frontend/js/editor/editorController.js
 * Controlador del Paso 3 ("Revisar y exportar"): coordina estado, cola de autoguardado,
 * edición de los 12 formatos H5P, regeneración individual con vista comparativa,
 * trazabilidad de evidencia, confirmación global, empaquetado y guardado seguro.
 */
(function (root) {
  'use strict';

  const ALLOWED_EPHEMERAL_EXTS = new Set([
    'pdf', 'txt', 'md', 'csv',
    'docx', 'doc',
    'xlsx', 'xls',
    'pptx', 'odp', 'odt', 'ods', 'rtf'
  ]);
  const MAX_EPHEMERAL_FILE_BYTES = 50 * 1024 * 1024;
  const MAX_EPHEMERAL_FILES = 20;
  const FEMININE_UNITS = new Set(['pregunta', 'afirmación', 'palabra', 'tarjeta']);

  function getAdaptersApi() {
    if (root && root.H5PEditorAdapters) return root.H5PEditorAdapters;
    if (typeof require === 'function') return require('./editorAdapters');
    throw new Error('H5PEditorAdapters no está cargado.');
  }

  function getStateApi() {
    if (root && root.H5PEditorState) return root.H5PEditorState;
    if (typeof require === 'function') return require('./editorState');
    throw new Error('H5PEditorState no está cargado.');
  }

  function getAutosaveApi() {
    if (root && root.H5PEditorAutosave) return root.H5PEditorAutosave;
    if (typeof require === 'function') return require('./editorAutosave');
    throw new Error('H5PEditorAutosave no está cargado.');
  }

  function getFormsApi() {
    if (root && root.H5PEditorForms) return root.H5PEditorForms;
    if (typeof require === 'function') return require('./editorForms');
    throw new Error('H5PEditorForms no está cargado.');
  }

  function getEvidenceApi() {
    if (root && root.H5PEditorEvidence) return root.H5PEditorEvidence;
    if (typeof require === 'function') return require('./editorEvidence');
    return null;
  }

  function getRegenerationApi() {
    if (root && root.H5PEditorRegeneration) return root.H5PEditorRegeneration;
    if (typeof require === 'function') return require('./editorRegeneration');
    return null;
  }

  function sanitizeSuggestedFileName(title, activityType) {
    const adapter = getAdaptersApi().getAdapter(activityType);
    const fallback = adapter?.defaultFileName || 'actividad';
    if (typeof title !== 'string') return fallback;
    const cleaned = title
      .replace(/\.h5p$/i, '')
      .replace(/[\\/:*?"<>|\x00-\x1f\x7f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
    if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
    return cleaned;
  }

  function isItemNonEmpty(item, activityType = 'questionset') {
    return getAdaptersApi().isItemNonEmpty(activityType, item);
  }

  function getFileExt(name) {
    if (typeof name !== 'string' || !name.includes('.')) return '';
    return name.split('.').pop().toLowerCase();
  }

  function createEditorController({
    container,
    api = null,
    dialog = null,
    onBack = null,
    onExported = null,
    onCreateAnother = null,
    onSessionClosed = null,
    onOpenSource = null,
    pickEvidence = null,
    getActiveDocumentIds = null,
    runRegenerationFlow = null
  } = {}) {
    const Adapters = getAdaptersApi();
    const State = getStateApi();
    const Autosave = getAutosaveApi();
    const Forms = getFormsApi();
    const Evidence = getEvidenceApi();
    const Regen = getRegenerationApi();

    let state = State.createEditorState(null);
    let autosave = null;
    let contextToken = 0;
    let resizeObserver = null;
    let backCallback = onBack;
    let createAnotherCallback = onCreateAnother;
    let openSourceCallback = onOpenSource;
    let activeDocIdsCallback = getActiveDocumentIds;
    let preparingCancelRequested = false;
    let createAnotherInFlight = false;

    function getApi() {
      return api || (root && root.academicAPI) || null;
    }

    function getDialog() {
      return dialog || (root && root.uiDialog) || null;
    }

    function notifyToast(message, type = 'info') {
      if (root && typeof root.uiMessage === 'function') root.uiMessage(message, type);
    }

    function focusControl(selectorOrEl) {
      if (!container) return;
      const dlg = getDialog();
      if (dlg && typeof dlg.isOpen === 'function' && dlg.isOpen()) return;
      if (typeof selectorOrEl === 'string') {
        Forms.focusSelector(container, selectorOrEl);
      } else if (selectorOrEl && typeof selectorOrEl.focus === 'function' && !selectorOrEl.disabled) {
        selectorOrEl.focus();
      }
    }

    function computeCompactMode() {
      if (!container) return false;
      const width = container.getBoundingClientRect?.().width || container.clientWidth || (root?.innerWidth || 1024);
      return width > 0 && width < Forms.COMPACT_BREAKPOINT_PX;
    }

    function syncCompactMode() {
      const nextCompact = computeCompactMode();
      if (nextCompact !== state.isCompact) {
        state.isCompact = nextCompact;
        const card = container?.querySelector('#editor-panel-card');
        if (card) card.classList.toggle('is-compact', nextCompact);
      }
    }

    function setupResizeObserver() {
      if (resizeObserver) {
        try { resizeObserver.disconnect(); } catch {}
        resizeObserver = null;
      }
      if (!container || typeof ResizeObserver !== 'function') return;
      resizeObserver = new ResizeObserver(() => syncCompactMode());
      resizeObserver.observe(container);
    }

    function renderStructural({ preserveFocus = true, focusSelectorAfter = null } = {}) {
      if (!container) return;
      const focusDesc = preserveFocus ? Forms.captureFocusDescriptor(container) : null;
      state.isCompact = computeCompactMode();
      container.innerHTML = Forms.renderEditorTemplate(state);
      if (focusSelectorAfter) {
        focusControl(focusSelectorAfter);
      } else if (focusDesc) {
        Forms.restoreFocusDescriptor(container, focusDesc);
      }
    }

    function syncIncremental() {
      if (!container) return;
      Forms.syncEditorIncremental(container, state);
    }

    function invalidatePreparedReview() {
      state.lastMoodleExport = null;
      if (state.preparedPackage || state.exportState === 'ready' || state.exportState === 'error') {
        state.preparedPackage = null;
        if (state.exportState !== 'exported') {
          state.exportState = 'idle';
          state.exportMessage = '';
          state.exportTone = 'info';
        }
      }
    }

    async function releaseEphemeralDocs(docsList) {
      if (!Array.isArray(docsList) || docsList.length === 0) return;
      const bridge = getApi();
      if (!bridge?.releaseDocument) return;
      await Promise.all(
        docsList.map(doc => doc?.documentId ? bridge.releaseDocument(doc.documentId).catch(() => {}) : Promise.resolve())
      );
    }

    function resolveRegenerationSources() {
      const liveIds = typeof activeDocIdsCallback === 'function'
        ? (activeDocIdsCallback() || []).filter(id => typeof id === 'string' && id.trim())
        : [];
      if (liveIds.length > 0) {
        const names = state.liveSourceNames instanceof Set && state.liveSourceNames.size > 0
          ? Array.from(state.liveSourceNames)
          : liveIds.map((_, idx) => `Documento ${idx + 1}`);
        return { documentIds: liveIds, sourceNames: names, isEphemeral: false };
      }
      if (Array.isArray(state.ephemeralDocs) && state.ephemeralDocs.length > 0) {
        return {
          documentIds: state.ephemeralDocs.map(d => d.documentId),
          sourceNames: state.ephemeralDocs.map(d => d.name),
          isEphemeral: true
        };
      }
      return { documentIds: [], sourceNames: [], isEphemeral: false };
    }

    function initAutosave(token) {
      if (autosave) autosave.destroy();
      autosave = Autosave.createAutosaveQueue({
        debounceMs: 350,
        getRevision: () => state.serverRevision,
        sendUpdate: async ({ expectedRevision, operations }) => {
          const bridge = getApi();
          if (!bridge?.updateEditor || !state.sessionId) {
            return { status: 'error', code: 'SESSION_NOT_FOUND', message: 'La sesión de edición no está disponible.' };
          }
          return bridge.updateEditor({
            sessionId: state.sessionId,
            expectedRevision,
            operations
          });
        },
        onStateChange: (nextSaveState, errorMessage = '') => {
          if (token !== contextToken) return;
          state.saveState = nextSaveState;
          state.saveError = nextSaveState === 'error' ? errorMessage : '';
          if (nextSaveState === 'saved') state.lastSavedAt = new Date().toISOString();
          syncIncremental();
        },
        onSynced: (response, batch) => {
          if (token !== contextToken) return;
          state.serverRevision = response.activity.revision;
          const adapter = Adapters.getAdapter(response.activity.activityType);

          const hadStructural = batch.some(op =>
            op.type === 'addItem' ||
            op.type === 'removeItem' ||
            op.type === 'moveItem' ||
            op.type === 'addDistractor' ||
            op.type === 'removeDistractor'
          );
          if (hadStructural) {
            const prevIds = new Set((state.activity?.items || []).map(item => item.id));
            const prevActive = State.getActiveItem(state);
            const prevDistIds = new Set((prevActive?.distractors || []).map(d => d.id));

            state.activity = State.cloneValue(response.activity);
            state.issues = Array.isArray(response.issues) ? response.issues : State.computeLocalIssues(response.activity);
            state.evidenceWarnings = Array.isArray(response.evidenceWarnings)
              ? response.evidenceWarnings
              : State.computeLocalEvidenceWarnings(response.activity);

            if (batch.some(op => op.type === 'addItem')) {
              const added = state.activity.items.find(item => !prevIds.has(item.id));
              if (added) state.activeItemId = added.id;
              renderStructural({ preserveFocus: false, focusSelectorAfter: adapter.primaryFieldSelector });
            } else if (batch.some(op => op.type === 'addDistractor')) {
              const nextActive = State.getActiveItem(state);
              const addedDist = (nextActive?.distractors || []).find(d => !prevDistIds.has(d.id));
              renderStructural({
                preserveFocus: !addedDist,
                focusSelectorAfter: addedDist ? `#editor-option-${addedDist.id}` : null
              });
            } else if (batch.some(op => op.type === 'removeDistractor')) {
              const nextActive = State.getActiveItem(state);
              const firstDist = nextActive?.distractors?.[0];
              renderStructural({
                preserveFocus: false,
                focusSelectorAfter: firstDist ? `#editor-option-${firstDist.id}` : adapter.primaryFieldSelector
              });
            } else {
              if (!state.activity.items.some(item => item.id === state.activeItemId)) {
                state.activeItemId = state.activity.items[0]?.id || null;
              }
              renderStructural({ preserveFocus: true });
            }
          } else {
            // Conserva el estado local mientras existan ediciones pendientes por enviar al proceso principal.
            if (!autosave.hasPending()) {
              state.issues = Array.isArray(response.issues) ? response.issues : State.computeLocalIssues(response.activity);
              state.evidenceWarnings = Array.isArray(response.evidenceWarnings)
                ? response.evidenceWarnings
                : State.computeLocalEvidenceWarnings(response.activity);
              state.activity.revision = response.activity.revision;
              state.activity.reviewedRevision = response.activity.reviewedRevision;
              const serverById = new Map(response.activity.items.map(item => [item.id, item]));
              state.activity.items.forEach(localItem => {
                const srv = serverById.get(localItem.id);
                if (!srv) return;
                if (srv.reviewed) localItem.reviewed = true;
                else delete localItem.reviewed;
                if (Array.isArray(srv.evidenceIds)) localItem.evidenceIds = [...srv.evidenceIds];
                if (srv.evidenceStatus) localItem.evidenceStatus = srv.evidenceStatus;
              });
            } else {
              state.issues = State.computeLocalIssues(state.activity);
              state.evidenceWarnings = State.computeLocalEvidenceWarnings(state.activity);
            }
            syncIncremental();
          }
        },
        onError: (err) => {
          if (token !== contextToken) return;
          state.saveState = 'error';
          state.saveError = err?.message || 'No se pudo guardar el borrador editable. Conserva esta ventana abierta e inténtalo de nuevo.';
          if (err?.code === 'REVISION_CONFLICT' && Number.isSafeInteger(err.revision)) {
            state.serverRevision = err.revision;
          }
          syncIncremental();
        }
      });
    }

    function applyLocalEdit(operation, { immediate = false } = {}) {
      if (!state.activity) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const { activity: nextActivity, changed } = State.applyOptimisticOperation(state.activity, operation);
      state.activity = nextActivity;
      state.issues = State.computeLocalIssues(state.activity);
      state.evidenceWarnings = State.computeLocalEvidenceWarnings(state.activity);
      if (changed) {
        invalidatePreparedReview();
      }
      autosave?.enqueue(operation, { immediate });
      syncIncremental();
    }

    function selectItem(itemId, { focusField = null } = {}) {
      if (!state.activity || !itemId || itemId === state.activeItemId) {
        if (focusField) focusControl(focusField);
        return;
      }
      if (!state.activity.items.some(item => item.id === itemId)) return;
      state.activeItemId = itemId;
      renderStructural({ preserveFocus: !focusField, focusSelectorAfter: focusField });
    }

    function goToFirstError() {
      const target = State.getFirstIssueTarget(state);
      if (!target) return;
      if (target.itemId && target.itemId !== state.activeItemId) {
        selectItem(target.itemId, { focusField: target.selector });
      } else {
        focusControl(target.selector);
      }
    }

    async function handleAddItem() {
      if (!state.activity) return;
      const adapter = Adapters.getAdapter(state.activity.activityType);
      if (!adapter.isMultiItem || state.activity.items.length >= adapter.maxCount) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      invalidatePreparedReview();
      autosave?.enqueue({ type: 'addItem' }, { immediate: true });
      await autosave?.flush();
    }

    async function handleMoveItem(delta) {
      if (!state.activity) return;
      const adapter = Adapters.getAdapter(state.activity.activityType);
      if (!adapter.isMultiItem || adapter.supportsReorder === false) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const currentIdx = State.getActiveItemIndex(state);
      const nextIdx = currentIdx + delta;
      if (currentIdx < 0 || nextIdx < 0 || nextIdx >= state.activity.items.length) return;
      const item = state.activity.items[currentIdx];
      const op = { type: 'moveItem', itemId: item.id, index: nextIdx };
      const { activity: nextActivity } = State.applyOptimisticOperation(state.activity, op);
      state.activity = nextActivity;
      state.issues = State.computeLocalIssues(state.activity);
      invalidatePreparedReview();

      const preferredButton = delta < 0
        ? (nextIdx === 0 ? '#btn-editor-move-down' : '#btn-editor-move-up')
        : (nextIdx === state.activity.items.length - 1 ? '#btn-editor-move-up' : '#btn-editor-move-down');

      renderStructural({ preserveFocus: false, focusSelectorAfter: preferredButton });
      autosave?.enqueue(op, { immediate: true });
      await autosave?.flush();
    }

    async function handleRemoveItem() {
      if (!state.activity) return;
      const adapter = Adapters.getAdapter(state.activity.activityType);
      if (!adapter.isMultiItem || state.activity.items.length <= adapter.minCount) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const currentIdx = State.getActiveItemIndex(state);
      const item = state.activity.items[currentIdx];
      if (!item) return;

      const isFem = FEMININE_UNITS.has(adapter.unitSingular);
      const dlg = getDialog();
      if (isItemNonEmpty(item, state.activity.activityType) && dlg && typeof dlg.confirm === 'function') {
        const confirmed = await dlg.confirm({
          title: `¿Eliminar ${isFem ? 'esta' : 'este'} ${adapter.unitSingular}?`,
          message: `Se quitará ${isFem ? 'la' : 'el'} ${adapter.unitSingular} ${currentIdx + 1} de este borrador. Podrás añadir ${isFem ? 'nuevas' : 'nuevos'} ${adapter.unitPlural} si lo necesitas.`,
          confirmLabel: `Eliminar ${adapter.unitSingular}`
        });
        if (!confirmed) return;
      }

      const nextActive = state.activity.items[currentIdx + 1] || state.activity.items[currentIdx - 1];
      if (nextActive) state.activeItemId = nextActive.id;
      invalidatePreparedReview();
      autosave?.enqueue({ type: 'removeItem', itemId: item.id }, { immediate: true });
      const res = await autosave?.flush();
      if (res?.ok) {
        focusControl(adapter.primaryFieldSelector);
      }
    }

    async function handleAddDistractor() {
      if (!state.activity || state.activity.activityType !== 'summary') return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const item = State.getActiveItem(state);
      if (!item || !Array.isArray(item.distractors) || item.distractors.length >= 3) return;
      invalidatePreparedReview();
      autosave?.enqueue({ type: 'addDistractor', itemId: item.id }, { immediate: true });
      await autosave?.flush();
    }

    async function handleRemoveDistractor(optionId) {
      if (!state.activity || state.activity.activityType !== 'summary' || !optionId) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const item = State.getActiveItem(state);
      if (!item || !Array.isArray(item.distractors) || item.distractors.length <= 2) return;
      invalidatePreparedReview();
      autosave?.enqueue({ type: 'removeDistractor', itemId: item.id, optionId }, { immediate: true });
      await autosave?.flush();
    }

    async function attachEphemeralFiles(fileList, token) {
      const files = Array.from(fileList || []);
      if (files.length === 0) return { ok: true, added: 0 };
      const bridge = getApi();
      if (!bridge?.inspectDocument) {
        return { ok: false, error: 'La inspección de documentos no está disponible en este entorno.' };
      }
      if (state.ephemeralDocs.length + files.length > MAX_EPHEMERAL_FILES) {
        return { ok: false, error: `Puedes adjuntar hasta ${MAX_EPHEMERAL_FILES} documentos en total.` };
      }
      for (const file of files) {
        if (!ALLOWED_EPHEMERAL_EXTS.has(getFileExt(file.name))) {
          return { ok: false, error: `El archivo "${file.name}" no tiene un formato compatible.` };
        }
        if (!file.size || file.size > MAX_EPHEMERAL_FILE_BYTES) {
          return { ok: false, error: `El archivo "${file.name}" debe tener contenido y pesar como máximo 50 MiB.` };
        }
      }

      let added = 0;
      for (const file of files) {
        if (token !== contextToken) return { ok: false, error: '' };
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (token !== contextToken) return { ok: false, error: '' };
        const res = await bridge.inspectDocument({ name: file.name, bytes });
        if (token !== contextToken) {
          if (res?.status === 'ok' && res.documentId) {
            await bridge.releaseDocument?.(res.documentId).catch(() => {});
          }
          return { ok: false, error: '' };
        }
        if (res?.status !== 'ok' || !res.documentId) {
          return { ok: false, error: res?.message || `No se pudo inspeccionar "${file.name}".` };
        }
        state.ephemeralDocs.push({ documentId: res.documentId, name: file.name });
        state.liveSourceNames.add(file.name);
        added++;
      }
      return { ok: true, added };
    }

    async function handleOpenRegenerateItem() {
      if (!state.activity || !state.sessionId) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      if (state.exportState === 'exported' && !state.sessionId) return;

      const token = contextToken;
      const flushed = await autosave.flush();
      if (token !== contextToken) return;
      if (!flushed.ok) {
        syncIncremental();
        focusControl('#btn-editor-retry-save');
        return;
      }

      const activeItem = State.getActiveItem(state);
      const activeIndex = State.getActiveItemIndex(state);
      if (!activeItem || activeIndex < 0) return;

      const adapter = Adapters.getAdapter(state.activity.activityType);

      if (typeof runRegenerationFlow === 'function') {
        await runRegenerationFlow({ state, activeItem, activeIndex, adapter, resolveRegenerationSources });
        return;
      }

      if (typeof document === 'undefined' || !Regen) return;
      const modal = document.getElementById('modal-confirm-dialog');
      const dlg = getDialog();
      const bridge = getApi();
      if (!modal || !dlg || typeof dlg.open !== 'function' || !bridge?.regenerateEditorItem || !bridge?.resolveEditorRegeneration) {
        return;
      }

      let phase = 'config'; // 'config' | 'loading' | 'comparing'
      let itemInstructions = '';
      let modalError = '';
      let allowGlobalFallback = false;
      let attachingSources = false;
      let currentProposal = null;
      let requestCancelled = false;
      let settling = false;

      modal.innerHTML = `
        <section class="modal-dialog-content regen-dialog" aria-labelledby="regen-dialog-title">
          <header class="modal-dialog-header">
            <h2 class="modal-dialog-title" id="regen-dialog-title">Regenerar elemento con Gemini</h2>
            <button type="button" class="btn-icon" id="regen-dialog-close" aria-label="Cerrar">
              <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12" /></svg>
            </button>
          </header>
          <div class="regen-dialog-body" id="regen-modal-body"></div>
          <footer class="modal-dialog-footer regen-dialog-footer" id="regen-modal-footer"></footer>
        </section>
      `;

      const bodyEl = modal.querySelector('#regen-modal-body');
      const footerEl = modal.querySelector('#regen-modal-footer');
      const closeBtn = modal.querySelector('#regen-dialog-close');

      const rejectProposalQuietly = async (proposal) => {
        if (!proposal || !state.sessionId) return;
        try {
          await bridge.resolveEditorRegeneration({
            sessionId: state.sessionId,
            proposalId: proposal.proposalId,
            decision: 'reject',
            expectedRevision: proposal.baseRevision
          });
        } catch {
          // Limpieza tolerante si la sesión ya se cerró o expiró.
        }
      };

      let finishDialog = () => {};

      const renderModal = (focusTargetSelector = null) => {
        if (settling) return;
        const sources = resolveRegenerationSources();
        if (phase === 'config') {
          bodyEl.innerHTML = Regen.renderRegenConfigHtml({
            activityType: state.activity.activityType,
            itemIndex: activeIndex,
            totalCount: state.activity.items.length,
            activeSourceNames: sources.sourceNames,
            rememberedSourceFiles: state.sourceFiles || [],
            itemInstructions,
            errorMessage: modalError,
            allowGlobalFallback,
            attachingSources
          });
          footerEl.innerHTML = `
            <button type="button" class="btn-secondary" id="regen-btn-cancel">Cancelar</button>
            <button type="button" class="btn-primary" id="regen-btn-submit" ${sources.documentIds.length === 0 || attachingSources ? 'disabled' : ''}>
              Generar propuesta
            </button>
          `;

          const textarea = bodyEl.querySelector('#regen-item-instructions');
          const counter = bodyEl.querySelector('#regen-instructions-counter');
          textarea?.addEventListener('input', e => {
            itemInstructions = String(e.target.value || '').slice(0, 500);
            if (e.target.value !== itemInstructions) e.target.value = itemInstructions;
            if (counter) counter.textContent = `${itemInstructions.length} / 500`;
          });

          const fileInput = bodyEl.querySelector('#regen-ephemeral-file-input');
          bodyEl.querySelector('#btn-regen-attach-files')?.addEventListener('click', () => {
            fileInput?.click();
          });
          fileInput?.addEventListener('change', async e => {
            const chosen = e.target.files;
            if (!chosen || chosen.length === 0) return;
            attachingSources = true;
            modalError = '';
            allowGlobalFallback = false;
            renderModal();
            const attached = await attachEphemeralFiles(chosen, token);
            attachingSources = false;
            if (token !== contextToken || settling) return;
            if (!attached.ok && attached.error) {
              modalError = attached.error;
            }
            renderModal(attached.ok ? '#regen-item-instructions' : '#btn-regen-attach-files');
          });

          bodyEl.querySelector('#btn-regen-retry-global')?.addEventListener('click', () => {
            void requestProposal('global-stratified');
          });
          footerEl.querySelector('#regen-btn-cancel')?.addEventListener('click', () => finishDialog({ accepted: false }));
          footerEl.querySelector('#regen-btn-submit')?.addEventListener('click', () => {
            void requestProposal('auto');
          });
        } else if (phase === 'loading') {
          bodyEl.innerHTML = Regen.renderRegenProgressHtml(
            requestCancelled ? 'Cancelando regeneración…' : 'Generando propuesta alternativa con Gemini…'
          );
          footerEl.innerHTML = `
            <button type="button" class="btn-secondary" id="regen-btn-cancel-request" ${requestCancelled ? 'disabled' : ''}>
              ${requestCancelled ? 'Cancelando…' : 'Cancelar'}
            </button>
          `;
          footerEl.querySelector('#regen-btn-cancel-request')?.addEventListener('click', () => {
            void cancelInFlightRegen();
          });
        } else if (phase === 'comparing' && currentProposal) {
          bodyEl.innerHTML = Regen.renderRegenComparisonHtml({
            activityType: state.activity.activityType,
            itemIndex: activeIndex,
            totalCount: state.activity.items.length,
            currentItem: currentProposal.currentItem,
            proposedItem: currentProposal.proposedItem,
            proposedEvidence: currentProposal.proposedEvidence || [],
            errorMessage: modalError
          });
          footerEl.innerHTML = `
            <button type="button" class="btn-secondary" id="regen-btn-reject">Descartar y conservar actual</button>
            <button type="button" class="btn-secondary" id="regen-btn-again">Generar otra propuesta</button>
            <button type="button" class="btn-primary" id="regen-btn-accept">Aceptar propuesta</button>
          `;
          footerEl.querySelector('#regen-btn-reject')?.addEventListener('click', async () => {
            const prop = currentProposal;
            currentProposal = null;
            await rejectProposalQuietly(prop);
            finishDialog({ accepted: false });
          });
          footerEl.querySelector('#regen-btn-again')?.addEventListener('click', async () => {
            const prop = currentProposal;
            currentProposal = null;
            await rejectProposalQuietly(prop);
            if (token !== contextToken || settling) return;
            void requestProposal('auto');
          });
          footerEl.querySelector('#regen-btn-accept')?.addEventListener('click', async () => {
            if (!currentProposal) return;
            const acceptBtn = footerEl.querySelector('#regen-btn-accept');
            if (acceptBtn) acceptBtn.disabled = true;
            try {
              const res = await bridge.resolveEditorRegeneration({
                sessionId: state.sessionId,
                proposalId: currentProposal.proposalId,
                decision: 'accept',
                expectedRevision: currentProposal.baseRevision
              });
              if (token !== contextToken || settling) return;
              if (res?.status !== 'ok' || !res.activity) {
                modalError = res?.message || 'No se pudo aplicar la propuesta regenerada.';
                if (res?.code === 'REVISION_CONFLICT' && Number.isSafeInteger(res.revision)) {
                  state.serverRevision = res.revision;
                  currentProposal = null;
                  phase = 'config';
                }
                renderModal('#regen-btn-reject');
                return;
              }
              currentProposal = null;
              state.activity = State.cloneValue(res.activity);
              state.serverRevision = res.activity.revision;
              state.issues = Array.isArray(res.issues) ? res.issues : State.computeLocalIssues(res.activity);
              state.evidenceWarnings = Array.isArray(res.evidenceWarnings)
                ? res.evidenceWarnings
                : State.computeLocalEvidenceWarnings(res.activity);
              if (res.source) state.source = State.cloneValue(res.source);
              if (Array.isArray(res.sourceFiles)) state.sourceFiles = State.cloneValue(res.sourceFiles);
              state.lastSavedAt = new Date().toISOString();
              state.saveState = 'saved';
              state.saveError = '';
              invalidatePreparedReview();
              state.exportTone = 'success';
              state.exportMessage = 'Elemento regenerado y aplicado. Revisa su contenido y evidencia antes de confirmar la exportación.';
              finishDialog({ accepted: true });
            } catch {
              if (token !== contextToken || settling) return;
              modalError = 'No se pudo aplicar la propuesta regenerada. Inténtalo nuevamente.';
              renderModal('#regen-btn-accept');
            }
          });
        }

        if (focusTargetSelector) {
          const el = modal.querySelector(focusTargetSelector);
          if (el && !el.disabled) el.focus();
        }
      };

      const cancelInFlightRegen = async () => {
        if (phase !== 'loading' || requestCancelled) return;
        requestCancelled = true;
        renderModal();
        try {
          await bridge.cancelGeneration?.();
        } catch {
          // Si falla el canal, el resultado o timeout devolverá el control.
        }
      };

      const requestProposal = async (contextMode = 'auto') => {
        const sources = resolveRegenerationSources();
        if (sources.documentIds.length === 0) {
          modalError = 'Adjunta al menos un documento fuente antes de regenerar este elemento.';
          allowGlobalFallback = false;
          phase = 'config';
          renderModal('#btn-regen-attach-files');
          return;
        }
        phase = 'loading';
        modalError = '';
        allowGlobalFallback = false;
        requestCancelled = false;
        renderModal('#regen-btn-cancel-request');
        try {
          const res = await bridge.regenerateEditorItem({
            sessionId: state.sessionId,
            expectedRevision: state.serverRevision,
            itemId: activeItem.id,
            documentIds: sources.documentIds,
            itemInstructions,
            contextMode
          });
          if (token !== contextToken || settling) {
            if (res?.status === 'ok' && res.proposalId) {
              await rejectProposalQuietly(res);
            }
            return;
          }
          if (res?.status !== 'ok') {
            phase = 'config';
            allowGlobalFallback = res?.code === 'NO_RELEVANT_CONTEXT';
            modalError = res?.code === 'GENERATION_CANCELLED'
              ? 'Regeneración cancelada. Tu elemento actual no fue modificado.'
              : (res?.message || 'No se pudo generar una propuesta alternativa.');
            if (res?.code === 'REVISION_CONFLICT' && Number.isSafeInteger(res.revision)) {
              state.serverRevision = res.revision;
            }
            renderModal(allowGlobalFallback ? '#btn-regen-retry-global' : '#regen-item-instructions');
            return;
          }
          currentProposal = res;
          phase = 'comparing';
          modalError = '';
          renderModal('#regen-btn-accept');
        } catch {
          if (token !== contextToken || settling) return;
          phase = 'config';
          modalError = 'No se pudo generar una propuesta alternativa. Inténtalo nuevamente.';
          renderModal('#regen-btn-submit');
        }
      };

      const result = await new Promise(resolve => {
        finishDialog = (outcome = { accepted: false }) => {
          if (settling) return;
          settling = true;
          const dangling = currentProposal;
          currentProposal = null;
          if (dangling) {
            void rejectProposalQuietly(dangling);
          }
          dlg.close(modal);
          resolve(outcome);
        };

        const handleDismiss = () => {
          if (phase === 'loading') {
            void cancelInFlightRegen();
            return;
          }
          finishDialog({ accepted: false });
        };

        renderModal();
        dlg.open(modal, {
          focus: resolveRegenerationSources().documentIds.length > 0 ? '#regen-item-instructions' : '#btn-regen-attach-files',
          onEscape: handleDismiss,
          onClose: () => finishDialog({ accepted: false })
        });
        closeBtn?.addEventListener('click', handleDismiss);
      });

      if (token !== contextToken) return;
      if (result?.accepted) {
        renderStructural({ preserveFocus: false, focusSelectorAfter: adapter.primaryFieldSelector });
        notifyToast('Elemento regenerado y aplicado al borrador.', 'success');
      } else {
        syncIncremental();
      }
    }

    async function handleConfirmAndPrepare() {
      if (!state.activity || !state.sessionId) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const token = contextToken;

      const flushed = await autosave.flush();
      if (token !== contextToken) return;
      if (!flushed.ok) {
        state.exportState = 'idle';
        state.exportTone = 'info';
        state.exportMessage = '';
        syncIncremental();
        focusControl('#btn-editor-retry-save');
        return;
      }

      state.issues = State.computeLocalIssues(state.activity);
      state.evidenceWarnings = State.computeLocalEvidenceWarnings(state.activity);
      if (state.issues.length > 0) {
        state.exportState = 'idle';
        state.exportTone = 'error';
        state.exportMessage = 'Corrige los campos pendientes antes de confirmar y preparar la actividad H5P.';
        syncIncremental();
        goToFirstError();
        return;
      }

      const actionableEvWarnings = State.getActionableEvidenceWarnings(state.evidenceWarnings);
      const dlg = getDialog();
      if (actionableEvWarnings.length > 0 && dlg && typeof dlg.confirm === 'function') {
        const affectedItems = new Set(actionableEvWarnings.map(w => w.itemId).filter(Boolean)).size || actionableEvWarnings.length;
        const confirmedWithWarnings = await dlg.confirm({
          title: '¿Preparar H5P con evidencia pendiente?',
          message: affectedItems === 1
            ? 'Hay 1 elemento con evidencia pendiente de revisión o sin fragmentos vinculados. Los extractos no se incluirán en el .h5p. ¿Confirmas que ya revisaste su contenido y deseas continuar?'
            : `Hay ${affectedItems} elementos con evidencia pendiente de revisión o sin fragmentos vinculados. Los extractos no se incluirán en el .h5p. ¿Confirmas que ya revisaste su contenido y deseas continuar?`,
          confirmLabel: 'Confirmar y preparar H5P'
        });
        if (token !== contextToken) return;
        if (!confirmedWithWarnings) {
          focusControl('#btn-editor-confirm-prepare');
          return;
        }
      }

      const bridge = getApi();
      if (!bridge?.prepareReviewedH5P) {
        state.exportState = 'error';
        state.exportTone = 'error';
        state.exportMessage = 'La preparación de actividades no está disponible en este entorno.';
        syncIncremental();
        return;
      }

      preparingCancelRequested = false;
      state.exportState = 'preparing';
      state.exportTone = 'progress';
      state.exportMessage = 'Revisión confirmada. Empaquetando actividad H5P…';
      syncIncremental();

      try {
        const result = await bridge.prepareReviewedH5P({
          sessionId: state.sessionId,
          expectedRevision: state.serverRevision
        });
        if (token !== contextToken) return;

        if (result?.status !== 'ok') {
          if (result?.code === 'GENERATION_CANCELLED') {
            state.exportState = 'idle';
            state.exportTone = 'info';
            state.exportMessage = 'Empaquetado cancelado. Tu contenido se conservó; puedes volver a prepararlo cuando quieras.';
            syncIncremental();
            focusControl('#btn-editor-confirm-prepare');
            return;
          }
          if (result?.code === 'INVALID_CONTENT') {
            if (Array.isArray(result.issues)) state.issues = result.issues;
            state.exportState = 'idle';
            state.exportTone = 'error';
            state.exportMessage = result.message || 'Corrige los campos pendientes antes de exportar.';
            syncIncremental();
            goToFirstError();
            return;
          }
          if (result?.code === 'REVISION_CONFLICT' && Number.isSafeInteger(result.revision)) {
            state.serverRevision = result.revision;
          }
          state.exportState = 'error';
          state.exportTone = 'error';
          state.exportMessage = result?.message || 'No se pudo preparar el archivo H5P. Puedes reintentar sin volver a generar con Gemini.';
          syncIncremental();
          focusControl('#btn-editor-confirm-prepare');
          return;
        }

        state.activity.revision = result.revision;
        state.activity.reviewedRevision = result.reviewedRevision;
        state.serverRevision = result.revision;
        state.preparedPackage = {
          packageId: result.packageId,
          revision: result.revision,
          title: result.title
        };
        state.exportState = 'ready';
        state.exportTone = 'success';
        state.exportMessage = 'Revisión confirmada y archivo H5P preparado. Puedes guardarlo en tu equipo o enviarlo directamente a Moodle.';
        syncIncremental();
        focusControl('#btn-editor-save-file');
      } catch {
        if (token !== contextToken) return;
        state.exportState = 'error';
        state.exportTone = 'error';
        state.exportMessage = 'No se pudo preparar el archivo H5P. Puedes reintentar sin volver a generar con Gemini.';
        syncIncremental();
        focusControl('#btn-editor-confirm-prepare');
      } finally {
        preparingCancelRequested = false;
      }
    }

    async function handleCancelPrepare() {
      const isPreparing = state.exportState === 'preparing';
      const isUploadingMoodle = state.exportState === 'uploading_moodle';
      if ((!isPreparing && !isUploadingMoodle) || preparingCancelRequested) return;
      preparingCancelRequested = true;
      const cancelBtn = container?.querySelector('#btn-editor-cancel-prepare');
      const stepEl = container?.querySelector('#editor-progress-step');
      if (cancelBtn) cancelBtn.disabled = true;
      if (stepEl) stepEl.textContent = isUploadingMoodle ? 'Cancelando envío a Moodle…' : 'Cancelando empaquetado…';
      try {
        const res = await getApi()?.cancelGeneration?.();
        if (res?.status === 'ok' && res.cancelled) return;
      } catch {
        // Permite reintentar cancelar si el canal falló.
      }
      if (state.exportState === 'preparing' || state.exportState === 'uploading_moodle') {
        preparingCancelRequested = false;
        if (stepEl) {
          stepEl.textContent = isUploadingMoodle
            ? 'No se pudo solicitar la cancelación. El envío a Moodle sigue en curso.'
            : 'No se pudo solicitar la cancelación. El empaquetado sigue en curso.';
        }
        if (cancelBtn) {
          cancelBtn.disabled = false;
          focusControl(cancelBtn);
        }
      }
    }

    async function handleSaveFile() {
      if (!state.preparedPackage || !state.activity) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file' || state.exportState === 'uploading_moodle') return;
      if (state.preparedPackage.revision !== state.activity.revision) {
        invalidatePreparedReview();
        state.exportTone = 'error';
        state.exportMessage = 'Hubo cambios después de preparar el archivo. Confirma la revisión nuevamente antes de guardar.';
        syncIncremental();
        focusControl('#btn-editor-confirm-prepare');
        return;
      }

      const bridge = getApi();
      if (!bridge?.saveH5PFile) return;

      const saveContext = {
        token: contextToken,
        sessionId: state.sessionId,
        packageId: state.preparedPackage.packageId,
        draftId: state.draftId,
        courseId: state.courseId || 'unassigned'
      };
      const isCurrent = () => contextToken === saveContext.token;

      state.exportState = 'saving_file';
      state.exportTone = 'progress';
      state.exportMessage = 'Elige dónde guardar el archivo H5P…';
      syncIncremental();

      try {
        const suggestedName = sanitizeSuggestedFileName(state.activity.title, state.activity.activityType);
        const result = await bridge.saveH5PFile({
          packageId: saveContext.packageId,
          suggestedName,
          courseId: saveContext.courseId
        });

        const savedFileLabel = typeof result?.fileName === 'string' && result.fileName.trim()
          ? `«${result.fileName.trim()}»`
          : 'el archivo H5P';
        const savedFolderLabel = typeof result?.folderName === 'string' && result.folderName.trim()
          ? ` en la carpeta «${result.folderName.trim()}»`
          : '';
        const savedMessage = result?.projectSaved
          ? `Archivo ${savedFileLabel} guardado${savedFolderLabel} y registrado en tus proyectos.`
          : `Archivo ${savedFileLabel} guardado${savedFolderLabel}. Aviso: no se pudo registrar en tus proyectos; tu borrador editable se conservó para que puedas reintentarlo.`;
        const savedTone = result?.projectSaved ? 'success' : 'warning';

        if (!isCurrent()) {
          if (result?.status === 'ok') {
            notifyToast(savedMessage, savedTone);
            if (result.projectSaved) {
              if (typeof onExported === 'function') onExported(result, saveContext);
            }
          }
          if (saveContext.sessionId) {
            if (!result?.projectSaved) {
              await bridge.closeEditor?.({ sessionId: saveContext.sessionId }).catch(() => {});
            }
            if (typeof onSessionClosed === 'function') onSessionClosed(saveContext.sessionId);
          }
          return;
        }

        if (result?.status === 'cancelled') {
          state.exportState = 'ready';
          state.exportTone = 'info';
          state.exportMessage = 'Guardado cancelado. El paquete sigue listo; puedes intentarlo nuevamente.';
          syncIncremental();
          focusControl('#btn-editor-save-file');
          return;
        }

        if (result?.status !== 'ok') {
          if (result?.code === 'REVISION_CONFLICT' || result?.code === 'NOT_FOUND') {
            state.preparedPackage = null;
            state.exportState = 'idle';
            state.exportTone = 'error';
            state.exportMessage = result.message || 'La revisión cambió. Confirma y prepara el archivo nuevamente.';
            syncIncremental();
            focusControl('#btn-editor-confirm-prepare');
            return;
          }
          state.exportState = 'ready';
          state.exportTone = 'error';
          state.exportMessage = result?.message || 'No se pudo guardar el archivo. Inténtalo nuevamente.';
          syncIncremental();
          focusControl('#btn-editor-save-file');
          return;
        }

        if (result.projectSaved) {
          state.sessionId = null;
          state.preparedPackage = null;
          state.lastExportedProject = {
            projectId: result.projectId || null,
            fileName: result.fileName || ''
          };
          state.exportState = 'exported';
          state.exportTone = 'success';
          state.exportMessage = savedMessage;
          autosave?.reset();
          const toRelease = [...state.ephemeralDocs];
          state.ephemeralDocs = [];
          void releaseEphemeralDocs(toRelease);
          if (typeof onExported === 'function') onExported(result, saveContext);
          syncIncremental();
          focusControl(result.projectId ? '#btn-editor-reveal-file' : (container?.querySelector('#btn-editor-create-another') ? '#btn-editor-create-another' : '#btn-editor-back-config'));
        } else {
          state.exportState = 'exported_warning';
          state.exportTone = 'warning';
          state.exportMessage = savedMessage;
          if (typeof onExported === 'function') onExported(result, saveContext);
          syncIncremental();
          focusControl('#btn-editor-save-file');
        }
      } catch {
        if (!isCurrent()) {
          if (saveContext.sessionId) {
            await bridge.closeEditor?.({ sessionId: saveContext.sessionId }).catch(() => {});
            if (typeof onSessionClosed === 'function') onSessionClosed(saveContext.sessionId);
          }
          return;
        }
        state.exportState = 'ready';
        state.exportTone = 'error';
        state.exportMessage = 'No se pudo guardar el archivo. Inténtalo nuevamente.';
        syncIncremental();
        focusControl('#btn-editor-save-file');
      }
    }

    function openMoodleExportModal({ targets, defaultTitle, currentCourseName = '' }) {
      return new Promise(resolve => {
        const modal = typeof document !== 'undefined' ? document.getElementById('modal-moodle-export') : null;
        if (!modal) {
          resolve(null);
          return;
        }
        const courses = Array.isArray(targets?.courses) ? targets.courses : [];
        const hasEditableCourses = courses.length > 0;
        const escape = typeof root?.uiEscapeHtml === 'function'
          ? root.uiEscapeHtml
          : (value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])));

        // Intentar preseleccionar el curso cuyo nombre o código coincida con el ramo actual del Generador H5P
        const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
        const needle = norm(currentCourseName);
        let initialCourse = courses[0] || null;
        if (needle && courses.length > 1) {
          const matched = courses.find(c => {
            const hay = `${norm(c.fullname)} ${norm(c.shortname)}`;
            return hay.includes(needle) || needle.includes(norm(c.shortname));
          });
          if (matched) initialCourse = matched;
        }

        const renderSectionOptions = course => {
          const secs = Array.isArray(course?.sections) ? course.sections : [];
          if (secs.length === 0) return '<option value="0">General</option>';
          const preferred = secs.find(s => s.sectionNum >= 1) || secs[0];
          return secs.map(s => {
            const hiddenTag = s.visible ? '' : ' (oculta)';
            const selected = s.sectionNum === preferred.sectionNum ? ' selected' : '';
            return `<option value="${s.sectionNum}"${selected}>${escape(s.name)}${hiddenTag}</option>`;
          }).join('');
        };

        const initialDestination = hasEditableCourses ? 'course_section' : 'private_files';
        const siteLabel = targets?.siteName ? ` en ${targets.siteName}` : '';

        modal.innerHTML = `
          <div class="modal-dialog-content settings-dialog-box moodle-export-dialog" role="dialog" aria-modal="true" aria-labelledby="moodle-export-title">
            <header class="modal-dialog-header">
              <div class="modal-dialog-title-wrap">
                <h3 class="modal-dialog-title" id="moodle-export-title">Enviar actividad H5P a Moodle</h3>
              </div>
              <button type="button" class="btn-icon btn-close-dialog" id="btn-close-moodle-export" aria-label="Cerrar ventana">
                <svg class="icon-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </header>

            <form id="form-moodle-export" class="moodle-export-form">
              <div class="settings-dialog-body moodle-export-body">
                <p class="moodle-export-subtitle">Elige dónde quieres enviar la actividad preparada${escape(siteLabel)}.</p>

                <fieldset class="moodle-dest-fieldset">
                  <legend class="sr-only">Destino en Moodle</legend>
                  <div class="moodle-dest-grid">
                    <label class="moodle-dest-card${initialDestination === 'course_section' ? ' is-selected' : ''}${hasEditableCourses ? '' : ' is-disabled'}">
                      <input
                        type="radio"
                        name="moodle-dest"
                        value="course_section"
                        ${initialDestination === 'course_section' ? 'checked' : ''}
                        ${hasEditableCourses ? '' : 'disabled'}
                      />
                      <span class="moodle-dest-card-body">
                        <strong>Publicar en una unidad de un ramo</strong>
                        <span>${hasEditableCourses ? 'Crea la actividad H5P lista dentro de la sección elegida.' : 'Tu cuenta no tiene ramos con permisos de edición en este Moodle.'}</span>
                      </span>
                    </label>
                    <label class="moodle-dest-card${initialDestination === 'private_files' ? ' is-selected' : ''}">
                      <input
                        type="radio"
                        name="moodle-dest"
                        value="private_files"
                        ${initialDestination === 'private_files' ? 'checked' : ''}
                      />
                      <span class="moodle-dest-card-body">
                        <strong>Guardar en mis Archivos privados</strong>
                        <span>Sube el archivo .h5p a tu carpeta privada sin publicarlo aún.</span>
                      </span>
                    </label>
                  </div>
                </fieldset>

                <div id="moodle-course-fields" class="moodle-export-fields${initialDestination === 'course_section' ? '' : ' hidden'}">
                  <div class="moodle-export-row-2">
                    <div class="form-group">
                      <label for="moodle-export-course" class="form-label">Ramo en Moodle</label>
                      <select id="moodle-export-course" class="form-control">
                        ${courses.map(c => `<option value="${c.id}"${initialCourse && c.id === initialCourse.id ? ' selected' : ''}>${escape(c.fullname)}</option>`).join('')}
                      </select>
                    </div>
                    <div class="form-group">
                      <label for="moodle-export-section" class="form-label">Unidad / Sección</label>
                      <select id="moodle-export-section" class="form-control">
                        ${renderSectionOptions(initialCourse)}
                      </select>
                    </div>
                  </div>
                  <div class="form-group">
                    <label for="moodle-export-activity-name" class="form-label">Título de la actividad en Moodle</label>
                    <input
                      type="text"
                      id="moodle-export-activity-name"
                      class="form-control"
                      maxlength="255"
                      value="${escape(defaultTitle)}"
                      placeholder="Nombre visible en la unidad del curso"
                      required
                    />
                  </div>
                  <label class="moodle-export-checkbox">
                    <input type="checkbox" id="moodle-export-visible" checked />
                    <span>Visible de inmediato para estudiantes (desmárcalo para dejarla oculta como borrador)</span>
                  </label>
                </div>

                <p id="moodle-export-validation" class="api-key-verification api-key-verification-error" role="alert" aria-live="assertive"></p>
              </div>

              <footer class="modal-dialog-footer moodle-export-footer">
                <button type="button" class="btn-secondary" id="btn-cancel-moodle-export">Cancelar</button>
                <button type="submit" class="btn-primary" id="btn-confirm-moodle-export">
                  ${initialDestination === 'course_section' ? 'Publicar en Moodle' : 'Enviar a Archivos privados'}
                </button>
              </footer>
            </form>
          </div>
        `;

        let settled = false;
        const finish = result => {
          if (settled) return;
          settled = true;
          const dlg = getDialog();
          if (dlg && typeof dlg.close === 'function') {
            dlg.close(modal);
          } else {
            modal.classList.add('hidden');
            modal.setAttribute('aria-hidden', 'true');
          }
          resolve(result);
        };

        const dlg = getDialog();
        if (dlg && typeof dlg.open === 'function') {
          dlg.open(modal, {
            focus: initialDestination === 'course_section' ? '#moodle-export-course' : '#btn-confirm-moodle-export',
            onEscape: () => finish(null),
            onClose: () => {
              if (!settled) {
                settled = true;
                resolve(null);
              }
            }
          });
        } else {
          modal.classList.remove('hidden');
          modal.setAttribute('aria-hidden', 'false');
        }

        const courseSelect = modal.querySelector('#moodle-export-course');
        const sectionSelect = modal.querySelector('#moodle-export-section');
        const nameInput = modal.querySelector('#moodle-export-activity-name');
        const visibleCheckbox = modal.querySelector('#moodle-export-visible');
        const courseFields = modal.querySelector('#moodle-course-fields');
        const submitBtn = modal.querySelector('#btn-confirm-moodle-export');
        const validationEl = modal.querySelector('#moodle-export-validation');

        const syncDestUI = () => {
          const chosen = modal.querySelector('input[name="moodle-dest"]:checked')?.value || 'private_files';
          const isCourse = chosen === 'course_section';
          modal.querySelectorAll('.moodle-dest-card').forEach(card => {
            const radio = card.querySelector('input[type="radio"]');
            card.classList.toggle('is-selected', Boolean(radio?.checked));
          });
          if (courseFields) courseFields.classList.toggle('hidden', !isCourse);
          if (nameInput) nameInput.required = isCourse;
          if (submitBtn) submitBtn.textContent = isCourse ? 'Publicar en Moodle' : 'Enviar a Archivos privados';
          if (validationEl) validationEl.textContent = '';
        };

        modal.querySelectorAll('input[name="moodle-dest"]').forEach(radio => {
          radio.addEventListener('change', syncDestUI);
        });

        courseSelect?.addEventListener('change', () => {
          const selectedId = Number(courseSelect.value);
          const courseObj = courses.find(c => c.id === selectedId);
          if (sectionSelect) sectionSelect.innerHTML = renderSectionOptions(courseObj);
        });

        modal.querySelector('#btn-close-moodle-export')?.addEventListener('click', () => finish(null));
        modal.querySelector('#btn-cancel-moodle-export')?.addEventListener('click', () => finish(null));

        modal.querySelector('#form-moodle-export')?.addEventListener('submit', event => {
          event.preventDefault();
          const chosen = modal.querySelector('input[name="moodle-dest"]:checked')?.value || 'private_files';
          if (chosen === 'private_files') {
            finish({ destination: 'private_files' });
            return;
          }
          const courseId = Number(courseSelect?.value);
          const sectionNum = Number(sectionSelect?.value);
          const activityName = (nameInput?.value || '').trim();
          if (!Number.isSafeInteger(courseId) || courseId <= 0 || !Number.isSafeInteger(sectionNum) || sectionNum < 0) {
            if (validationEl) validationEl.textContent = 'Selecciona un ramo y una unidad válidos en Moodle.';
            return;
          }
          if (!activityName) {
            if (validationEl) validationEl.textContent = 'Ingresa un título visible para la actividad en Moodle.';
            nameInput?.focus();
            return;
          }
          const courseObj = courses.find(c => c.id === courseId);
          const sectionObj = (courseObj?.sections || []).find(s => s.sectionNum === sectionNum);
          finish({
            destination: 'course_section',
            courseId,
            sectionNum,
            activityName,
            visible: Boolean(visibleCheckbox?.checked),
            courseName: courseObj?.fullname || `Curso #${courseId}`,
            sectionName: sectionObj?.name || `Sección ${sectionNum}`
          });
        });
      });
    }

    async function handleExportMoodle() {
      if (!state.preparedPackage || !state.activity) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file' || state.exportState === 'uploading_moodle') return;
      if (state.preparedPackage.revision !== state.activity.revision) {
        invalidatePreparedReview();
        state.exportTone = 'error';
        state.exportMessage = 'Hubo cambios después de preparar el archivo. Confirma la revisión nuevamente antes de enviar a Moodle.';
        syncIncremental();
        focusControl('#btn-editor-confirm-prepare');
        return;
      }

      const bridge = getApi();
      if (!bridge?.exportH5PToMoodle) return;

      const token = contextToken;
      const isCurrent = () => token === contextToken;

      // Flujo Just-in-Time si Moodle aún no está configurado
      if (root?.configManager?.isMoodleConfigured && !root.configManager.isMoodleConfigured()) {
        if (typeof root.configManager.openMoodleConfig === 'function') {
          root.configManager.openMoodleConfig(() => {
            if (isCurrent()) void handleExportMoodle();
          }, isCurrent);
          return;
        }
      }

      let exportChoice = { destination: 'private_files' };

      // Detección progresiva: si el Moodle soporta publicación directa (local_h5pgenerator),
      // permitir elegir Ramo -> Unidad/Sección o Archivos privados.
      if (typeof bridge.getMoodlePublishTargets === 'function') {
        state.exportState = 'uploading_moodle';
        state.exportTone = 'progress';
        state.exportMessage = 'Consultando cursos y unidades disponibles en Moodle…';
        preparingCancelRequested = false;
        syncIncremental();

        let targets;
        try {
          targets = await bridge.getMoodlePublishTargets();
        } catch {
          targets = null;
        }
        if (!isCurrent()) return;

        if (targets && targets.status !== 'ok') {
          if (targets.code === 'MOODLE_NOT_CONFIGURED' && typeof root?.configManager?.openMoodleConfig === 'function') {
            state.exportState = 'ready';
            state.exportTone = 'info';
            state.exportMessage = targets.message || 'Configura la conexión con Moodle antes de enviar.';
            syncIncremental();
            root.configManager.openMoodleConfig(() => {
              if (isCurrent()) void handleExportMoodle();
            }, isCurrent);
            return;
          }
          state.exportState = 'ready';
          state.exportTone = 'error';
          state.exportMessage = targets.message || 'No se pudo consultar el servidor Moodle. Inténtalo nuevamente.';
          syncIncremental();
          focusControl('#btn-editor-export-moodle');
          return;
        }

        if (targets?.status === 'ok' && targets.supportsDirectPublish) {
          state.exportState = 'ready';
          state.exportTone = 'info';
          state.exportMessage = '';
          syncIncremental();

          let currentCourseName = '';
          if (state.courseId && state.courseId !== 'unassigned' && typeof bridge.getCourses === 'function') {
            try {
              const localCourses = await bridge.getCourses();
              const matched = Array.isArray(localCourses) ? localCourses.find(c => c.id === state.courseId) : null;
              if (matched) currentCourseName = `${matched.code || ''} ${matched.name || ''}`.trim();
            } catch {
              // Opcional: solo mejora la preselección.
            }
          }
          if (!isCurrent()) return;

          const modalChoice = await openMoodleExportModal({
            targets,
            defaultTitle: state.activity.title || sanitizeSuggestedFileName(state.activity.title, state.activity.activityType),
            currentCourseName
          });
          if (!isCurrent()) return;
          if (!modalChoice) {
            focusControl('#btn-editor-export-moodle');
            return;
          }
          exportChoice = modalChoice;
        }
      }

      const isCourseSection = exportChoice.destination === 'course_section';
      state.exportState = 'uploading_moodle';
      state.exportTone = 'progress';
      state.exportMessage = isCourseSection
        ? `Publicando actividad H5P en «${exportChoice.courseName} · ${exportChoice.sectionName}»…`
        : 'Enviando archivo H5P a tus Archivos privados de Moodle…';
      preparingCancelRequested = false;
      syncIncremental();

      try {
        const suggestedName = sanitizeSuggestedFileName(state.activity.title, state.activity.activityType);
        const payload = isCourseSection
          ? {
            packageId: state.preparedPackage.packageId,
            suggestedName,
            destination: 'course_section',
            courseId: exportChoice.courseId,
            sectionNum: exportChoice.sectionNum,
            activityName: exportChoice.activityName,
            visible: exportChoice.visible !== false
          }
          : {
            packageId: state.preparedPackage.packageId,
            suggestedName,
            destination: 'private_files'
          };

        const result = await bridge.exportH5PToMoodle(payload);
        if (!isCurrent()) {
          if (result?.status === 'ok') {
            const toastText = result.mode === 'course_section'
              ? `Actividad «${result.activityName || exportChoice.activityName}» publicada en Moodle.`
              : `Archivo «${result.fileName || suggestedName}» enviado a tus Archivos privados de Moodle.`;
            notifyToast(toastText, 'success');
          }
          return;
        }

        if (result?.status !== 'ok') {
          if (result?.code === 'MOODLE_NOT_CONFIGURED' && typeof root?.configManager?.openMoodleConfig === 'function') {
            state.exportState = 'ready';
            state.exportTone = 'info';
            state.exportMessage = result.message || 'Configura la conexión con Moodle antes de enviar.';
            syncIncremental();
            root.configManager.openMoodleConfig(() => {
              if (isCurrent()) void handleExportMoodle();
            }, isCurrent);
            return;
          }
          if (result?.code === 'REVISION_CONFLICT' || result?.code === 'NOT_FOUND') {
            state.preparedPackage = null;
            state.lastMoodleExport = null;
            state.exportState = 'idle';
            state.exportTone = 'error';
            state.exportMessage = result.message || 'La revisión cambió. Confirma y prepara el archivo nuevamente.';
            syncIncremental();
            focusControl('#btn-editor-confirm-prepare');
            return;
          }
          state.exportState = 'ready';
          state.exportTone = result?.code === 'MOODLE_CANCELLED' ? 'info' : 'error';
          state.exportMessage = result?.message || 'No se pudo enviar el archivo a Moodle. Inténtalo nuevamente.';
          syncIncremental();
          focusControl('#btn-editor-export-moodle');
          return;
        }

        if (result.mode === 'course_section') {
          const titleLabel = result.activityName || exportChoice.activityName || suggestedName;
          const visibilityLabel = result.visible === false ? 'oculta para estudiantes' : 'visible para estudiantes';
          state.lastMoodleExport = {
            mode: 'course_section',
            fileName: result.fileName || suggestedName,
            baseUrl: result.baseUrl || '',
            siteName: result.siteName || '',
            activityName: titleLabel,
            courseName: exportChoice.courseName || '',
            sectionName: exportChoice.sectionName || '',
            activityUrl: result.activityUrl || '',
            courseUrl: result.courseUrl || ''
          };
          state.exportState = 'ready';
          state.exportTone = 'success';
          state.exportMessage = `Actividad «${titleLabel}» publicada en «${exportChoice.courseName} · ${exportChoice.sectionName}» (${visibilityLabel}). Puedes abrirla en Moodle o guardar también una copia local.`;
          syncIncremental();
          focusControl(state.lastMoodleExport.activityUrl ? '#btn-editor-open-moodle' : '#btn-editor-save-file');
        } else {
          const fileLabel = result.fileName ? `«${result.fileName}»` : 'el archivo H5P';
          const siteLabel = result.siteName ? ` en ${result.siteName}` : ' en Moodle';
          state.lastMoodleExport = {
            mode: 'private_files',
            fileName: result.fileName || suggestedName,
            baseUrl: result.baseUrl || '',
            privateFilesUrl: result.privateFilesUrl || '',
            siteName: result.siteName || ''
          };
          state.exportState = 'ready';
          state.exportTone = 'success';
          state.exportMessage = `Archivo ${fileLabel} enviado a tus Archivos privados${siteLabel}. También puedes guardar una copia local en disco.`;
          syncIncremental();
          focusControl(state.lastMoodleExport.privateFilesUrl ? '#btn-editor-open-moodle' : '#btn-editor-save-file');
        }
      } catch {
        if (!isCurrent()) return;
        state.exportState = 'ready';
        state.exportTone = 'error';
        state.exportMessage = 'No se pudo enviar el archivo a Moodle. Inténtalo nuevamente.';
        syncIncremental();
        focusControl('#btn-editor-export-moodle');
      } finally {
        preparingCancelRequested = false;
      }
    }

    async function handleOpenMoodleFiles() {
      const url = state.lastMoodleExport?.activityUrl || state.lastMoodleExport?.privateFilesUrl;
      const bridge = getApi();
      if (!url || !bridge?.openExternalUrl) return;
      try {
        await bridge.openExternalUrl(url);
      } catch {
        notifyToast('No se pudo abrir Moodle en el navegador.', 'error');
      }
    }

    async function handleRevealFile() {
      const projectId = state.lastExportedProject?.projectId;
      const bridge = getApi();
      if (!projectId || !bridge?.revealProjectFile) return;
      try {
        const res = await bridge.revealProjectFile(projectId);
        if (res?.status === 'ok') return;
        state.exportTone = 'error';
        state.exportMessage = res?.status === 'missing'
          ? 'El archivo .h5p ya no se encuentra en esa ubicación. Pudo moverse o eliminarse.'
          : 'No se pudo abrir la carpeta del archivo guardado.';
        syncIncremental();
      } catch {
        state.exportTone = 'error';
        state.exportMessage = 'No se pudo abrir la carpeta del archivo guardado.';
        syncIncremental();
      }
    }

    async function handleCreateAnother() {
      if (createAnotherInFlight) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const dlg = getDialog();
      if (dlg && typeof dlg.isOpen === 'function' && dlg.isOpen()) return;
      const opToken = contextToken;
      const targetCourseId = state.courseId || 'unassigned';
      const targetOrigin = state.origin;

      createAnotherInFlight = true;
      try {
        if (state.sessionId) {
          if (autosave && (autosave.hasPending() || autosave.isSaving())) {
            await autosave.flush();
            if (contextToken !== opToken) return;
          }
          if (state.saveState === 'error') {
            const confirmed = dlg?.confirm
              ? await dlg.confirm({
                  title: '¿Crear otra actividad sin guardar cambios pendientes?',
                  message: 'Hay cambios recientes que no se pudieron guardar en el borrador. Si creas otra actividad ahora, esos cambios se perderán.',
                  confirmLabel: 'Descartar y crear otra'
                })
              : false;
            if (contextToken !== opToken) return;
            if (!confirmed) {
              focusControl('#btn-editor-retry-save');
              return;
            }
          } else if (dlg?.confirm) {
            const confirmed = await dlg.confirm({
              title: '¿Crear otra actividad?',
              message: state.exportState === 'exported_warning'
                ? 'El archivo .h5p se guardó, pero aún no figura en tus proyectos. Tu borrador editable seguirá disponible en Borradores para reintentarlo más tarde.'
                : 'Tu actividad actual quedará guardada en Borradores para retomarla cuando quieras.',
              confirmLabel: 'Crear otra actividad'
            });
            if (contextToken !== opToken) return;
            if (!confirmed) {
              focusControl('#btn-editor-create-another');
              return;
            }
          }
          await closeSession({ flushFirst: false });
        } else {
          // Libera resizeObserver y estado exportado previo sin realizar IPC redundante.
          await closeSession({ flushFirst: false });
        }

        if (typeof createAnotherCallback === 'function') {
          await createAnotherCallback({ courseId: targetCourseId, origin: targetOrigin });
        } else if (root?.coursesManager?.startProjectCreation) {
          root.coursesManager.startProjectCreation(targetCourseId, null);
        }
      } finally {
        createAnotherInFlight = false;
      }
    }

    async function handleConfirmItemEvidence() {
      if (!state.activity || !state.activity.evidence) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const activeItem = State.getActiveItem(state);
      if (!activeItem || !Array.isArray(activeItem.evidenceIds) || activeItem.evidenceIds.length === 0) return;
      applyLocalEdit({ type: 'confirmItemEvidence', itemId: activeItem.id }, { immediate: true });
      await autosave?.flush();
      focusControl('#btn-editor-reassign-evidence');
    }

    function openEvidencePickerDialog(evidence, initialIds) {
      if (typeof pickEvidence === 'function') {
        return Promise.resolve(pickEvidence(evidence, initialIds));
      }
      if (typeof document === 'undefined' || !Evidence) return Promise.resolve(null);
      const modal = document.getElementById('modal-confirm-dialog');
      const dlg = getDialog();
      if (!modal || !dlg || typeof dlg.open !== 'function') return Promise.resolve(null);

      let selected = new Set(Array.isArray(initialIds) ? initialIds : []);
      let query = '';

      modal.innerHTML = `
        <section class="modal-dialog-content evidence-picker-dialog" aria-labelledby="evidence-picker-title">
          <header class="modal-dialog-header">
            <h2 class="modal-dialog-title" id="evidence-picker-title">Asignar evidencia documental</h2>
            <button type="button" class="btn-icon" id="evidence-picker-close" aria-label="Cerrar">
              <svg class="icon-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m18 6-12 12M6 6l12 12" /></svg>
            </button>
          </header>
          <div class="evidence-picker-body" id="evidence-picker-body"></div>
          <footer class="modal-dialog-footer">
            <button type="button" class="btn-secondary" id="evidence-picker-cancel">Cancelar</button>
            <button type="button" class="btn-primary" id="evidence-picker-save">Guardar evidencia</button>
          </footer>
        </section>
      `;

      const bodyHost = modal.querySelector('#evidence-picker-body');
      const renderBody = (keepSearchFocus = false) => {
        const prevInput = keepSearchFocus ? modal.querySelector('#evidence-picker-search') : null;
        const selStart = prevInput?.selectionStart ?? null;
        bodyHost.innerHTML = Evidence.renderEvidencePickerBodyHtml(evidence, Array.from(selected), query);
        const searchInput = modal.querySelector('#evidence-picker-search');
        searchInput?.addEventListener('input', e => {
          query = String(e.target.value || '');
          renderBody(true);
        });
        bodyHost.querySelectorAll('.evidence-picker-checkbox').forEach(cb => {
          cb.addEventListener('change', () => {
            if (cb.checked) {
              if (selected.size < Evidence.MAX_EVIDENCE_PER_ITEM) selected.add(cb.value);
            } else {
              selected.delete(cb.value);
            }
            renderBody(false);
          });
        });
        if (keepSearchFocus && searchInput) {
          searchInput.focus();
          if (selStart !== null && typeof searchInput.setSelectionRange === 'function') {
            try { searchInput.setSelectionRange(selStart, selStart); } catch {}
          }
        }
      };

      renderBody(false);

      return new Promise(resolve => {
        let settled = false;
        const finish = (value) => {
          if (settled) return;
          settled = true;
          dlg.close(modal);
          resolve(value);
        };
        dlg.open(modal, {
          focus: '#evidence-picker-search',
          onEscape: () => finish(null),
          onClose: () => finish(null)
        });
        modal.querySelector('#evidence-picker-close')?.addEventListener('click', () => finish(null));
        modal.querySelector('#evidence-picker-cancel')?.addEventListener('click', () => finish(null));
        modal.querySelector('#evidence-picker-save')?.addEventListener('click', () => finish(Array.from(selected)));
      });
    }

    async function handleOpenEvidencePicker() {
      if (!state.activity || !state.activity.evidence) return;
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      const activeItem = State.getActiveItem(state);
      if (!activeItem) return;
      const token = contextToken;
      const known = new Set(state.activity.evidence.fragments.map(f => f.id));
      const initialIds = (Array.isArray(activeItem.evidenceIds) ? activeItem.evidenceIds : []).filter(id => known.has(id));
      const chosen = await openEvidencePickerDialog(state.activity.evidence, initialIds);
      if (token !== contextToken || chosen === null) return;
      applyLocalEdit({ type: 'setItemEvidence', itemId: activeItem.id, evidenceIds: chosen }, { immediate: true });
      await autosave?.flush();
      focusControl('#btn-editor-reassign-evidence');
    }

    function handleOpenEvidenceSource(evidenceId) {
      const evidence = state.activity?.evidence;
      if (!evidence || !Array.isArray(evidence.fragments) || !evidenceId) return;
      const fragment = evidence.fragments.find(frag => frag.id === evidenceId);
      if (!fragment) return;
      const surroundingFragments = Evidence
        ? Evidence.getSurroundingFragments(evidence.fragments, evidenceId)
        : [fragment];
      const payload = {
        fragment,
        surroundingFragments,
        sourceAvailable: state.liveSourceNames.has(fragment.documentName)
      };
      if (typeof openSourceCallback === 'function') {
        const handled = openSourceCallback(payload);
        if (handled) return;
      }
      root?.previewManager?.openEvidenceContext?.(payload);
    }

    async function handleBack() {
      if (state.exportState === 'preparing' || state.exportState === 'saving_file') return;
      if (autosave && state.sessionId && (autosave.hasPending() || autosave.isSaving())) {
        await autosave.flush();
      }
      if (typeof backCallback === 'function') {
        await backCallback({
          origin: state.origin,
          courseId: state.courseId,
          draftId: state.draftId,
          sessionId: state.sessionId,
          hasSession: Boolean(state.sessionId)
        });
      }
    }

    function bindEvents() {
      if (!container || container.dataset.editorEventsBound === 'true') return;
      container.dataset.editorEventsBound = 'true';

      container.addEventListener('input', event => {
        const target = event.target;
        if (!target || !state.activity) return;
        const action = target.dataset?.action;
        if (!action) return;

        if (action === 'set-title') {
          const val = String(target.value || '').replace(/[\x00-\x1f\x7f]/g, '').slice(0, state.limits.title);
          if (target.value !== val) target.value = val;
          applyLocalEdit({ type: 'setTitle', title: val });
          return;
        }
        const activeItem = State.getActiveItem(state);
        if (!activeItem) return;
        const adapter = Adapters.getAdapter(state.activity.activityType);

        if (action === 'set-item-text') {
          const field = target.dataset.field;
          const maxLen = adapter.fieldLimits[field] || state.limits.feedback;
          const val = String(target.value || '').slice(0, maxLen);
          if (target.value !== val) target.value = val;
          applyLocalEdit({ type: 'setItemText', itemId: activeItem.id, field, text: val });
          return;
        }
        if (action === 'set-option-text') {
          const optionId = target.dataset.optionId;
          const maxLen = adapter.optionMaxLength || state.limits.option;
          const val = String(target.value || '').slice(0, maxLen);
          if (target.value !== val) target.value = val;
          applyLocalEdit({ type: 'setOptionText', itemId: activeItem.id, optionId, text: val });
        }
      });

      container.addEventListener('change', event => {
        const target = event.target;
        if (!target || !state.activity) return;
        const action = target.dataset?.action;
        if (!action) return;

        if (action === 'select-item-dropdown') {
          selectItem(target.value, { focusField: '#editor-question-select' });
          return;
        }

        const activeItem = State.getActiveItem(state);
        if (!activeItem) return;

        if (action === 'set-correct-option') {
          applyLocalEdit({ type: 'setCorrectOption', itemId: activeItem.id, optionId: target.value }, { immediate: true });
          return;
        }
        if (action === 'set-truefalse-answer') {
          const boolVal = target.value === 'true' ? true : (target.value === 'false' ? false : null);
          applyLocalEdit({ type: 'setTrueFalseAnswer', itemId: activeItem.id, value: boolVal }, { immediate: true });
          return;
        }
        if (action === 'mark-item-reviewed') {
          applyLocalEdit({ type: 'markItemReviewed', itemId: activeItem.id, reviewed: Boolean(target.checked) }, { immediate: true });
        }
      });

      container.addEventListener('click', event => {
        const btn = event.target.closest('[data-action]');
        if (!btn || btn.disabled) return;
        const action = btn.dataset.action;

        switch (action) {
          case 'select-item': {
            const selectorBase = btn.classList.contains('editor-compact-pill') ? '.editor-compact-pill' : '.editor-question-nav-btn';
            selectItem(btn.dataset.itemId, { focusField: `${selectorBase}[data-item-id="${btn.dataset.itemId}"]` });
            break;
          }
          case 'prev-item': {
            const idx = State.getActiveItemIndex(state);
            if (idx > 0) {
              const nextId = state.activity.items[idx - 1].id;
              selectItem(nextId, { focusField: idx - 1 > 0 ? '#btn-editor-prev-item' : `.editor-compact-pill[data-item-id="${nextId}"]` });
            }
            break;
          }
          case 'next-item': {
            const idx = State.getActiveItemIndex(state);
            if (idx >= 0 && idx < state.activity.items.length - 1) {
              const nextId = state.activity.items[idx + 1].id;
              selectItem(nextId, { focusField: idx + 1 < state.activity.items.length - 1 ? '#btn-editor-next-item' : `.editor-compact-pill[data-item-id="${nextId}"]` });
            }
            break;
          }
          case 'add-item':
            void handleAddItem();
            break;
          case 'move-up':
            void handleMoveItem(-1);
            break;
          case 'move-down':
            void handleMoveItem(1);
            break;
          case 'remove-item':
            void handleRemoveItem();
            break;
          case 'add-distractor':
            void handleAddDistractor();
            break;
          case 'remove-distractor':
            void handleRemoveDistractor(btn.dataset.optionId);
            break;
          case 'open-regenerate-item':
            void handleOpenRegenerateItem();
            break;
          case 'go-first-error':
            goToFirstError();
            break;
          case 'retry-save':
            void autosave?.retry();
            break;
          case 'confirm-prepare':
            void handleConfirmAndPrepare();
            break;
          case 'cancel-prepare':
            void handleCancelPrepare();
            break;
          case 'save-file':
            void handleSaveFile();
            break;
          case 'export-moodle':
            void handleExportMoodle();
            break;
          case 'open-moodle-files':
            void handleOpenMoodleFiles();
            break;
          case 'reveal-file':
            void handleRevealFile();
            break;
          case 'create-another':
            void handleCreateAnother();
            break;
          case 'confirm-item-evidence':
            void handleConfirmItemEvidence();
            break;
          case 'open-evidence-picker':
            void handleOpenEvidencePicker();
            break;
          case 'open-evidence-source':
            handleOpenEvidenceSource(btn.dataset.evidenceId);
            break;
          case 'back':
            void handleBack();
            break;
          default:
            break;
        }
      });
    }

    function mountSession(sessionDto, options = {}) {
      const prevEphemeral = [...(state?.ephemeralDocs || [])];
      if (prevEphemeral.length > 0) void releaseEphemeralDocs(prevEphemeral);
      contextToken++;
      if (typeof options.onBack === 'function') backCallback = options.onBack;
      createAnotherCallback = typeof options.onCreateAnother === 'function' ? options.onCreateAnother : onCreateAnother;
      openSourceCallback = typeof options.onOpenSource === 'function' ? options.onOpenSource : onOpenSource;
      activeDocIdsCallback = typeof options.getActiveDocumentIds === 'function' ? options.getActiveDocumentIds : getActiveDocumentIds;
      state = State.createEditorState({
        ...sessionDto,
        origin: options.origin || sessionDto?.origin || 'wizard',
        liveSourceNames: options.liveSourceNames || sessionDto?.liveSourceNames || []
      });
      state.lastSavedAt = new Date().toISOString();
      initAutosave(contextToken);
      bindEvents();
      setupResizeObserver();
      renderStructural({ preserveFocus: false, focusSelectorAfter: '#editor-panel-title' });
      return state;
    }

    async function flush() {
      if (!autosave || !state.sessionId) return { ok: true };
      return autosave.flush();
    }

    async function closeSession({ flushFirst = true } = {}) {
      const closingSessionId = state.sessionId;
      const deferServerClose = state.exportState === 'saving_file';
      const toRelease = [...(state.ephemeralDocs || [])];
      state.ephemeralDocs = [];
      if (state.exportState === 'preparing' || state.exportState === 'uploading_moodle') {
        try { await getApi()?.cancelGeneration?.(); } catch {}
      }
      if (flushFirst && autosave && closingSessionId && (autosave.hasPending() || autosave.isSaving())) {
        try { await autosave.flush(); } catch {}
      }
      contextToken++;
      if (autosave) {
        autosave.destroy();
        autosave = null;
      }
      if (resizeObserver) {
        try { resizeObserver.disconnect(); } catch {}
        resizeObserver = null;
      }
      state = State.createEditorState(null);
      if (toRelease.length > 0) {
        await releaseEphemeralDocs(toRelease);
      }
      if (closingSessionId && !deferServerClose) {
        try {
          await getApi()?.closeEditor?.({ sessionId: closingSessionId });
        } catch {
          // Sesión ya cerrada o ventana en cierre.
        }
        if (typeof onSessionClosed === 'function') onSessionClosed(closingSessionId);
      }
    }

    return {
      mountSession,
      flush,
      closeSession,
      getState: () => state,
      getSessionId: () => state.sessionId,
      getDraftId: () => state.draftId,
      hasActiveSession: () => Boolean(state.sessionId),
      goToFirstError,
      syncCompactMode
    };
  }

  // Instancia compartida para el renderer de Electron (#panel-export)
  let sharedController = null;
  function getSharedController() {
    if (sharedController) return sharedController;
    if (typeof document === 'undefined') return null;
    const panelExport = document.getElementById('panel-export');
    if (!panelExport) return null;
    sharedController = createEditorController({
      container: panelExport,
      onExported: (result, saveContext) => {
        if (result?.projectSaved) {
          if (saveContext?.draftId) {
            root.uploadManager?.onDraftDeleted?.(saveContext.draftId);
          }
          Promise.resolve(root.coursesManager?.onProjectExported?.(saveContext.courseId)).catch(() => {});
          Promise.resolve(root.coursesManager?.refreshDrafts?.()).catch(() => {});
        } else {
          Promise.resolve(root.coursesManager?.refreshDrafts?.()).catch(() => {});
        }
      }
    });
    return sharedController;
  }

  const api = {
    createEditorController,
    sanitizeSuggestedFileName,
    mountSession: (dto, opts) => getSharedController()?.mountSession(dto, opts),
    flush: () => getSharedController()?.flush() || Promise.resolve({ ok: true }),
    closeSession: (opts) => getSharedController()?.closeSession(opts) || Promise.resolve(),
    getState: () => getSharedController()?.getState() || null,
    getSessionId: () => getSharedController()?.getSessionId() || null,
    getDraftId: () => getSharedController()?.getDraftId() || null,
    hasActiveSession: () => Boolean(getSharedController()?.hasActiveSession()),
    goToFirstError: () => getSharedController()?.goToFirstError(),
    syncCompactMode: () => getSharedController()?.syncCompactMode()
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.editorManager = api;
  }
})(typeof window !== 'undefined' ? window : null);
