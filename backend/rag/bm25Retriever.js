'use strict';

const {
  sanitizeDocumentName,
  sanitizeSection,
  normalizeDocumentSections,
  splitSectionIntoFragments,
  MAX_EXCERPT_CHARS
} = require('../evidence');
const { tokenize } = require('./textNormalizer');

const DEFAULT_CHUNK_TARGET_CHARS = 900;
const DEFAULT_CHUNK_MAX_CHARS = Math.min(1150, MAX_EXCERPT_CHARS);
const BM25_K1 = 1.5;
const BM25_B = 0.75;
const SECTION_DIVERSITY_PENALTY = 0.35;

/**
 * Segmenta documentos ya extraídos por H5P-20 en fragmentos con procedencia exacta,
 * sin alterar el contrato del parser ni inventar páginas.
 * @param {Array<object>} documents
 * @param {{ targetChars?: number, maxChars?: number }} [options]
 */
function segmentDocumentsForRetrieval(documents, {
  targetChars = DEFAULT_CHUNK_TARGET_CHARS,
  maxChars = DEFAULT_CHUNK_MAX_CHARS
} = {}) {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new Error('INVALID_ARGUMENT');
  }
  const safeMax = Math.min(MAX_EXCERPT_CHARS, Math.max(300, maxChars));
  const safeTarget = Math.min(safeMax, Math.max(250, targetChars));

  const sources = [];
  const chunks = [];
  let globalChunkIndex = 0;

  documents.forEach((doc, sourceIndex) => {
    const sourceId = `S${sourceIndex + 1}`;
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

    sources.push({
      sourceId,
      name,
      hasPageInfo,
      hasSectionInfo,
      pageCount: hasPageInfo
        ? (reportedPages || Math.max(...rawSections.map(s => (Number.isInteger(s.page) ? s.page : 0))))
        : null,
      charCount: text.length
    });

    let docFragmentIndex = 0;
    rawSections.forEach((sec, secIdx) => {
      const baseStart = Number.isInteger(sec.startOffset) && sec.startOffset >= 0 ? sec.startOffset : 0;
      const pieces = splitSectionIntoFragments(sec.text, baseStart, safeTarget, safeMax);
      const page = Number.isInteger(sec.page) && sec.page >= 1 ? sec.page : null;
      const section = sanitizeSection(sec.section);
      const sectionKey = page !== null
        ? `${sourceId}::p${page}`
        : (section ? `${sourceId}::sec::${section}` : `${sourceId}::blk::${secIdx}`);

      for (const piece of pieces) {
        const excerpt = piece.text.slice(0, safeMax);
        if (!excerpt.trim()) continue;
        chunks.push({
          chunkIndex: globalChunkIndex++,
          sourceIndex,
          sourceId,
          documentName: name,
          sectionKey,
          fragmentIndex: docFragmentIndex++,
          page,
          section,
          startOffset: piece.startOffset,
          endOffset: piece.endOffset,
          text: excerpt
        });
      }
    });
  });

  return { sources, chunks };
}

/**
 * Construye un índice invertido efímero en memoria para ranking Okapi BM25.
 * @param {Array<object>} chunks
 */
function buildBm25Index(chunks) {
  const N = chunks.length;
  const docFreq = new Map();
  const postings = new Map();
  const docLengths = new Int32Array(N);
  let totalLength = 0;

  for (let i = 0; i < N; i++) {
    const chunk = chunks[i];
    const bodyTokens = tokenize(chunk.text);
    // Refuerza levemente títulos reales de sección/hoja/diapositiva sin mutar el extracto.
    const sectionTokens = chunk.section ? tokenize(chunk.section) : [];
    const tokens = sectionTokens.length > 0 ? [...sectionTokens, ...sectionTokens, ...bodyTokens] : bodyTokens;

    docLengths[i] = tokens.length;
    totalLength += tokens.length;

    const tfMap = new Map();
    for (const token of tokens) {
      tfMap.set(token, (tfMap.get(token) || 0) + 1);
    }
    for (const [term, tf] of tfMap.entries()) {
      docFreq.set(term, (docFreq.get(term) || 0) + 1);
      let list = postings.get(term);
      if (!list) {
        list = [];
        postings.set(term, list);
      }
      list.push({ docIdx: i, tf });
    }
  }

  return {
    chunks,
    totalDocs: N,
    avgDocLength: N > 0 ? totalLength / N : 0,
    docLengths,
    docFreq,
    postings
  };
}

/**
 * Puntúa todos los fragmentos contra una lista de términos normalizados usando Okapi BM25.
 * @param {object} index
 * @param {string[]} queryTokens
 * @returns {Array<{ chunkIndex: number, score: number, matchedTerms: number }>}
 */
function scoreBm25(index, queryTokens) {
  if (!index || index.totalDocs === 0 || !Array.isArray(queryTokens) || queryTokens.length === 0) {
    return [];
  }
  const uniqueTerms = Array.from(new Set(queryTokens));
  const scores = new Float64Array(index.totalDocs);
  const termHits = new Int32Array(index.totalDocs);
  const avgdl = index.avgDocLength || 1;
  const N = index.totalDocs;

  for (const term of uniqueTerms) {
    const list = index.postings.get(term);
    if (!list || list.length === 0) continue;
    const df = index.docFreq.get(term) || 0;
    // Variante no negativa de Robertson-Sparck Jones / Lucene.
    const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
    for (let i = 0; i < list.length; i++) {
      const { docIdx, tf } = list[i];
      const dl = index.docLengths[docIdx] || 1;
      const denom = tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgdl));
      scores[docIdx] += idf * ((tf * (BM25_K1 + 1)) / denom);
      termHits[docIdx] += 1;
    }
  }

  const ranked = [];
  for (let i = 0; i < N; i++) {
    if (scores[i] > 0) {
      ranked.push({
        chunkIndex: i,
        score: scores[i],
        matchedTerms: termHits[i]
      });
    }
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.matchedTerms !== a.matchedTerms) return b.matchedTerms - a.matchedTerms;
    return a.chunkIndex - b.chunkIndex;
  });

  return ranked;
}

/**
 * Selecciona fragmentos relevantes por BM25 con diversificación suave por sección
 * para respetar consultas multi-tema sin exceder presupuesto de caracteres ni fragmentos.
 * Devuelve los fragmentos en orden de lectura natural (documento, offset).
 */
function retrieveChunksByBm25(index, queryTokens, {
  maxChars = 100000,
  maxChunks = 160,
  diversityPenalty = SECTION_DIVERSITY_PENALTY
} = {}) {
  const ranked = scoreBm25(index, queryTokens);
  if (ranked.length === 0) {
    return { matchedCount: 0, selectedChunks: [], topScore: 0 };
  }

  // Re-ranking iterativo ligero penalizando saturación de una misma sección.
  const pool = ranked.slice(0, Math.max(maxChunks * 3, 240));
  const used = new Set();
  const sectionCounts = new Map();
  const picked = [];
  let charsUsed = 0;

  while (picked.length < maxChunks && used.size < pool.length) {
    let bestEntry = null;
    let bestEffective = -1;

    for (let i = 0; i < pool.length; i++) {
      const entry = pool[i];
      if (used.has(entry.chunkIndex)) continue;
      const chunk = index.chunks[entry.chunkIndex];
      if (charsUsed > 0 && charsUsed + chunk.text.length > maxChars) continue;
      const countInSection = sectionCounts.get(chunk.sectionKey) || 0;
      const effective = entry.score / (1 + diversityPenalty * countInSection);
      if (effective > bestEffective) {
        bestEffective = effective;
        bestEntry = entry;
      }
    }

    if (!bestEntry) break;
    used.add(bestEntry.chunkIndex);
    const chunk = index.chunks[bestEntry.chunkIndex];
    if (charsUsed === 0 && chunk.text.length > maxChars) {
      picked.push({ ...chunk, text: chunk.text.slice(0, maxChars) });
      charsUsed += maxChars;
      break;
    }
    picked.push(chunk);
    charsUsed += chunk.text.length;
    sectionCounts.set(chunk.sectionKey, (sectionCounts.get(chunk.sectionKey) || 0) + 1);
  }

  picked.sort((a, b) => (a.sourceIndex - b.sourceIndex) || (a.startOffset - b.startOffset) || (a.chunkIndex - b.chunkIndex));
  return {
    matchedCount: ranked.length,
    selectedChunks: picked,
    topScore: ranked[0].score
  };
}

/**
 * Muestreo estratificado determinista para cobertura global en materiales extensos:
 * reparte el presupuesto proporcionalmente entre documentos y muestrea a lo largo
 * de todas sus secciones/bloques posicionales para evitar concentrarse en el inicio.
 */
function selectStratifiedChunks(chunks, sources, {
  maxChars = 140000,
  maxChunks = 180
} = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0) return [];
  const totalCharsAll = chunks.reduce((sum, ch) => sum + ch.text.length, 0);
  if (totalCharsAll <= maxChars && chunks.length <= maxChunks) {
    return [...chunks];
  }

  // Agrupa fragmentos por documento.
  const byDoc = new Map();
  for (const ch of chunks) {
    let list = byDoc.get(ch.sourceIndex);
    if (!list) {
      list = [];
      byDoc.set(ch.sourceIndex, list);
    }
    list.push(ch);
  }

  const docEntries = Array.from(byDoc.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([sourceIndex, list]) => ({
      sourceIndex,
      chunks: list,
      chars: list.reduce((sum, ch) => sum + ch.text.length, 0)
    }));

  const targetTotalChunks = Math.min(maxChunks, chunks.length);
  const quotas = new Map();
  let assigned = 0;

  // Garantiza al menos 1 fragmento por documento cuando hay espacio suficiente.
  for (const doc of docEntries) {
    const base = targetTotalChunks >= docEntries.length ? 1 : 0;
    quotas.set(doc.sourceIndex, Math.min(doc.chunks.length, base));
    assigned += quotas.get(doc.sourceIndex);
  }

  const remainingSlots = Math.max(0, targetTotalChunks - assigned);
  if (remainingSlots > 0 && totalCharsAll > 0) {
    const fractional = [];
    let distributed = 0;
    for (const doc of docEntries) {
      const current = quotas.get(doc.sourceIndex);
      const room = doc.chunks.length - current;
      if (room <= 0) continue;
      const exact = (doc.chars / totalCharsAll) * remainingSlots;
      const whole = Math.min(room, Math.floor(exact));
      quotas.set(doc.sourceIndex, current + whole);
      distributed += whole;
      fractional.push({ sourceIndex: doc.sourceIndex, frac: exact - Math.floor(exact), room: room - whole });
    }
    fractional.sort((a, b) => (b.frac - a.frac) || (a.sourceIndex - b.sourceIndex));
    let left = remainingSlots - distributed;
    for (const item of fractional) {
      if (left <= 0) break;
      if (item.room <= 0) continue;
      quotas.set(item.sourceIndex, quotas.get(item.sourceIndex) + 1);
      left--;
    }
    // Si algún documento llegó a su tope y sobran cupos, reparte al resto con espacio libre.
    while (left > 0) {
      let progress = false;
      for (const doc of docEntries) {
        if (left <= 0) break;
        const cur = quotas.get(doc.sourceIndex);
        if (cur < doc.chunks.length) {
          quotas.set(doc.sourceIndex, cur + 1);
          left--;
          progress = true;
        }
      }
      if (!progress) break;
    }
  }

  // Dentro de cada documento, muestrea uniformemente a través de sus secciones o segmentos posicionales.
  const candidatePool = [];
  for (const doc of docEntries) {
    const quota = quotas.get(doc.sourceIndex) || 0;
    if (quota <= 0) continue;
    const list = doc.chunks;
    if (quota >= list.length) {
      candidatePool.push(...list);
      continue;
    }

    // Construye grupos por sección real si hay múltiples secciones; si no, usa distribución uniforme por índice.
    const sectionOrder = [];
    const sectionGroups = new Map();
    for (const ch of list) {
      if (!sectionGroups.has(ch.sectionKey)) {
        sectionOrder.push(ch.sectionKey);
        sectionGroups.set(ch.sectionKey, []);
      }
      sectionGroups.get(ch.sectionKey).push(ch);
    }

    if (sectionOrder.length > 1 && sectionOrder.length <= quota * 2) {
      // Toma rondas espaciadas cubriendo todas las secciones reales.
      const pickedIndices = new Set();
      if (quota < sectionOrder.length) {
        // Muestrea `quota` secciones distribuidas de principio a fin.
        for (let i = 0; i < quota; i++) {
          const secIdx = Math.min(sectionOrder.length - 1, Math.floor(((i + 0.5) * sectionOrder.length) / quota));
          const group = sectionGroups.get(sectionOrder[secIdx]);
          const ch = group[0];
          if (ch && !pickedIndices.has(ch.chunkIndex)) {
            pickedIndices.add(ch.chunkIndex);
            candidatePool.push(ch);
          }
        }
      } else {
        // Al menos 1 fragmento de cada sección y el resto espaciado proporcionalmente.
        const secCursors = new Map(sectionOrder.map(key => [key, 0]));
        let count = 0;
        let round = 0;
        while (count < quota) {
          let addedInRound = false;
          for (const key of sectionOrder) {
            if (count >= quota) break;
            const group = sectionGroups.get(key);
            const usedInGroup = secCursors.get(key);
            if (usedInGroup >= group.length) continue;
            // En ronda 0 toma el primero; en rondas siguientes distribuye en el resto del grupo.
            const idx = round === 0
              ? 0
              : Math.min(group.length - 1, Math.floor(((usedInGroup) * group.length) / Math.max(2, Math.ceil(quota / sectionOrder.length))));
            let chosen = group[idx];
            if (pickedIndices.has(chosen.chunkIndex)) {
              chosen = group.find(item => !pickedIndices.has(item.chunkIndex));
            }
            if (chosen) {
              pickedIndices.add(chosen.chunkIndex);
              candidatePool.push(chosen);
              secCursors.set(key, usedInGroup + 1);
              count++;
              addedInRound = true;
            }
          }
          round++;
          if (!addedInRound) break;
        }
      }
    } else {
      // Muestreo uniformemente espaciado de principio a fin del documento.
      const pickedLocal = new Set();
      for (let i = 0; i < quota; i++) {
        const idx = quota === 1
          ? 0
          : Math.min(list.length - 1, Math.round((i * (list.length - 1)) / (quota - 1)));
        if (!pickedLocal.has(idx)) {
          pickedLocal.add(idx);
          candidatePool.push(list[idx]);
        }
      }
    }
  }

  // Ajusta estrictamente al presupuesto de caracteres preservando distribución por documento.
  candidatePool.sort((a, b) => (a.sourceIndex - b.sourceIndex) || (a.startOffset - b.startOffset) || (a.chunkIndex - b.chunkIndex));
  let totalChars = candidatePool.reduce((sum, ch) => sum + ch.text.length, 0);
  if (totalChars <= maxChars) {
    return candidatePool;
  }

  // Si excede maxChars por fragmentos particularmente largos, reduce de forma espaciada manteniendo al menos 1 por documento.
  const kept = [...candidatePool];
  const docCounts = new Map();
  for (const ch of kept) docCounts.set(ch.sourceIndex, (docCounts.get(ch.sourceIndex) || 0) + 1);

  let dropCursor = kept.length - 1;
  while (totalChars > maxChars && kept.length > 1) {
    // Busca desde el cursor algún fragmento cuyo documento aún tenga > 1 fragmento; si todos tienen 1, recorta el último.
    let dropIdx = -1;
    for (let step = 0; step < kept.length; step++) {
      const idx = (dropCursor - step + kept.length) % kept.length;
      if ((docCounts.get(kept[idx].sourceIndex) || 0) > 1) {
        dropIdx = idx;
        break;
      }
    }
    if (dropIdx < 0) dropIdx = kept.length - 1;
    const [removed] = kept.splice(dropIdx, 1);
    totalChars -= removed.text.length;
    docCounts.set(removed.sourceIndex, Math.max(0, (docCounts.get(removed.sourceIndex) || 1) - 1));
    dropCursor = Math.max(0, dropIdx - 2);
  }

  if (kept.length === 1 && kept[0].text.length > maxChars) {
    kept[0] = { ...kept[0], text: kept[0].text.slice(0, maxChars) };
  }

  return kept;
}

module.exports = {
  DEFAULT_CHUNK_TARGET_CHARS,
  DEFAULT_CHUNK_MAX_CHARS,
  BM25_K1,
  BM25_B,
  segmentDocumentsForRetrieval,
  buildBm25Index,
  scoreBm25,
  retrieveChunksByBm25,
  selectStratifiedChunks
};
