'use strict';

const { randomUUID } = require('node:crypto');
const {
  ACTIVITY_FIELD_LIMITS: LIMITS,
  invalidResponse,
  optionTextKey,
  normalizeSpanishWord,
  areWordsConnected,
  findDisconnectedWordIndices
} = require('../activityValidation');

function createChoiceAdapter(type, { includeFeedback = true, isMultiItem = true } = {}) {
  const limits = LIMITS[type];
  const textFields = includeFeedback
    ? Object.freeze({
      question: Object.freeze({ maxLength: limits.question, required: true }),
      feedback: Object.freeze({ maxLength: limits.feedback, required: true })
    })
    : Object.freeze({
      question: Object.freeze({ maxLength: limits.question, required: true })
    });

  return Object.freeze({
    type,
    isMultiItem,
    supportsSingleRegeneration: true,
    textFields,
    optionList: Object.freeze({
      prop: 'options',
      min: 4,
      max: 4,
      maxLength: limits.option,
      hasCorrectOption: true
    }),
    booleanField: null,
    uniqueItemField: null,
    fromGenerated(raw) {
      const options = raw.opciones.map(text => ({ id: randomUUID(), text }));
      const correctIndex = raw.opciones.indexOf(raw.respuestaCorrecta);
      const item = {
        id: randomUUID(),
        question: raw.pregunta,
        options,
        correctOptionId: options[correctIndex].id
      };
      if (includeFeedback) item.feedback = raw.retroalimentacion;
      return item;
    },
    toPackageItem(item) {
      const correctOption = item.options.find(option => option.id === item.correctOptionId);
      if (!correctOption) throw invalidResponse('CORRECT_ANSWER');
      const out = {
        pregunta: item.question,
        opciones: item.options.map(option => option.text),
        respuestaCorrecta: correctOption.text
      };
      if (includeFeedback) out.retroalimentacion = item.feedback;
      return out;
    },
    createBlankItem() {
      const item = {
        id: randomUUID(),
        question: '',
        options: Array.from({ length: 4 }, () => ({ id: randomUUID(), text: '' })),
        correctOptionId: null
      };
      if (includeFeedback) item.feedback = '';
      return item;
    },
    summarizeForPrompt(item) {
      return {
        pregunta: item.question,
        respuestaCorrecta: item.options.find(opt => opt.id === item.correctOptionId)?.text || ''
      };
    }
  });
}

const trueFalseAdapter = Object.freeze({
  type: 'truefalse',
  isMultiItem: false,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    statement: Object.freeze({ maxLength: LIMITS.truefalse.statement, required: true }),
    feedbackOnCorrect: Object.freeze({ maxLength: LIMITS.truefalse.feedbackOnCorrect, required: true }),
    feedbackOnIncorrect: Object.freeze({ maxLength: LIMITS.truefalse.feedbackOnIncorrect, required: true })
  }),
  optionList: null,
  booleanField: 'isTrue',
  uniqueItemField: null,
  fromGenerated({ afirmacion, esVerdadera, retroalimentacionCorrecta, retroalimentacionIncorrecta }) {
    return {
      id: randomUUID(),
      statement: afirmacion,
      isTrue: esVerdadera,
      feedbackOnCorrect: retroalimentacionCorrecta,
      feedbackOnIncorrect: retroalimentacionIncorrecta
    };
  },
  toPackageItem({ statement, isTrue, feedbackOnCorrect, feedbackOnIncorrect }) {
    return {
      afirmacion: statement,
      esVerdadera: isTrue,
      retroalimentacionCorrecta: feedbackOnCorrect,
      retroalimentacionIncorrecta: feedbackOnIncorrect
    };
  },
  createBlankItem() {
    return {
      id: randomUUID(),
      statement: '',
      isTrue: null,
      feedbackOnCorrect: '',
      feedbackOnIncorrect: ''
    };
  },
  summarizeForPrompt(item) {
    return { afirmacion: item.statement, esVerdadera: item.isTrue };
  }
});

const blanksAdapter = Object.freeze({
  type: 'blanks',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    textBefore: Object.freeze({ maxLength: LIMITS.blanks.textBefore, required: false, forbiddenPattern: /[*\r\n]/ }),
    answer: Object.freeze({ maxLength: LIMITS.blanks.answer, required: true, forbiddenPattern: /[*:/\r\n]/ }),
    textAfter: Object.freeze({ maxLength: LIMITS.blanks.textAfter, required: false, forbiddenPattern: /[*\r\n]/ }),
    tip: Object.freeze({ maxLength: LIMITS.blanks.tip, required: false, forbiddenPattern: /[*:\r\n]/ })
  }),
  optionList: null,
  booleanField: null,
  uniqueItemField: null,
  validateItemExtra(item, issues) {
    if (!item.textBefore.trim() && !item.textAfter.trim()) {
      issues.push({ itemId: item.id, field: 'textBefore', code: 'BLANK_CONTEXT_REQUIRED' });
    }
  },
  fromGenerated({ textoAntes, respuesta, textoDespues, pista }) {
    return {
      id: randomUUID(),
      textBefore: textoAntes,
      answer: respuesta,
      textAfter: textoDespues,
      tip: pista
    };
  },
  toPackageItem({ textBefore, answer, textAfter, tip }) {
    return {
      textoAntes: textBefore,
      respuesta: answer,
      textoDespues: textAfter,
      pista: tip
    };
  },
  createBlankItem() {
    return {
      id: randomUUID(),
      textBefore: '',
      answer: '',
      textAfter: '',
      tip: ''
    };
  },
  summarizeForPrompt(item) {
    return {
      textoAntes: item.textBefore,
      respuesta: item.answer,
      textoDespues: item.textAfter
    };
  }
});

const dragTextAdapter = Object.freeze({
  type: 'dragtext',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    textBefore: Object.freeze({ maxLength: LIMITS.dragtext.textBefore, required: false, forbiddenPattern: /[*\r\n]/ }),
    word: Object.freeze({ maxLength: LIMITS.dragtext.word, required: true, forbiddenPattern: /[*:\\\r\n]/ }),
    textAfter: Object.freeze({ maxLength: LIMITS.dragtext.textAfter, required: false, forbiddenPattern: /[*\r\n]/ }),
    tip: Object.freeze({ maxLength: LIMITS.dragtext.tip, required: false, forbiddenPattern: /[*:\\\r\n]/ })
  }),
  optionList: null,
  booleanField: null,
  uniqueItemField: null,
  validateItemExtra(item, issues) {
    if (!item.textBefore.trim() && !item.textAfter.trim()) {
      issues.push({ itemId: item.id, field: 'textBefore', code: 'BLANK_CONTEXT_REQUIRED' });
    }
  },
  fromGenerated({ textoAntes, palabra, textoDespues, pista }) {
    return {
      id: randomUUID(),
      textBefore: textoAntes,
      word: palabra,
      textAfter: textoDespues,
      tip: pista
    };
  },
  toPackageItem({ textBefore, word, textAfter, tip }) {
    return {
      textoAntes: textBefore,
      palabra: word,
      textoDespues: textAfter,
      pista: tip
    };
  },
  createBlankItem() {
    return {
      id: randomUUID(),
      textBefore: '',
      word: '',
      textAfter: '',
      tip: ''
    };
  },
  summarizeForPrompt(item) {
    return {
      textoAntes: item.textBefore,
      palabra: item.word,
      textoDespues: item.textAfter
    };
  }
});

const summaryAdapter = Object.freeze({
  type: 'summary',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    correctStatement: Object.freeze({ maxLength: LIMITS.summary.correctStatement, required: true }),
    tip: Object.freeze({ maxLength: LIMITS.summary.tip, required: false })
  }),
  optionList: Object.freeze({
    prop: 'distractors',
    min: 2,
    max: 3,
    maxLength: LIMITS.summary.distractor,
    hasCorrectOption: false
  }),
  booleanField: null,
  uniqueItemField: null,
  validateItemExtra(item, issues) {
    const correctKey = optionTextKey(item.correctStatement);
    const distKeys = item.distractors.map(entry => optionTextKey(entry.text));
    const allKeys = [correctKey, ...distKeys];
    if (correctKey && distKeys.includes(correctKey)) {
      issues.push({ itemId: item.id, field: 'correctStatement', code: 'DUPLICATE_OPTION' });
    }
    item.distractors.forEach((entry, idx) => {
      const key = distKeys[idx];
      if (!key) {
        issues.push({ itemId: item.id, optionId: entry.id, field: 'text', code: 'REQUIRED' });
      } else if (allKeys.indexOf(key) !== allKeys.lastIndexOf(key)) {
        issues.push({ itemId: item.id, optionId: entry.id, field: 'text', code: 'DUPLICATE_OPTION' });
      }
    });
  },
  fromGenerated({ afirmacionCorrecta, distractores, pista }) {
    return {
      id: randomUUID(),
      correctStatement: afirmacionCorrecta,
      distractors: distractores.map(text => ({ id: randomUUID(), text })),
      tip: pista
    };
  },
  toPackageItem({ correctStatement, distractors, tip }) {
    return {
      afirmacionCorrecta: correctStatement,
      distractores: distractors.map(entry => entry.text),
      pista: tip
    };
  },
  createBlankItem() {
    return {
      id: randomUUID(),
      correctStatement: '',
      distractors: Array.from({ length: 2 }, () => ({ id: randomUUID(), text: '' })),
      tip: ''
    };
  },
  summarizeForPrompt(item) {
    return { afirmacionCorrecta: item.correctStatement };
  }
});

const sortParagraphsAdapter = Object.freeze({
  type: 'sortparagraphs',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    paragraph: Object.freeze({ maxLength: LIMITS.sortparagraphs.paragraph, required: true })
  }),
  optionList: null,
  booleanField: null,
  uniqueItemField: Object.freeze({ field: 'paragraph', normalize: 'es' }),
  fromGenerated({ parrafo }) {
    return { id: randomUUID(), paragraph: parrafo };
  },
  toPackageItem({ paragraph }) {
    return { parrafo: paragraph };
  },
  createBlankItem() {
    return { id: randomUUID(), paragraph: '' };
  },
  summarizeForPrompt(item) {
    return { parrafo: item.paragraph };
  }
});

const crosswordAdapter = Object.freeze({
  type: 'crossword',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    clue: Object.freeze({ maxLength: LIMITS.crossword.clue, required: true }),
    word: Object.freeze({ maxLength: LIMITS.crossword.wordDraft, required: true, normalizeWordCase: 'upper' })
  }),
  optionList: null,
  booleanField: null,
  uniqueItemField: Object.freeze({ field: 'word', normalize: 'wordUpper' }),
  validateItemExtra(item, issues) {
    if (item.word.trim() && !normalizeSpanishWord(item.word, { uppercase: true })) {
      issues.push({ itemId: item.id, field: 'word', code: 'WORD_FORMAT' });
    }
  },
  validateActivityExtra(items, issues) {
    const normalizedEntries = items.map(item => ({
      itemId: item.id,
      word: normalizeSpanishWord(item.word, { uppercase: true })
    }));
    if (normalizedEntries.length < 2 || normalizedEntries.some(entry => !entry.word)) return;
    const words = normalizedEntries.map(entry => entry.word);
    if (new Set(words).size !== words.length) return;
    if (!areWordsConnected(words)) {
      const disconnectedIndices = findDisconnectedWordIndices(words);
      const targets = disconnectedIndices.length > 0
        ? disconnectedIndices.map(idx => normalizedEntries[idx].itemId)
        : [normalizedEntries[0].itemId];
      for (const itemId of targets) {
        issues.push({ itemId, field: 'word', code: 'DISCONNECTED_WORDS' });
      }
    }
  },
  fromGenerated({ pista, palabra }) {
    return { id: randomUUID(), clue: pista, word: palabra };
  },
  toPackageItem({ clue, word }) {
    const normalized = normalizeSpanishWord(word, { uppercase: true });
    if (!normalized) throw invalidResponse('WORD_FORMAT');
    return { pista: clue, palabra: normalized };
  },
  createBlankItem() {
    return { id: randomUUID(), clue: '', word: '' };
  },
  summarizeForPrompt(item) {
    return { pista: item.clue, palabra: normalizeSpanishWord(item.word, { uppercase: true }) || item.word };
  }
});

const findTheWordsAdapter = Object.freeze({
  type: 'findthewords',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    word: Object.freeze({ maxLength: LIMITS.findthewords.wordDraft, required: true, normalizeWordCase: 'lower' })
  }),
  optionList: null,
  booleanField: null,
  uniqueItemField: Object.freeze({ field: 'word', normalize: 'wordLower' }),
  validateItemExtra(item, issues) {
    if (item.word.trim() && !normalizeSpanishWord(item.word, { uppercase: false })) {
      issues.push({ itemId: item.id, field: 'word', code: 'WORD_FORMAT' });
    }
  },
  fromGenerated({ palabra }) {
    return { id: randomUUID(), word: palabra };
  },
  toPackageItem({ word }) {
    const normalized = normalizeSpanishWord(word, { uppercase: false });
    if (!normalized) throw invalidResponse('WORD_FORMAT');
    return { palabra: normalized };
  },
  createBlankItem() {
    return { id: randomUUID(), word: '' };
  },
  summarizeForPrompt(item) {
    return { palabra: normalizeSpanishWord(item.word, { uppercase: false }) || item.word };
  }
});

const accordionAdapter = Object.freeze({
  type: 'accordion',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    title: Object.freeze({ maxLength: LIMITS.accordion.title, required: true }),
    explanation: Object.freeze({ maxLength: LIMITS.accordion.explanation, required: true })
  }),
  optionList: null,
  booleanField: null,
  uniqueItemField: Object.freeze({ field: 'title', normalize: 'es' }),
  fromGenerated({ titulo, explicacion }) {
    return { id: randomUUID(), title: titulo, explanation: explicacion };
  },
  toPackageItem({ title, explanation }) {
    return { titulo: title, explicacion: explanation };
  },
  createBlankItem() {
    return { id: randomUUID(), title: '', explanation: '' };
  },
  summarizeForPrompt(item) {
    return { titulo: item.title };
  }
});

const flashcardsAdapter = Object.freeze({
  type: 'flashcards',
  isMultiItem: true,
  supportsSingleRegeneration: true,
  textFields: Object.freeze({
    question: Object.freeze({ maxLength: LIMITS.flashcards.question, required: true }),
    answer: Object.freeze({ maxLength: LIMITS.flashcards.answer, required: true }),
    tip: Object.freeze({ maxLength: LIMITS.flashcards.tip, required: false })
  }),
  optionList: null,
  booleanField: null,
  uniqueItemField: Object.freeze({ field: 'question', normalize: 'es' }),
  fromGenerated({ pregunta, respuesta, pista }) {
    return { id: randomUUID(), question: pregunta, answer: respuesta, tip: pista };
  },
  toPackageItem({ question, answer, tip }) {
    return { pregunta: question, respuesta: answer, pista: tip };
  },
  createBlankItem() {
    return { id: randomUUID(), question: '', answer: '', tip: '' };
  },
  summarizeForPrompt(item) {
    return { pregunta: item.question, respuesta: item.answer };
  }
});

const FORMAT_ADAPTERS = Object.freeze({
  questionset: createChoiceAdapter('questionset', { includeFeedback: true, isMultiItem: true }),
  multichoice: createChoiceAdapter('multichoice', { includeFeedback: true, isMultiItem: false }),
  truefalse: trueFalseAdapter,
  singlechoiceset: createChoiceAdapter('singlechoiceset', { includeFeedback: false, isMultiItem: true }),
  blanks: blanksAdapter,
  dragtext: dragTextAdapter,
  summary: summaryAdapter,
  sortparagraphs: sortParagraphsAdapter,
  crossword: crosswordAdapter,
  findthewords: findTheWordsAdapter,
  accordion: accordionAdapter,
  flashcards: flashcardsAdapter
});

const EDITABLE_ACTIVITY_TYPES = Object.freeze(Object.keys(FORMAT_ADAPTERS));

function getFormatAdapter(activityType) {
  if (typeof activityType !== 'string' || !Object.hasOwn(FORMAT_ADAPTERS, activityType)) {
    throw new Error('UNSUPPORTED_ACTIVITY_TYPE');
  }
  return FORMAT_ADAPTERS[activityType];
}

function getAllEditableTextFieldNames() {
  const names = new Set();
  for (const adapter of Object.values(FORMAT_ADAPTERS)) {
    for (const field of Object.keys(adapter.textFields)) names.add(field);
  }
  return names;
}

module.exports = {
  FORMAT_ADAPTERS,
  EDITABLE_ACTIVITY_TYPES,
  getFormatAdapter,
  getAllEditableTextFieldNames
};
