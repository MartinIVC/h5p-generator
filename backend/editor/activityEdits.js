'use strict';

const { randomUUID } = require('node:crypto');
const { optionTextKey, normalizeSpanishWord } = require('../activityValidation');
const { isValidActivityCount } = require('../prompts');
const {
  EVIDENCE_ID_PATTERN,
  EVIDENCE_STATUSES,
  MAX_EVIDENCE_PER_ITEM,
  MAX_EVIDENCE_SOURCES,
  compactEvidenceCatalogForStorage,
  isValidEvidenceEnvelope,
  resolveItemEvidence
} = require('../evidence');
const { EDITABLE_ACTIVITY_SCHEMA_VERSION, MAX_EDITABLE_TITLE_LENGTH, normalizeEditableTitle } = require('./editableActivity');
const { FORMAT_ADAPTERS, getFormatAdapter } = require('./formatAdapters');

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

function editorError(code, issues) {
  const error = new Error(code);
  error.code = code;
  if (issues) error.issues = issues;
  return error;
}

function hasKeys(value, required, optional = []) {
  return Boolean(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function isId(value) {
  return typeof value === 'string' && UUID.test(value);
}

function isText(value, limit) {
  return typeof value === 'string' && value.length <= limit;
}

function isTitle(value) {
  return isText(value, MAX_EDITABLE_TITLE_LENGTH) && !/[\x00-\x1f\x7f]/.test(value);
}

function isValidEvidenceIdList(value) {
  if (!Array.isArray(value) || value.length > MAX_EVIDENCE_PER_ITEM) return false;
  const seen = new Set();
  for (const id of value) {
    if (typeof id !== 'string' || !EVIDENCE_ID_PATTERN.test(id) || seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

function normalizeUniqueFieldValue(rawValue, mode) {
  if (typeof rawValue !== 'string') return '';
  if (mode === 'wordUpper') return normalizeSpanishWord(rawValue, { uppercase: true }) || '';
  if (mode === 'wordLower') return normalizeSpanishWord(rawValue, { uppercase: false }) || '';
  return rawValue.trim().toLocaleLowerCase('es');
}

function assertEditableItem(item, adapter, itemIds) {
  const required = ['id', ...Object.keys(adapter.textFields)];
  if (adapter.booleanField) required.push(adapter.booleanField);
  if (adapter.optionList) {
    required.push(adapter.optionList.prop);
    if (adapter.optionList.hasCorrectOption) required.push('correctOptionId');
  }

  if (!hasKeys(item, required, ['reviewed', 'evidenceIds', 'evidenceStatus']) ||
      !isId(item.id) || (itemIds && itemIds.has(item.id)) ||
      (Object.hasOwn(item, 'reviewed') && typeof item.reviewed !== 'boolean') ||
      (Object.hasOwn(item, 'evidenceIds') && !isValidEvidenceIdList(item.evidenceIds)) ||
      (Object.hasOwn(item, 'evidenceStatus') && !EVIDENCE_STATUSES.includes(item.evidenceStatus)) ||
      !Object.entries(adapter.textFields).every(([field, spec]) => isText(item[field], spec.maxLength))) {
    throw editorError('INVALID_EDITABLE');
  }
  if (itemIds) itemIds.add(item.id);

  if (adapter.booleanField) {
    const val = item[adapter.booleanField];
    if (val !== null && typeof val !== 'boolean') throw editorError('INVALID_EDITABLE');
  }

  if (adapter.optionList) {
    const { prop, min, max, maxLength, hasCorrectOption } = adapter.optionList;
    const list = item[prop];
    if (!Array.isArray(list) || list.length < min || list.length > max) {
      throw editorError('INVALID_EDITABLE');
    }
    const optionIds = new Set();
    for (const option of list) {
      if (!hasKeys(option, ['id', 'text']) || !isId(option.id) || optionIds.has(option.id) || !isText(option.text, maxLength)) {
        throw editorError('INVALID_EDITABLE');
      }
      optionIds.add(option.id);
    }
    if (hasCorrectOption && item.correctOptionId !== null && !optionIds.has(item.correctOptionId)) {
      throw editorError('INVALID_EDITABLE');
    }
  }
}

function assertEditableDraft(activity) {
  if (!hasKeys(activity, ['schemaVersion', 'activityId', 'activityType', 'title', 'revision', 'reviewedRevision', 'items'], ['evidence']) ||
      activity.schemaVersion !== EDITABLE_ACTIVITY_SCHEMA_VERSION || !isId(activity.activityId) ||
      !Object.hasOwn(FORMAT_ADAPTERS, activity.activityType) || !isTitle(activity.title) ||
      !Number.isSafeInteger(activity.revision) || activity.revision < 1 ||
      (activity.reviewedRevision !== null && activity.reviewedRevision !== activity.revision) ||
      !Array.isArray(activity.items) || !isValidActivityCount(activity.activityType, activity.items.length) ||
      (Object.hasOwn(activity, 'evidence') && !isValidEvidenceEnvelope(activity.evidence))) {
    throw editorError('INVALID_EDITABLE');
  }

  const adapter = getFormatAdapter(activity.activityType);
  const itemIds = new Set();
  for (const item of activity.items) {
    assertEditableItem(item, adapter, itemIds);
  }
}

function getEvidenceWarnings(activity) {
  assertEditableDraft(activity);
  if (!activity.evidence) {
    return [{ code: 'NO_EVIDENCE_CATALOG' }];
  }
  const warnings = [];
  for (const item of activity.items) {
    const resolved = resolveItemEvidence(item, activity.evidence);
    if (resolved.invalidIds.length > 0) {
      warnings.push({ itemId: item.id, code: 'INVALID_REFERENCE', invalidIds: resolved.invalidIds });
    }
    if (resolved.validFragments.length === 0) {
      warnings.push({ itemId: item.id, code: 'INSUFFICIENT_EVIDENCE' });
    } else if (resolved.status === 'needs_review') {
      warnings.push({ itemId: item.id, code: 'NEEDS_REVIEW' });
    }
  }
  return warnings;
}

function getActivityIssues(activity) {
  assertEditableDraft(activity);
  const issues = [];
  if (!normalizeEditableTitle(activity.title)) issues.push({ field: 'title', code: 'REQUIRED' });

  const adapter = getFormatAdapter(activity.activityType);
  for (const item of activity.items) {
    const itemId = item.id;
    for (const [field, spec] of Object.entries(adapter.textFields)) {
      const value = item[field];
      if (spec.required && !value.trim()) {
        issues.push({ itemId, field, code: 'REQUIRED' });
      } else if (spec.forbiddenPattern && spec.forbiddenPattern.test(value)) {
        issues.push({ itemId, field, code: 'FORBIDDEN_CHAR' });
      }
    }

    if (adapter.booleanField && item[adapter.booleanField] === null) {
      issues.push({ itemId, field: adapter.booleanField, code: 'REQUIRED' });
    }

    if (adapter.optionList && adapter.optionList.hasCorrectOption) {
      if (item.correctOptionId === null) {
        issues.push({ itemId, field: 'correctOptionId', code: 'REQUIRED' });
      }
      const list = item[adapter.optionList.prop];
      const keys = list.map(option => optionTextKey(option.text));
      list.forEach((option, index) => {
        const key = keys[index];
        if (!key || keys.indexOf(key) !== keys.lastIndexOf(key)) {
          issues.push({ itemId, optionId: option.id, field: 'text', code: key ? 'DUPLICATE_OPTION' : 'REQUIRED' });
        }
      });
    }

    if (typeof adapter.validateItemExtra === 'function') {
      adapter.validateItemExtra(item, issues);
    }
  }

  if (adapter.uniqueItemField) {
    const { field, normalize } = adapter.uniqueItemField;
    const keys = activity.items.map(item => normalizeUniqueFieldValue(item[field], normalize));
    activity.items.forEach((item, index) => {
      const key = keys[index];
      if (key && keys.indexOf(key) !== keys.lastIndexOf(key)) {
        issues.push({ itemId: item.id, field, code: 'DUPLICATE_ITEM' });
      }
    });
  }

  if (typeof adapter.validateActivityExtra === 'function') {
    adapter.validateActivityExtra(activity.items, issues);
  }

  return issues;
}

function confirmActivityReview(activity) {
  const issues = getActivityIssues(activity);
  if (issues.length) throw editorError('INVALID_CONTENT', issues);
  return { ...activity, reviewedRevision: activity.revision };
}

function newBlankItem(adapter, withEvidence) {
  const item = adapter.createBlankItem();
  if (withEvidence) {
    item.evidenceIds = [];
    item.evidenceStatus = 'insufficient';
  }
  return item;
}

function replaceField(target, field, value) {
  if (target[field] === value) return false;
  target[field] = value;
  return true;
}

const operationKeys = Object.freeze({
  setTitle: ['title'],
  addItem: [],
  removeItem: ['itemId'],
  moveItem: ['itemId', 'index'],
  setItemText: ['itemId', 'field', 'text'],
  setOptionText: ['itemId', 'optionId', 'text'],
  setCorrectOption: ['itemId', 'optionId'],
  setTrueFalseAnswer: ['itemId', 'value'],
  addDistractor: ['itemId'],
  removeDistractor: ['itemId', 'optionId'],
  markItemReviewed: ['itemId', 'reviewed'],
  setItemEvidence: ['itemId', 'evidenceIds'],
  confirmItemEvidence: ['itemId']
});

function markItemContentEdited(item, hasEvidenceCatalog) {
  delete item.reviewed;
  if (Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0) {
    item.evidenceStatus = 'needs_review';
  } else if (hasEvidenceCatalog) {
    item.evidenceStatus = 'insufficient';
  }
}

function applyOperation(activity, operation) {
  const type = operation?.type;
  if (typeof type !== 'string' || !Object.hasOwn(operationKeys, type) ||
      !hasKeys(operation, ['type', ...operationKeys[type]])) throw editorError('INVALID_OPERATION');

  const { items, activityType } = activity;
  const adapter = getFormatAdapter(activityType);

  if (type === 'setTitle') {
    if (!isTitle(operation.title)) throw editorError('INVALID_OPERATION');
    return replaceField(activity, 'title', normalizeEditableTitle(operation.title));
  }
  if (type === 'addItem') {
    if (!adapter.isMultiItem || !isValidActivityCount(activityType, items.length + 1)) throw editorError('ITEM_COUNT');
    items.push(newBlankItem(adapter, Boolean(activity.evidence)));
    return true;
  }

  const position = items.findIndex(item => item.id === operation.itemId);
  if (position < 0) throw editorError('ITEM_NOT_FOUND');
  const item = items[position];

  if (type === 'removeItem') {
    if (!adapter.isMultiItem || !isValidActivityCount(activityType, items.length - 1)) throw editorError('ITEM_COUNT');
    items.splice(position, 1);
    return true;
  }
  if (type === 'moveItem') {
    const { index } = operation;
    if (!adapter.isMultiItem || !Number.isInteger(index) || index < 0 || index >= items.length) {
      throw editorError('INVALID_OPERATION');
    }
    if (index === position) return false;
    items.splice(position, 1);
    items.splice(index, 0, item);
    return true;
  }
  if (type === 'markItemReviewed') {
    if (typeof operation.reviewed !== 'boolean') throw editorError('INVALID_OPERATION');
    item.reviewed = operation.reviewed;
    return false;
  }
  if (type === 'setItemEvidence') {
    if (!activity.evidence || !isValidEvidenceIdList(operation.evidenceIds)) {
      throw editorError('INVALID_OPERATION');
    }
    const validIds = new Set(activity.evidence.fragments.map(fragment => fragment.id));
    if (operation.evidenceIds.some(id => !validIds.has(id))) {
      throw editorError('INVALID_EVIDENCE_REF');
    }
    const prevIds = Array.isArray(item.evidenceIds) ? item.evidenceIds : [];
    const nextIds = [...operation.evidenceIds];
    const nextStatus = nextIds.length > 0 ? 'linked' : 'insufficient';
    const idsChanged = prevIds.length !== nextIds.length || prevIds.some((id, idx) => id !== nextIds[idx]);
    const statusChanged = item.evidenceStatus !== nextStatus;
    item.evidenceIds = nextIds;
    item.evidenceStatus = nextStatus;
    return idsChanged || statusChanged;
  }
  if (type === 'confirmItemEvidence') {
    if (!activity.evidence || !Array.isArray(item.evidenceIds) || item.evidenceIds.length === 0) {
      throw editorError('INVALID_OPERATION');
    }
    const validIds = new Set(activity.evidence.fragments.map(fragment => fragment.id));
    if (item.evidenceIds.some(id => !validIds.has(id))) {
      throw editorError('INVALID_EVIDENCE_REF');
    }
    return replaceField(item, 'evidenceStatus', 'linked');
  }

  let changed = false;
  switch (type) {
    case 'setItemText': {
      const { field, text } = operation;
      if (typeof field !== 'string' || !Object.hasOwn(adapter.textFields, field) || !isText(text, adapter.textFields[field].maxLength)) {
        throw editorError('INVALID_OPERATION');
      }
      changed = replaceField(item, field, text.trim());
      break;
    }
    case 'setOptionText': {
      if (!adapter.optionList) throw editorError('INVALID_OPERATION');
      const list = item[adapter.optionList.prop];
      const option = list?.find(entry => entry.id === operation.optionId);
      if (!option || !isText(operation.text, adapter.optionList.maxLength)) throw editorError('INVALID_OPERATION');
      changed = replaceField(option, 'text', operation.text.trim());
      break;
    }
    case 'setCorrectOption': {
      if (!adapter.optionList || !adapter.optionList.hasCorrectOption) throw editorError('INVALID_OPERATION');
      const list = item[adapter.optionList.prop];
      if (operation.optionId !== null && !list.some(option => option.id === operation.optionId)) {
        throw editorError('INVALID_OPERATION');
      }
      changed = replaceField(item, 'correctOptionId', operation.optionId);
      break;
    }
    case 'setTrueFalseAnswer': {
      if (!adapter.booleanField || (operation.value !== null && typeof operation.value !== 'boolean')) {
        throw editorError('INVALID_OPERATION');
      }
      changed = replaceField(item, adapter.booleanField, operation.value);
      break;
    }
    case 'addDistractor': {
      if (!adapter.optionList || adapter.optionList.hasCorrectOption) throw editorError('INVALID_OPERATION');
      const list = item[adapter.optionList.prop];
      if (list.length >= adapter.optionList.max) throw editorError('ITEM_COUNT');
      list.push({ id: randomUUID(), text: '' });
      changed = true;
      break;
    }
    case 'removeDistractor': {
      if (!adapter.optionList || adapter.optionList.hasCorrectOption) throw editorError('INVALID_OPERATION');
      const list = item[adapter.optionList.prop];
      if (list.length <= adapter.optionList.min) throw editorError('ITEM_COUNT');
      const idx = list.findIndex(entry => entry.id === operation.optionId);
      if (idx < 0) throw editorError('INVALID_OPERATION');
      list.splice(idx, 1);
      changed = true;
      break;
    }
  }
  if (changed) {
    markItemContentEdited(item, Boolean(activity.evidence));
  }
  return changed;
}

function applyActivityEdits(activity, operations) {
  assertEditableDraft(activity);
  if (!Array.isArray(operations) || operations.length < 1 || operations.length > 64) throw editorError('INVALID_OPERATION');

  const next = structuredClone(activity);
  let changed = false;
  for (const operation of operations) {
    if (applyOperation(next, operation)) changed = true;
  }
  if (changed) {
    if (next.revision === Number.MAX_SAFE_INTEGER) throw editorError('INVALID_EDITABLE');
    next.revision += 1;
    next.reviewedRevision = null;
  }
  return next;
}

function fragmentSignature(frag) {
  return `${frag.documentName}|${frag.page ?? ''}|${frag.section ?? ''}|${frag.startOffset}|${frag.endOffset}|${frag.excerpt}`;
}

/**
 * Fusiona los fragmentos citados de una regeneración individual en el catálogo de evidencia
 * existente (sin perder los fragmentos ni los IDs de los demás elementos de la actividad).
 */
function mergeEvidenceForReplacedItem(existingEvidence, incomingEvidence, incomingCitedIds, otherReferencedIds) {
  if (!incomingEvidence || !Array.isArray(incomingEvidence.fragments) || incomingEvidence.fragments.length === 0) {
    return { evidence: existingEvidence || null, mappedIds: null };
  }
  const citedList = Array.isArray(incomingCitedIds) ? incomingCitedIds : [];
  const incomingById = new Map(incomingEvidence.fragments.map(frag => [frag.id, frag]));
  const citedFragments = citedList.map(id => incomingById.get(id)).filter(Boolean);

  if (!existingEvidence) {
    const compacted = compactEvidenceCatalogForStorage(incomingEvidence, citedList);
    if (!compacted || !isValidEvidenceEnvelope(compacted)) {
      return { evidence: null, mappedIds: null };
    }
    const validIds = new Set(compacted.fragments.map(f => f.id));
    const mapped = citedList.filter(id => validIds.has(id));
    return { evidence: compacted, mappedIds: mapped };
  }

  const mergedSources = existingEvidence.sources.map(src => ({ ...src }));
  const sourceByName = new Map(mergedSources.map(src => [src.name, src]));
  let maxSourceNum = mergedSources.reduce((max, src) => Math.max(max, Number(src.sourceId.slice(1)) || 0), 0);

  const ensureSourceId = (docName, incomingSource) => {
    const existing = sourceByName.get(docName);
    if (existing) return existing.sourceId;
    if (mergedSources.length >= MAX_EVIDENCE_SOURCES) {
      return mergedSources[0]?.sourceId || 'S1';
    }
    maxSourceNum += 1;
    const created = {
      sourceId: `S${maxSourceNum}`,
      name: docName,
      hasPageInfo: Boolean(incomingSource?.hasPageInfo),
      hasSectionInfo: Boolean(incomingSource?.hasSectionInfo),
      pageCount: Number.isInteger(incomingSource?.pageCount) ? incomingSource.pageCount : null,
      charCount: Number.isInteger(incomingSource?.charCount) ? incomingSource.charCount : 0
    };
    mergedSources.push(created);
    sourceByName.set(docName, created);
    return created.sourceId;
  };

  const mergedFragments = existingEvidence.fragments.map(frag => ({ ...frag }));
  const existingBySig = new Map(mergedFragments.map(frag => [fragmentSignature(frag), frag.id]));
  let maxFragNum = mergedFragments.reduce((max, frag) => Math.max(max, Number(frag.id.slice(1)) || 0), 0);
  const incomingSourceMap = new Map((incomingEvidence.sources || []).map(src => [src.sourceId, src]));

  const mappedIds = [];
  for (const frag of citedFragments) {
    const sig = fragmentSignature(frag);
    let targetId = existingBySig.get(sig);
    if (!targetId) {
      maxFragNum += 1;
      targetId = `E${maxFragNum}`;
      const sourceId = ensureSourceId(frag.documentName, incomingSourceMap.get(frag.sourceId));
      mergedFragments.push({
        ...frag,
        id: targetId,
        sourceId
      });
      existingBySig.set(sig, targetId);
    }
    if (!mappedIds.includes(targetId) && mappedIds.length < MAX_EVIDENCE_PER_ITEM) {
      mappedIds.push(targetId);
    }
  }

  const candidateEnvelope = {
    mode: existingEvidence.mode,
    sources: mergedSources,
    fragments: mergedFragments
  };
  const allReferenced = [...otherReferencedIds, ...mappedIds];
  const compacted = compactEvidenceCatalogForStorage(candidateEnvelope, allReferenced);
  if (!compacted || !isValidEvidenceEnvelope(compacted)) {
    return { evidence: existingEvidence, mappedIds: null };
  }
  const surviving = new Set(compacted.fragments.map(f => f.id));
  return {
    evidence: compacted,
    mappedIds: mappedIds.filter(id => surviving.has(id))
  };
}

/**
 * Reemplaza un único elemento tras aceptar una propuesta de regeneración individual (H5P-46),
 * preservando ID, posición, cambios y evidencias de todos los demás elementos, invalidando
 * reviewedRevision y marcando la evidencia del elemento reemplazado como pendiente de revisión.
 */
function replaceActivityItem(activity, itemId, replacementItem, { incomingEvidence = null, incomingEvidenceIds = null } = {}) {
  assertEditableDraft(activity);
  const next = structuredClone(activity);
  const adapter = getFormatAdapter(next.activityType);
  const position = next.items.findIndex(item => item.id === itemId);
  if (position < 0) throw editorError('ITEM_NOT_FOUND');

  const previous = next.items[position];
  const replaced = structuredClone(replacementItem);
  replaced.id = previous.id;
  delete replaced.reviewed;

  const otherReferencedIds = [];
  next.items.forEach((entry, idx) => {
    if (idx === position || !Array.isArray(entry.evidenceIds)) return;
    for (const id of entry.evidenceIds) otherReferencedIds.push(id);
  });

  if (incomingEvidence && Array.isArray(incomingEvidenceIds) && incomingEvidenceIds.length > 0) {
    const merged = mergeEvidenceForReplacedItem(next.evidence || null, incomingEvidence, incomingEvidenceIds, otherReferencedIds);
    if (merged.evidence) {
      next.evidence = merged.evidence;
    }
    if (Array.isArray(merged.mappedIds) && merged.mappedIds.length > 0) {
      replaced.evidenceIds = merged.mappedIds;
      replaced.evidenceStatus = 'needs_review';
    } else if (next.evidence) {
      const prevIds = Array.isArray(previous.evidenceIds) ? previous.evidenceIds : [];
      replaced.evidenceIds = prevIds;
      replaced.evidenceStatus = prevIds.length > 0 ? 'needs_review' : 'insufficient';
    }
  } else if (next.evidence) {
    const prevIds = Array.isArray(previous.evidenceIds) ? previous.evidenceIds : [];
    const validSet = new Set(next.evidence.fragments.map(f => f.id));
    const keptIds = prevIds.filter(id => validSet.has(id));
    replaced.evidenceIds = keptIds;
    replaced.evidenceStatus = keptIds.length > 0 ? 'needs_review' : 'insufficient';
  } else {
    delete replaced.evidenceIds;
    delete replaced.evidenceStatus;
  }

  assertEditableItem(replaced, adapter, null);
  next.items[position] = replaced;

  if (next.revision === Number.MAX_SAFE_INTEGER) throw editorError('INVALID_EDITABLE');
  next.revision += 1;
  next.reviewedRevision = null;
  assertEditableDraft(next);
  return next;
}

module.exports = {
  applyActivityEdits,
  assertEditableDraft,
  confirmActivityReview,
  getActivityIssues,
  getEvidenceWarnings,
  replaceActivityItem
};
