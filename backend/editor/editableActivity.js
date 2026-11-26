'use strict';

const { randomUUID } = require('node:crypto');
const { invalidResponse, validateReviewedActivityItems } = require('../activityValidation');
const { getActivitySpec, resolveActivityType } = require('../prompts');
const {
  EVIDENCE_ID_PATTERN,
  MAX_EVIDENCE_PER_ITEM,
  compactEvidenceCatalogForStorage,
  isValidEvidenceEnvelope
} = require('../evidence');

const EDITABLE_ACTIVITY_SCHEMA_VERSION = 1;
const MAX_EDITABLE_TITLE_LENGTH = 180;

function normalizeEditableTitle(title) {
  return title.trim().replace(/(?:\s*\.h5p)+$/i, '').replace(/\s+/g, ' ').trim();
}

const choiceAdapter = {
  fromGenerated({ pregunta, opciones, respuestaCorrecta, retroalimentacion }) {
    const options = opciones.map(text => ({ id: randomUUID(), text }));
    const correctIndex = opciones.indexOf(respuestaCorrecta);
    return {
      id: randomUUID(),
      question: pregunta,
      options,
      correctOptionId: options[correctIndex].id,
      feedback: retroalimentacion
    };
  },
  toPackageItem({ question, options, correctOptionId, feedback }) {
    const correctOption = options.find(option => option.id === correctOptionId);
    if (!correctOption) throw invalidResponse('CORRECT_ANSWER');
    return {
      pregunta: question,
      opciones: options.map(option => option.text),
      respuestaCorrecta: correctOption.text,
      retroalimentacion: feedback
    };
  }
};

const trueFalseAdapter = {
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
  }
};

const adapters = Object.freeze({
  questionset: choiceAdapter,
  multichoice: choiceAdapter,
  truefalse: trueFalseAdapter
});

function getAdapter(activityType) {
  if (!Object.hasOwn(adapters, activityType)) throw new Error('UNSUPPORTED_ACTIVITY_TYPE');
  return adapters[activityType];
}

function createEditableActivity({ activityType, title, items, evidence = null }) {
  const canonical = resolveActivityType(activityType);
  const adapter = getAdapter(canonical);
  const rawItems = Array.isArray(items) ? items : null;
  const rawEvidenceByIndex = [];
  const strippedItems = rawItems
    ? rawItems.map(entry => {
      if (entry && typeof entry === 'object' && !Array.isArray(entry) && Object.hasOwn(entry, 'evidenciaIds')) {
        rawEvidenceByIndex.push(Array.isArray(entry.evidenciaIds) ? entry.evidenciaIds : []);
        const copy = { ...entry };
        delete copy.evidenciaIds;
        return copy;
      }
      rawEvidenceByIndex.push([]);
      return entry;
    })
    : items;

  // El cliente LLM ya canonizó los ítems. Conserva cualquier prefijo literal restante.
  const validated = validateReviewedActivityItems(canonical, strippedItems, strippedItems?.length);

  let compactedEvidence = null;
  let itemEvidenceIdsList = null;

  if (evidence !== null && evidence !== undefined) {
    if (!evidence || typeof evidence !== 'object' || !Array.isArray(evidence.fragments)) {
      throw invalidResponse('STRUCTURE');
    }
    const knownIds = new Set(evidence.fragments.map(fragment => fragment?.id).filter(Boolean));
    const referencedAll = [];
    itemEvidenceIdsList = validated.map((_, index) => {
      const seen = new Set();
      const validForItem = [];
      for (const rawId of rawEvidenceByIndex[index] || []) {
        if (typeof rawId !== 'string') continue;
        const id = rawId.trim();
        if (!EVIDENCE_ID_PATTERN.test(id) || !knownIds.has(id) || seen.has(id)) continue;
        seen.add(id);
        validForItem.push(id);
        referencedAll.push(id);
        if (validForItem.length >= MAX_EVIDENCE_PER_ITEM) break;
      }
      return validForItem;
    });
    compactedEvidence = compactEvidenceCatalogForStorage(evidence, referencedAll);
    if (!compactedEvidence || !isValidEvidenceEnvelope(compactedEvidence)) {
      throw invalidResponse('STRUCTURE');
    }
  }

  const editableItems = validated.map((item, index) => {
    const base = adapter.fromGenerated(item);
    if (itemEvidenceIdsList) {
      const evidenceIds = itemEvidenceIdsList[index];
      base.evidenceIds = evidenceIds;
      base.evidenceStatus = evidenceIds.length > 0 ? 'linked' : 'insufficient';
    }
    return base;
  });

  const activity = {
    schemaVersion: EDITABLE_ACTIVITY_SCHEMA_VERSION,
    activityId: randomUUID(),
    activityType: canonical,
    title: (title && normalizeEditableTitle(title)) || getActivitySpec(canonical).label,
    revision: 1,
    reviewedRevision: null,
    items: editableItems
  };
  if (compactedEvidence) {
    activity.evidence = compactedEvidence;
  }
  return activity;
}

// Proyecta el modelo interno al contrato que valida el empaquetador.
function toPackageItems(activity) {
  if (activity.schemaVersion !== EDITABLE_ACTIVITY_SCHEMA_VERSION) throw invalidResponse('STRUCTURE');
  return activity.items.map(getAdapter(activity.activityType).toPackageItem);
}

module.exports = {
  EDITABLE_ACTIVITY_SCHEMA_VERSION,
  MAX_EDITABLE_TITLE_LENGTH,
  createEditableActivity,
  normalizeEditableTitle,
  toPackageItems
};
