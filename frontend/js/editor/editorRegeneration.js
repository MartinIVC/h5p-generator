/**
 * frontend/js/editor/editorRegeneration.js
 * Renderizado accesible para regeneración individual de elementos y vista comparativa (H5P-46).
 */
(function (root) {
  'use strict';

  function getAdaptersApi() {
    if (root && root.H5PEditorAdapters) return root.H5PEditorAdapters;
    if (typeof require === 'function') return require('./editorAdapters');
    throw new Error('H5PEditorAdapters no está cargado.');
  }

  function escapeHtml(value) {
    if (root && typeof root.uiEscapeHtml === 'function') return root.uiEscapeHtml(value);
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function formatLocationShort(frag) {
    if (!frag) return '';
    const parts = [];
    if (Number.isInteger(frag.page) && frag.page >= 1) parts.push(`Pág. ${frag.page}`);
    if (frag.section) parts.push(frag.section);
    if (parts.length === 0 && Number.isInteger(frag.startOffset)) {
      parts.push(`Pos. ${frag.startOffset}–${frag.endOffset}`);
    }
    return parts.join(' · ');
  }

  function renderRegenConfigHtml({
    activityType,
    itemIndex,
    totalCount,
    activeSourceNames = [],
    rememberedSourceFiles = [],
    itemInstructions = '',
    errorMessage = '',
    allowGlobalFallback = false,
    attachingSources = false
  }) {
    const adapter = getAdaptersApi().getAdapter(activityType);
    const hasLiveSources = activeSourceNames.length > 0;
    const rememberedText = rememberedSourceFiles.length > 0
      ? rememberedSourceFiles.map(f => escapeHtml(f.name)).join(', ')
      : '';

    const sourcesHtml = hasLiveSources
      ? `
        <div class="regen-sources-box is-ready">
          <span class="regen-sources-label">Fuentes activas en memoria (${activeSourceNames.length}):</span>
          <p class="regen-sources-list">${activeSourceNames.map(name => `<span class="regen-source-chip">${escapeHtml(name)}</span>`).join('')}</p>
        </div>
      `
      : `
        <div class="regen-sources-box is-missing">
          <p class="regen-sources-missing-title">No hay documentos cargados en memoria para regenerar.</p>
          <p class="regen-sources-missing-desc">
            Por privacidad, el texto de tus apuntes no se guarda en disco al cerrar la sesión.${rememberedText ? ` Fuentes originales: <strong>${rememberedText}</strong>.` : ''}
            Adjunta tus documentos temporalmente para regenerar este elemento (se liberarán al cerrar el editor).
          </p>
          <div class="regen-attach-row">
            <input type="file" id="regen-ephemeral-file-input" class="hidden" multiple accept=".pdf,.txt,.md,.csv,.docx,.doc,.xlsx,.xls,.pptx,.odp,.odt,.ods,.rtf" />
            <button type="button" class="btn-secondary btn-sm" id="btn-regen-attach-files" ${attachingSources ? 'disabled' : ''}>
              ${attachingSources ? 'Inspeccionando documentos…' : 'Adjuntar documentos para regenerar'}
            </button>
          </div>
        </div>
      `;

    const errorHtml = errorMessage
      ? `
        <div class="regen-error-banner" id="regen-error-banner" role="alert" aria-live="assertive">
          <span>${escapeHtml(errorMessage)}</span>
          ${allowGlobalFallback ? '<button type="button" class="btn-secondary btn-sm" id="btn-regen-retry-global">Reintentar con cobertura global</button>' : ''}
        </div>
      `
      : '';

    const unitLabel = `${adapter.unitSingular} ${itemIndex + 1} de ${totalCount}`;

    return `
      <div class="regen-config-view">
        <p class="regen-intro">
          Se generará una propuesta para reemplazar <strong>${escapeHtml(unitLabel)}</strong> manteniendo tus instrucciones originales y sin modificar los demás elementos hasta que decidas aceptarla.
        </p>
        ${sourcesHtml}
        <div class="editor-field-group">
          <div class="editor-field-label-row">
            <label for="regen-item-instructions" class="editor-field-label">Indicación específica para este elemento (opcional)</label>
            <span class="editor-char-counter" id="regen-instructions-counter">${String(itemInstructions || '').length} / 500</span>
          </div>
          <textarea
            id="regen-item-instructions"
            class="editor-textarea"
            rows="3"
            maxlength="500"
            placeholder="Ejemplo: enfoca este elemento en un caso práctico o mejora la claridad de los distractores…"
          >${escapeHtml(itemInstructions || '')}</textarea>
        </div>
        ${errorHtml}
      </div>
    `;
  }

  function renderRegenProgressHtml(stageMessage = 'Generando propuesta alternativa con Gemini…') {
    return `
      <div class="regen-progress-view" role="status" aria-live="polite">
        <div class="generation-progress-banner">
          <span class="generation-spinner" aria-hidden="true"></span>
          <span id="regen-progress-text">${escapeHtml(stageMessage)}</span>
        </div>
        <p class="regen-progress-note">Tus cambios actuales siguen intactos. Puedes cancelar sin perder ninguna edición.</p>
      </div>
    `;
  }

  function renderRegenComparisonHtml({
    activityType,
    itemIndex,
    totalCount,
    currentItem,
    proposedItem,
    proposedEvidence = [],
    errorMessage = ''
  }) {
    const Adapters = getAdaptersApi();
    const adapter = Adapters.getAdapter(activityType);
    const fields = Adapters.getComparisonFields(activityType, currentItem, proposedItem);

    const rowsHtml = fields.map(field => `
      <div class="regen-compare-row${field.changed ? ' is-changed' : ''}">
        <div class="regen-compare-field-head">
          <strong class="regen-compare-field-label">${escapeHtml(field.label)}</strong>
          ${field.changed ? '<span class="regen-diff-badge">Modificado</span>' : '<span class="regen-same-badge">Sin cambio</span>'}
        </div>
        <div class="regen-compare-cols">
          <div class="regen-compare-col is-current">
            <span class="regen-col-kicker">Versión actual</span>
            <div class="regen-col-value">${escapeHtml(field.currentText)}</div>
          </div>
          <div class="regen-compare-col is-proposed">
            <span class="regen-col-kicker">Propuesta regenerada</span>
            <div class="regen-col-value">${escapeHtml(field.proposedText)}</div>
          </div>
        </div>
      </div>
    `).join('');

    const evidenceHtml = Array.isArray(proposedEvidence) && proposedEvidence.length > 0
      ? `
        <div class="regen-evidence-preview">
          <h4 class="regen-evidence-title">Evidencia citada por la propuesta (quedará marcada para revisión docente al aceptar)</h4>
          <div class="regen-evidence-chips">
            ${proposedEvidence.map(frag => `
              <div class="regen-evidence-card">
                <div class="regen-evidence-meta">
                  <span class="editor-evidence-id-chip">${escapeHtml(frag.id)}</span>
                  <strong>${escapeHtml(frag.documentName)}</strong>
                  <span>${escapeHtml(formatLocationShort(frag))}</span>
                </div>
                <p class="regen-evidence-excerpt">${escapeHtml(String(frag.excerpt || '').slice(0, 260))}${String(frag.excerpt || '').length > 260 ? '…' : ''}</p>
              </div>
            `).join('')}
          </div>
        </div>
      `
      : '';

    const errorHtml = errorMessage
      ? `<div class="regen-error-banner" role="alert" aria-live="assertive">${escapeHtml(errorMessage)}</div>`
      : '';

    return `
      <div class="regen-comparison-view">
        <p class="regen-intro">
          Compara la versión actual y la propuesta para <strong>${escapeHtml(adapter.unitSingular)} ${itemIndex + 1} de ${totalCount}</strong>. Al aceptar se actualizará solo este elemento y se mantendrán intactos todos los demás.
        </p>
        ${errorHtml}
        <div class="regen-compare-list">${rowsHtml}</div>
        ${evidenceHtml}
      </div>
    `;
  }

  const api = {
    renderRegenConfigHtml,
    renderRegenProgressHtml,
    renderRegenComparisonHtml
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.H5PEditorRegeneration = api;
  }
})(typeof window !== 'undefined' ? window : null);
