/**
 * frontend/js/editor/editorEvidence.js
 * Renderizado accesible de evidencia documental, reasignación local y resumen de solo lectura (H5P-37).
 */
(function (root) {
  'use strict';

  const MAX_EVIDENCE_PER_ITEM = 5;

  function escapeHtml(value) {
    if (root && typeof root.uiEscapeHtml === 'function') return root.uiEscapeHtml(value);
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function formatLocationLabel(fragment) {
    if (!fragment) return 'Ubicación no disponible';
    const parts = [];
    if (Number.isInteger(fragment.page) && fragment.page >= 1) {
      parts.push(`Pág. ${fragment.page}`);
    }
    if (typeof fragment.section === 'string' && fragment.section.trim()) {
      parts.push(fragment.section.trim());
    }
    if (parts.length === 0) {
      const start = Number.isInteger(fragment.startOffset) ? fragment.startOffset : 0;
      const end = Number.isInteger(fragment.endOffset) ? fragment.endOffset : start;
      parts.push(`Sin numeración de página · Pos. ${start.toLocaleString('es-CL')}–${end.toLocaleString('es-CL')}`);
    }
    return parts.join(' · ');
  }

  function getSurroundingFragments(fragments, targetId) {
    if (!Array.isArray(fragments) || !targetId) return [];
    const idx = fragments.findIndex(frag => frag.id === targetId);
    if (idx < 0) return [];
    const target = fragments[idx];
    const sameSource = fragments.filter(frag => frag.sourceId === target.sourceId);
    const localIdx = sameSource.findIndex(frag => frag.id === targetId);
    const start = Math.max(0, localIdx - 1);
    const end = Math.min(sameSource.length, localIdx + 2);
    return sameSource.slice(start, end);
  }

  function resolveItemEvidenceView(item, evidence) {
    const hasCatalog = Boolean(evidence && Array.isArray(evidence.fragments) && evidence.fragments.length > 0);
    const ids = Array.isArray(item?.evidenceIds) ? item.evidenceIds : [];
    if (!hasCatalog) {
      return {
        hasCatalog: false,
        status: 'no_catalog',
        validFragments: [],
        invalidIds: [...ids],
        modeLabel: ''
      };
    }
    const byId = new Map(evidence.fragments.map(frag => [frag.id, frag]));
    const validFragments = [];
    const invalidIds = [];
    for (const id of ids) {
      const found = byId.get(id);
      if (found) validFragments.push(found);
      else invalidIds.push(id);
    }
    let status = item?.evidenceStatus;
    if (validFragments.length === 0) status = 'insufficient';
    else if (status !== 'linked' && status !== 'needs_review') status = 'linked';

    const modeLabel = evidence.mode === 'rag-bm25' ? 'Recuperación textual (BM25)' : 'Contexto completo';
    return { hasCatalog: true, status, validFragments, invalidIds, modeLabel };
  }

  function renderFragmentCardHtml(fragment, { hasLiveSource = false, sourceActionAttr = 'open-evidence-source' } = {}) {
    const location = formatLocationLabel(fragment);
    const sourceBtnLabel = hasLiveSource ? 'Ver en fuente' : 'Ver contexto guardado';
    const sourceNote = hasLiveSource
      ? ''
      : '<span class="editor-evidence-source-missing">Archivo original no cargado en esta sesión</span>';

    return `
      <article class="editor-evidence-card" data-evidence-card="${escapeHtml(fragment.id)}">
        <header class="editor-evidence-card-header">
          <div class="editor-evidence-card-meta">
            <span class="editor-evidence-id-chip">${escapeHtml(fragment.id)}</span>
            <strong class="editor-evidence-doc-name">${escapeHtml(fragment.documentName)}</strong>
            <span class="editor-evidence-location">${escapeHtml(location)}</span>
          </div>
          <div class="editor-evidence-card-actions">
            ${sourceNote}
            <button
              type="button"
              class="btn-secondary btn-sm"
              data-action="${escapeHtml(sourceActionAttr)}"
              data-evidence-id="${escapeHtml(fragment.id)}"
            >
              ${sourceBtnLabel}
            </button>
          </div>
        </header>
        <blockquote class="editor-evidence-excerpt">${escapeHtml(fragment.excerpt)}</blockquote>
      </article>
    `;
  }

  function renderEvidenceSectionHtml(state, item, locked) {
    if (!item) return '';
    const evidence = state?.activity?.evidence || null;
    const view = resolveItemEvidenceView(item, evidence);
    const liveSources = state?.liveSourceNames instanceof Set ? state.liveSourceNames : new Set();
    const disabledAttr = locked ? 'disabled' : '';

    if (!view.hasCatalog) {
      return `
        <section class="editor-evidence-section is-legacy" id="editor-evidence-section" aria-labelledby="editor-evidence-heading">
          <div class="editor-evidence-header">
            <div class="editor-evidence-title-group">
              <h4 class="editor-evidence-heading" id="editor-evidence-heading">Fuentes</h4>
              <span class="editor-evidence-subtitle">Evidencia documental</span>
            </div>
            <span class="editor-evidence-status-pill" data-evidence-status="no_catalog">Sin mapa de evidencia</span>
          </div>
          <p class="editor-evidence-note">Esta actividad fue creada sin mapa de evidencia documental. Revisa el contenido manualmente contra tus apuntes antes de usarla con estudiantes.</p>
        </section>
      `;
    }

    let statusLabel = 'Vinculada · Revisión docente';
    let statusTone = 'linked';
    let statusMessage = 'La existencia de un identificador no garantiza fidelidad semántica por sí sola: comprueba que el extracto respalde realmente el enunciado, la respuesta correcta y la retroalimentación.';
    if (view.status === 'needs_review') {
      statusLabel = 'Pendiente de revisión';
      statusTone = 'needs_review';
      statusMessage = 'Editaste este elemento. Comprueba si la evidencia vinculada sigue respaldándolo, confírmala o reasigna otros fragmentos del material.';
    } else if (view.status === 'insufficient') {
      statusLabel = 'Evidencia insuficiente';
      statusTone = 'insufficient';
      statusMessage = 'Este elemento no tiene fragmentos de evidencia vinculados. Asigna al menos un fragmento del material o comprueba su respaldo manualmente.';
    }

    const invalidNoticeHtml = view.invalidIds.length > 0
      ? `<p class="editor-evidence-alert" role="status">Referencias no encontradas en el catálogo local: <strong>${escapeHtml(view.invalidIds.join(', '))}</strong>. Reasigna evidencia válida.</p>`
      : '';

    const truncatedNoticeHtml = evidence.poolTruncated
      ? '<p class="editor-evidence-truncated">Nota: el catálogo local se compactó por límite de almacenamiento conservando las referencias activas.</p>'
      : '';

    const cardsHtml = view.validFragments.length > 0
      ? `<div class="editor-evidence-list">${view.validFragments.map(frag => renderFragmentCardHtml(frag, {
          hasLiveSource: liveSources.has(frag.documentName)
        })).join('')}</div>`
      : '<p class="editor-evidence-empty">Sin fragmentos asociados actualmente.</p>';

    const confirmBtnHtml = view.status === 'needs_review' && view.validFragments.length > 0 && view.invalidIds.length === 0
      ? `<button type="button" class="btn-secondary btn-sm" id="btn-editor-confirm-evidence" data-action="confirm-item-evidence" ${disabledAttr}>Confirmar evidencia vigente</button>`
      : '';

    const assignLabel = view.validFragments.length > 0 ? 'Reasignar evidencia' : 'Asignar evidencia';

    return `
      <section class="editor-evidence-section" id="editor-evidence-section" data-evidence-status="${escapeHtml(statusTone)}" aria-labelledby="editor-evidence-heading">
        <div class="editor-evidence-header">
          <div class="editor-evidence-title-group">
            <h4 class="editor-evidence-heading" id="editor-evidence-heading">Fuentes</h4>
            <span class="editor-evidence-subtitle">Evidencia documental</span>
          </div>
          <div class="editor-evidence-badges">
            <span class="editor-evidence-status-pill" id="editor-evidence-status-pill" data-evidence-status="${escapeHtml(statusTone)}">${escapeHtml(statusLabel)}</span>
            <span class="editor-evidence-mode-tag">${escapeHtml(view.modeLabel)}</span>
          </div>
        </div>
        <p class="editor-evidence-note">${escapeHtml(statusMessage)}</p>
        ${invalidNoticeHtml}
        ${cardsHtml}
        ${truncatedNoticeHtml}
        <div class="editor-evidence-header-actions">
          ${confirmBtnHtml}
          <button type="button" class="btn-secondary btn-sm" id="btn-editor-reassign-evidence" data-action="open-evidence-picker" ${disabledAttr}>
            ${assignLabel}
          </button>
        </div>
      </section>
    `;
  }

  function renderEvidencePickerBodyHtml(evidence, selectedIds, searchQuery = '') {
    const fragments = Array.isArray(evidence?.fragments) ? evidence.fragments : [];
    const selectedSet = new Set(Array.isArray(selectedIds) ? selectedIds : []);
    const q = String(searchQuery || '').trim().toLocaleLowerCase('es');
    const filtered = q
      ? fragments.filter(frag =>
          frag.id.toLocaleLowerCase('es').includes(q) ||
          frag.documentName.toLocaleLowerCase('es').includes(q) ||
          (frag.section || '').toLocaleLowerCase('es').includes(q) ||
          frag.excerpt.toLocaleLowerCase('es').includes(q)
        )
      : fragments;

    const listHtml = filtered.length > 0
      ? filtered.map(frag => {
          const checked = selectedSet.has(frag.id);
          const disabled = !checked && selectedSet.size >= MAX_EVIDENCE_PER_ITEM;
          return `
            <label class="evidence-picker-item${checked ? ' is-selected' : ''}" for="evidence-pick-${escapeHtml(frag.id)}">
              <input
                type="checkbox"
                id="evidence-pick-${escapeHtml(frag.id)}"
                class="evidence-picker-checkbox"
                value="${escapeHtml(frag.id)}"
                ${checked ? 'checked' : ''}
                ${disabled ? 'disabled' : ''}
              />
              <div class="evidence-picker-item-body">
                <div class="evidence-picker-item-meta">
                  <span class="editor-evidence-id-chip">${escapeHtml(frag.id)}</span>
                  <strong>${escapeHtml(frag.documentName)}</strong>
                  <span>${escapeHtml(formatLocationLabel(frag))}</span>
                </div>
                <p class="evidence-picker-excerpt">${escapeHtml(frag.excerpt)}</p>
              </div>
            </label>
          `;
        }).join('')
      : '<p class="editor-evidence-empty">No hay fragmentos que coincidan con la búsqueda.</p>';

    return `
      <div class="evidence-picker-content">
        <p class="evidence-picker-intro">Selecciona hasta ${MAX_EVIDENCE_PER_ITEM} fragmentos del material original que respalden este elemento (${selectedSet.size} / ${MAX_EVIDENCE_PER_ITEM} seleccionados).</p>
        <label class="evidence-picker-search-wrap" for="evidence-picker-search">
          <span class="sr-only">Filtrar fragmentos de evidencia</span>
          <input
            type="search"
            id="evidence-picker-search"
            class="editor-text-input"
            value="${escapeHtml(searchQuery)}"
            placeholder="Buscar por documento, sección o palabras clave…"
          />
        </label>
        <div class="evidence-picker-list" id="evidence-picker-list">
          ${listHtml}
        </div>
      </div>
    `;
  }

  function renderReadOnlyTraceabilityHtml(traceability, { liveSourceNames = new Set() } = {}) {
    if (!traceability || !Array.isArray(traceability.itemEvidence) || traceability.itemEvidence.length === 0) {
      return '';
    }
    const sourcesCount = Array.isArray(traceability.sources) ? traceability.sources.length : 0;
    const linkedCount = traceability.itemEvidence.filter(entry => entry.status === 'linked').length;

    const itemsHtml = traceability.itemEvidence.map(entry => {
      const fragsHtml = entry.fragments.length > 0
        ? entry.fragments.map(frag => renderFragmentCardHtml(frag, {
            hasLiveSource: liveSourceNames.has(frag.documentName),
            sourceActionAttr: 'open-step2-evidence-source'
          })).join('')
        : '<p class="editor-evidence-empty">Evidencia insuficiente: este elemento no tiene fragmentos vinculados.</p>';

      return `
        <div class="step2-traceability-item">
          <div class="step2-traceability-item-head">
            <span class="step2-traceability-num">${entry.index + 1}</span>
            <span class="step2-traceability-summary">${escapeHtml(entry.summary)}</span>
            <span class="editor-evidence-status-pill" data-evidence-status="${escapeHtml(entry.status)}">
              ${entry.status === 'linked' ? `${entry.fragments.length} ref.` : 'Sin evidencia'}
            </span>
          </div>
          ${fragsHtml}
        </div>
      `;
    }).join('');

    return `
      <details class="step2-traceability-panel" id="step2-traceability-panel">
        <summary class="step2-traceability-summary-bar">
          <span>Trazabilidad del contenido generado (${linkedCount}/${traceability.itemEvidence.length} con evidencia · ${sourcesCount} ${sourcesCount === 1 ? 'fuente' : 'fuentes'})</span>
        </summary>
        <div class="step2-traceability-body">
          <p class="editor-evidence-note">Revisa los fragmentos del material asociados a cada elemento antes de guardar. La presencia de un identificador no verifica automáticamente la exactitud pedagógica, y ningún extracto ni referencia interna se incluirá en el archivo <code>.h5p</code>.</p>
          <div class="step2-traceability-items">
            ${itemsHtml}
          </div>
        </div>
      </details>
    `;
  }

  const api = {
    MAX_EVIDENCE_PER_ITEM,
    formatLocationLabel,
    getSurroundingFragments,
    resolveItemEvidenceView,
    renderFragmentCardHtml,
    renderEvidenceSectionHtml,
    renderEvidencePickerBodyHtml,
    renderReadOnlyTraceabilityHtml
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.H5PEditorEvidence = api;
  }
})(typeof window !== 'undefined' ? window : null);
