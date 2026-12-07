/**
 * frontend/js/editor/editorState.js
 * Estado puro del editor en el renderer y utilidades de validación/navegación local para los 12 formatos (H5P-30 + H5P-37 + H5P-46).
 */
(function (root) {
  'use strict';

  function getAdaptersApi() {
    if (root && root.H5PEditorAdapters) return root.H5PEditorAdapters;
    if (typeof require === 'function') return require('./editorAdapters');
    throw new Error('H5PEditorAdapters no está cargado.');
  }

  const DEFAULT_LIMITS = Object.freeze({
    title: 180,
    question: 2000,
    option: 1000,
    feedback: 2000
  });

  const ACTIVITY_TYPE_LABELS = Object.freeze({
    questionset: 'Cuestionario (H5P.QuestionSet)',
    multichoice: 'Opción Múltiple (H5P.MultiChoice)',
    truefalse: 'Verdadero o Falso (H5P.TrueFalse)',
    singlechoiceset: 'Selección única rápida (H5P.SingleChoiceSet)',
    blanks: 'Rellenar los espacios (H5P.Blanks)',
    dragtext: 'Arrastrar las palabras (H5P.DragText)',
    summary: 'Resumen interactivo (H5P.Summary)',
    sortparagraphs: 'Ordenar los párrafos (H5P.SortParagraphs)',
    crossword: 'Crucigrama (H5P.Crossword)',
    findthewords: 'Sopa de letras (H5P.FindTheWords)',
    accordion: 'Acordeón de conceptos (H5P.Accordion)',
    flashcards: 'Tarjetas didácticas (H5P.Flashcards)'
  });

  const ISSUE_MESSAGES = Object.freeze({
    title: {
      REQUIRED: 'Escribe un título para la actividad.',
      DUPLICATE_ITEM: 'Este título de panel está repetido. Usa un título distinto.'
    },
    question: {
      REQUIRED: 'Escribe el enunciado de la pregunta.',
      DUPLICATE_ITEM: 'Esta pregunta está repetida en otro elemento. Redacta una distinta.'
    },
    statement: {
      REQUIRED: 'Escribe la afirmación a evaluar.'
    },
    text: {
      REQUIRED: 'Completa el texto de esta alternativa.',
      DUPLICATE_OPTION: 'Esta alternativa está repetida. Escribe una opción distinta.'
    },
    correctOptionId: {
      REQUIRED: 'Selecciona cuál de las cuatro alternativas es la correcta.'
    },
    isTrue: {
      REQUIRED: 'Indica si la afirmación es verdadera o falsa.'
    },
    feedback: {
      REQUIRED: 'Escribe la retroalimentación para esta pregunta.'
    },
    feedbackOnCorrect: {
      REQUIRED: 'Escribe la retroalimentación cuando el estudiante acierta.'
    },
    feedbackOnIncorrect: {
      REQUIRED: 'Escribe la retroalimentación cuando el estudiante se equivoca.'
    },
    textBefore: {
      BLANK_CONTEXT_REQUIRED: 'Escribe texto antes o después del espacio para dar contexto al enunciado.',
      FORBIDDEN_CHAR: 'Evita usar asteriscos (*) o saltos de línea en el texto del enunciado.'
    },
    textAfter: {
      FORBIDDEN_CHAR: 'Evita usar asteriscos (*) o saltos de línea en el texto del enunciado.'
    },
    answer: {
      REQUIRED: 'Escribe la respuesta esperada.',
      FORBIDDEN_CHAR: 'Evita usar asteriscos (*), dos puntos (:), barras (/) o saltos de línea en la respuesta.'
    },
    word: {
      REQUIRED: 'Escribe la palabra objetivo.',
      FORBIDDEN_CHAR: 'Evita usar asteriscos (*), dos puntos (:), barras invertidas (\\) o saltos de línea.',
      WORD_FORMAT: 'Usa una sola palabra de 3 a 18 letras españolas (A–Z y Ñ), sin espacios, números ni signos.',
      DUPLICATE_ITEM: 'Esta palabra ya existe en otro elemento. Escribe una palabra distinta.',
      DISCONNECTED_WORDS: 'Esta palabra no comparte letras suficientes para cruzarse en el crucigrama con las demás.'
    },
    tip: {
      FORBIDDEN_CHAR: 'La pista contiene caracteres reservados (*, :, \\ o saltos de línea).'
    },
    correctStatement: {
      REQUIRED: 'Escribe la afirmación correcta del bloque de resumen.',
      DUPLICATE_OPTION: 'La afirmación correcta coincide con uno de los distractores.'
    },
    paragraph: {
      REQUIRED: 'Escribe el texto de este párrafo.',
      DUPLICATE_ITEM: 'Este párrafo está repetido en otra posición de la secuencia.'
    },
    clue: {
      REQUIRED: 'Escribe una pista clara para esta palabra.'
    },
    explanation: {
      REQUIRED: 'Escribe la explicación del panel.'
    }
  });

  function cloneValue(value) {
    if (typeof structuredClone === 'function') return structuredClone(value);
    return JSON.parse(JSON.stringify(value));
  }

  function normalizeEditableTitle(title) {
    if (typeof title !== 'string') return '';
    return title.trim().replace(/(?:\s*\.h5p)+$/i, '').replace(/\s+/g, ' ').trim();
  }

  function optionTextKey(value) {
    return typeof value === 'string' ? value.trim().toLocaleLowerCase('es') : '';
  }

  function normalizeUniqueKey(raw, mode, Adapters) {
    if (typeof raw !== 'string') return '';
    if (mode === 'wordUpper') return Adapters.normalizeSpanishWord(raw, { uppercase: true }) || '';
    if (mode === 'wordLower') return Adapters.normalizeSpanishWord(raw, { uppercase: false }) || '';
    return raw.trim().toLocaleLowerCase('es');
  }

  function computeLocalIssues(activity) {
    if (!activity || !Array.isArray(activity.items)) return [];
    const Adapters = getAdaptersApi();
    const adapter = Adapters.getAdapter(activity.activityType);
    const issues = [];
    if (!normalizeEditableTitle(activity.title || '')) {
      issues.push({ field: 'title', code: 'REQUIRED' });
    }

    for (const item of activity.items) {
      const itemId = item.id;
      for (const field of adapter.requiredFields) {
        if (!String(item[field] || '').trim()) {
          issues.push({ itemId, field, code: 'REQUIRED' });
        }
      }
      for (const [field, pattern] of Object.entries(adapter.forbiddenPatterns || {})) {
        const val = String(item[field] || '');
        if (val && pattern.test(val)) {
          issues.push({ itemId, field, code: 'FORBIDDEN_CHAR' });
        }
      }
      if (adapter.booleanField && (item[adapter.booleanField] === null || typeof item[adapter.booleanField] !== 'boolean')) {
        issues.push({ itemId, field: adapter.booleanField, code: 'REQUIRED' });
      }
      if (activity.activityType === 'blanks' || activity.activityType === 'dragtext') {
        if (!String(item.textBefore || '').trim() && !String(item.textAfter || '').trim()) {
          issues.push({ itemId, field: 'textBefore', code: 'BLANK_CONTEXT_REQUIRED' });
        }
      }
      if (adapter.optionListProp === 'options' && adapter.hasCorrectOption) {
        if (!item.correctOptionId) issues.push({ itemId, field: 'correctOptionId', code: 'REQUIRED' });
        const options = Array.isArray(item.options) ? item.options : [];
        const keys = options.map(opt => optionTextKey(opt.text));
        options.forEach((opt, index) => {
          const key = keys[index];
          if (!key || keys.indexOf(key) !== keys.lastIndexOf(key)) {
            issues.push({ itemId, optionId: opt.id, field: 'text', code: key ? 'DUPLICATE_OPTION' : 'REQUIRED' });
          }
        });
      } else if (activity.activityType === 'summary') {
        const distractors = Array.isArray(item.distractors) ? item.distractors : [];
        const correctKey = optionTextKey(item.correctStatement);
        const distKeys = distractors.map(d => optionTextKey(d.text));
        const allKeys = [correctKey, ...distKeys];
        if (correctKey && distKeys.includes(correctKey)) {
          issues.push({ itemId, field: 'correctStatement', code: 'DUPLICATE_OPTION' });
        }
        distractors.forEach((d, idx) => {
          const key = distKeys[idx];
          if (!key) {
            issues.push({ itemId, optionId: d.id, field: 'text', code: 'REQUIRED' });
          } else if (allKeys.indexOf(key) !== allKeys.lastIndexOf(key)) {
            issues.push({ itemId, optionId: d.id, field: 'text', code: 'DUPLICATE_OPTION' });
          }
        });
      }
      if (activity.activityType === 'crossword' && String(item.word || '').trim()) {
        if (!Adapters.normalizeSpanishWord(item.word, { uppercase: true })) {
          issues.push({ itemId, field: 'word', code: 'WORD_FORMAT' });
        }
      }
      if (activity.activityType === 'findthewords' && String(item.word || '').trim()) {
        if (!Adapters.normalizeSpanishWord(item.word, { uppercase: false })) {
          issues.push({ itemId, field: 'word', code: 'WORD_FORMAT' });
        }
      }
    }

    if (adapter.uniqueField) {
      const { field, normalize } = adapter.uniqueField;
      const keys = activity.items.map(item => normalizeUniqueKey(item[field], normalize, Adapters));
      activity.items.forEach((item, index) => {
        const key = keys[index];
        if (key && keys.indexOf(key) !== keys.lastIndexOf(key)) {
          issues.push({ itemId: item.id, field, code: 'DUPLICATE_ITEM' });
        }
      });
    }

    if (activity.activityType === 'crossword' && activity.items.length >= 2) {
      const words = activity.items.map(item => Adapters.normalizeSpanishWord(item.word, { uppercase: true }));
      if (words.every(Boolean) && new Set(words).size === words.length && !Adapters.areWordsConnectedGraph(words)) {
        const disconnected = Adapters.findDisconnectedWordIndices(words);
        for (const idx of disconnected) {
          issues.push({ itemId: activity.items[idx].id, field: 'word', code: 'DISCONNECTED_WORDS' });
        }
      }
    }

    return issues;
  }

  function getIssueMessage(issue) {
    if (!issue) return '';
    return ISSUE_MESSAGES[issue.field]?.[issue.code] || 'Revisa este campo antes de exportar.';
  }

  function computeLocalEvidenceWarnings(activity) {
    if (!activity || !Array.isArray(activity.items)) return [];
    const evidence = activity.evidence;
    if (!evidence || !Array.isArray(evidence.fragments) || evidence.fragments.length === 0) {
      return [{ code: 'NO_EVIDENCE_CATALOG' }];
    }
    const known = new Set(evidence.fragments.map(frag => frag.id));
    const warnings = [];
    for (const item of activity.items) {
      const ids = Array.isArray(item.evidenceIds) ? item.evidenceIds : [];
      const validIds = ids.filter(id => known.has(id));
      const invalidIds = ids.filter(id => !known.has(id));
      if (invalidIds.length > 0) {
        warnings.push({ itemId: item.id, code: 'INVALID_REFERENCE', invalidIds });
      }
      if (validIds.length === 0) {
        warnings.push({ itemId: item.id, code: 'INSUFFICIENT_EVIDENCE' });
      } else if (item.evidenceStatus === 'needs_review') {
        warnings.push({ itemId: item.id, code: 'NEEDS_REVIEW' });
      }
    }
    return warnings;
  }

  function getActionableEvidenceWarnings(warnings) {
    if (!Array.isArray(warnings)) return [];
    return warnings.filter(w => w && w.code !== 'NO_EVIDENCE_CATALOG');
  }

  function getItemEvidenceWarnings(warnings, itemId) {
    if (!Array.isArray(warnings) || !itemId) return [];
    return warnings.filter(w => w && w.itemId === itemId);
  }

  function markItemEvidenceEdited(item, hasCatalog) {
    if (!item) return;
    if (Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0) {
      item.evidenceStatus = 'needs_review';
    } else if (hasCatalog) {
      item.evidenceStatus = 'insufficient';
    }
  }

  function applyOptimisticOperation(activity, operation) {
    if (!activity || !operation) return { activity, changed: false };
    const Adapters = getAdaptersApi();
    const adapter = Adapters.getAdapter(activity.activityType);
    const next = cloneValue(activity);
    let changed = false;
    const hasCatalog = Boolean(next.evidence && Array.isArray(next.evidence.fragments));

    if (operation.type === 'setTitle') {
      if (next.title !== operation.title) {
        next.title = operation.title;
        changed = true;
      }
    } else {
      const idx = next.items.findIndex(item => item.id === operation.itemId);
      if (idx < 0) return { activity: next, changed: false };
      const item = next.items[idx];

      switch (operation.type) {
        case 'setItemText':
          if (item[operation.field] !== operation.text) {
            item[operation.field] = operation.text;
            delete item.reviewed;
            markItemEvidenceEdited(item, hasCatalog);
            changed = true;
          }
          break;
        case 'setOptionText': {
          const list = adapter.optionListProp ? item[adapter.optionListProp] : null;
          const opt = list?.find(entry => entry.id === operation.optionId);
          if (opt && opt.text !== operation.text) {
            opt.text = operation.text;
            delete item.reviewed;
            markItemEvidenceEdited(item, hasCatalog);
            changed = true;
          }
          break;
        }
        case 'setCorrectOption':
          if (item.correctOptionId !== operation.optionId) {
            item.correctOptionId = operation.optionId;
            delete item.reviewed;
            markItemEvidenceEdited(item, hasCatalog);
            changed = true;
          }
          break;
        case 'setTrueFalseAnswer':
          if (item.isTrue !== operation.value) {
            item.isTrue = operation.value;
            delete item.reviewed;
            markItemEvidenceEdited(item, hasCatalog);
            changed = true;
          }
          break;
        case 'markItemReviewed':
          item.reviewed = Boolean(operation.reviewed);
          break;
        case 'setItemEvidence': {
          const nextIds = Array.isArray(operation.evidenceIds) ? [...operation.evidenceIds] : [];
          const nextStatus = nextIds.length > 0 ? 'linked' : 'insufficient';
          const prevIds = Array.isArray(item.evidenceIds) ? item.evidenceIds : [];
          const idsChanged = prevIds.length !== nextIds.length || prevIds.some((id, i) => id !== nextIds[i]);
          if (idsChanged || item.evidenceStatus !== nextStatus) {
            item.evidenceIds = nextIds;
            item.evidenceStatus = nextStatus;
            changed = true;
          }
          break;
        }
        case 'confirmItemEvidence':
          if (Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0 && item.evidenceStatus !== 'linked') {
            item.evidenceStatus = 'linked';
            changed = true;
          }
          break;
        case 'moveItem': {
          const targetIndex = operation.index;
          if (Number.isInteger(targetIndex) && targetIndex >= 0 && targetIndex < next.items.length && targetIndex !== idx) {
            const [moved] = next.items.splice(idx, 1);
            next.items.splice(targetIndex, 0, moved);
            changed = true;
          }
          break;
        }
        default:
          break;
      }
    }

    if (changed) {
      next.reviewedRevision = null;
    }
    return { activity: next, changed };
  }

  function createEditorState(sessionDto = null) {
    const activity = sessionDto?.activity ? cloneValue(sessionDto.activity) : null;
    const issues = Array.isArray(sessionDto?.issues)
      ? cloneValue(sessionDto.issues)
      : computeLocalIssues(activity);
    const evidenceWarnings = Array.isArray(sessionDto?.evidenceWarnings)
      ? cloneValue(sessionDto.evidenceWarnings)
      : computeLocalEvidenceWarnings(activity);
    const liveSourceNames = sessionDto?.liveSourceNames instanceof Set
      ? new Set(sessionDto.liveSourceNames)
      : new Set(Array.isArray(sessionDto?.liveSourceNames) ? sessionDto.liveSourceNames : []);
    const firstItemId = activity?.items?.[0]?.id || null;
    return {
      sessionId: sessionDto?.sessionId || null,
      draftId: sessionDto?.draftId || null,
      courseId: sessionDto?.courseId || 'unassigned',
      projectId: sessionDto?.projectId || null,
      origin: sessionDto?.origin || 'wizard',
      limits: { ...DEFAULT_LIMITS, ...(sessionDto?.limits || {}) },
      formatLimits: sessionDto?.formatLimits ? { ...sessionDto.formatLimits } : null,
      source: sessionDto?.source ? cloneValue(sessionDto.source) : null,
      sourceFiles: Array.isArray(sessionDto?.sourceFiles) ? cloneValue(sessionDto.sourceFiles) : [],
      ephemeralDocs: [],
      activity,
      serverRevision: activity?.revision || 0,
      issues,
      evidenceWarnings,
      liveSourceNames,
      activeItemId: firstItemId,
      isCompact: false,
      saveState: 'saved',
      saveError: '',
      lastSavedAt: null,
      exportState: 'idle',
      exportMessage: '',
      exportTone: 'info',
      preparedPackage: null,
      lastExportedProject: null,
      lastMoodleExport: null,
      regenState: 'idle',
      regenError: '',
      pendingProposal: null
    };
  }

  function getActiveItem(state) {
    const items = state?.activity?.items;
    if (!Array.isArray(items) || items.length === 0) return null;
    return items.find(item => item.id === state.activeItemId) || items[0];
  }

  function getActiveItemIndex(state) {
    const items = state?.activity?.items;
    if (!Array.isArray(items) || items.length === 0) return -1;
    const idx = items.findIndex(item => item.id === state.activeItemId);
    return idx >= 0 ? idx : 0;
  }

  function getItemIssues(issues, itemId) {
    if (!Array.isArray(issues)) return [];
    return issues.filter(issue => issue.itemId === itemId);
  }

  function getFieldIssue(issues, { itemId = null, optionId = null, field }) {
    if (!Array.isArray(issues)) return null;
    return issues.find(issue =>
      issue.field === field &&
      (itemId === null ? !issue.itemId : issue.itemId === itemId) &&
      (optionId === null ? !issue.optionId : issue.optionId === optionId)
    ) || null;
  }

  function getFirstIssueTarget(state) {
    const issues = state?.issues;
    if (!Array.isArray(issues) || issues.length === 0) return null;
    const first = issues[0];
    if (first.field === 'title' && !first.itemId) {
      return { issue: first, itemId: null, selector: '#editor-title-input' };
    }
    const item = state.activity?.items?.find(entry => entry.id === first.itemId) || null;
    if (!item) return { issue: first, itemId: null, selector: '#editor-title-input' };

    const adapter = getAdaptersApi().getAdapter(state.activity?.activityType);
    if (first.field === 'text' && first.optionId) {
      return { issue: first, itemId: item.id, selector: `#editor-option-${first.optionId}` };
    }
    if (first.field === 'correctOptionId') {
      const firstOptId = item.options?.[0]?.id;
      return { issue: first, itemId: item.id, selector: firstOptId ? `#editor-correct-${firstOptId}` : adapter.primaryFieldSelector };
    }
    return {
      issue: first,
      itemId: item.id,
      selector: adapter.fieldSelectors[first.field] || adapter.primaryFieldSelector || '#editor-title-input'
    };
  }

  function formatActivityTypeLabel(activityType) {
    return ACTIVITY_TYPE_LABELS[activityType] || 'Actividad H5P';
  }

  function getReviewedCount(activity) {
    if (!activity || !Array.isArray(activity.items)) return 0;
    return activity.items.filter(item => item.reviewed === true).length;
  }

  function isReviewApproved(state) {
    const activity = state?.activity;
    return Boolean(
      activity &&
      activity.reviewedRevision !== null &&
      activity.reviewedRevision === activity.revision &&
      state.preparedPackage &&
      state.preparedPackage.revision === activity.revision
    );
  }

  const api = {
    DEFAULT_LIMITS,
    ACTIVITY_TYPE_LABELS,
    ISSUE_MESSAGES,
    cloneValue,
    normalizeEditableTitle,
    optionTextKey,
    computeLocalIssues,
    computeLocalEvidenceWarnings,
    getActionableEvidenceWarnings,
    getItemEvidenceWarnings,
    getIssueMessage,
    applyOptimisticOperation,
    createEditorState,
    getActiveItem,
    getActiveItemIndex,
    getItemIssues,
    getFieldIssue,
    getFirstIssueTarget,
    formatActivityTypeLabel,
    getReviewedCount,
    isReviewApproved
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.H5PEditorState = api;
  }
})(typeof window !== 'undefined' ? window : null);
