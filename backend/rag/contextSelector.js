'use strict';

const {
  buildEvidenceMapFromDocuments,
  buildEvidenceMapFromChunks,
  MAX_EVIDENCE_FRAGMENTS
} = require('../evidence');
const { MAX_SOURCE_CHARS } = require('../llmClient');
const { analyzeQueryIntent } = require('./textNormalizer');
const {
  segmentDocumentsForRetrieval,
  buildBm25Index,
  retrieveChunksByBm25,
  selectStratifiedChunks,
  DEFAULT_CHUNK_TARGET_CHARS,
  DEFAULT_CHUNK_MAX_CHARS
} = require('./bm25Retriever');

const RAG_LIMITS = Object.freeze({
  MAX_CONTEXT_CHARS: MAX_SOURCE_CHARS,        // Techo duro vigente (200.000 caracteres)
  DIRECT_FULL_THRESHOLD: 60000,               // Documentos breves: siempre contexto completo
  MAX_DIRECT_RAW_CHARS: 180000,               // Margen para marcadores [E#] dentro de 200.000
  BM25_TARGET_BUDGET_CHARS: 100000,           // Presupuesto objetivo para enfoque temático BM25
  STRATIFIED_TARGET_BUDGET_CHARS: 140000,     // Presupuesto objetivo para cobertura global estratificada
  MAX_SELECTED_CHUNKS: 180,                   // Holgura bajo MAX_EVIDENCE_FRAGMENTS (300)
  CHUNK_TARGET_CHARS: DEFAULT_CHUNK_TARGET_CHARS,
  CHUNK_MAX_CHARS: DEFAULT_CHUNK_MAX_CHARS
});

const CONTEXT_MODES = Object.freeze(['auto', 'global-stratified']);

function computeTotalRawChars(documents) {
  let total = 0;
  for (let i = 0; i < documents.length; i++) {
    const doc = documents[i];
    const text = typeof doc?.fullText === 'string'
      ? doc.fullText
      : (typeof doc?.text === 'string' ? doc.text : '');
    total += text.length;
    if (i > 0) total += 2; // separador "\n\n"
  }
  return total;
}

/**
 * Construye el mapa de evidencia a partir de fragmentos seleccionados asegurando
 * estrictamente que formattedContext.length <= maxContextChars y rawChars <= maxContextChars.
 */
function buildBoundedChunkEvidence(selectedChunks, sources, maxContextChars) {
  let current = [...selectedChunks];
  while (current.length > 0) {
    const evidenceBuild = buildEvidenceMapFromChunks(current, { mode: 'rag-bm25', sources });
    if (evidenceBuild.formattedContext.length <= maxContextChars && evidenceBuild.rawChars <= maxContextChars) {
      return { evidenceBuild, chunks: current };
    }
    if (current.length === 1) {
      const overhead = Math.max(120, evidenceBuild.formattedContext.length - evidenceBuild.rawChars);
      const allowed = Math.max(200, maxContextChars - overhead);
      current = [{ ...current[0], text: current[0].text.slice(0, allowed) }];
      const trimmed = buildEvidenceMapFromChunks(current, { mode: 'rag-bm25', sources });
      return { evidenceBuild: trimmed, chunks: current };
    }
    // Recorta una fracción pequeña desde el centro/final para respetar el techo exacto.
    const dropCount = Math.max(1, Math.ceil(current.length * 0.1));
    current = current.slice(0, current.length - dropCount);
  }
  throw new Error('INVALID_ARGUMENT');
}

function buildSummary({ mode, strategy, reason, totalChars, evidenceBuild, totalFragments, matchedFragments = null, queryTokens = [] }) {
  const uniqueSources = new Set(evidenceBuild.evidence.fragments.map(f => f.sourceId));
  return {
    mode,
    strategy,
    reason,
    totalChars,
    selectedChars: evidenceBuild.rawChars,
    formattedChars: evidenceBuild.formattedContext.length,
    totalDocuments: evidenceBuild.evidence.sources.length,
    coveredDocuments: uniqueSources.size,
    totalFragments,
    selectedFragments: evidenceBuild.evidence.fragments.length,
    ...(matchedFragments !== null ? { matchedFragments } : {}),
    queryTermsCount: queryTokens.length
  };
}

/**
 * Selector híbrido determinista (H5P-31):
 * Decide entre contexto completo, recuperación léxica BM25 (enfoque temático)
 * o muestreo estratificado por documentos/secciones (cobertura global en material extenso),
 * garantizando siempre que el contexto final no supere el presupuesto vigente.
 *
 * @param {Array<object>} documents
 * @param {object} [options]
 */
function selectContextForGeneration(documents, options = {}) {
  if (!Array.isArray(documents) || documents.length === 0) {
    throw new Error('INVALID_ARGUMENT');
  }
  const instructions = typeof options.instructions === 'string' ? options.instructions : '';
  const contextMode = CONTEXT_MODES.includes(options.contextMode) ? options.contextMode : 'auto';
  const maxContextChars = Math.min(
    RAG_LIMITS.MAX_CONTEXT_CHARS,
    Number.isInteger(options.maxContextChars) && options.maxContextChars >= 1000
      ? options.maxContextChars
      : RAG_LIMITS.MAX_CONTEXT_CHARS
  );
  const directFullThreshold = Number.isInteger(options.directFullThreshold) && options.directFullThreshold >= 0
    ? Math.min(options.directFullThreshold, maxContextChars)
    : Math.min(RAG_LIMITS.DIRECT_FULL_THRESHOLD, maxContextChars);
  const maxDirectRawChars = Number.isInteger(options.maxDirectRawChars) && options.maxDirectRawChars > 0
    ? Math.min(options.maxDirectRawChars, maxContextChars)
    : Math.min(RAG_LIMITS.MAX_DIRECT_RAW_CHARS, maxContextChars);
  const bm25BudgetChars = Number.isInteger(options.bm25BudgetChars) && options.bm25BudgetChars >= 500
    ? Math.min(options.bm25BudgetChars, maxContextChars - 500)
    : Math.min(RAG_LIMITS.BM25_TARGET_BUDGET_CHARS, Math.max(500, maxContextChars - 5000));
  const stratifiedBudgetChars = Number.isInteger(options.stratifiedBudgetChars) && options.stratifiedBudgetChars >= 500
    ? Math.min(options.stratifiedBudgetChars, maxContextChars - 500)
    : Math.min(RAG_LIMITS.STRATIFIED_TARGET_BUDGET_CHARS, Math.max(500, maxContextChars - 5000));
  const maxSelectedChunks = Number.isInteger(options.maxSelectedChunks) && options.maxSelectedChunks >= 1
    ? Math.min(options.maxSelectedChunks, MAX_EVIDENCE_FRAGMENTS)
    : RAG_LIMITS.MAX_SELECTED_CHUNKS;

  const totalChars = computeTotalRawChars(documents);
  const intent = analyzeQueryIntent(instructions);

  const tryFullContext = (reason) => {
    const evidenceBuild = buildEvidenceMapFromDocuments(documents, { mode: 'full-context' });
    if (evidenceBuild.formattedContext.length <= maxContextChars && evidenceBuild.rawChars <= maxContextChars) {
      return {
        status: 'ok',
        mode: 'full-context',
        strategy: 'full-context',
        evidenceBuild,
        summary: buildSummary({
          mode: 'full-context',
          strategy: 'full-context',
          reason,
          totalChars,
          evidenceBuild,
          totalFragments: evidenceBuild.evidence.fragments.length,
          queryTokens: intent.queryTokens
        })
      };
    }
    return null;
  };

  // Ruta 1: petición explícita de cobertura global estratificada (ej. reintento tras NO_RELEVANT_CONTEXT).
  if (contextMode === 'global-stratified') {
    if (totalChars <= maxDirectRawChars) {
      const full = tryFullContext('within-direct-budget');
      if (full) return full;
    }
    const { sources, chunks } = segmentDocumentsForRetrieval(documents, {
      targetChars: options.chunkTargetChars || RAG_LIMITS.CHUNK_TARGET_CHARS,
      maxChars: options.chunkMaxChars || RAG_LIMITS.CHUNK_MAX_CHARS
    });
    const selected = selectStratifiedChunks(chunks, sources, {
      maxChars: stratifiedBudgetChars,
      maxChunks: maxSelectedChunks
    });
    const { evidenceBuild } = buildBoundedChunkEvidence(selected, sources, maxContextChars);
    return {
      status: 'ok',
      mode: 'rag-bm25',
      strategy: 'rag-stratified',
      evidenceBuild,
      summary: buildSummary({
        mode: 'rag-bm25',
        strategy: 'rag-stratified',
        reason: 'explicit-global-coverage',
        totalChars,
        evidenceBuild,
        totalFragments: chunks.length,
        queryTokens: intent.queryTokens
      })
    };
  }

  // Ruta 2: material acotado (<= 60.000 chars): conserva contexto completo sin regresiones.
  if (totalChars <= directFullThreshold) {
    const full = tryFullContext('short-material');
    if (full) return full;
  }

  // Ruta 3: material intermedio que cabe en envío directo (<= 180.000 chars) sin enfoque temático específico.
  if (totalChars <= maxDirectRawChars && !intent.isThematic) {
    const full = tryFullContext('global-within-budget');
    if (full) return full;
  }

  // Segmenta documentos en fragmentos con procedencia real para BM25 o muestreo estratificado.
  const { sources, chunks } = segmentDocumentsForRetrieval(documents, {
    targetChars: options.chunkTargetChars || RAG_LIMITS.CHUNK_TARGET_CHARS,
    maxChars: options.chunkMaxChars || RAG_LIMITS.CHUNK_MAX_CHARS
  });

  // Ruta 4: consulta temática -> recuperación léxica BM25 con diversidad por sección.
  if (intent.isThematic) {
    const index = buildBm25Index(chunks);
    const retrieved = retrieveChunksByBm25(index, intent.queryTokens, {
      maxChars: bm25BudgetChars,
      maxChunks: maxSelectedChunks
    });

    if (retrieved.matchedCount > 0 && retrieved.selectedChunks.length > 0) {
      const { evidenceBuild } = buildBoundedChunkEvidence(retrieved.selectedChunks, sources, maxContextChars);
      return {
        status: 'ok',
        mode: 'rag-bm25',
        strategy: 'rag-bm25',
        evidenceBuild,
        summary: buildSummary({
          mode: 'rag-bm25',
          strategy: 'rag-bm25',
          reason: totalChars > maxDirectRawChars ? 'extensive-thematic-bm25' : 'focused-thematic-bm25',
          totalChars,
          evidenceBuild,
          totalFragments: chunks.length,
          matchedFragments: retrieved.matchedCount,
          queryTokens: intent.queryTokens
        })
      };
    }

    // Si todo el corpus cabe intacto en el presupuesto directo, conserva contexto completo como alternativa segura
    // (evita falsos negativos por sinónimos en documentos de tamaño moderado).
    if (totalChars <= maxDirectRawChars) {
      const full = tryFullContext('bm25-no-match-safe-full-context');
      if (full) return full;
    }

    // Material extenso (> presupuesto) sin coincidencias léxicas: informar insuficiencia explícita sin inventar fundamento.
    return {
      status: 'insufficient_match',
      code: 'NO_RELEVANT_CONTEXT',
      summary: {
        mode: 'rag-bm25',
        strategy: 'rag-bm25',
        reason: 'no-lexical-matches',
        totalChars,
        selectedChars: 0,
        formattedChars: 0,
        totalDocuments: sources.length,
        coveredDocuments: 0,
        totalFragments: chunks.length,
        selectedFragments: 0,
        matchedFragments: 0,
        queryTermsCount: intent.queryTokens.length
      }
    };
  }

  // Ruta 5: cobertura global en material extenso (> presupuesto) -> muestreo estratificado por documento y sección.
  const selected = selectStratifiedChunks(chunks, sources, {
    maxChars: stratifiedBudgetChars,
    maxChunks: maxSelectedChunks
  });
  const { evidenceBuild } = buildBoundedChunkEvidence(selected, sources, maxContextChars);
  return {
    status: 'ok',
    mode: 'rag-bm25',
    strategy: 'rag-stratified',
    evidenceBuild,
    summary: buildSummary({
      mode: 'rag-bm25',
      strategy: 'rag-stratified',
      reason: 'extensive-global-stratified',
      totalChars,
      evidenceBuild,
      totalFragments: chunks.length,
      queryTokens: intent.queryTokens
    })
  };
}

module.exports = {
  RAG_LIMITS,
  CONTEXT_MODES,
  computeTotalRawChars,
  selectContextForGeneration
};
