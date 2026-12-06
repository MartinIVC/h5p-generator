'use strict';

const EVIDENCE_ID_PATTERN = /^E[1-9]\d{0,3}$/;
const SOURCE_ID_PATTERN = /^S[1-9]\d{0,2}$/;
const EVIDENCE_MODES = Object.freeze(['full-context', 'rag-bm25']);
const EVIDENCE_STATUSES = Object.freeze(['linked', 'needs_review', 'insufficient']);
const MAX_EVIDENCE_SOURCES = 20;
const MAX_EVIDENCE_FRAGMENTS = 300;
const MAX_EXCERPT_CHARS = 1200;
const MAX_EVIDENCE_PER_ITEM = 5;
const MAX_EVIDENCE_BYTES = 450 * 1024;
const TARGET_FRAGMENT_CHARS = 750;

function hasPlainKeys(value, required, optional = []) {
  return Boolean(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    required.every(key => Object.hasOwn(value, key)) &&
    Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function sanitizeDocumentName(raw) {
  if (typeof raw !== 'string') return 'Documento';
  const cleaned = raw.replace(/[\\/\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 255) : 'Documento';
}

function sanitizeSection(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned ? cleaned.slice(0, 160) : null;
}

function findSplitBoundary(text, start, targetEnd, hardEnd) {
  if (hardEnd >= text.length) return text.length;
  const slice = text.slice(start, hardEnd);
  const minPos = Math.max(120, Math.floor((targetEnd - start) * 0.55));

  // Prioriza salto de línea o fin de oración cerca del objetivo.
  for (let i = Math.min(slice.length - 1, targetEnd - start + 140); i >= minPos; i--) {
    const ch = slice[i];
    if (ch === '\n') return start + i + 1;
    if ((ch === '.' || ch === '?' || ch === '!') && (i + 1 >= slice.length || /\s/.test(slice[i + 1]))) {
      return start + i + 1;
    }
  }
  for (let i = slice.length - 1; i >= minPos; i--) {
    if (/\s/.test(slice[i])) return start + i + 1;
  }
  return hardEnd;
}

function splitLongBlock(blockText, blockStartOffset, targetChars, maxChars) {
  const pieces = [];
  let cursor = 0;
  while (cursor < blockText.length) {
    while (cursor < blockText.length && /\s/.test(blockText[cursor])) cursor++;
    if (cursor >= blockText.length) break;
    const remaining = blockText.length - cursor;
    if (remaining <= maxChars) {
      const trimmed = blockText.slice(cursor).trimEnd();
      if (trimmed) {
        pieces.push({
          text: trimmed,
          startOffset: blockStartOffset + cursor,
          endOffset: blockStartOffset + cursor + trimmed.length
        });
      }
      break;
    }
    const targetEnd = Math.min(blockText.length, cursor + targetChars);
    const hardEnd = Math.min(blockText.length, cursor + maxChars);
    const splitAt = findSplitBoundary(blockText, cursor, targetEnd, hardEnd);
    const rawPiece = blockText.slice(cursor, splitAt);
    const trimmed = rawPiece.trimEnd();
    if (trimmed) {
      pieces.push({
        text: trimmed,
        startOffset: blockStartOffset + cursor,
        endOffset: blockStartOffset + cursor + trimmed.length
      });
    }
    cursor = splitAt;
  }
  return pieces;
}

function splitSectionIntoFragments(sectionText, baseStartOffset, targetChars = TARGET_FRAGMENT_CHARS, maxChars = MAX_EXCERPT_CHARS) {
  if (typeof sectionText !== 'string' || !sectionText.trim()) return [];
  const paragraphs = [];
  const regex = /[^\n]+(?:\n(?!\n)[^\n]+)*/g;
  let match;
  while ((match = regex.exec(sectionText)) !== null) {
    const trimmed = match[0].trim();
    if (!trimmed) continue;
    const leadSpaces = match[0].indexOf(trimmed);
    const startOffset = baseStartOffset + match.index + leadSpaces;
    paragraphs.push({ text: trimmed, startOffset, endOffset: startOffset + trimmed.length });
  }
  if (paragraphs.length === 0) {
    return splitLongBlock(sectionText.trim(), baseStartOffset, targetChars, maxChars);
  }

  const fragments = [];
  let current = null;

  const pushCurrent = () => {
    if (!current) return;
    fragments.push(current);
    current = null;
  };

  for (const para of paragraphs) {
    if (para.text.length > maxChars) {
      pushCurrent();
      for (const piece of splitLongBlock(para.text, para.startOffset, targetChars, maxChars)) {
        fragments.push(piece);
      }
      continue;
    }
    if (!current) {
      current = { ...para };
      continue;
    }
    const combinedLength = current.text.length + 2 + para.text.length;
    if (combinedLength <= targetChars) {
      current = {
        text: `${current.text}\n\n${para.text}`,
        startOffset: current.startOffset,
        endOffset: para.endOffset
      };
    } else {
      pushCurrent();
      current = { ...para };
    }
  }
  pushCurrent();
  return fragments;
}

function formatFragmentMarker(fragment) {
  const parts = [fragment.id, fragment.sourceId];
  if (fragment.page !== null) parts.push(`p.${fragment.page}`);
  if (fragment.section) parts.push(fragment.section.slice(0, 60));
  return `[${parts.join('|')}]`;
}

function formatContextWithEvidence(sources, fragments) {
  const headerLines = sources.map(src => `${src.sourceId}: ${JSON.stringify(src.name)}`);
  const bodyBlocks = fragments.map(fragment => `${formatFragmentMarker(fragment)}\n${fragment.excerpt}`);
  return `Fuentes de referencia:\n${headerLines.join('\n')}\n\nFragmentos numerados:\n${bodyBlocks.join('\n\n')}`;
}

function extractMarkdownSectionsFromText(fullText) {
  if (typeof fullText !== 'string' || !fullText.trim()) return [];
  const headingRegex = /^(?:\s{0,3})#{1,6}\s+(.+?)\s*#*\s*$/gm;
  const matches = [];
  let match;
  while ((match = headingRegex.exec(fullText)) !== null) {
    matches.push({ index: match.index, title: sanitizeSection(match[1]) });
  }
  if (matches.length === 0) return [];

  const sections = [];
  if (matches[0].index > 0) {
    const preRaw = fullText.slice(0, matches[0].index);
    const preTrim = preRaw.trim();
    if (preTrim) {
      const lead = preRaw.indexOf(preTrim);
      sections.push({ text: preTrim, page: null, section: null, startOffset: lead, endOffset: lead + preTrim.length });
    }
  }
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : fullText.length;
    const rawSlice = fullText.slice(start, end);
    const trimmed = rawSlice.trim();
    if (!trimmed) continue;
    const lead = rawSlice.indexOf(trimmed);
    sections.push({
      text: trimmed,
      page: null,
      section: matches[i].title,
      startOffset: start + lead,
      endOffset: start + lead + trimmed.length
    });
  }
  return sections;
}

function normalizeDocumentSections(doc, text, name) {
  const rawSections = Array.isArray(doc?.sections) ? doc.sections : [];
  if (rawSections.length > 0) {
    const mapped = [];
    for (const sec of rawSections) {
      if (!sec || typeof sec !== 'object') continue;
      // Contrato H5P-20: { kind: 'page'|'sheet'|'slide', index, label, startOffset, endOffset, characterCount }
      if (typeof sec.kind === 'string' && Number.isInteger(sec.startOffset) && Number.isInteger(sec.endOffset)) {
        const slice = text.slice(sec.startOffset, sec.endOffset).trim();
        if (!slice) continue;
        const page = sec.kind === 'page' && Number.isInteger(sec.index) && sec.index >= 1 ? sec.index : null;
        let section = null;
        if (sec.kind === 'sheet') {
          const cleanLabel = sanitizeSection(sec.label);
          section = cleanLabel ? (/^Hoja\b/i.test(cleanLabel) ? cleanLabel : `Hoja: ${cleanLabel}`) : null;
        } else if (sec.kind === 'slide') {
          section = sanitizeSection(sec.label) || (Number.isInteger(sec.index) ? `Diapositiva ${sec.index}` : null);
        } else if (sec.kind !== 'page') {
          section = sanitizeSection(sec.label);
        }
        mapped.push({
          text: slice,
          page,
          section,
          startOffset: sec.startOffset,
          endOffset: sec.endOffset
        });
        continue;
      }
      // Contrato directo usado en pruebas sintéticas: { text, page, section, startOffset, endOffset }
      if (typeof sec.text === 'string' && sec.text.trim()) {
        const trimmed = sec.text.trim();
        const startOffset = Number.isInteger(sec.startOffset) && sec.startOffset >= 0 ? sec.startOffset : 0;
        const endOffset = Number.isInteger(sec.endOffset) && sec.endOffset >= startOffset
          ? sec.endOffset
          : startOffset + trimmed.length;
        mapped.push({
          text: trimmed,
          page: Number.isInteger(sec.page) && sec.page >= 1 ? sec.page : null,
          section: sanitizeSection(sec.section),
          startOffset,
          endOffset
        });
      }
    }
    if (mapped.length > 0) return mapped;
  }

  const ext = typeof doc?.extension === 'string' ? doc.extension.toLowerCase() : '';
  if (ext === '.md' || ext === 'md' || /\.md$/i.test(name)) {
    const mdSections = extractMarkdownSectionsFromText(text);
    if (mdSections.length > 0) return mdSections;
  }

  const trimmed = text.trim();
  return trimmed ? [{ text: trimmed, page: null, section: null, startOffset: 0, endOffset: trimmed.length }] : [];
}

function buildEvidenceMapFromDocuments(documents, { mode = 'full-context', targetChars = TARGET_FRAGMENT_CHARS } = {}) {
  if (!Array.isArray(documents) || documents.length === 0 || documents.length > MAX_EVIDENCE_SOURCES) {
    throw new Error('INVALID_ARGUMENT');
  }
  const effectiveMode = EVIDENCE_MODES.includes(mode) ? mode : 'full-context';

  const normalizedDocs = documents.map((doc, idx) => {
    const text = typeof doc?.fullText === 'string'
      ? doc.fullText
      : (typeof doc?.text === 'string' ? doc.text : '');
    const name = sanitizeDocumentName(doc?.name || doc?.fileName);
    const rawSections = normalizeDocumentSections(doc, text, name);
    const reportedPages = Number.isInteger(doc?.numPages) && doc.numPages >= 1
      ? doc.numPages
      : (Number.isInteger(doc?.metadata?.pageCount) && doc.metadata.pageCount >= 1 ? doc.metadata.pageCount : null);
    const hasPageInfo = rawSections.some(sec => Number.isInteger(sec.page) && sec.page >= 1);
    const hasSectionInfo = rawSections.some(sec => Boolean(sanitizeSection(sec.section)));
    return {
      sourceId: `S${idx + 1}`,
      name,
      text,
      sections: rawSections,
      hasPageInfo,
      hasSectionInfo,
      pageCount: hasPageInfo ? (reportedPages || Math.max(...rawSections.map(s => (Number.isInteger(s.page) ? s.page : 0)))) : null,
      charCount: text.length
    };
  });

  const rawChars = normalizedDocs.reduce((sum, d) => sum + d.charCount, 0);
  // Ajusta el tamaño objetivo para mantener el conteo de fragmentos acotado en documentos extensos.
  let effectiveTarget = Math.min(MAX_EXCERPT_CHARS, Math.max(300, targetChars));
  if (rawChars > effectiveTarget * 220) {
    effectiveTarget = Math.min(MAX_EXCERPT_CHARS, Math.ceil(rawChars / 220));
  }

  const sources = normalizedDocs.map(doc => ({
    sourceId: doc.sourceId,
    name: doc.name,
    hasPageInfo: doc.hasPageInfo,
    hasSectionInfo: doc.hasSectionInfo,
    pageCount: doc.pageCount,
    charCount: doc.charCount
  }));

  const fragments = [];
  let seq = 0;
  let truncatedByCount = false;

  for (const doc of normalizedDocs) {
    let docFragmentIndex = 0;
    for (const sec of doc.sections) {
      const baseStart = Number.isInteger(sec.startOffset) && sec.startOffset >= 0 ? sec.startOffset : 0;
      const pieces = splitSectionIntoFragments(sec.text, baseStart, effectiveTarget, MAX_EXCERPT_CHARS);
      const page = Number.isInteger(sec.page) && sec.page >= 1 ? sec.page : null;
      const section = sanitizeSection(sec.section);
      for (const piece of pieces) {
        if (fragments.length >= MAX_EVIDENCE_FRAGMENTS) {
          truncatedByCount = true;
          break;
        }
        seq++;
        fragments.push({
          id: `E${seq}`,
          sourceId: doc.sourceId,
          documentName: doc.name,
          fragmentIndex: docFragmentIndex++,
          page,
          section,
          startOffset: piece.startOffset,
          endOffset: piece.endOffset,
          excerpt: piece.text.slice(0, MAX_EXCERPT_CHARS)
        });
      }
      if (truncatedByCount) break;
    }
    if (truncatedByCount) break;
  }

  const formattedContext = formatContextWithEvidence(sources, fragments);
  const validIds = new Set(fragments.map(fragment => fragment.id));
  const evidence = {
    mode: effectiveMode,
    sources,
    fragments,
    ...(truncatedByCount ? { poolTruncated: true } : {})
  };

  return {
    evidence,
    formattedContext,
    validIds,
    rawChars,
    poolTruncated: truncatedByCount
  };
}

/**
 * Construye el mapa local de evidencia a partir de fragmentos recuperados
 * (interfaz directa para el futuro recuperador BM25 de H5P-31).
 */
function buildEvidenceMapFromChunks(chunks, { mode = 'rag-bm25', sources = null } = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error('INVALID_ARGUMENT');
  }
  const effectiveMode = EVIDENCE_MODES.includes(mode) ? mode : 'rag-bm25';
  const sourceByName = new Map();
  const normalizedSources = [];

  if (Array.isArray(sources)) {
    sources.slice(0, MAX_EVIDENCE_SOURCES).forEach((src, idx) => {
      const name = sanitizeDocumentName(src?.name);
      const sourceId = typeof src?.sourceId === 'string' && SOURCE_ID_PATTERN.test(src.sourceId)
        ? src.sourceId
        : `S${idx + 1}`;
      const record = {
        sourceId,
        name,
        hasPageInfo: Boolean(src?.hasPageInfo),
        hasSectionInfo: Boolean(src?.hasSectionInfo),
        pageCount: Number.isInteger(src?.pageCount) && src.pageCount >= 1 ? src.pageCount : null,
        charCount: Number.isInteger(src?.charCount) && src.charCount >= 0 ? src.charCount : 0
      };
      sourceByName.set(name, record);
      normalizedSources.push(record);
    });
  }

  const fragments = [];
  const docCounters = new Map();
  let truncatedByCount = false;

  for (const chunk of chunks) {
    const rawText = typeof chunk?.text === 'string' ? chunk.text.trim() : '';
    if (!rawText) continue;
    if (fragments.length >= MAX_EVIDENCE_FRAGMENTS) {
      truncatedByCount = true;
      break;
    }
    const documentName = sanitizeDocumentName(chunk?.documentName || chunk?.name);
    let sourceRec = sourceByName.get(documentName);
    if (!sourceRec) {
      if (normalizedSources.length >= MAX_EVIDENCE_SOURCES) {
        truncatedByCount = true;
        break;
      }
      sourceRec = {
        sourceId: `S${normalizedSources.length + 1}`,
        name: documentName,
        hasPageInfo: false,
        hasSectionInfo: false,
        pageCount: null,
        charCount: 0
      };
      sourceByName.set(documentName, sourceRec);
      normalizedSources.push(sourceRec);
    }

    const page = Number.isInteger(chunk?.page) && chunk.page >= 1 ? chunk.page : null;
    const section = sanitizeSection(chunk?.section);
    if (page !== null) {
      sourceRec.hasPageInfo = true;
      if (sourceRec.pageCount === null || page > sourceRec.pageCount) sourceRec.pageCount = page;
    }
    if (section !== null) sourceRec.hasSectionInfo = true;

    const excerpt = rawText.slice(0, MAX_EXCERPT_CHARS);
    const startOffset = Number.isInteger(chunk?.startOffset) && chunk.startOffset >= 0 ? chunk.startOffset : 0;
    const endOffset = Number.isInteger(chunk?.endOffset) && chunk.endOffset >= startOffset
      ? chunk.endOffset
      : startOffset + excerpt.length;
    if (endOffset > sourceRec.charCount) sourceRec.charCount = endOffset;

    const fragmentIndex = Number.isInteger(chunk?.fragmentIndex) && chunk.fragmentIndex >= 0
      ? chunk.fragmentIndex
      : (docCounters.get(sourceRec.sourceId) || 0);
    docCounters.set(sourceRec.sourceId, fragmentIndex + 1);

    fragments.push({
      id: `E${fragments.length + 1}`,
      sourceId: sourceRec.sourceId,
      documentName,
      fragmentIndex,
      page,
      section,
      startOffset,
      endOffset,
      excerpt
    });
  }

  if (fragments.length === 0) throw new Error('INVALID_ARGUMENT');

  const formattedContext = formatContextWithEvidence(normalizedSources, fragments);
  const validIds = new Set(fragments.map(fragment => fragment.id));
  const evidence = {
    mode: effectiveMode,
    sources: normalizedSources,
    fragments,
    ...(truncatedByCount ? { poolTruncated: true } : {})
  };

  return {
    evidence,
    formattedContext,
    validIds,
    rawChars: fragments.reduce((sum, f) => sum + f.excerpt.length, 0),
    poolTruncated: truncatedByCount
  };
}

function compactEvidenceCatalogForStorage(evidence, referencedIds = [], maxBytes = MAX_EVIDENCE_BYTES) {
  if (!evidence || !Array.isArray(evidence.fragments) || evidence.fragments.length === 0) return null;
  const refSet = new Set(Array.isArray(referencedIds) ? referencedIds : []);
  const referenced = [];
  const unreferenced = [];
  evidence.fragments.forEach((fragment, order) => {
    if (refSet.has(fragment.id)) referenced.push({ fragment, order });
    else unreferenced.push({ fragment, order });
  });

  const base = {
    mode: evidence.mode,
    sources: evidence.sources,
    fragments: []
  };

  const selected = [];
  let truncated = Boolean(evidence.poolTruncated);

  const tryAdd = (entry) => {
    if (selected.length >= MAX_EVIDENCE_FRAGMENTS) {
      truncated = true;
      return false;
    }
    const candidate = {
      ...base,
      fragments: [...selected, entry].sort((a, b) => a.order - b.order).map(item => item.fragment),
      ...(truncated ? { poolTruncated: true } : {})
    };
    const byteSize = Buffer.byteLength(JSON.stringify(candidate), 'utf8');
    if (byteSize > maxBytes) {
      truncated = true;
      return false;
    }
    selected.push(entry);
    return true;
  };

  for (const entry of referenced) {
    tryAdd(entry);
  }
  for (const entry of unreferenced) {
    tryAdd(entry);
  }

  const orderedFragments = selected.sort((a, b) => a.order - b.order).map(item => item.fragment);
  const compacted = {
    mode: evidence.mode,
    sources: evidence.sources,
    fragments: orderedFragments
  };
  if (truncated || orderedFragments.length < evidence.fragments.length) {
    compacted.poolTruncated = true;
  }
  return compacted;
}

function isValidEvidenceEnvelope(evidence) {
  if (!hasPlainKeys(evidence, ['mode', 'sources', 'fragments'], ['poolTruncated'])) return false;
  if (!EVIDENCE_MODES.includes(evidence.mode)) return false;
  if (Object.hasOwn(evidence, 'poolTruncated') && typeof evidence.poolTruncated !== 'boolean') return false;
  if (!Array.isArray(evidence.sources) || evidence.sources.length < 1 || evidence.sources.length > MAX_EVIDENCE_SOURCES) {
    return false;
  }
  const sourceIds = new Set();
  for (const src of evidence.sources) {
    if (!hasPlainKeys(src, ['sourceId', 'name', 'hasPageInfo', 'hasSectionInfo', 'pageCount', 'charCount'])) return false;
    if (typeof src.sourceId !== 'string' || !SOURCE_ID_PATTERN.test(src.sourceId) || sourceIds.has(src.sourceId)) return false;
    if (typeof src.name !== 'string' || !src.name.trim() || src.name.length > 255 || /[\\/\x00-\x1f\x7f]/.test(src.name)) return false;
    if (typeof src.hasPageInfo !== 'boolean' || typeof src.hasSectionInfo !== 'boolean') return false;
    if (src.pageCount !== null && (!Number.isInteger(src.pageCount) || src.pageCount < 1)) return false;
    if (!Number.isInteger(src.charCount) || src.charCount < 0) return false;
    sourceIds.add(src.sourceId);
  }

  if (!Array.isArray(evidence.fragments) || evidence.fragments.length < 1 || evidence.fragments.length > MAX_EVIDENCE_FRAGMENTS) {
    return false;
  }
  const fragmentIds = new Set();
  for (const frag of evidence.fragments) {
    if (!hasPlainKeys(frag, ['id', 'sourceId', 'documentName', 'fragmentIndex', 'page', 'section', 'startOffset', 'endOffset', 'excerpt'])) {
      return false;
    }
    if (typeof frag.id !== 'string' || !EVIDENCE_ID_PATTERN.test(frag.id) || fragmentIds.has(frag.id)) return false;
    if (typeof frag.sourceId !== 'string' || !sourceIds.has(frag.sourceId)) return false;
    if (typeof frag.documentName !== 'string' || !frag.documentName.trim() || frag.documentName.length > 255 || /[\\/\x00-\x1f\x7f]/.test(frag.documentName)) {
      return false;
    }
    if (!Number.isInteger(frag.fragmentIndex) || frag.fragmentIndex < 0) return false;
    if (frag.page !== null && (!Number.isInteger(frag.page) || frag.page < 1)) return false;
    if (frag.section !== null && (typeof frag.section !== 'string' || !frag.section.trim() || frag.section.length > 160 || /[\x00-\x1f\x7f]/.test(frag.section))) {
      return false;
    }
    if (!Number.isInteger(frag.startOffset) || frag.startOffset < 0 ||
        !Number.isInteger(frag.endOffset) || frag.endOffset < frag.startOffset) {
      return false;
    }
    if (typeof frag.excerpt !== 'string' || !frag.excerpt.trim() || frag.excerpt.length > MAX_EXCERPT_CHARS) {
      return false;
    }
    fragmentIds.add(frag.id);
  }

  return Buffer.byteLength(JSON.stringify(evidence), 'utf8') <= MAX_EVIDENCE_BYTES;
}

function resolveItemEvidence(item, evidence) {
  const hasCatalog = Boolean(evidence && Array.isArray(evidence.fragments) && evidence.fragments.length > 0);
  const ids = Array.isArray(item?.evidenceIds) ? item.evidenceIds : [];
  if (!hasCatalog) {
    return {
      hasCatalog: false,
      status: item?.evidenceStatus || 'insufficient',
      validFragments: [],
      invalidIds: [...ids]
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
  if (!EVIDENCE_STATUSES.includes(status)) {
    status = validFragments.length > 0 ? 'linked' : 'insufficient';
  }
  if (validFragments.length === 0) status = 'insufficient';
  return { hasCatalog: true, status, validFragments, invalidIds };
}

function summarizePackageItemForTraceability(activityType, item, index) {
  const pick = (value) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : `Elemento ${index + 1}`);
  switch (activityType) {
    case 'questionset':
    case 'multichoice':
    case 'singlechoiceset':
    case 'flashcards':
      return pick(item?.pregunta);
    case 'truefalse':
      return pick(item?.afirmacion);
    case 'blanks':
      return pick([item?.textoAntes, item?.respuesta ? `[${item.respuesta}]` : '', item?.textoDespues].filter(Boolean).join(' '));
    case 'dragtext':
      return pick([item?.textoAntes, item?.palabra ? `[${item.palabra}]` : '', item?.textoDespues].filter(Boolean).join(' '));
    case 'summary':
      return pick(item?.afirmacionCorrecta);
    case 'sortparagraphs':
      return pick(item?.parrafo);
    case 'crossword':
      return pick(item?.palabra ? `${item.palabra} — ${item.pista || ''}` : item?.pista);
    case 'findthewords':
      return pick(item?.palabra);
    case 'accordion':
      return pick(item?.titulo);
    default:
      return `Elemento ${index + 1}`;
  }
}

function buildReadOnlyTraceability(activityType, items, evidenceByIndex, evidence) {
  if (!evidence || !Array.isArray(items)) return null;
  const byId = new Map(evidence.fragments.map(frag => [frag.id, frag]));
  const itemEvidence = items.map((item, index) => {
    const rawIds = Array.isArray(evidenceByIndex?.[index]) ? evidenceByIndex[index] : [];
    const validIds = [];
    const invalidIds = [];
    const fragments = [];
    for (const id of rawIds) {
      const frag = byId.get(id);
      if (frag) {
        validIds.push(id);
        fragments.push(frag);
      } else {
        invalidIds.push(id);
      }
    }
    return {
      index,
      summary: summarizePackageItemForTraceability(activityType, item, index),
      evidenceIds: validIds,
      invalidIds,
      status: validIds.length > 0 ? 'linked' : 'insufficient',
      fragments
    };
  });
  return {
    mode: evidence.mode,
    sources: evidence.sources,
    fragments: evidence.fragments,
    ...(evidence.poolTruncated ? { poolTruncated: true } : {}),
    itemEvidence
  };
}

module.exports = {
  EVIDENCE_ID_PATTERN,
  SOURCE_ID_PATTERN,
  EVIDENCE_MODES,
  EVIDENCE_STATUSES,
  MAX_EVIDENCE_SOURCES,
  MAX_EVIDENCE_FRAGMENTS,
  MAX_EXCERPT_CHARS,
  MAX_EVIDENCE_PER_ITEM,
  MAX_EVIDENCE_BYTES,
  TARGET_FRAGMENT_CHARS,
  sanitizeDocumentName,
  sanitizeSection,
  normalizeDocumentSections,
  splitSectionIntoFragments,
  buildEvidenceMapFromDocuments,
  buildEvidenceMapFromChunks,
  compactEvidenceCatalogForStorage,
  isValidEvidenceEnvelope,
  resolveItemEvidence,
  buildReadOnlyTraceability
};
