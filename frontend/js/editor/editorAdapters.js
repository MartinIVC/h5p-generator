/**
 * frontend/js/editor/editorAdapters.js
 * Metadatos y utilidades puras compartidas para editar, validar y comparar los 12 formatos H5P (H5P-46).
 */
(function (root) {
  'use strict';

  const SPANISH_VOWEL_ACCENTS = Object.freeze({
    á: 'a', à: 'a', ä: 'a', â: 'a',
    é: 'e', è: 'e', ë: 'e', ê: 'e',
    í: 'i', ì: 'i', ï: 'i', î: 'i',
    ó: 'o', ò: 'o', ö: 'o', ô: 'o',
    ú: 'u', ù: 'u', ü: 'u', û: 'u',
    Á: 'A', À: 'A', Ä: 'A', Â: 'A',
    É: 'E', È: 'E', Ë: 'E', Ê: 'E',
    Í: 'I', Ì: 'I', Ï: 'I', Î: 'I',
    Ó: 'O', Ò: 'O', Ö: 'O', Ô: 'O',
    Ú: 'U', Ù: 'U', Ü: 'U', Û: 'U'
  });

  function normalizeSpanishWord(raw, { uppercase = false } = {}) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const stripped = trimmed.replace(/[áàäâéèëêíìïîóòöôúùüûÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛ]/g, ch => SPANISH_VOWEL_ACCENTS[ch] || ch);
    const cased = uppercase ? stripped.toUpperCase() : stripped.toLowerCase();
    const re = uppercase ? /^[A-ZÑ]{3,18}$/ : /^[a-zñ]{3,18}$/;
    return re.test(cased) ? cased : null;
  }

  function findDisconnectedWordIndices(words) {
    if (!Array.isArray(words) || words.length < 2) return [];
    const charSets = words.map(word => new Set(typeof word === 'string' ? word : ''));
    const components = [];
    const visited = new Set();
    for (let start = 0; start < words.length; start++) {
      if (visited.has(start)) continue;
      const comp = [start];
      visited.add(start);
      const queue = [start];
      while (queue.length > 0) {
        const cur = queue.shift();
        for (let next = 0; next < words.length; next++) {
          if (visited.has(next)) continue;
          for (const ch of charSets[cur]) {
            if (charSets[next].has(ch)) {
              visited.add(next);
              comp.push(next);
              queue.push(next);
              break;
            }
          }
        }
      }
      components.push(comp);
    }
    if (components.length === 1) return [];
    components.sort((a, b) => b.length - a.length || a[0] - b[0]);
    const mainSet = new Set(components[0]);
    const out = [];
    for (let i = 0; i < words.length; i++) {
      if (!mainSet.has(i)) out.push(i);
    }
    return out;
  }

  function areWordsConnectedGraph(words) {
    if (!Array.isArray(words) || words.length < 2) return false;
    return findDisconnectedWordIndices(words).length === 0;
  }

  const ADAPTERS = Object.freeze({
    questionset: Object.freeze({
      type: 'questionset',
      label: 'Cuestionario (H5P.QuestionSet)',
      unitSingular: 'pregunta',
      unitPlural: 'preguntas',
      unitTitle: 'Preguntas',
      defaultFileName: 'cuestionario',
      minCount: 1,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-question',
      optionListProp: 'options',
      optionMin: 4,
      optionMax: 4,
      optionMaxLength: 1000,
      hasCorrectOption: true,
      fieldLimits: Object.freeze({ question: 2000, feedback: 2000 }),
      requiredFields: Object.freeze(['question', 'feedback']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({ question: '#editor-question', feedback: '#editor-feedback' }),
      uniqueField: null
    }),
    multichoice: Object.freeze({
      type: 'multichoice',
      label: 'Opción Múltiple (H5P.MultiChoice)',
      unitSingular: 'pregunta',
      unitPlural: 'preguntas',
      unitTitle: 'Pregunta',
      defaultFileName: 'opcion-multiple',
      minCount: 1,
      maxCount: 1,
      fixedCount: 1,
      isMultiItem: false,
      primaryFieldSelector: '#editor-question',
      optionListProp: 'options',
      optionMin: 4,
      optionMax: 4,
      optionMaxLength: 1000,
      hasCorrectOption: true,
      fieldLimits: Object.freeze({ question: 2000, feedback: 2000 }),
      requiredFields: Object.freeze(['question', 'feedback']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({ question: '#editor-question', feedback: '#editor-feedback' }),
      uniqueField: null
    }),
    truefalse: Object.freeze({
      type: 'truefalse',
      label: 'Verdadero o Falso (H5P.TrueFalse)',
      unitSingular: 'afirmación',
      unitPlural: 'afirmaciones',
      unitTitle: 'Afirmación',
      defaultFileName: 'verdadero-falso',
      minCount: 1,
      maxCount: 1,
      fixedCount: 1,
      isMultiItem: false,
      primaryFieldSelector: '#editor-statement',
      optionListProp: null,
      booleanField: 'isTrue',
      fieldLimits: Object.freeze({ statement: 2000, feedbackOnCorrect: 2000, feedbackOnIncorrect: 2000 }),
      requiredFields: Object.freeze(['statement', 'feedbackOnCorrect', 'feedbackOnIncorrect']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({
        statement: '#editor-statement',
        isTrue: '#editor-tf-true',
        feedbackOnCorrect: '#editor-feedback-correct',
        feedbackOnIncorrect: '#editor-feedback-incorrect'
      }),
      uniqueField: null
    }),
    singlechoiceset: Object.freeze({
      type: 'singlechoiceset',
      label: 'Selección única rápida (H5P.SingleChoiceSet)',
      unitSingular: 'pregunta',
      unitPlural: 'preguntas',
      unitTitle: 'Preguntas',
      defaultFileName: 'seleccion-unica',
      minCount: 1,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-question',
      optionListProp: 'options',
      optionMin: 4,
      optionMax: 4,
      optionMaxLength: 1000,
      hasCorrectOption: true,
      fieldLimits: Object.freeze({ question: 2000 }),
      requiredFields: Object.freeze(['question']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({ question: '#editor-question' }),
      uniqueField: null
    }),
    blanks: Object.freeze({
      type: 'blanks',
      label: 'Rellenar los espacios (H5P.Blanks)',
      unitSingular: 'enunciado',
      unitPlural: 'enunciados',
      unitTitle: 'Enunciados',
      defaultFileName: 'rellenar-espacios',
      minCount: 1,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-text-before',
      optionListProp: null,
      fieldLimits: Object.freeze({ textBefore: 1000, answer: 120, textAfter: 1000, tip: 240 }),
      requiredFields: Object.freeze(['answer']),
      forbiddenPatterns: Object.freeze({
        textBefore: /[*\r\n]/,
        answer: /[*:/\r\n]/,
        textAfter: /[*\r\n]/,
        tip: /[*:\r\n]/
      }),
      fieldSelectors: Object.freeze({
        textBefore: '#editor-text-before',
        answer: '#editor-cloze-target',
        textAfter: '#editor-text-after',
        tip: '#editor-tip'
      }),
      uniqueField: null
    }),
    dragtext: Object.freeze({
      type: 'dragtext',
      label: 'Arrastrar las palabras (H5P.DragText)',
      unitSingular: 'enunciado',
      unitPlural: 'enunciados',
      unitTitle: 'Enunciados',
      defaultFileName: 'arrastrar-palabras',
      minCount: 1,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-text-before',
      optionListProp: null,
      fieldLimits: Object.freeze({ textBefore: 1000, word: 80, textAfter: 1000, tip: 200 }),
      requiredFields: Object.freeze(['word']),
      forbiddenPatterns: Object.freeze({
        textBefore: /[*\r\n]/,
        word: /[*:\\\r\n]/,
        textAfter: /[*\r\n]/,
        tip: /[*:\\\r\n]/
      }),
      fieldSelectors: Object.freeze({
        textBefore: '#editor-text-before',
        word: '#editor-cloze-target',
        textAfter: '#editor-text-after',
        tip: '#editor-tip'
      }),
      uniqueField: null
    }),
    summary: Object.freeze({
      type: 'summary',
      label: 'Resumen interactivo (H5P.Summary)',
      unitSingular: 'bloque',
      unitPlural: 'bloques',
      unitTitle: 'Bloques',
      defaultFileName: 'resumen-interactivo',
      minCount: 1,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-correct-statement',
      optionListProp: 'distractors',
      optionMin: 2,
      optionMax: 3,
      optionMaxLength: 600,
      hasCorrectOption: false,
      fieldLimits: Object.freeze({ correctStatement: 600, tip: 240 }),
      requiredFields: Object.freeze(['correctStatement']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({
        correctStatement: '#editor-correct-statement',
        tip: '#editor-tip'
      }),
      uniqueField: null
    }),
    sortparagraphs: Object.freeze({
      type: 'sortparagraphs',
      label: 'Ordenar los párrafos (H5P.SortParagraphs)',
      unitSingular: 'párrafo',
      unitPlural: 'párrafos',
      unitTitle: 'Secuencia',
      defaultFileName: 'ordenar-parrafos',
      minCount: 3,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-paragraph',
      optionListProp: null,
      fieldLimits: Object.freeze({ paragraph: 1000 }),
      requiredFields: Object.freeze(['paragraph']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({ paragraph: '#editor-paragraph' }),
      uniqueField: Object.freeze({ field: 'paragraph', normalize: 'es' })
    }),
    crossword: Object.freeze({
      type: 'crossword',
      label: 'Crucigrama (H5P.Crossword)',
      unitSingular: 'palabra',
      unitPlural: 'palabras',
      unitTitle: 'Palabras',
      defaultFileName: 'crucigrama',
      minCount: 2,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      supportsReorder: false,
      primaryFieldSelector: '#editor-clue',
      optionListProp: null,
      fieldLimits: Object.freeze({ clue: 300, word: 64 }),
      requiredFields: Object.freeze(['clue', 'word']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({ clue: '#editor-clue', word: '#editor-word' }),
      uniqueField: Object.freeze({ field: 'word', normalize: 'wordUpper' })
    }),
    findthewords: Object.freeze({
      type: 'findthewords',
      label: 'Sopa de letras (H5P.FindTheWords)',
      unitSingular: 'palabra',
      unitPlural: 'palabras',
      unitTitle: 'Palabras',
      defaultFileName: 'sopa-de-letras',
      minCount: 3,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      supportsReorder: false,
      primaryFieldSelector: '#editor-word',
      optionListProp: null,
      fieldLimits: Object.freeze({ word: 64 }),
      requiredFields: Object.freeze(['word']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({ word: '#editor-word' }),
      uniqueField: Object.freeze({ field: 'word', normalize: 'wordLower' })
    }),
    accordion: Object.freeze({
      type: 'accordion',
      label: 'Acordeón de conceptos (H5P.Accordion)',
      unitSingular: 'panel',
      unitPlural: 'paneles',
      unitTitle: 'Paneles',
      defaultFileName: 'acordeon-conceptos',
      minCount: 1,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-accordion-title',
      optionListProp: null,
      fieldLimits: Object.freeze({ title: 160, explanation: 2000 }),
      requiredFields: Object.freeze(['title', 'explanation']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({ title: '#editor-accordion-title', explanation: '#editor-explanation' }),
      uniqueField: Object.freeze({ field: 'title', normalize: 'es' })
    }),
    flashcards: Object.freeze({
      type: 'flashcards',
      label: 'Tarjetas didácticas (H5P.Flashcards)',
      unitSingular: 'tarjeta',
      unitPlural: 'tarjetas',
      unitTitle: 'Tarjetas',
      defaultFileName: 'tarjetas-didacticas',
      minCount: 1,
      maxCount: 20,
      fixedCount: null,
      isMultiItem: true,
      primaryFieldSelector: '#editor-flashcard-question',
      optionListProp: null,
      fieldLimits: Object.freeze({ question: 600, answer: 200, tip: 300 }),
      requiredFields: Object.freeze(['question', 'answer']),
      forbiddenPatterns: Object.freeze({}),
      fieldSelectors: Object.freeze({
        question: '#editor-flashcard-question',
        answer: '#editor-flashcard-answer',
        tip: '#editor-tip'
      }),
      uniqueField: Object.freeze({ field: 'question', normalize: 'es' })
    })
  });

  function getAdapter(activityType) {
    return (typeof activityType === 'string' && Object.hasOwn(ADAPTERS, activityType))
      ? ADAPTERS[activityType]
      : ADAPTERS.questionset;
  }

  function getItemPreviewText(activityType, item) {
    if (!item) return 'Sin contenido';
    switch (activityType) {
      case 'questionset':
      case 'multichoice':
      case 'singlechoiceset':
        return String(item.question || '').trim() || 'Sin enunciado';
      case 'truefalse':
        return String(item.statement || '').trim() || 'Sin afirmación';
      case 'blanks': {
        const combined = [item.textBefore, item.answer ? `[${item.answer}]` : '[___]', item.textAfter].filter(Boolean).join(' ').trim();
        return combined || 'Sin enunciado';
      }
      case 'dragtext': {
        const combined = [item.textBefore, item.word ? `[${item.word}]` : '[___]', item.textAfter].filter(Boolean).join(' ').trim();
        return combined || 'Sin enunciado';
      }
      case 'summary':
        return String(item.correctStatement || '').trim() || 'Sin afirmación correcta';
      case 'sortparagraphs':
        return String(item.paragraph || '').trim() || 'Párrafo vacío';
      case 'crossword': {
        const word = normalizeSpanishWord(item.word, { uppercase: true }) || String(item.word || '').trim();
        const clue = String(item.clue || '').trim();
        if (word && clue) return `${word} · ${clue}`;
        return word || clue || 'Entrada vacía';
      }
      case 'findthewords':
        return normalizeSpanishWord(item.word, { uppercase: false }) || String(item.word || '').trim() || 'Palabra vacía';
      case 'accordion':
        return String(item.title || '').trim() || 'Panel sin título';
      case 'flashcards':
        return String(item.question || '').trim() || 'Tarjeta sin pregunta';
      default:
        return 'Sin contenido';
    }
  }

  function isItemNonEmpty(activityType, item) {
    if (!item) return false;
    const adapter = getAdapter(activityType);
    for (const field of Object.keys(adapter.fieldLimits)) {
      if (typeof item[field] === 'string' && item[field].trim()) return true;
    }
    if (adapter.optionListProp && Array.isArray(item[adapter.optionListProp])) {
      if (item[adapter.optionListProp].some(opt => String(opt?.text || '').trim())) return true;
    }
    return false;
  }

  function buildClozePreviewText(item, targetField) {
    const before = String(item?.textBefore || '').trim();
    const target = String(item?.[targetField] || '').trim();
    const after = String(item?.textAfter || '').trim();
    return { before, target, after };
  }

  function getComparisonFields(activityType, currentItem, proposedItem) {
    const cur = currentItem || {};
    const prop = proposedItem || {};
    const row = (label, currentText, proposedText) => ({
      label,
      currentText: String(currentText ?? ''),
      proposedText: String(proposedText ?? ''),
      changed: String(currentText ?? '').trim() !== String(proposedText ?? '').trim()
    });

    switch (activityType) {
      case 'questionset':
      case 'multichoice':
      case 'singlechoiceset': {
        const formatOpts = (item) => (Array.isArray(item.options) ? item.options : [])
          .map((opt, idx) => `${String.fromCharCode(65 + idx)}) ${opt.text}${item.correctOptionId === opt.id ? ' [Correcta]' : ''}`)
          .join('\n');
        const rows = [
          row('Enunciado', cur.question, prop.question),
          row('Alternativas', formatOpts(cur), formatOpts(prop))
        ];
        if (activityType !== 'singlechoiceset') {
          rows.push(row('Retroalimentación', cur.feedback, prop.feedback));
        }
        return rows;
      }
      case 'truefalse': {
        const fmtBool = v => v === true ? 'Verdadero' : (v === false ? 'Falso' : 'Sin definir');
        return [
          row('Afirmación', cur.statement, prop.statement),
          row('Respuesta correcta', fmtBool(cur.isTrue), fmtBool(prop.isTrue)),
          row('Retroalimentación al acertar', cur.feedbackOnCorrect, prop.feedbackOnCorrect),
          row('Retroalimentación al equivocarse', cur.feedbackOnIncorrect, prop.feedbackOnIncorrect)
        ];
      }
      case 'blanks':
        return [
          row('Texto previo', cur.textBefore, prop.textBefore),
          row('Respuesta esperada', cur.answer, prop.answer),
          row('Texto posterior', cur.textAfter, prop.textAfter),
          row('Pista opcional', cur.tip || '(sin pista)', prop.tip || '(sin pista)')
        ];
      case 'dragtext':
        return [
          row('Texto previo', cur.textBefore, prop.textBefore),
          row('Palabra arrastrable', cur.word, prop.word),
          row('Texto posterior', cur.textAfter, prop.textAfter),
          row('Pista opcional', cur.tip || '(sin pista)', prop.tip || '(sin pista)')
        ];
      case 'summary': {
        const fmtDist = item => (Array.isArray(item.distractors) ? item.distractors : [])
          .map((d, i) => `${i + 1}. ${d.text}`)
          .join('\n');
        return [
          row('Afirmación correcta', cur.correctStatement, prop.correctStatement),
          row('Distractores', fmtDist(cur), fmtDist(prop)),
          row('Pista opcional', cur.tip || '(sin pista)', prop.tip || '(sin pista)')
        ];
      }
      case 'sortparagraphs':
        return [row('Párrafo', cur.paragraph, prop.paragraph)];
      case 'crossword':
        return [
          row('Palabra', normalizeSpanishWord(cur.word, { uppercase: true }) || cur.word, normalizeSpanishWord(prop.word, { uppercase: true }) || prop.word),
          row('Pista', cur.clue, prop.clue)
        ];
      case 'findthewords':
        return [
          row('Palabra', normalizeSpanishWord(cur.word, { uppercase: false }) || cur.word, normalizeSpanishWord(prop.word, { uppercase: false }) || prop.word)
        ];
      case 'accordion':
        return [
          row('Título del panel', cur.title, prop.title),
          row('Explicación', cur.explanation, prop.explanation)
        ];
      case 'flashcards':
        return [
          row('Pregunta', cur.question, prop.question),
          row('Respuesta', cur.answer, prop.answer),
          row('Pista opcional', cur.tip || '(sin pista)', prop.tip || '(sin pista)')
        ];
      default:
        return [];
    }
  }

  const api = {
    ADAPTERS,
    getAdapter,
    normalizeSpanishWord,
    findDisconnectedWordIndices,
    areWordsConnectedGraph,
    getItemPreviewText,
    isItemNonEmpty,
    buildClozePreviewText,
    getComparisonFields
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.H5PEditorAdapters = api;
  }
})(typeof window !== 'undefined' ? window : null);
