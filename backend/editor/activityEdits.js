'use strict';

const { randomUUID } = require('node:crypto');
const { EDITABLE_TEXT_LIMITS: limits, optionTextKey } = require('../activityValidation');
const { isValidActivityCount } = require('../prompts');
const {
  EVIDENCE_ID_PATTERN,
  EVIDENCE_STATUSES,
  MAX_EVIDENCE_PER_ITEM,
  isValidEvidenceEnvelope,
  resolveItemEvidence
} = require('../evidence');
const { EDITABLE_ACTIVITY_SCHEMA_VERSION, MAX_EDITABLE_TITLE_LENGTH, normalizeEditableTitle } = require('./editableActivity');

const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const EDITABLE_TYPES = new Set(['questionset', 'multichoice', 'truefalse']);
const CHOICE_TEXT_FIELDS = Object.freeze({ question: limits.question, feedback: limits.feedback });
const TRUE_FALSE_TEXT_FIELDS = Object.freeze({
  statement: limits.question, feedbackOnCorrect: limits.feedback, feedbackOnIncorrect: limits.feedback
});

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

function assertEditableDraft(activity) {
  if (!hasKeys(activity, ['schemaVersion', 'activityId', 'activityType', 'title', 'revision', 'reviewedRevision', 'items'], ['evidence']) ||
      activity.schemaVersion !== EDITABLE_ACTIVITY_SCHEMA_VERSION || !isId(activity.activityId) ||
      !EDITABLE_TYPES.has(activity.activityType) || !isTitle(activity.title) ||
      !Number.isSafeInteger(activity.revision) || activity.revision < 1 ||
      (activity.reviewedRevision !== null && activity.reviewedRevision !== activity.revision) ||
      !Array.isArray(activity.items) || !isValidActivityCount(activity.activityType, activity.items.length) ||
      (Object.hasOwn(activity, 'evidence') && !isValidEvidenceEnvelope(activity.evidence))) {
    throw editorError('INVALID_EDITABLE');
  }

  const itemIds = new Set();
  const isTrueFalse = activity.activityType === 'truefalse';
  const fields = isTrueFalse ? TRUE_FALSE_TEXT_FIELDS : CHOICE_TEXT_FIELDS;
  const required = ['id', ...Object.keys(fields), ...(isTrueFalse ? ['isTrue'] : ['options', 'correctOptionId'])];
  for (const item of activity.items) {
    if (!hasKeys(item, required, ['reviewed', 'evidenceIds', 'evidenceStatus']) || !isId(item.id) || itemIds.has(item.id) ||
        (Object.hasOwn(item, 'reviewed') && typeof item.reviewed !== 'boolean') ||
        (Object.hasOwn(item, 'evidenceIds') && !isValidEvidenceIdList(item.evidenceIds)) ||
        (Object.hasOwn(item, 'evidenceStatus') && !EVIDENCE_STATUSES.includes(item.evidenceStatus)) ||
        !Object.entries(fields).every(([field, limit]) => isText(item[field], limit))) {
      throw editorError('INVALID_EDITABLE');
    }
    itemIds.add(item.id);

    if (isTrueFalse) {
      if (item.isTrue !== null && typeof item.isTrue !== 'boolean') throw editorError('INVALID_EDITABLE');
      continue;
    }

    if (!Array.isArray(item.options) || item.options.length !== 4) throw editorError('INVALID_EDITABLE');
    const optionIds = new Set();
    for (const option of item.options) {
      if (!hasKeys(option, ['id', 'text']) || !isId(option.id) || optionIds.has(option.id) || !isText(option.text, limits.option)) {
        throw editorError('INVALID_EDITABLE');
      }
      optionIds.add(option.id);
    }
    if (item.correctOptionId !== null && !optionIds.has(item.correctOptionId)) throw editorError('INVALID_EDITABLE');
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
  const isTrueFalse = activity.activityType === 'truefalse';
  const fields = isTrueFalse ? TRUE_FALSE_TEXT_FIELDS : CHOICE_TEXT_FIELDS;
  for (const item of activity.items) {
    const itemId = item.id;
    for (const field of Object.keys(fields)) {
      if (!item[field].trim()) issues.push({ itemId, field, code: 'REQUIRED' });
    }
    const answerField = isTrueFalse ? 'isTrue' : 'correctOptionId';
    if (item[answerField] === null) issues.push({ itemId, field: answerField, code: 'REQUIRED' });
    if (isTrueFalse) continue;

    const keys = item.options.map(option => optionTextKey(option.text));
    item.options.forEach((option, index) => {
      const key = keys[index];
      if (!key || keys.indexOf(key) !== keys.lastIndexOf(key)) {
        issues.push({ itemId, optionId: option.id, field: 'text', code: key ? 'DUPLICATE_OPTION' : 'REQUIRED' });
      }
    });
  }
  return issues;
}

function confirmActivityReview(activity) {
  const issues = getActivityIssues(activity);
  if (issues.length) throw editorError('INVALID_CONTENT', issues);
  return { ...activity, reviewedRevision: activity.revision };
}

function newChoiceItem(withEvidence) {
  const item = {
    id: randomUUID(),
    question: '',
    options: Array.from({ length: 4 }, () => ({ id: randomUUID(), text: '' })),
    correctOptionId: null,
    feedback: ''
  };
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
  markItemReviewed: ['itemId', 'reviewed'],
  setItemEvidence: ['itemId', 'evidenceIds'],
  confirmItemEvidence: ['itemId']
});

function applyOperation(activity, operation) {
  const type = operation?.type;
  if (typeof type !== 'string' || !Object.hasOwn(operationKeys, type) ||
      !hasKeys(operation, ['type', ...operationKeys[type]])) throw editorError('INVALID_OPERATION');

  const { items, activityType } = activity;
  if (type === 'setTitle') {
    if (!isTitle(operation.title)) throw editorError('INVALID_OPERATION');
    return replaceField(activity, 'title', normalizeEditableTitle(operation.title));
  }
  if (type === 'addItem') {
    if (activityType !== 'questionset' || !isValidActivityCount(activityType, items.length + 1)) throw editorError('ITEM_COUNT');
    items.push(newChoiceItem(Boolean(activity.evidence)));
    return true;
  }

  const position = items.findIndex(item => item.id === operation.itemId);
  if (position < 0) throw editorError('ITEM_NOT_FOUND');
  const item = items[position];
  if (type === 'removeItem') {
    if (activityType !== 'questionset' || !isValidActivityCount(activityType, items.length - 1)) throw editorError('ITEM_COUNT');
    items.splice(position, 1);
    return true;
  }
  if (type === 'moveItem') {
    const { index } = operation;
    if (activityType !== 'questionset' || !Number.isInteger(index) || index < 0 || index >= items.length) {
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

  const isTrueFalse = activityType === 'truefalse';
  let changed;
  switch (type) {
    case 'setItemText': {
      const fields = isTrueFalse ? TRUE_FALSE_TEXT_FIELDS : CHOICE_TEXT_FIELDS;
      const { field, text } = operation;
      if (typeof field !== 'string' || !Object.hasOwn(fields, field) || !isText(text, fields[field])) {
        throw editorError('INVALID_OPERATION');
      }
      changed = replaceField(item, field, text.trim());
      break;
    }
    case 'setOptionText': {
      const option = item.options?.find(entry => entry.id === operation.optionId);
      if (!option || !isText(operation.text, limits.option)) throw editorError('INVALID_OPERATION');
      changed = replaceField(option, 'text', operation.text.trim());
      break;
    }
    case 'setCorrectOption':
      if (isTrueFalse || (operation.optionId !== null && !item.options.some(option => option.id === operation.optionId))) {
        throw editorError('INVALID_OPERATION');
      }
      changed = replaceField(item, 'correctOptionId', operation.optionId);
      break;
    case 'setTrueFalseAnswer':
      if (!isTrueFalse || (operation.value !== null && typeof operation.value !== 'boolean')) throw editorError('INVALID_OPERATION');
      changed = replaceField(item, 'isTrue', operation.value);
      break;
  }
  if (changed) {
    delete item.reviewed;
    if (Array.isArray(item.evidenceIds) && item.evidenceIds.length > 0) {
      item.evidenceStatus = 'needs_review';
    } else if (activity.evidence) {
      item.evidenceStatus = 'insufficient';
    }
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

module.exports = { applyActivityEdits, assertEditableDraft, confirmActivityReview, getActivityIssues, getEvidenceWarnings };
