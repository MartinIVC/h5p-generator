/**
 * frontend/js/editor/editorForms.js
 * Renderizado y actualización incremental del editor de actividades para los 12 formatos H5P (H5P-30 + H5P-37 + H5P-46).
 * Separa el renderizado estructural de las actualizaciones incrementales para preservar el foco.
 */
(function (root) {
  'use strict';

  const COMPACT_BREAKPOINT_PX = 560;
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

  function getEvidenceApi() {
    if (root && root.H5PEditorEvidence) return root.H5PEditorEvidence;
    if (typeof require === 'function') return require('./editorEvidence');
    return null;
  }

  function computeEvidenceSlotKey(state, item, locked) {
    if (!item) return '';
    const hasCat = Boolean(state?.activity?.evidence?.fragments?.length);
    const ids = Array.isArray(item.evidenceIds) ? item.evidenceIds.join(',') : '';
    const live = state?.liveSourceNames instanceof Set ? Array.from(state.liveSourceNames).sort().join('|') : '';
    return `${item.id}|${hasCat ? 1 : 0}|${item.evidenceStatus || ''}|${ids}|${locked ? 1 : 0}|${live}`;
  }

  function escapeHtml(value) {
    if (root && typeof root.uiEscapeHtml === 'function') return root.uiEscapeHtml(value);
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  function capitalize(text) {
    if (!text) return '';
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function truncateLabel(text, maxLen = 58) {
    const clean = String(text || '').trim().replace(/\s+/g, ' ');
    if (!clean) return 'Sin enunciado';
    return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
  }

  function formatCounter(text, limit) {
    const len = String(text || '').length;
    return `${len.toLocaleString('es-CL')} / ${limit.toLocaleString('es-CL')}`;
  }

  function formatSaveBadge(state) {
    if (state.saveState === 'saving') return { text: 'Guardando cambios…', tone: 'progress' };
    if (state.saveState === 'pending') return { text: 'Cambios pendientes…', tone: 'pending' };
    if (state.saveState === 'error') return { text: 'Error al guardar', tone: 'error' };
    if (state.lastSavedAt) {
      try {
        const t = new Date(state.lastSavedAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
        return { text: `Guardado · ${t}`, tone: 'saved' };
      } catch {
        // Fallback below
      }
    }
    return { text: 'Borrador guardado', tone: 'saved' };
  }

  function renderReviewedToggleHtml(item, adapter, disabledAttr) {
    const isFem = FEMININE_UNITS.has(adapter.unitSingular);
    const labelText = `Marcar ${isFem ? 'esta' : 'este'} ${adapter.unitSingular} como ${isFem ? 'revisada' : 'revisado'} (opcional)`;
    return `
      <div class="editor-item-review-row">
        <label class="editor-reviewed-toggle" for="editor-item-reviewed">
          <input
            type="checkbox"
            id="editor-item-reviewed"
            data-action="mark-item-reviewed"
            ${item.reviewed ? 'checked' : ''}
            ${disabledAttr}
          />
          <span>${escapeHtml(labelText)}</span>
        </label>
      </div>
    `;
  }

  function renderChoiceFormHtml(state, item, locked, { showFeedback = true } = {}) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter(state.activity.activityType);
    const issues = state.issues || [];
    const qLimit = adapter.fieldLimits.question || state.limits?.question || State.DEFAULT_LIMITS.question;
    const optLimit = adapter.optionMaxLength || state.limits?.option || State.DEFAULT_LIMITS.option;
    const fbLimit = adapter.fieldLimits.feedback || state.limits?.feedback || State.DEFAULT_LIMITS.feedback;
    const questionIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'question' });
    const correctIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'correctOptionId' });
    const feedbackIssue = showFeedback ? State.getFieldIssue(issues, { itemId: item.id, field: 'feedback' }) : null;
    const disabledAttr = locked ? 'disabled' : '';

    const optionsHtml = (item.options || []).map((opt, idx) => {
      const optIssue = State.getFieldIssue(issues, { itemId: item.id, optionId: opt.id, field: 'text' });
      const isCorrect = item.correctOptionId === opt.id;
      const letter = String.fromCharCode(65 + idx);
      const errId = `editor-option-error-${opt.id}`;
      return `
        <div class="editor-option-row${isCorrect ? ' is-correct' : ''}${optIssue ? ' has-error' : ''}" data-option-row="${escapeHtml(opt.id)}">
          <label class="editor-option-radio-label" for="editor-correct-${escapeHtml(opt.id)}">
            <input
              type="radio"
              class="editor-correct-radio"
              name="editor-correct-option"
              id="editor-correct-${escapeHtml(opt.id)}"
              value="${escapeHtml(opt.id)}"
              data-action="set-correct-option"
              data-option-id="${escapeHtml(opt.id)}"
              ${isCorrect ? 'checked' : ''}
              ${disabledAttr}
              aria-label="Marcar alternativa ${letter} como correcta"
            />
            <span class="editor-option-letter" aria-hidden="true">${letter}</span>
            <span class="editor-option-correct-tag">${isCorrect ? 'Correcta' : 'Elegir'}</span>
          </label>
          <div class="editor-option-input-wrap">
            <input
              type="text"
              class="editor-text-input editor-option-input"
              id="editor-option-${escapeHtml(opt.id)}"
              data-action="set-option-text"
              data-option-id="${escapeHtml(opt.id)}"
              maxlength="${optLimit}"
              value="${escapeHtml(opt.text)}"
              placeholder="Escribe la alternativa ${letter}…"
              aria-label="Texto de la alternativa ${letter}"
              aria-invalid="${optIssue ? 'true' : 'false'}"
              ${optIssue ? `aria-describedby="${escapeHtml(errId)}"` : ''}
              ${disabledAttr}
            />
            <p class="editor-field-error${optIssue ? '' : ' hidden'}" id="${escapeHtml(errId)}">${escapeHtml(State.getIssueMessage(optIssue))}</p>
          </div>
        </div>
      `;
    }).join('');

    const feedbackHtml = showFeedback ? `
        <div class="editor-field-group${feedbackIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-feedback" class="editor-field-label">Retroalimentación</label>
            <span class="editor-char-counter" id="editor-feedback-counter">${formatCounter(item.feedback, fbLimit)}</span>
          </div>
          <textarea
            id="editor-feedback"
            class="editor-textarea"
            rows="3"
            maxlength="${fbLimit}"
            data-action="set-item-text"
            data-field="feedback"
            aria-invalid="${feedbackIssue ? 'true' : 'false'}"
            aria-describedby="editor-feedback-error editor-feedback-counter"
            placeholder="Explica por qué la alternativa correcta responde al enunciado…"
            ${disabledAttr}
          >${escapeHtml(item.feedback)}</textarea>
          <p class="editor-field-error${feedbackIssue ? '' : ' hidden'}" id="editor-feedback-error">${escapeHtml(State.getIssueMessage(feedbackIssue))}</p>
        </div>
    ` : '';

    return `
      <div class="editor-form-fields" data-form-type="${escapeHtml(state.activity.activityType === 'singlechoiceset' ? 'singlechoiceset' : 'choice')}" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-field-group${questionIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-question" class="editor-field-label">Enunciado de la pregunta</label>
            <span class="editor-char-counter" id="editor-question-counter">${formatCounter(item.question, qLimit)}</span>
          </div>
          <textarea
            id="editor-question"
            class="editor-textarea"
            rows="3"
            maxlength="${qLimit}"
            data-action="set-item-text"
            data-field="question"
            aria-invalid="${questionIssue ? 'true' : 'false'}"
            aria-describedby="editor-question-error editor-question-counter"
            placeholder="Escribe el enunciado claro de la pregunta…"
            ${disabledAttr}
          >${escapeHtml(item.question)}</textarea>
          <p class="editor-field-error${questionIssue ? '' : ' hidden'}" id="editor-question-error">${escapeHtml(State.getIssueMessage(questionIssue))}</p>
        </div>

        <fieldset class="editor-options-fieldset${correctIssue ? ' has-error' : ''}">
          <legend class="editor-field-label">Alternativas y respuesta correcta</legend>
          <p class="editor-field-hint">${showFeedback
            ? 'Selecciona la alternativa correcta. El orden actual se conservará exactamente al exportar.'
            : 'Selecciona la alternativa correcta. H5P.SingleChoiceSet presentará las alternativas mezcladas en cada ronda.'}</p>
          <div class="editor-options-list">
            ${optionsHtml}
          </div>
          <p class="editor-field-error${correctIssue ? '' : ' hidden'}" id="editor-correct-error">${escapeHtml(State.getIssueMessage(correctIssue))}</p>
        </fieldset>

        ${feedbackHtml}
      </div>
    `;
  }

  function renderTrueFalseFormHtml(state, item, locked) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter('truefalse');
    const issues = state.issues || [];
    const stLimit = adapter.fieldLimits.statement || State.DEFAULT_LIMITS.question;
    const fbLimit = adapter.fieldLimits.feedbackOnCorrect || State.DEFAULT_LIMITS.feedback;
    const statementIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'statement' });
    const answerIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'isTrue' });
    const correctFbIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'feedbackOnCorrect' });
    const incorrectFbIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'feedbackOnIncorrect' });
    const disabledAttr = locked ? 'disabled' : '';

    return `
      <div class="editor-form-fields" data-form-type="truefalse" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-field-group${statementIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-statement" class="editor-field-label">Afirmación</label>
            <span class="editor-char-counter" id="editor-statement-counter">${formatCounter(item.statement, stLimit)}</span>
          </div>
          <textarea
            id="editor-statement"
            class="editor-textarea"
            rows="3"
            maxlength="${stLimit}"
            data-action="set-item-text"
            data-field="statement"
            aria-invalid="${statementIssue ? 'true' : 'false'}"
            aria-describedby="editor-statement-error editor-statement-counter"
            placeholder="Escribe una afirmación precisa que pueda evaluarse como verdadera o falsa…"
            ${disabledAttr}
          >${escapeHtml(item.statement)}</textarea>
          <p class="editor-field-error${statementIssue ? '' : ' hidden'}" id="editor-statement-error">${escapeHtml(State.getIssueMessage(statementIssue))}</p>
        </div>

        <fieldset class="editor-tf-fieldset${answerIssue ? ' has-error' : ''}">
          <legend class="editor-field-label">Respuesta correcta</legend>
          <div class="editor-tf-options">
            <label class="editor-tf-choice${item.isTrue === true ? ' is-selected' : ''}" for="editor-tf-true">
              <input
                type="radio"
                id="editor-tf-true"
                name="editor-tf-answer"
                value="true"
                data-action="set-truefalse-answer"
                ${item.isTrue === true ? 'checked' : ''}
                ${disabledAttr}
              />
              <span>Verdadero</span>
            </label>
            <label class="editor-tf-choice${item.isTrue === false ? ' is-selected' : ''}" for="editor-tf-false">
              <input
                type="radio"
                id="editor-tf-false"
                name="editor-tf-answer"
                value="false"
                data-action="set-truefalse-answer"
                ${item.isTrue === false ? 'checked' : ''}
                ${disabledAttr}
              />
              <span>Falso</span>
            </label>
          </div>
          <p class="editor-field-error${answerIssue ? '' : ' hidden'}" id="editor-tf-error">${escapeHtml(State.getIssueMessage(answerIssue))}</p>
        </fieldset>

        <div class="editor-field-group${correctFbIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-feedback-correct" class="editor-field-label">Retroalimentación al acertar</label>
            <span class="editor-char-counter" id="editor-feedback-correct-counter">${formatCounter(item.feedbackOnCorrect, fbLimit)}</span>
          </div>
          <textarea
            id="editor-feedback-correct"
            class="editor-textarea"
            rows="2"
            maxlength="${fbLimit}"
            data-action="set-item-text"
            data-field="feedbackOnCorrect"
            aria-invalid="${correctFbIssue ? 'true' : 'false'}"
            aria-describedby="editor-feedback-correct-error editor-feedback-correct-counter"
            placeholder="Mensaje que verá el estudiante cuando elija la respuesta correcta…"
            ${disabledAttr}
          >${escapeHtml(item.feedbackOnCorrect)}</textarea>
          <p class="editor-field-error${correctFbIssue ? '' : ' hidden'}" id="editor-feedback-correct-error">${escapeHtml(State.getIssueMessage(correctFbIssue))}</p>
        </div>

        <div class="editor-field-group${incorrectFbIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-feedback-incorrect" class="editor-field-label">Retroalimentación al equivocarse</label>
            <span class="editor-char-counter" id="editor-feedback-incorrect-counter">${formatCounter(item.feedbackOnIncorrect, fbLimit)}</span>
          </div>
          <textarea
            id="editor-feedback-incorrect"
            class="editor-textarea"
            rows="2"
            maxlength="${fbLimit}"
            data-action="set-item-text"
            data-field="feedbackOnIncorrect"
            aria-invalid="${incorrectFbIssue ? 'true' : 'false'}"
            aria-describedby="editor-feedback-incorrect-error editor-feedback-incorrect-counter"
            placeholder="Aclaración pedagógica cuando el estudiante responde de forma incorrecta…"
            ${disabledAttr}
          >${escapeHtml(item.feedbackOnIncorrect)}</textarea>
          <p class="editor-field-error${incorrectFbIssue ? '' : ' hidden'}" id="editor-feedback-incorrect-error">${escapeHtml(State.getIssueMessage(incorrectFbIssue))}</p>
        </div>
      </div>
    `;
  }

  function renderClozePreviewInnerHtml(item, targetField) {
    const preview = getAdaptersApi().buildClozePreviewText(item, targetField);
    const beforeHtml = preview.before ? `<span class="editor-cloze-text">${escapeHtml(preview.before)}</span> ` : '';
    const blankHtml = `<mark class="editor-cloze-blank">${escapeHtml(preview.target || '___')}</mark>`;
    const afterHtml = preview.after ? ` <span class="editor-cloze-text">${escapeHtml(preview.after)}</span>` : '';
    return `${beforeHtml}${blankHtml}${afterHtml}`;
  }

  function renderClozeFormHtml(state, item, locked, activityType) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter(activityType);
    const issues = state.issues || [];
    const targetField = activityType === 'blanks' ? 'answer' : 'word';
    const targetLabel = activityType === 'blanks' ? 'Respuesta esperada en el espacio' : 'Palabra o concepto arrastrable';
    const targetPlaceholder = activityType === 'blanks'
      ? 'Término exacto que el estudiante debe escribir…'
      : 'Palabra o concepto que el estudiante arrastrará al espacio…';
    const targetHint = activityType === 'blanks'
      ? 'Evita usar asteriscos (*), dos puntos (:), barras (/) o saltos de línea.'
      : 'Evita usar asteriscos (*), dos puntos (:), barras invertidas (\\) o saltos de línea.';

    const beforeIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'textBefore' });
    const targetIssue = State.getFieldIssue(issues, { itemId: item.id, field: targetField });
    const afterIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'textAfter' });
    const tipIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'tip' });
    const disabledAttr = locked ? 'disabled' : '';

    return `
      <div class="editor-form-fields" data-form-type="${escapeHtml(activityType)}" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-cloze-preview-box" aria-live="polite">
          <span class="editor-cloze-preview-label">Vista previa del enunciado</span>
          <p class="editor-cloze-preview" id="editor-cloze-preview">${renderClozePreviewInnerHtml(item, targetField)}</p>
        </div>

        <div class="editor-field-group${beforeIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-text-before" class="editor-field-label">Texto previo al espacio</label>
            <span class="editor-char-counter" id="editor-text-before-counter">${formatCounter(item.textBefore, adapter.fieldLimits.textBefore)}</span>
          </div>
          <textarea
            id="editor-text-before"
            class="editor-textarea"
            rows="2"
            maxlength="${adapter.fieldLimits.textBefore}"
            data-action="set-item-text"
            data-field="textBefore"
            aria-invalid="${beforeIssue ? 'true' : 'false'}"
            aria-describedby="editor-text-before-error editor-text-before-counter"
            placeholder="Contexto previo al término faltante (opcional si completas el texto posterior)…"
            ${disabledAttr}
          >${escapeHtml(item.textBefore)}</textarea>
          <p class="editor-field-error${beforeIssue ? '' : ' hidden'}" id="editor-text-before-error">${escapeHtml(State.getIssueMessage(beforeIssue))}</p>
        </div>

        <div class="editor-field-group${targetIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-cloze-target" class="editor-field-label">${escapeHtml(targetLabel)}</label>
            <span class="editor-char-counter" id="editor-cloze-target-counter">${formatCounter(item[targetField], adapter.fieldLimits[targetField])}</span>
          </div>
          <input
            type="text"
            id="editor-cloze-target"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits[targetField]}"
            value="${escapeHtml(item[targetField])}"
            data-action="set-item-text"
            data-field="${escapeHtml(targetField)}"
            aria-invalid="${targetIssue ? 'true' : 'false'}"
            aria-describedby="editor-cloze-target-error editor-cloze-target-counter"
            placeholder="${escapeHtml(targetPlaceholder)}"
            ${disabledAttr}
          />
          <p class="editor-field-hint">${escapeHtml(targetHint)}</p>
          <p class="editor-field-error${targetIssue ? '' : ' hidden'}" id="editor-cloze-target-error">${escapeHtml(State.getIssueMessage(targetIssue))}</p>
        </div>

        <div class="editor-field-group${afterIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-text-after" class="editor-field-label">Texto posterior al espacio</label>
            <span class="editor-char-counter" id="editor-text-after-counter">${formatCounter(item.textAfter, adapter.fieldLimits.textAfter)}</span>
          </div>
          <textarea
            id="editor-text-after"
            class="editor-textarea"
            rows="2"
            maxlength="${adapter.fieldLimits.textAfter}"
            data-action="set-item-text"
            data-field="textAfter"
            aria-invalid="${afterIssue ? 'true' : 'false'}"
            aria-describedby="editor-text-after-error editor-text-after-counter"
            placeholder="Continuación del enunciado después del espacio (opcional si completas el texto previo)…"
            ${disabledAttr}
          >${escapeHtml(item.textAfter)}</textarea>
          <p class="editor-field-error${afterIssue ? '' : ' hidden'}" id="editor-text-after-error">${escapeHtml(State.getIssueMessage(afterIssue))}</p>
        </div>

        <div class="editor-field-group${tipIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-tip" class="editor-field-label">Pista opcional</label>
            <span class="editor-char-counter" id="editor-tip-counter">${formatCounter(item.tip, adapter.fieldLimits.tip)}</span>
          </div>
          <input
            type="text"
            id="editor-tip"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits.tip}"
            value="${escapeHtml(item.tip)}"
            data-action="set-item-text"
            data-field="tip"
            aria-invalid="${tipIssue ? 'true' : 'false'}"
            aria-describedby="editor-tip-error editor-tip-counter"
            placeholder="Pista breve para orientar al estudiante (opcional)…"
            ${disabledAttr}
          />
          <p class="editor-field-error${tipIssue ? '' : ' hidden'}" id="editor-tip-error">${escapeHtml(State.getIssueMessage(tipIssue))}</p>
        </div>
      </div>
    `;
  }

  function renderSummaryFormHtml(state, item, locked) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter('summary');
    const issues = state.issues || [];
    const correctIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'correctStatement' });
    const tipIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'tip' });
    const distractors = Array.isArray(item.distractors) ? item.distractors : [];
    const disabledAttr = locked ? 'disabled' : '';
    const canAddDistractor = !locked && distractors.length < adapter.optionMax;
    const canRemoveDistractor = !locked && distractors.length > adapter.optionMin;

    const distractorsHtml = distractors.map((d, idx) => {
      const distIssue = State.getFieldIssue(issues, { itemId: item.id, optionId: d.id, field: 'text' });
      const errId = `editor-option-error-${d.id}`;
      return `
        <div class="editor-option-row editor-distractor-row${distIssue ? ' has-error' : ''}" data-option-row="${escapeHtml(d.id)}">
          <div class="editor-distractor-badge-col">
            <span class="editor-option-letter" aria-hidden="true">D${idx + 1}</span>
          </div>
          <div class="editor-option-input-wrap">
            <input
              type="text"
              class="editor-text-input editor-option-input"
              id="editor-option-${escapeHtml(d.id)}"
              data-action="set-option-text"
              data-option-id="${escapeHtml(d.id)}"
              maxlength="${adapter.optionMaxLength}"
              value="${escapeHtml(d.text)}"
              placeholder="Escribe el distractor ${idx + 1} (afirmación plausible pero incorrecta)…"
              aria-label="Texto del distractor ${idx + 1}"
              aria-invalid="${distIssue ? 'true' : 'false'}"
              ${distIssue ? `aria-describedby="${escapeHtml(errId)}"` : ''}
              ${disabledAttr}
            />
            <p class="editor-field-error${distIssue ? '' : ' hidden'}" id="${escapeHtml(errId)}">${escapeHtml(State.getIssueMessage(distIssue))}</p>
          </div>
          ${distractors.length > adapter.optionMin ? `
            <button
              type="button"
              class="btn-text-danger btn-sm editor-remove-distractor-btn"
              data-action="remove-distractor"
              data-option-id="${escapeHtml(d.id)}"
              aria-label="Quitar distractor ${idx + 1}"
              ${canRemoveDistractor ? '' : 'disabled'}
            >Quitar</button>
          ` : ''}
        </div>
      `;
    }).join('');

    return `
      <div class="editor-form-fields" data-form-type="summary" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-field-group${correctIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-correct-statement" class="editor-field-label">Afirmación correcta del bloque</label>
            <span class="editor-char-counter" id="editor-correct-statement-counter">${formatCounter(item.correctStatement, adapter.fieldLimits.correctStatement)}</span>
          </div>
          <textarea
            id="editor-correct-statement"
            class="editor-textarea"
            rows="3"
            maxlength="${adapter.fieldLimits.correctStatement}"
            data-action="set-item-text"
            data-field="correctStatement"
            aria-invalid="${correctIssue ? 'true' : 'false'}"
            aria-describedby="editor-correct-statement-error editor-correct-statement-counter"
            placeholder="Redacta la idea verdadera que formará parte del resumen final…"
            ${disabledAttr}
          >${escapeHtml(item.correctStatement)}</textarea>
          <p class="editor-field-error${correctIssue ? '' : ' hidden'}" id="editor-correct-statement-error">${escapeHtml(State.getIssueMessage(correctIssue))}</p>
        </div>

        <fieldset class="editor-options-fieldset">
          <legend class="editor-field-label">Distractores (${distractors.length} de ${adapter.optionMax})</legend>
          <p class="editor-field-hint">Incluye entre 2 y 3 distractores plausibles. H5P mezclará las afirmaciones y validará la afirmación correcta.</p>
          <div class="editor-options-list">
            ${distractorsHtml}
          </div>
          ${distractors.length < adapter.optionMax ? `
            <div class="editor-distractor-footer">
              <button type="button" class="btn-secondary btn-sm" id="btn-editor-add-distractor" data-action="add-distractor" ${canAddDistractor ? '' : 'disabled'}>
                + Añadir tercer distractor
              </button>
            </div>
          ` : ''}
        </fieldset>

        <div class="editor-field-group${tipIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-tip" class="editor-field-label">Pista opcional</label>
            <span class="editor-char-counter" id="editor-tip-counter">${formatCounter(item.tip, adapter.fieldLimits.tip)}</span>
          </div>
          <input
            type="text"
            id="editor-tip"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits.tip}"
            value="${escapeHtml(item.tip)}"
            data-action="set-item-text"
            data-field="tip"
            aria-invalid="${tipIssue ? 'true' : 'false'}"
            aria-describedby="editor-tip-error editor-tip-counter"
            placeholder="Orientación breve para elegir la afirmación correcta (opcional)…"
            ${disabledAttr}
          />
          <p class="editor-field-error${tipIssue ? '' : ' hidden'}" id="editor-tip-error">${escapeHtml(State.getIssueMessage(tipIssue))}</p>
        </div>
      </div>
    `;
  }

  function renderSortParagraphsFormHtml(state, item, locked, activeIndex, totalCount) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter('sortparagraphs');
    const issues = state.issues || [];
    const paraIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'paragraph' });
    const disabledAttr = locked ? 'disabled' : '';

    return `
      <div class="editor-form-fields" data-form-type="sortparagraphs" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <p class="editor-sequence-banner" id="editor-sequence-banner">
          <strong>Paso ${activeIndex + 1} de ${totalCount} en la secuencia correcta.</strong>
          El orden de la lista lateral define la respuesta correcta; H5P mezclará los párrafos automáticamente para el estudiante.
        </p>

        <div class="editor-field-group${paraIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-paragraph" class="editor-field-label">Texto del párrafo</label>
            <span class="editor-char-counter" id="editor-paragraph-counter">${formatCounter(item.paragraph, adapter.fieldLimits.paragraph)}</span>
          </div>
          <textarea
            id="editor-paragraph"
            class="editor-textarea"
            rows="4"
            maxlength="${adapter.fieldLimits.paragraph}"
            data-action="set-item-text"
            data-field="paragraph"
            aria-invalid="${paraIssue ? 'true' : 'false'}"
            aria-describedby="editor-paragraph-error editor-paragraph-counter"
            placeholder="Redacta el texto correspondiente a esta etapa o paso de la secuencia…"
            ${disabledAttr}
          >${escapeHtml(item.paragraph)}</textarea>
          <p class="editor-field-error${paraIssue ? '' : ' hidden'}" id="editor-paragraph-error">${escapeHtml(State.getIssueMessage(paraIssue))}</p>
        </div>
      </div>
    `;
  }

  function formatWordPreviewInfo(word, uppercase) {
    const normalized = getAdaptersApi().normalizeSpanishWord(word, { uppercase });
    if (normalized) {
      return {
        valid: true,
        text: uppercase ? `En cuadrícula: ${normalized}` : `En sopa de letras: ${normalized}`
      };
    }
    return {
      valid: false,
      text: 'Debe ser una sola palabra de 3 a 18 letras españolas (A–Z y Ñ), sin espacios ni números.'
    };
  }

  function renderCrosswordFormHtml(state, item, locked) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter('crossword');
    const issues = state.issues || [];
    const clueIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'clue' });
    const wordIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'word' });
    const hasDisconnected = issues.some(i => i.code === 'DISCONNECTED_WORDS');
    const preview = formatWordPreviewInfo(item.word, true);
    const disabledAttr = locked ? 'disabled' : '';

    return `
      <div class="editor-form-fields" data-form-type="crossword" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-crossword-alert${hasDisconnected ? '' : ' hidden'}" id="editor-crossword-connectivity-alert" role="status">
          Alguna palabra del crucigrama no comparte letras suficientes para cruzarse con el resto de la cuadrícula. Ajusta o regenera la palabra marcada.
        </div>

        <div class="editor-field-group${clueIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-clue" class="editor-field-label">Pista de la palabra</label>
            <span class="editor-char-counter" id="editor-clue-counter">${formatCounter(item.clue, adapter.fieldLimits.clue)}</span>
          </div>
          <textarea
            id="editor-clue"
            class="editor-textarea"
            rows="2"
            maxlength="${adapter.fieldLimits.clue}"
            data-action="set-item-text"
            data-field="clue"
            aria-invalid="${clueIssue ? 'true' : 'false'}"
            aria-describedby="editor-clue-error editor-clue-counter"
            placeholder="Define o describe el concepto sin incluir la respuesta…"
            ${disabledAttr}
          >${escapeHtml(item.clue)}</textarea>
          <p class="editor-field-error${clueIssue ? '' : ' hidden'}" id="editor-clue-error">${escapeHtml(State.getIssueMessage(clueIssue))}</p>
        </div>

        <div class="editor-field-group${wordIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-word" class="editor-field-label">Palabra del crucigrama</label>
            <span class="editor-char-counter" id="editor-word-counter">${formatCounter(item.word, adapter.fieldLimits.word)}</span>
          </div>
          <input
            type="text"
            id="editor-word"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits.word}"
            value="${escapeHtml(item.word)}"
            data-action="set-item-text"
            data-field="word"
            aria-invalid="${wordIssue ? 'true' : 'false'}"
            aria-describedby="editor-word-error editor-word-normalized-preview"
            placeholder="Una sola palabra de 3 a 18 letras (los acentos se normalizan al exportar)…"
            ${disabledAttr}
          />
          <div class="editor-word-preview-chip${preview.valid ? '' : ' is-invalid'}" id="editor-word-normalized-preview">${escapeHtml(preview.text)}</div>
          <p class="editor-field-error${wordIssue ? '' : ' hidden'}" id="editor-word-error">${escapeHtml(State.getIssueMessage(wordIssue))}</p>
        </div>
      </div>
    `;
  }

  function renderFindTheWordsFormHtml(state, item, locked) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter('findthewords');
    const issues = state.issues || [];
    const wordIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'word' });
    const preview = formatWordPreviewInfo(item.word, false);
    const disabledAttr = locked ? 'disabled' : '';

    return `
      <div class="editor-form-fields" data-form-type="findthewords" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-field-group${wordIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-word" class="editor-field-label">Palabra a localizar</label>
            <span class="editor-char-counter" id="editor-word-counter">${formatCounter(item.word, adapter.fieldLimits.word)}</span>
          </div>
          <input
            type="text"
            id="editor-word"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits.word}"
            value="${escapeHtml(item.word)}"
            data-action="set-item-text"
            data-field="word"
            aria-invalid="${wordIssue ? 'true' : 'false'}"
            aria-describedby="editor-word-error editor-word-normalized-preview"
            placeholder="Una sola palabra clave de 3 a 18 letras (se normaliza a minúsculas sin tildes)…"
            ${disabledAttr}
          />
          <div class="editor-word-preview-chip${preview.valid ? '' : ' is-invalid'}" id="editor-word-normalized-preview">${escapeHtml(preview.text)}</div>
          <p class="editor-field-error${wordIssue ? '' : ' hidden'}" id="editor-word-error">${escapeHtml(State.getIssueMessage(wordIssue))}</p>
        </div>
      </div>
    `;
  }

  function renderAccordionFormHtml(state, item, locked) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter('accordion');
    const issues = state.issues || [];
    const titleIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'title' });
    const expIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'explanation' });
    const disabledAttr = locked ? 'disabled' : '';

    return `
      <div class="editor-form-fields" data-form-type="accordion" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-field-group${titleIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-accordion-title" class="editor-field-label">Título del panel</label>
            <span class="editor-char-counter" id="editor-accordion-title-counter">${formatCounter(item.title, adapter.fieldLimits.title)}</span>
          </div>
          <input
            type="text"
            id="editor-accordion-title"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits.title}"
            value="${escapeHtml(item.title)}"
            data-action="set-item-text"
            data-field="title"
            aria-invalid="${titleIssue ? 'true' : 'false'}"
            aria-describedby="editor-accordion-title-error editor-accordion-title-counter"
            placeholder="Concepto o encabezado visible del panel desplegable…"
            ${disabledAttr}
          />
          <p class="editor-field-error${titleIssue ? '' : ' hidden'}" id="editor-accordion-title-error">${escapeHtml(State.getIssueMessage(titleIssue))}</p>
        </div>

        <div class="editor-field-group${expIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-explanation" class="editor-field-label">Explicación del panel</label>
            <span class="editor-char-counter" id="editor-explanation-counter">${formatCounter(item.explanation, adapter.fieldLimits.explanation)}</span>
          </div>
          <textarea
            id="editor-explanation"
            class="editor-textarea"
            rows="5"
            maxlength="${adapter.fieldLimits.explanation}"
            data-action="set-item-text"
            data-field="explanation"
            aria-invalid="${expIssue ? 'true' : 'false'}"
            aria-describedby="editor-explanation-error editor-explanation-counter"
            placeholder="Desarrollo claro del concepto que se desplegará al abrir el panel…"
            ${disabledAttr}
          >${escapeHtml(item.explanation)}</textarea>
          <p class="editor-field-error${expIssue ? '' : ' hidden'}" id="editor-explanation-error">${escapeHtml(State.getIssueMessage(expIssue))}</p>
        </div>
      </div>
    `;
  }

  function renderFlashcardsFormHtml(state, item, locked) {
    const State = getStateApi();
    const adapter = getAdaptersApi().getAdapter('flashcards');
    const issues = state.issues || [];
    const qIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'question' });
    const aIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'answer' });
    const tipIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'tip' });
    const disabledAttr = locked ? 'disabled' : '';

    return `
      <div class="editor-form-fields" data-form-type="flashcards" data-item-id="${escapeHtml(item.id)}">
        ${renderReviewedToggleHtml(item, adapter, disabledAttr)}

        <div class="editor-field-group${qIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-flashcard-question" class="editor-field-label">Pregunta o frente de la tarjeta</label>
            <span class="editor-char-counter" id="editor-flashcard-question-counter">${formatCounter(item.question, adapter.fieldLimits.question)}</span>
          </div>
          <textarea
            id="editor-flashcard-question"
            class="editor-textarea"
            rows="3"
            maxlength="${adapter.fieldLimits.question}"
            data-action="set-item-text"
            data-field="question"
            aria-invalid="${qIssue ? 'true' : 'false'}"
            aria-describedby="editor-flashcard-question-error editor-flashcard-question-counter"
            placeholder="Pregunta directa o consigna que verá el estudiante…"
            ${disabledAttr}
          >${escapeHtml(item.question)}</textarea>
          <p class="editor-field-error${qIssue ? '' : ' hidden'}" id="editor-flashcard-question-error">${escapeHtml(State.getIssueMessage(qIssue))}</p>
        </div>

        <div class="editor-field-group${aIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-flashcard-answer" class="editor-field-label">Respuesta esperada</label>
            <span class="editor-char-counter" id="editor-flashcard-answer-counter">${formatCounter(item.answer, adapter.fieldLimits.answer)}</span>
          </div>
          <input
            type="text"
            id="editor-flashcard-answer"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits.answer}"
            value="${escapeHtml(item.answer)}"
            data-action="set-item-text"
            data-field="answer"
            aria-invalid="${aIssue ? 'true' : 'false'}"
            aria-describedby="editor-flashcard-answer-error editor-flashcard-answer-counter"
            placeholder="Respuesta breve que H5P comprobará…"
            ${disabledAttr}
          />
          <p class="editor-field-error${aIssue ? '' : ' hidden'}" id="editor-flashcard-answer-error">${escapeHtml(State.getIssueMessage(aIssue))}</p>
        </div>

        <div class="editor-field-group${tipIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-tip" class="editor-field-label">Pista opcional</label>
            <span class="editor-char-counter" id="editor-tip-counter">${formatCounter(item.tip, adapter.fieldLimits.tip)}</span>
          </div>
          <input
            type="text"
            id="editor-tip"
            class="editor-text-input"
            maxlength="${adapter.fieldLimits.tip}"
            value="${escapeHtml(item.tip)}"
            data-action="set-item-text"
            data-field="tip"
            aria-invalid="${tipIssue ? 'true' : 'false'}"
            aria-describedby="editor-tip-error editor-tip-counter"
            placeholder="Pista de ayuda para el repaso activo (opcional)…"
            ${disabledAttr}
          />
          <p class="editor-field-error${tipIssue ? '' : ' hidden'}" id="editor-tip-error">${escapeHtml(State.getIssueMessage(tipIssue))}</p>
        </div>
      </div>
    `;
  }

  function renderActiveItemFormHtml(state, item, locked, activeIndex) {
    const type = state.activity.activityType;
    const total = state.activity.items.length;
    switch (type) {
      case 'questionset':
      case 'multichoice':
        return renderChoiceFormHtml(state, item, locked, { showFeedback: true });
      case 'singlechoiceset':
        return renderChoiceFormHtml(state, item, locked, { showFeedback: false });
      case 'truefalse':
        return renderTrueFalseFormHtml(state, item, locked);
      case 'blanks':
      case 'dragtext':
        return renderClozeFormHtml(state, item, locked, type);
      case 'summary':
        return renderSummaryFormHtml(state, item, locked);
      case 'sortparagraphs':
        return renderSortParagraphsFormHtml(state, item, locked, activeIndex, total);
      case 'crossword':
        return renderCrosswordFormHtml(state, item, locked);
      case 'findthewords':
        return renderFindTheWordsFormHtml(state, item, locked);
      case 'accordion':
        return renderAccordionFormHtml(state, item, locked);
      case 'flashcards':
        return renderFlashcardsFormHtml(state, item, locked);
      default:
        return renderChoiceFormHtml(state, item, locked, { showFeedback: true });
    }
  }

  function renderMultiItemNavHtml(state, activeIndex, locked, adapter) {
    const State = getStateApi();
    const Adapters = getAdaptersApi();
    const items = state.activity.items;
    const issues = state.issues || [];
    const canAdd = !locked && items.length < adapter.maxCount;
    const canPrev = !locked && activeIndex > 0;
    const canNext = !locked && activeIndex < items.length - 1;
    const isFem = FEMININE_UNITS.has(adapter.unitSingular);
    const reviewedWord = isFem ? 'Revisada' : 'Revisado';

    const sidebarItemsHtml = items.map((entry, idx) => {
      const itemIssues = State.getItemIssues(issues, entry.id);
      const itemEvWarns = State.getItemEvidenceWarnings ? State.getItemEvidenceWarnings(state.evidenceWarnings, entry.id) : [];
      const isActive = idx === activeIndex;
      const previewText = Adapters.getItemPreviewText(state.activity.activityType, entry);
      const badge = itemIssues.length > 0
        ? `<span class="editor-nav-badge is-error" aria-label="${itemIssues.length} ${itemIssues.length === 1 ? 'error' : 'errores'}">!</span>`
        : itemEvWarns.length > 0
          ? '<span class="editor-nav-badge is-evidence-warn" aria-label="Evidencia pendiente de revisión">?</span>'
          : entry.reviewed
            ? `<span class="editor-nav-badge is-reviewed" aria-label="${reviewedWord}">✓</span>`
            : '';
      return `
        <li class="editor-question-nav-item">
          <button
            type="button"
            class="editor-question-nav-btn${isActive ? ' is-active' : ''}${itemIssues.length > 0 ? ' has-error' : ''}"
            data-action="select-item"
            data-item-id="${escapeHtml(entry.id)}"
            ${isActive ? 'aria-current="true"' : ''}
            ${locked ? 'disabled' : ''}
          >
            <span class="editor-nav-num">${idx + 1}</span>
            <span class="editor-nav-preview">${escapeHtml(truncateLabel(previewText, 46))}</span>
            ${badge}
          </button>
        </li>
      `;
    }).join('');

    const selectOptionsHtml = items.map((entry, idx) => {
      const itemIssues = State.getItemIssues(issues, entry.id);
      const itemEvWarns = State.getItemEvidenceWarnings ? State.getItemEvidenceWarnings(state.evidenceWarnings, entry.id) : [];
      const previewText = Adapters.getItemPreviewText(state.activity.activityType, entry);
      const suffix = itemIssues.length > 0
        ? ' · Pendiente'
        : (itemEvWarns.length > 0 ? ' · Evidencia pendiente' : (entry.reviewed ? ` · ${reviewedWord}` : ''));
      return `<option value="${escapeHtml(entry.id)}"${idx === activeIndex ? ' selected' : ''}>${idx + 1}. ${escapeHtml(truncateLabel(previewText, 42))}${suffix}</option>`;
    }).join('');

    const compactPillsHtml = items.map((entry, idx) => {
      const itemIssues = State.getItemIssues(issues, entry.id);
      const itemEvWarns = State.getItemEvidenceWarnings ? State.getItemEvidenceWarnings(state.evidenceWarnings, entry.id) : [];
      const isActive = idx === activeIndex;
      const previewText = Adapters.getItemPreviewText(state.activity.activityType, entry);
      const badge = itemIssues.length > 0
        ? `<span class="editor-nav-badge is-error" aria-label="${itemIssues.length} ${itemIssues.length === 1 ? 'error' : 'errores'}">!</span>`
        : itemEvWarns.length > 0
          ? '<span class="editor-nav-badge is-evidence-warn" aria-label="Evidencia pendiente de revisión">?</span>'
          : entry.reviewed
            ? `<span class="editor-nav-badge is-reviewed" aria-label="${reviewedWord}">✓</span>`
            : '';
      return `
        <button
          type="button"
          class="editor-compact-pill${isActive ? ' is-active' : ''}${itemIssues.length > 0 ? ' has-error' : ''}"
          data-action="select-item"
          data-item-id="${escapeHtml(entry.id)}"
          ${isActive ? 'aria-current="true"' : ''}
          ${locked ? 'disabled' : ''}
        >
          <span class="editor-compact-pill-num">${idx + 1}</span>
          <span class="editor-compact-pill-label">${escapeHtml(truncateLabel(previewText, 24))}</span>
          ${badge}
        </button>
      `;
    }).join('');

    return {
      sidebarHtml: `
        <aside class="editor-question-sidebar" aria-label="Índice de ${escapeHtml(adapter.unitPlural)}">
          <div class="editor-sidebar-header">
            <span class="editor-sidebar-count" id="editor-sidebar-count">${escapeHtml(adapter.unitTitle)} (${items.length}/${adapter.maxCount})</span>
            <button type="button" class="btn-secondary btn-sm editor-add-item-btn" id="btn-editor-add-item" data-action="add-item" ${canAdd ? '' : 'disabled'}>
              + Añadir
            </button>
          </div>
          <ol class="editor-question-list" id="editor-question-list">
            ${sidebarItemsHtml}
          </ol>
        </aside>
      `,
      compactHtml: `
        <div class="editor-compact-nav" aria-label="Navegación de ${escapeHtml(adapter.unitPlural)}">
          <div class="editor-compact-nav-actions">
            <div class="editor-compact-pager">
              <button type="button" class="btn-secondary btn-sm" id="btn-editor-prev-item" data-action="prev-item" ${canPrev ? '' : 'disabled'}>Anterior</button>
              <span class="editor-compact-count">${escapeHtml(capitalize(adapter.unitSingular))} ${activeIndex + 1} de ${items.length}</span>
              <button type="button" class="btn-secondary btn-sm" id="btn-editor-next-item" data-action="next-item" ${canNext ? '' : 'disabled'}>Siguiente</button>
            </div>
            <button type="button" class="btn-secondary btn-sm" id="btn-editor-add-item-compact" data-action="add-item" ${canAdd ? '' : 'disabled'}>+ Añadir ${escapeHtml(adapter.unitSingular)}</button>
          </div>
          <div class="editor-compact-pills" role="list" aria-label="Lista de ${escapeHtml(adapter.unitPlural)}">
            ${compactPillsHtml}
          </div>
          <label class="sr-only">
            <span>Seleccionar ${escapeHtml(adapter.unitSingular)} activ${isFem ? 'a' : 'o'}</span>
            <select id="editor-question-select" class="editor-question-select" data-action="select-item-dropdown" ${locked ? 'disabled' : ''}>
              ${selectOptionsHtml}
            </select>
          </label>
        </div>
      `
    };
  }

  function renderEditorTemplate(state) {
    const State = getStateApi();
    const activity = state.activity;
    if (!activity) {
      return `
        <section class="upcoming-step-card editor-panel-card" id="editor-panel-card" aria-labelledby="editor-panel-title">
          <header class="editor-panel-header">
            <span class="home-kicker">PASO 03 / REVISAR Y EXPORTAR</span>
            <h2 id="editor-panel-title" class="selector-panel-title" tabindex="-1">Editor de actividades</h2>
            <p class="selector-intro">No hay una actividad cargada para editar en este momento.</p>
          </header>
          <footer class="editor-footer-actions">
            <button type="button" class="btn-secondary" id="btn-editor-back-config" data-action="back">Volver</button>
          </footer>
        </section>
      `;
    }

    const adapter = getAdaptersApi().getAdapter(activity.activityType);
    const isMultiItem = Boolean(adapter.isMultiItem);
    const items = activity.items || [];
    const activeItem = State.getActiveItem(state);
    const activeIndex = State.getActiveItemIndex(state);
    const issues = state.issues || [];
    const titleIssue = State.getFieldIssue(issues, { field: 'title' });
    const limits = state.limits || State.DEFAULT_LIMITS;
    const locked = state.exportState === 'preparing' || state.exportState === 'saving_file' || state.exportState === 'uploading_moodle';
    const isExported = state.exportState === 'exported' && !state.sessionId;
    const fieldsLocked = locked || isExported;
    const saveBadge = formatSaveBadge(state);
    const reviewedCount = State.getReviewedCount(activity);
    const approved = State.isReviewApproved(state);
    const isFem = FEMININE_UNITS.has(adapter.unitSingular);

    const navParts = isMultiItem ? renderMultiItemNavHtml(state, activeIndex, fieldsLocked, adapter) : null;
    const formHtml = renderActiveItemFormHtml(state, activeItem, fieldsLocked, activeIndex);
    const Evidence = getEvidenceApi();
    const evidenceHtml = Evidence ? Evidence.renderEvidenceSectionHtml(state, activeItem, fieldsLocked) : '';
    const evidenceKey = computeEvidenceSlotKey(state, activeItem, fieldsLocked);
    const actionableEvWarns = State.getActionableEvidenceWarnings ? State.getActionableEvidenceWarnings(state.evidenceWarnings) : [];
    const hasEvidenceCatalog = Boolean(activity.evidence && Array.isArray(activity.evidence.fragments) && activity.evidence.fragments.length > 0);
    const evidencePillText = !hasEvidenceCatalog
      ? ''
      : actionableEvWarns.length === 0
        ? 'Evidencia vinculada'
        : (actionableEvWarns.length === 1 ? '1 evidencia pendiente' : `${actionableEvWarns.length} evidencias pendientes`);

    const itemHeadingText = isMultiItem
      ? `${capitalize(adapter.unitSingular)} ${activeIndex + 1} de ${items.length}`
      : `${capitalize(adapter.unitSingular)} activ${isFem ? 'a' : 'o'}`;

    const removeDisabled = fieldsLocked || items.length <= adapter.minCount;
    const removeTitle = items.length <= adapter.minCount
      ? `Este formato requiere al menos ${adapter.minCount} ${adapter.minCount === 1 ? adapter.unitSingular : adapter.unitPlural}.`
      : `Eliminar ${adapter.unitSingular}`;

    const showReorder = isMultiItem && adapter.supportsReorder !== false;
    const itemToolbarHtml = `
      <div class="editor-item-toolbar">
        <h3 class="editor-item-heading" id="editor-active-item-heading">${escapeHtml(itemHeadingText)}</h3>
        <div class="editor-item-toolbar-actions">
          <button
            type="button"
            class="btn-secondary btn-sm btn-editor-regenerate"
            id="btn-editor-regenerate-item"
            data-action="open-regenerate-item"
            ${fieldsLocked ? 'disabled' : ''}
          >Regenerar elemento</button>
          ${showReorder ? `
            <button type="button" class="btn-secondary btn-sm" id="btn-editor-move-up" data-action="move-up" ${fieldsLocked || activeIndex <= 0 ? 'disabled' : ''} aria-label="Mover ${escapeHtml(adapter.unitSingular)} hacia arriba">↑ Subir</button>
            <button type="button" class="btn-secondary btn-sm" id="btn-editor-move-down" data-action="move-down" ${fieldsLocked || activeIndex >= items.length - 1 ? 'disabled' : ''} aria-label="Mover ${escapeHtml(adapter.unitSingular)} hacia abajo">↓ Bajar</button>
          ` : ''}
          ${isMultiItem ? `
            <button type="button" class="btn-text-danger btn-sm" id="btn-editor-remove-item" data-action="remove-item" title="${escapeHtml(removeTitle)}" ${removeDisabled ? 'disabled' : ''}>Eliminar</button>
          ` : ''}
        </div>
      </div>
    `;

    const backLabel = isExported
      ? (state.courseId && state.courseId !== 'unassigned' ? 'Volver al ramo' : 'Volver a la biblioteca')
      : state.origin === 'wizard'
        ? 'Volver a configurar'
        : state.origin === 'project'
          ? 'Volver al ramo'
          : 'Volver a la biblioteca';

    const canConfirm = !fieldsLocked && issues.length === 0 && state.saveState !== 'error';
    const showSaveFile = approved && !isExported && state.exportState !== 'preparing';
    const showExportMoodle = showSaveFile;
    const openMoodleUrl = state.lastMoodleExport?.activityUrl || state.lastMoodleExport?.privateFilesUrl || '';
    const showOpenMoodle = Boolean(openMoodleUrl);
    const openMoodleLabel = state.lastMoodleExport?.mode === 'course_section'
      ? 'Abrir actividad en Moodle ↗'
      : 'Abrir Archivos privados ↗';
    const showReveal = Boolean(state.lastExportedProject?.projectId);
    const showCreateAnother = isExported || state.exportState === 'exported_warning';
    const isPreparing = state.exportState === 'preparing';
    const isSavingFile = state.exportState === 'saving_file';
    const isUploadingMoodle = state.exportState === 'uploading_moodle';
    const canCancelProgress = isPreparing || isUploadingMoodle;
    const showProgress = isPreparing || isSavingFile || isUploadingMoodle;
    const progressText = isPreparing
      ? (state.exportMessage || 'Revisión confirmada. Empaquetando actividad H5P…')
      : isUploadingMoodle
        ? (state.exportMessage || 'Enviando archivo H5P a tus Archivos privados de Moodle…')
        : isSavingFile
          ? (state.exportMessage || 'Elige dónde guardar el archivo H5P…')
          : '';
    const showStatusMessage = !showProgress && Boolean(state.exportMessage);
    const prepareLabel = state.exportState === 'error'
      ? 'Reintentar empaquetado'
      : approved
        ? 'Volver a preparar H5P'
        : 'Confirmar revisión y preparar H5P';

    const layoutClasses = isMultiItem
      ? `${activity.activityType === 'questionset' ? ' is-questionset' : ''} is-multi-item`
      : ' is-single-item';

    return `
      <section class="upcoming-step-card editor-panel-card${state.isCompact ? ' is-compact' : ''}${layoutClasses}" id="editor-panel-card" aria-labelledby="editor-panel-title" aria-busy="${locked ? 'true' : 'false'}">
        <header class="editor-panel-header">
          <div class="editor-header-top">
            <div>
              <span class="home-kicker">PASO 03 / REVISAR Y EXPORTAR</span>
              <h2 id="editor-panel-title" class="selector-panel-title" tabindex="-1">Revisa y ajusta tu actividad</h2>
            </div>
            <div class="editor-header-pills">
              <span class="editor-type-pill">${escapeHtml(State.formatActivityTypeLabel(activity.activityType))}</span>
              <span class="editor-save-pill" id="editor-save-pill" data-save-state="${escapeHtml(saveBadge.tone)}" role="status" aria-live="polite">${escapeHtml(saveBadge.text)}</span>
              ${hasEvidenceCatalog ? `<span class="editor-evidence-summary-pill" id="editor-evidence-pill" data-evidence-warn="${actionableEvWarns.length > 0 ? 'true' : 'false'}">${escapeHtml(evidencePillText)}</span>` : ''}
              ${isMultiItem ? `<span class="editor-reviewed-pill" id="editor-reviewed-pill">${reviewedCount} de ${items.length} ${isFem ? 'marcadas' : 'marcados'}</span>` : ''}
            </div>
          </div>
          <p class="selector-intro">Revisa y edita cualquier elemento o regenera uno puntual con Gemini. Al confirmar la revisión global se preparará el archivo <code>.h5p</code> exacto para exportar. Cualquier cambio posterior anulará la confirmación.</p>
        </header>

        <div class="editor-title-bar${titleIssue ? ' has-error' : ''}">
          <div class="editor-field-label-row">
            <label for="editor-title-input" class="editor-field-label">Título de la actividad</label>
            <span class="editor-char-counter" id="editor-title-counter">${formatCounter(activity.title, limits.title)}</span>
          </div>
          <input
            type="text"
            id="editor-title-input"
            class="editor-text-input"
            maxlength="${limits.title}"
            value="${escapeHtml(activity.title)}"
            data-action="set-title"
            aria-invalid="${titleIssue ? 'true' : 'false'}"
            aria-describedby="editor-title-error editor-title-counter"
            placeholder="Nombre y título de la actividad H5P…"
            ${fieldsLocked ? 'disabled' : ''}
          />
          <p class="editor-field-error${titleIssue ? '' : ' hidden'}" id="editor-title-error">${escapeHtml(State.getIssueMessage(titleIssue))}</p>
        </div>

        <div class="editor-issues-banner${issues.length > 0 ? '' : ' hidden'}" id="editor-issues-banner" role="status" aria-live="polite" aria-hidden="${issues.length > 0 ? 'false' : 'true'}">
          <span id="editor-issues-summary">${issues.length === 0 ? '' : (issues.length === 1 ? 'Hay 1 campo por corregir antes de confirmar y exportar.' : `Hay ${issues.length} campos por corregir antes de confirmar y exportar.`)}</span>
          <button type="button" class="btn-secondary btn-sm" id="btn-editor-first-error" data-action="go-first-error">Ir al primer error</button>
        </div>

        <div class="editor-save-error-banner${state.saveState === 'error' ? '' : ' hidden'}" id="editor-save-error-banner" role="alert" aria-live="assertive" aria-hidden="${state.saveState === 'error' ? 'false' : 'true'}">
          <span id="editor-save-error-text">${state.saveState === 'error' ? escapeHtml(state.saveError || 'No se pudo guardar el borrador editable.') : ''}</span>
          <button type="button" class="btn-secondary btn-sm" id="btn-editor-retry-save" data-action="retry-save">Reintentar guardado</button>
        </div>

        ${isMultiItem ? navParts.compactHtml : ''}

        <div class="editor-workspace-body${isMultiItem ? ' has-sidebar' : ''} has-sources">
          ${isMultiItem ? navParts.sidebarHtml : ''}
          <div class="editor-form-card" id="editor-form-card">
            ${itemToolbarHtml}
            ${formHtml}
          </div>
          <aside class="editor-sources-sidebar" id="editor-evidence-slot" data-evidence-key="${escapeHtml(evidenceKey)}" aria-label="Fuentes y evidencia documental">
            ${evidenceHtml}
          </aside>
        </div>

        <div id="editor-progress-banner" class="generation-progress-banner${showProgress ? '' : ' hidden'}" role="status" aria-live="polite" aria-atomic="true" aria-hidden="${showProgress ? 'false' : 'true'}">
          <span class="generation-spinner" aria-hidden="true"></span>
          <span id="editor-progress-step">${escapeHtml(progressText)}</span>
          <button type="button" class="btn-secondary btn-cancel-generation${canCancelProgress ? '' : ' hidden'}" id="btn-editor-cancel-prepare" data-action="cancel-prepare" ${canCancelProgress ? '' : 'disabled'}>Cancelar</button>
        </div>

        <p
          id="editor-status-banner"
          class="editor-status-banner"
          role="${state.exportTone === 'error' ? 'alert' : 'status'}"
          aria-live="${state.exportTone === 'error' ? 'assertive' : 'polite'}"
          aria-atomic="true"
          ${showStatusMessage ? `data-state="${escapeHtml(state.exportTone)}"` : ''}
        >${showStatusMessage ? escapeHtml(state.exportMessage) : ''}</p>

        <footer class="upcoming-step-actions editor-footer-actions">
          <div class="editor-footer-left">
            <button type="button" class="btn-secondary" id="btn-editor-back-config" data-action="back" ${locked ? 'disabled' : ''}>
              ${escapeHtml(backLabel)}
            </button>
          </div>
          <div class="editor-footer-right">
            <button type="button" class="btn-secondary${showOpenMoodle ? '' : ' hidden'}" id="btn-editor-open-moodle" data-action="open-moodle-files" ${locked ? 'disabled' : ''}>
              ${escapeHtml(openMoodleLabel)}
            </button>
            <button type="button" class="btn-secondary${showReveal ? '' : ' hidden'}" id="btn-editor-reveal-file" data-action="reveal-file" ${locked ? 'disabled' : ''}>
              Ver en carpeta
            </button>
            <button type="button" class="${isExported ? 'btn-primary' : 'btn-secondary'}${showCreateAnother ? '' : ' hidden'}" id="btn-editor-create-another" data-action="create-another" ${locked ? 'disabled' : ''}>
              Crear otra actividad
            </button>
            <button type="button" class="btn-secondary${showExportMoodle ? '' : ' hidden'}" id="btn-editor-export-moodle" data-action="export-moodle" ${locked ? 'disabled' : ''}>
              Enviar a Moodle
            </button>
            <button type="button" class="btn-secondary${showSaveFile ? '' : ' hidden'}" id="btn-editor-save-file" data-action="save-file" ${locked ? 'disabled' : ''}>
              Guardar archivo H5P
            </button>
            <button type="button" class="btn-primary${isExported ? ' hidden' : ''}" id="btn-editor-confirm-prepare" data-action="confirm-prepare" ${canConfirm ? '' : 'disabled'}>
              ${escapeHtml(prepareLabel)}
            </button>
          </div>
        </footer>
      </section>
    `;
  }

  function captureFocusDescriptor(container) {
    if (!container || typeof document === 'undefined') return null;
    const active = document.activeElement;
    if (!active || !container.contains(active)) return null;
    const descriptor = {
      id: active.id || null,
      action: active.dataset?.action || null,
      itemId: active.dataset?.itemId || null,
      optionId: active.dataset?.optionId || null,
      selectionStart: null,
      selectionEnd: null
    };
    if (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA') {
      try {
        if (typeof active.selectionStart === 'number') {
          descriptor.selectionStart = active.selectionStart;
          descriptor.selectionEnd = active.selectionEnd;
        }
      } catch {
        // Inputs tipo radio/checkbox no soportan selectionStart.
      }
    }
    return descriptor;
  }

  function restoreFocusDescriptor(container, descriptor) {
    if (!container || !descriptor) return false;
    let target = null;
    if (descriptor.id) target = container.querySelector(`#${CSS.escape(descriptor.id)}`);
    if (!target && descriptor.action && descriptor.itemId) {
      target = container.querySelector(`[data-action="${CSS.escape(descriptor.action)}"][data-item-id="${CSS.escape(descriptor.itemId)}"]`);
    }
    if (!target && descriptor.action && descriptor.optionId) {
      target = container.querySelector(`[data-action="${CSS.escape(descriptor.action)}"][data-option-id="${CSS.escape(descriptor.optionId)}"]`);
    }
    if (!target || target.disabled) return false;
    target.focus();
    if (descriptor.selectionStart !== null && typeof target.setSelectionRange === 'function') {
      try {
        target.setSelectionRange(descriptor.selectionStart, descriptor.selectionEnd ?? descriptor.selectionStart);
      } catch {
        // Ignora controles sin selección de texto.
      }
    }
    return true;
  }

  function syncFieldError(container, inputId, errorId, issue) {
    const State = getStateApi();
    const input = container.querySelector(`#${inputId}`);
    const errorEl = container.querySelector(`#${errorId}`);
    const message = issue ? State.getIssueMessage(issue) : '';
    if (input) {
      input.setAttribute('aria-invalid', issue ? 'true' : 'false');
      input.closest('.editor-field-group, .editor-title-bar, .editor-option-row')?.classList.toggle('has-error', Boolean(issue));
    }
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.classList.toggle('hidden', !issue);
    }
  }

  function syncCounter(container, counterId, text, limit) {
    const el = container.querySelector(`#${counterId}`);
    if (el) el.textContent = formatCounter(text, limit);
  }

  function syncActiveItemFields(container, state, item, adapter) {
    const State = getStateApi();
    const issues = state.issues || [];
    const type = state.activity.activityType;

    switch (type) {
      case 'truefalse': {
        syncCounter(container, 'editor-statement-counter', item.statement, adapter.fieldLimits.statement);
        syncFieldError(container, 'editor-statement', 'editor-statement-error', State.getFieldIssue(issues, { itemId: item.id, field: 'statement' }));

        const tfErr = container.querySelector('#editor-tf-error');
        const ansIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'isTrue' });
        if (tfErr) {
          tfErr.textContent = ansIssue ? State.getIssueMessage(ansIssue) : '';
          tfErr.classList.toggle('hidden', !ansIssue);
          tfErr.closest('fieldset')?.classList.toggle('has-error', Boolean(ansIssue));
        }
        container.querySelector('label[for="editor-tf-true"]')?.classList.toggle('is-selected', item.isTrue === true);
        container.querySelector('label[for="editor-tf-false"]')?.classList.toggle('is-selected', item.isTrue === false);

        syncCounter(container, 'editor-feedback-correct-counter', item.feedbackOnCorrect, adapter.fieldLimits.feedbackOnCorrect);
        syncFieldError(container, 'editor-feedback-correct', 'editor-feedback-correct-error', State.getFieldIssue(issues, { itemId: item.id, field: 'feedbackOnCorrect' }));

        syncCounter(container, 'editor-feedback-incorrect-counter', item.feedbackOnIncorrect, adapter.fieldLimits.feedbackOnIncorrect);
        syncFieldError(container, 'editor-feedback-incorrect', 'editor-feedback-incorrect-error', State.getFieldIssue(issues, { itemId: item.id, field: 'feedbackOnIncorrect' }));
        break;
      }
      case 'questionset':
      case 'multichoice':
      case 'singlechoiceset': {
        syncCounter(container, 'editor-question-counter', item.question, adapter.fieldLimits.question);
        syncFieldError(container, 'editor-question', 'editor-question-error', State.getFieldIssue(issues, { itemId: item.id, field: 'question' }));

        if (type !== 'singlechoiceset') {
          syncCounter(container, 'editor-feedback-counter', item.feedback, adapter.fieldLimits.feedback);
          syncFieldError(container, 'editor-feedback', 'editor-feedback-error', State.getFieldIssue(issues, { itemId: item.id, field: 'feedback' }));
        }

        const corrIssue = State.getFieldIssue(issues, { itemId: item.id, field: 'correctOptionId' });
        const corrErr = container.querySelector('#editor-correct-error');
        if (corrErr) {
          corrErr.textContent = corrIssue ? State.getIssueMessage(corrIssue) : '';
          corrErr.classList.toggle('hidden', !corrIssue);
          corrErr.closest('fieldset')?.classList.toggle('has-error', Boolean(corrIssue));
        }

        for (const opt of (item.options || [])) {
          const optIssue = State.getFieldIssue(issues, { itemId: item.id, optionId: opt.id, field: 'text' });
          syncFieldError(container, `editor-option-${opt.id}`, `editor-option-error-${opt.id}`, optIssue);
          const row = container.querySelector(`[data-option-row="${opt.id}"]`);
          if (row) {
            const isCorrect = item.correctOptionId === opt.id;
            row.classList.toggle('is-correct', isCorrect);
            const tag = row.querySelector('.editor-option-correct-tag');
            if (tag) tag.textContent = isCorrect ? 'Correcta' : 'Elegir';
          }
        }
        break;
      }
      case 'blanks':
      case 'dragtext': {
        const targetField = type === 'blanks' ? 'answer' : 'word';
        syncCounter(container, 'editor-text-before-counter', item.textBefore, adapter.fieldLimits.textBefore);
        syncFieldError(container, 'editor-text-before', 'editor-text-before-error', State.getFieldIssue(issues, { itemId: item.id, field: 'textBefore' }));
        syncCounter(container, 'editor-cloze-target-counter', item[targetField], adapter.fieldLimits[targetField]);
        syncFieldError(container, 'editor-cloze-target', 'editor-cloze-target-error', State.getFieldIssue(issues, { itemId: item.id, field: targetField }));
        syncCounter(container, 'editor-text-after-counter', item.textAfter, adapter.fieldLimits.textAfter);
        syncFieldError(container, 'editor-text-after', 'editor-text-after-error', State.getFieldIssue(issues, { itemId: item.id, field: 'textAfter' }));
        syncCounter(container, 'editor-tip-counter', item.tip, adapter.fieldLimits.tip);
        syncFieldError(container, 'editor-tip', 'editor-tip-error', State.getFieldIssue(issues, { itemId: item.id, field: 'tip' }));
        const previewEl = container.querySelector('#editor-cloze-preview');
        if (previewEl) previewEl.innerHTML = renderClozePreviewInnerHtml(item, targetField);
        break;
      }
      case 'summary': {
        syncCounter(container, 'editor-correct-statement-counter', item.correctStatement, adapter.fieldLimits.correctStatement);
        syncFieldError(container, 'editor-correct-statement', 'editor-correct-statement-error', State.getFieldIssue(issues, { itemId: item.id, field: 'correctStatement' }));
        for (const d of (item.distractors || [])) {
          const distIssue = State.getFieldIssue(issues, { itemId: item.id, optionId: d.id, field: 'text' });
          syncFieldError(container, `editor-option-${d.id}`, `editor-option-error-${d.id}`, distIssue);
        }
        syncCounter(container, 'editor-tip-counter', item.tip, adapter.fieldLimits.tip);
        syncFieldError(container, 'editor-tip', 'editor-tip-error', State.getFieldIssue(issues, { itemId: item.id, field: 'tip' }));
        break;
      }
      case 'sortparagraphs': {
        syncCounter(container, 'editor-paragraph-counter', item.paragraph, adapter.fieldLimits.paragraph);
        syncFieldError(container, 'editor-paragraph', 'editor-paragraph-error', State.getFieldIssue(issues, { itemId: item.id, field: 'paragraph' }));
        break;
      }
      case 'crossword': {
        const connAlert = container.querySelector('#editor-crossword-connectivity-alert');
        if (connAlert) connAlert.classList.toggle('hidden', !issues.some(i => i.code === 'DISCONNECTED_WORDS'));
        syncCounter(container, 'editor-clue-counter', item.clue, adapter.fieldLimits.clue);
        syncFieldError(container, 'editor-clue', 'editor-clue-error', State.getFieldIssue(issues, { itemId: item.id, field: 'clue' }));
        syncCounter(container, 'editor-word-counter', item.word, adapter.fieldLimits.word);
        syncFieldError(container, 'editor-word', 'editor-word-error', State.getFieldIssue(issues, { itemId: item.id, field: 'word' }));
        const previewEl = container.querySelector('#editor-word-normalized-preview');
        if (previewEl) {
          const info = formatWordPreviewInfo(item.word, true);
          previewEl.textContent = info.text;
          previewEl.classList.toggle('is-invalid', !info.valid);
        }
        break;
      }
      case 'findthewords': {
        syncCounter(container, 'editor-word-counter', item.word, adapter.fieldLimits.word);
        syncFieldError(container, 'editor-word', 'editor-word-error', State.getFieldIssue(issues, { itemId: item.id, field: 'word' }));
        const previewEl = container.querySelector('#editor-word-normalized-preview');
        if (previewEl) {
          const info = formatWordPreviewInfo(item.word, false);
          previewEl.textContent = info.text;
          previewEl.classList.toggle('is-invalid', !info.valid);
        }
        break;
      }
      case 'accordion': {
        syncCounter(container, 'editor-accordion-title-counter', item.title, adapter.fieldLimits.title);
        syncFieldError(container, 'editor-accordion-title', 'editor-accordion-title-error', State.getFieldIssue(issues, { itemId: item.id, field: 'title' }));
        syncCounter(container, 'editor-explanation-counter', item.explanation, adapter.fieldLimits.explanation);
        syncFieldError(container, 'editor-explanation', 'editor-explanation-error', State.getFieldIssue(issues, { itemId: item.id, field: 'explanation' }));
        break;
      }
      case 'flashcards': {
        syncCounter(container, 'editor-flashcard-question-counter', item.question, adapter.fieldLimits.question);
        syncFieldError(container, 'editor-flashcard-question', 'editor-flashcard-question-error', State.getFieldIssue(issues, { itemId: item.id, field: 'question' }));
        syncCounter(container, 'editor-flashcard-answer-counter', item.answer, adapter.fieldLimits.answer);
        syncFieldError(container, 'editor-flashcard-answer', 'editor-flashcard-answer-error', State.getFieldIssue(issues, { itemId: item.id, field: 'answer' }));
        syncCounter(container, 'editor-tip-counter', item.tip, adapter.fieldLimits.tip);
        syncFieldError(container, 'editor-tip', 'editor-tip-error', State.getFieldIssue(issues, { itemId: item.id, field: 'tip' }));
        break;
      }
      default:
        break;
    }
  }

  /**
   * Actualiza contadores, errores, pills, botones y vista previa del índice sin destruir los inputs activos.
   */
  function syncEditorIncremental(container, state) {
    if (!container || !state?.activity) return;
    const State = getStateApi();
    const Adapters = getAdaptersApi();
    const activity = state.activity;
    const adapter = Adapters.getAdapter(activity.activityType);
    const item = State.getActiveItem(state);
    const issues = state.issues || [];
    const limits = state.limits || State.DEFAULT_LIMITS;
    const locked = state.exportState === 'preparing' || state.exportState === 'saving_file' || state.exportState === 'uploading_moodle';
    const isFem = FEMININE_UNITS.has(adapter.unitSingular);

    const card = container.querySelector('#editor-panel-card');
    if (card) card.classList.toggle('is-compact', Boolean(state.isCompact));

    // Save badge
    const savePill = container.querySelector('#editor-save-pill');
    const saveBadge = formatSaveBadge(state);
    if (savePill) {
      savePill.textContent = saveBadge.text;
      savePill.dataset.saveState = saveBadge.tone;
    }

    // Reviewed count pill
    const reviewedPill = container.querySelector('#editor-reviewed-pill');
    if (reviewedPill) {
      reviewedPill.textContent = `${State.getReviewedCount(activity)} de ${activity.items.length} ${isFem ? 'marcadas' : 'marcados'}`;
    }

    // Evidence summary pill & active item evidence section
    const isExportedEarly = state.exportState === 'exported' && !state.sessionId;
    const fieldsLockedEarly = locked || isExportedEarly;
    const evidencePill = container.querySelector('#editor-evidence-pill');
    if (evidencePill) {
      const actionableEv = State.getActionableEvidenceWarnings ? State.getActionableEvidenceWarnings(state.evidenceWarnings) : [];
      evidencePill.dataset.evidenceWarn = actionableEv.length > 0 ? 'true' : 'false';
      evidencePill.textContent = actionableEv.length === 0
        ? 'Evidencia vinculada'
        : (actionableEv.length === 1 ? '1 evidencia pendiente' : `${actionableEv.length} evidencias pendientes`);
    }
    const evidenceSlot = container.querySelector('#editor-evidence-slot');
    const Evidence = getEvidenceApi();
    if (evidenceSlot && Evidence && item) {
      const nextEvKey = computeEvidenceSlotKey(state, item, fieldsLockedEarly);
      if (evidenceSlot.dataset.evidenceKey !== nextEvKey) {
        evidenceSlot.dataset.evidenceKey = nextEvKey;
        evidenceSlot.innerHTML = Evidence.renderEvidenceSectionHtml(state, item, fieldsLockedEarly);
      }
    }

    // Title counter & error
    syncCounter(container, 'editor-title-counter', activity.title, limits.title);
    syncFieldError(container, 'editor-title-input', 'editor-title-error', State.getFieldIssue(issues, { field: 'title' }));

    // Issues banner
    const issuesBanner = container.querySelector('#editor-issues-banner');
    const issuesSummary = container.querySelector('#editor-issues-summary');
    if (issuesBanner && issuesSummary) {
      const hasIssues = issues.length > 0;
      issuesBanner.classList.toggle('hidden', !hasIssues);
      issuesBanner.setAttribute('aria-hidden', String(!hasIssues));
      issuesSummary.textContent = !hasIssues
        ? ''
        : (issues.length === 1
          ? 'Hay 1 campo por corregir antes de confirmar y exportar.'
          : `Hay ${issues.length} campos por corregir antes de confirmar y exportar.`);
    }

    // Save error banner
    const saveErrBanner = container.querySelector('#editor-save-error-banner');
    const saveErrText = container.querySelector('#editor-save-error-text');
    if (saveErrBanner && saveErrText) {
      const hasSaveErr = state.saveState === 'error';
      saveErrBanner.classList.toggle('hidden', !hasSaveErr);
      saveErrBanner.setAttribute('aria-hidden', String(!hasSaveErr));
      saveErrText.textContent = hasSaveErr ? (state.saveError || 'No se pudo guardar el borrador editable.') : '';
    }

    // Active item fields
    if (item) {
      syncActiveItemFields(container, state, item, adapter);
      const reviewedCheckbox = container.querySelector('#editor-item-reviewed');
      if (reviewedCheckbox && reviewedCheckbox.checked !== Boolean(item.reviewed)) {
        reviewedCheckbox.checked = Boolean(item.reviewed);
      }
    }

    // Sidebar / dropdown preview updates for all multi-item formats
    if (adapter.isMultiItem) {
      const selectEl = container.querySelector('#editor-question-select');
      const reviewedWord = isFem ? 'Revisada' : 'Revisado';
      activity.items.forEach((entry, idx) => {
        const itemIssues = State.getItemIssues(issues, entry.id);
        const itemEvWarns = State.getItemEvidenceWarnings ? State.getItemEvidenceWarnings(state.evidenceWarnings, entry.id) : [];
        const previewText = Adapters.getItemPreviewText(activity.activityType, entry);
        const btn = container.querySelector(`.editor-question-nav-btn[data-item-id="${entry.id}"]`);
        if (btn) {
          btn.classList.toggle('has-error', itemIssues.length > 0);
          const preview = btn.querySelector('.editor-nav-preview');
          if (preview) preview.textContent = truncateLabel(previewText, 46);
          const existingBadge = btn.querySelector('.editor-nav-badge');
          if (existingBadge) existingBadge.remove();
          if (itemIssues.length > 0) {
            const b = document.createElement('span');
            b.className = 'editor-nav-badge is-error';
            b.setAttribute('aria-label', `${itemIssues.length} ${itemIssues.length === 1 ? 'error' : 'errores'}`);
            b.textContent = '!';
            btn.appendChild(b);
          } else if (itemEvWarns.length > 0) {
            const b = document.createElement('span');
            b.className = 'editor-nav-badge is-evidence-warn';
            b.setAttribute('aria-label', 'Evidencia pendiente de revisión');
            b.textContent = '?';
            btn.appendChild(b);
          } else if (entry.reviewed) {
            const b = document.createElement('span');
            b.className = 'editor-nav-badge is-reviewed';
            b.setAttribute('aria-label', reviewedWord);
            b.textContent = '✓';
            btn.appendChild(b);
          }
        }
        const pill = container.querySelector(`.editor-compact-pill[data-item-id="${entry.id}"]`);
        if (pill) {
          pill.classList.toggle('has-error', itemIssues.length > 0);
          const pillLabel = pill.querySelector('.editor-compact-pill-label');
          if (pillLabel) pillLabel.textContent = truncateLabel(previewText, 24);
          const existingPillBadge = pill.querySelector('.editor-nav-badge');
          if (existingPillBadge) existingPillBadge.remove();
          if (itemIssues.length > 0) {
            const b = document.createElement('span');
            b.className = 'editor-nav-badge is-error';
            b.setAttribute('aria-label', `${itemIssues.length} ${itemIssues.length === 1 ? 'error' : 'errores'}`);
            b.textContent = '!';
            pill.appendChild(b);
          } else if (itemEvWarns.length > 0) {
            const b = document.createElement('span');
            b.className = 'editor-nav-badge is-evidence-warn';
            b.setAttribute('aria-label', 'Evidencia pendiente de revisión');
            b.textContent = '?';
            pill.appendChild(b);
          } else if (entry.reviewed) {
            const b = document.createElement('span');
            b.className = 'editor-nav-badge is-reviewed';
            b.setAttribute('aria-label', reviewedWord);
            b.textContent = '✓';
            pill.appendChild(b);
          }
        }
        if (selectEl && selectEl.options[idx]) {
          const suffix = itemIssues.length > 0
            ? ' · Pendiente'
            : (itemEvWarns.length > 0 ? ' · Evidencia pendiente' : (entry.reviewed ? ` · ${reviewedWord}` : ''));
          selectEl.options[idx].textContent = `${idx + 1}. ${truncateLabel(previewText, 42)}${suffix}`;
        }
      });
    }

    const panelCard = container.querySelector('#editor-panel-card');
    if (panelCard) panelCard.setAttribute('aria-busy', String(locked));

    // Progress banner
    const progressBanner = container.querySelector('#editor-progress-banner');
    const progressStep = container.querySelector('#editor-progress-step');
    const cancelBtn = container.querySelector('#btn-editor-cancel-prepare');
    const isPreparing = state.exportState === 'preparing';
    const isSavingFile = state.exportState === 'saving_file';
    const isUploadingMoodle = state.exportState === 'uploading_moodle';
    const canCancelProgress = isPreparing || isUploadingMoodle;
    const showProgress = isPreparing || isSavingFile || isUploadingMoodle;
    if (progressBanner && progressStep) {
      progressBanner.classList.toggle('hidden', !showProgress);
      progressBanner.setAttribute('aria-hidden', String(!showProgress));
      progressStep.textContent = isPreparing
        ? (state.exportMessage || 'Revisión confirmada. Empaquetando actividad H5P…')
        : isUploadingMoodle
          ? (state.exportMessage || 'Enviando archivo H5P a tus Archivos privados de Moodle…')
          : isSavingFile
            ? (state.exportMessage || 'Elige dónde guardar el archivo H5P…')
            : '';
      if (cancelBtn) {
        cancelBtn.classList.toggle('hidden', !canCancelProgress);
        cancelBtn.disabled = !canCancelProgress;
      }
    }

    // Status banner
    const statusBanner = container.querySelector('#editor-status-banner');
    if (statusBanner) {
      const showBanner = !showProgress && Boolean(state.exportMessage);
      const isError = state.exportTone === 'error';
      statusBanner.setAttribute('role', isError ? 'alert' : 'status');
      statusBanner.setAttribute('aria-live', isError ? 'assertive' : 'polite');
      if (showBanner) {
        statusBanner.dataset.state = state.exportTone || 'info';
        statusBanner.textContent = state.exportMessage;
      } else {
        delete statusBanner.dataset.state;
        statusBanner.textContent = '';
      }
    }

    // Footer action buttons & control locking
    const isExported = state.exportState === 'exported' && !state.sessionId;
    const fieldsLocked = locked || isExported;
    const approved = State.isReviewApproved(state);
    const canConfirm = !fieldsLocked && issues.length === 0 && state.saveState !== 'error';
    const showCreateAnother = isExported || state.exportState === 'exported_warning';
    const confirmBtn = container.querySelector('#btn-editor-confirm-prepare');
    const saveFileBtn = container.querySelector('#btn-editor-save-file');
    const exportMoodleBtn = container.querySelector('#btn-editor-export-moodle');
    const openMoodleBtn = container.querySelector('#btn-editor-open-moodle');
    const revealBtn = container.querySelector('#btn-editor-reveal-file');
    const createAnotherBtn = container.querySelector('#btn-editor-create-another');
    const backBtn = container.querySelector('#btn-editor-back-config');

    if (confirmBtn) {
      confirmBtn.classList.toggle('hidden', isExported);
      confirmBtn.disabled = !canConfirm;
      confirmBtn.textContent = state.exportState === 'error'
        ? 'Reintentar empaquetado'
        : approved
          ? 'Volver a preparar H5P'
          : 'Confirmar revisión y preparar H5P';
    }
    const showSave = approved && !isExported && state.exportState !== 'preparing';
    if (exportMoodleBtn) {
      exportMoodleBtn.classList.toggle('hidden', !showSave);
      exportMoodleBtn.disabled = locked;
      exportMoodleBtn.textContent = isUploadingMoodle ? 'Enviando a Moodle…' : 'Enviar a Moodle';
    }
    if (openMoodleBtn) {
      const targetMoodleUrl = state.lastMoodleExport?.activityUrl || state.lastMoodleExport?.privateFilesUrl || '';
      openMoodleBtn.classList.toggle('hidden', !targetMoodleUrl);
      openMoodleBtn.textContent = state.lastMoodleExport?.mode === 'course_section'
        ? 'Abrir actividad en Moodle ↗'
        : 'Abrir Archivos privados ↗';
      openMoodleBtn.disabled = locked;
    }
    if (saveFileBtn) {
      saveFileBtn.classList.toggle('hidden', !showSave);
      saveFileBtn.disabled = locked;
      saveFileBtn.textContent = state.exportState === 'saving_file' ? 'Guardando…' : 'Guardar archivo H5P';
    }
    if (revealBtn) {
      revealBtn.classList.toggle('hidden', !state.lastExportedProject?.projectId);
      revealBtn.disabled = locked;
    }
    if (createAnotherBtn) {
      createAnotherBtn.classList.toggle('hidden', !showCreateAnother);
      createAnotherBtn.classList.toggle('btn-primary', isExported);
      createAnotherBtn.classList.toggle('btn-secondary', !isExported);
      createAnotherBtn.disabled = locked;
    }
    if (backBtn) {
      backBtn.disabled = locked;
      if (isExported) {
        backBtn.textContent = state.courseId && state.courseId !== 'unassigned' ? 'Volver al ramo' : 'Volver a la biblioteca';
      }
    }

    // Lock/unlock inputs while preparing, saving file, or after confirmed export
    container.querySelectorAll('input, textarea, select').forEach(el => {
      if (el.id === 'btn-editor-cancel-prepare') return;
      el.disabled = fieldsLocked;
    });
    const regenBtn = container.querySelector('#btn-editor-regenerate-item');
    if (regenBtn) regenBtn.disabled = fieldsLocked;
    const addBtn = container.querySelector('#btn-editor-add-item');
    const addBtnCompact = container.querySelector('#btn-editor-add-item-compact');
    const activeIndex = State.getActiveItemIndex(state);
    if (addBtn) addBtn.disabled = fieldsLocked || activity.items.length >= adapter.maxCount;
    if (addBtnCompact) addBtnCompact.disabled = fieldsLocked || activity.items.length >= adapter.maxCount;
    const moveUp = container.querySelector('#btn-editor-move-up');
    const moveDown = container.querySelector('#btn-editor-move-down');
    const removeBtn = container.querySelector('#btn-editor-remove-item');
    if (moveUp) moveUp.disabled = fieldsLocked || activeIndex <= 0;
    if (moveDown) moveDown.disabled = fieldsLocked || activeIndex >= activity.items.length - 1;
    if (removeBtn) removeBtn.disabled = fieldsLocked || activity.items.length <= adapter.minCount;
    const prevBtn = container.querySelector('#btn-editor-prev-item');
    const nextBtn = container.querySelector('#btn-editor-next-item');
    if (prevBtn) prevBtn.disabled = fieldsLocked || activeIndex <= 0;
    if (nextBtn) nextBtn.disabled = fieldsLocked || activeIndex >= activity.items.length - 1;
    container.querySelectorAll('.editor-question-nav-btn, .editor-compact-pill').forEach(btn => {
      btn.disabled = fieldsLocked;
    });
    container.querySelectorAll('[data-action="add-distractor"], [data-action="remove-distractor"]').forEach(btn => {
      btn.disabled = fieldsLocked;
    });
  }

  function focusSelector(container, selector) {
    if (!container || !selector) return false;
    const target = container.querySelector(selector);
    if (!target || target.disabled) return false;
    target.focus();
    if (typeof target.scrollIntoView === 'function') {
      try { target.scrollIntoView({ block: 'nearest' }); } catch {}
    }
    return true;
  }

  const api = {
    COMPACT_BREAKPOINT_PX,
    renderEditorTemplate,
    renderChoiceFormHtml,
    renderTrueFalseFormHtml,
    renderClozeFormHtml,
    renderSummaryFormHtml,
    renderSortParagraphsFormHtml,
    renderCrosswordFormHtml,
    renderFindTheWordsFormHtml,
    renderAccordionFormHtml,
    renderFlashcardsFormHtml,
    captureFocusDescriptor,
    restoreFocusDescriptor,
    syncEditorIncremental,
    focusSelector
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.H5PEditorForms = api;
  }
})(typeof window !== 'undefined' ? window : null);
