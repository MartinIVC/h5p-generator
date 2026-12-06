'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const JSZip = require('jszip');

const {
  normalizeText,
  lightStemSpanish,
  tokenize,
  analyzeQueryIntent
} = require('../rag/textNormalizer');
const {
  segmentDocumentsForRetrieval,
  buildBm25Index,
  scoreBm25,
  retrieveChunksByBm25,
  selectStratifiedChunks
} = require('../rag/bm25Retriever');
const {
  RAG_LIMITS,
  selectContextForGeneration
} = require('../rag/contextSelector');
const { extractDocumentFromBuffer } = require('../chunker');
const { buildActivityPrompt, RAG_CONTEXT_INSTRUCTION } = require('../prompts');
const { MAX_SOURCE_CHARS } = require('../llmClient');
const { createDocumentInspection } = require('../../frontend/ipc/documentInspection');
const { createH5PGeneration } = require('../../frontend/ipc/h5pGeneration');
const { createH5PEditor } = require('../../frontend/ipc/h5pEditor');
const { registerH5PIpcHandlers } = require('../../frontend/ipc/h5pHandlers');
const { AcademicStorage } = require('../storage');

function createSender() {
  const emitter = new EventEmitter();
  emitter.isDestroyed = () => false;
  return emitter;
}

function makeTopicBlock(topicTitle, topicBody, repeat = 1) {
  const paragraphs = [];
  for (let i = 0; i < repeat; i++) {
    paragraphs.push(`Seccion ${topicTitle} parte ${i + 1}. ${topicBody}`);
  }
  return paragraphs.join('\n\n');
}

test('H5P-31 CA-3: normalización léxica en español, plurales y detección de intención temática vs global', () => {
  assert.equal(normalizeText('Cifrado y Recuperación de Árboles'), 'cifrado y recuperacion de arboles');
  assert.equal(lightStemSpanish('matrices'), 'matriz');
  assert.equal(lightStemSpanish('copias'), 'copia');
  assert.equal(lightStemSpanish('arboles'), 'arbol');
  assert.equal(lightStemSpanish('servidores'), 'servidor');

  const tokens = tokenize('Las copias de seguridad y los árboles binarios protegen la información.');
  assert.ok(tokens.includes('copia'));
  assert.ok(tokens.includes('seguridad'));
  assert.ok(tokens.includes('arbol'));
  assert.ok(tokens.includes('binario'));
  assert.ok(!tokens.includes('las'));
  assert.ok(!tokens.includes('de'));

  // Instrucciones vacías o puramente estilísticas -> no temáticas (global)
  assert.equal(analyzeQueryIntent('').isThematic, false);
  assert.equal(analyzeQueryIntent('Genera preguntas de dificultad intermedia para estudiantes universitarios.').isThematic, false);
  assert.equal(analyzeQueryIntent('Evaluación global de todo el material con tono claro y conciso.').isThematic, false);

  // Instrucción temática específica -> detecta tokens de tema sin ruido pedagógico
  const thematic = analyzeQueryIntent('Enfócate en copias de seguridad, cifrado asimétrico y recuperación ante desastres.');
  assert.equal(thematic.isThematic, true);
  assert.ok(thematic.queryTokens.includes('copia'));
  assert.ok(thematic.queryTokens.includes('cifrado'));
  assert.ok(thematic.queryTokens.includes('asimetrico'));
  assert.ok(thematic.queryTokens.includes('recuperacion'));
  assert.ok(!thematic.queryTokens.includes('enfoca'));
});

test('H5P-31 CA-1/CA-2: selector determinista elige contexto completo para docs cortos y conserva procedencia real en fragmentos', async () => {
  const mdText = '# Unidad 1: Redes\n\nTCP garantiza entrega ordenada mediante acuses de recibo.\n\n# Unidad 2: Cifrado\n\nAES es un algoritmo simétrico de bloques.';
  const mdDoc = await extractDocumentFromBuffer(Buffer.from(mdText, 'utf8'), 'apuntes.md');
  const txtDoc = await extractDocumentFromBuffer(Buffer.from('Las copias de seguridad periódicas previenen pérdida de datos.', 'utf8'), 'notas.txt');

  // Documento breve con instrucción temática: sigue usando full-context sin regresiones
  const shortSelection = selectContextForGeneration([mdDoc, txtDoc], {
    instructions: 'Preguntas sobre cifrado AES y redes TCP.'
  });
  assert.equal(shortSelection.status, 'ok');
  assert.equal(shortSelection.mode, 'full-context');
  assert.equal(shortSelection.strategy, 'full-context');
  assert.equal(shortSelection.summary.reason, 'short-material');
  assert.equal(shortSelection.evidenceBuild.evidence.mode, 'full-context');
  assert.ok(shortSelection.evidenceBuild.evidence.fragments.some(f => f.section === 'Unidad 2: Cifrado' && f.page === null));
  assert.ok(shortSelection.evidenceBuild.evidence.fragments.every(f => f.page === null));

  // Segmentación directa preserva metadatos reales sin inventar páginas
  const segmented = segmentDocumentsForRetrieval([mdDoc, txtDoc]);
  assert.equal(segmented.sources.length, 2);
  assert.equal(segmented.sources[0].hasSectionInfo, true);
  assert.equal(segmented.sources[0].hasPageInfo, false);
  assert.equal(segmented.sources[1].hasPageInfo, false);
  assert.ok(segmented.chunks.every(c => c.page === null && c.startOffset >= 0 && c.endOffset >= c.startOffset));
});

test('H5P-31 CA-3/CA-4: BM25 prioriza el tema solicitado, diversifica en consultas multi-tema y evita temas ajenos', () => {
  const docs = [
    {
      name: 'unidad-seguridad.md',
      extension: '.md',
      fullText: [
        '# Copias de seguridad',
        makeTopicBlock('Respaldos', 'Las copias de seguridad incrementales reducen la ventana de respaldo y facilitan la recuperación ante desastres mediante pruebas periódicas de restauración.', 25),
        '# Cifrado simétrico',
        makeTopicBlock('Cifrado', 'El cifrado simétrico AES utiliza la misma clave secreta para cifrar y descifrar bloques de datos en reposo con alta eficiencia en CPU.', 25),
        '# Botánica aplicada',
        makeTopicBlock('Botanica', 'La fotosíntesis en plantas vasculares convierte energía lumínica en compuestos orgánicos mediante clorofila en los cloroplastos.', 30),
        '# Gastronomía regional',
        makeTopicBlock('Gastronomia', 'La fermentación lenta de harinas integrales modifica la textura y acidez de las masas artesanales tradicionales.', 30)
      ].join('\n\n')
    }
  ];

  // Corpus > 60k chars con consulta temática de 2 temas específicos
  const selection = selectContextForGeneration(docs, {
    instructions: 'Enfócate exclusivamente en copias de seguridad y cifrado AES.',
    directFullThreshold: 2000,
    bm25BudgetChars: 8000,
    maxSelectedChunks: 10
  });

  assert.equal(selection.status, 'ok');
  assert.equal(selection.mode, 'rag-bm25');
  assert.equal(selection.strategy, 'rag-bm25');
  assert.ok(selection.summary.formattedChars <= MAX_SOURCE_CHARS);

  const sections = new Set(selection.evidenceBuild.evidence.fragments.map(f => f.section));
  assert.ok(sections.has('Copias de seguridad'), 'Debe cubrir el primer tema solicitado');
  assert.ok(sections.has('Cifrado simétrico'), 'Debe cubrir el segundo tema solicitado');
  assert.ok(!sections.has('Botánica aplicada'), 'No debe mezclar temas ajenos cuando hay enfoque temático');
  assert.ok(!sections.has('Gastronomía regional'), 'No debe mezclar temas ajenos cuando hay enfoque temático');

  // Reproducibilidad determinista del ranking
  const segmented = segmentDocumentsForRetrieval(docs);
  const idx = buildBm25Index(segmented.chunks);
  const r1 = retrieveChunksByBm25(idx, tokenize('copias de seguridad y cifrado'), { maxChars: 6000, maxChunks: 8 });
  const r2 = retrieveChunksByBm25(idx, tokenize('copias de seguridad y cifrado'), { maxChars: 6000, maxChunks: 8 });
  assert.deepEqual(
    r1.selectedChunks.map(c => c.chunkIndex),
    r2.selectedChunks.map(c => c.chunkIndex)
  );
  assert.ok(scoreBm25(idx, tokenize('clorofila fotosintesis'))[0].score > 0);
});

test('H5P-31 CA-1/CA-4: corpus extenso (>250.000 chars) aplica muestreo estratificado multi-documento y nunca supera 200.000 chars', () => {
  const topics = [
    { name: 'doc1-algoritmos.md', heading: 'Algoritmos de ordenamiento', body: 'Quicksort divide el arreglo mediante un pivote y logra complejidad promedio O(n log n) en memoria principal.' },
    { name: 'doc2-redes.md', heading: 'Protocolos de transporte', body: 'TCP controla congestión con ventana deslizante y retransmisión selectiva de segmentos perdidos en la red.' },
    { name: 'doc3-bd.md', heading: 'Normalización relacional', body: 'La tercera forma normal elimina dependencias transitivas entre atributos no clave en esquemas relacionales.' },
    { name: 'doc4-so.md', heading: 'Planificación de procesos', body: 'El planificador Round Robin asigna cuantos de tiempo iguales a procesos listos para evitar inanición.' }
  ];

  const docs = topics.map(t => ({
    name: t.name,
    extension: '.md',
    fullText: [
      `# ${t.heading} - Inicio`,
      makeTopicBlock(`${t.heading} inicio`, t.body, 140),
      `# ${t.heading} - Desarrollo`,
      makeTopicBlock(`${t.heading} medio`, `${t.body} Aplicaciones prácticas en ingeniería.`, 140),
      `# ${t.heading} - Cierre`,
      makeTopicBlock(`${t.heading} cierre`, `${t.body} Síntesis final de la unidad.`, 140)
    ].join('\n\n')
  }));

  const rawTotal = docs.reduce((sum, d) => sum + d.fullText.length, 0);
  assert.ok(rawTotal > 250000, `Corpus debe superar 250k chars (actual: ${rawTotal})`);

  const selection = selectContextForGeneration(docs, { instructions: '' });
  assert.equal(selection.status, 'ok');
  assert.equal(selection.mode, 'rag-bm25');
  assert.equal(selection.strategy, 'rag-stratified');
  assert.equal(selection.summary.reason, 'extensive-global-stratified');
  assert.ok(selection.evidenceBuild.rawChars <= MAX_SOURCE_CHARS);
  assert.ok(selection.evidenceBuild.formattedContext.length <= MAX_SOURCE_CHARS);

  // Cobertura pedagógica equilibrada: todos los documentos y etapas (inicio y cierre) representados
  const coveredDocs = new Set(selection.evidenceBuild.evidence.fragments.map(f => f.documentName));
  assert.equal(coveredDocs.size, 4, 'Debe cubrir los 4 documentos del corpus extenso');

  const sections = new Set(selection.evidenceBuild.evidence.fragments.map(f => f.section));
  for (const t of topics) {
    assert.ok(sections.has(`${t.heading} - Inicio`), `Falta inicio de ${t.name}`);
    assert.ok(sections.has(`${t.heading} - Cierre`), `Falta cierre de ${t.name} (no debe truncar al inicio)`);
  }

  // Verifica selectStratifiedChunks directamente bajo presupuesto estricto
  const segmented = segmentDocumentsForRetrieval(docs);
  const tight = selectStratifiedChunks(segmented.chunks, segmented.sources, { maxChars: 12000, maxChunks: 20 });
  assert.ok(tight.length <= 20);
  assert.ok(tight.reduce((sum, c) => sum + c.text.length, 0) <= 12000);
  assert.equal(new Set(tight.map(c => c.documentName)).size, 4);
});

test('H5P-31 CA-4: sin coincidencias en material extenso devuelve NO_RELEVANT_CONTEXT y permite cobertura global explícita; en material acotado hace respaldo seguro a full-context', () => {
  const baseBody = 'La termodinámica clásica estudia energía interna, entalpía, trabajo mecánico y ciclos de Carnot en sistemas cerrados.';

  // 1. Material intermedio (<= 180k) con sinónimo/término ausente -> respaldo seguro a full-context
  const mediumDoc = [{
    name: 'termodinamica-media.txt',
    extension: '.txt',
    fullText: makeTopicBlock('Termodinamica', baseBody, 450) // ~70k chars
  }];
  assert.ok(mediumDoc[0].fullText.length > RAG_LIMITS.DIRECT_FULL_THRESHOLD);
  assert.ok(mediumDoc[0].fullText.length < RAG_LIMITS.MAX_DIRECT_RAW_CHARS);

  const safeFallback = selectContextForGeneration(mediumDoc, {
    instructions: 'Enfócate en mecánica cuántica relativista y bosones de Higgs.'
  });
  assert.equal(safeFallback.status, 'ok');
  assert.equal(safeFallback.mode, 'full-context');
  assert.equal(safeFallback.summary.reason, 'bm25-no-match-safe-full-context');

  // 2. Material extenso (> 200k) con tema ausente -> NO_RELEVANT_CONTEXT sin inventar fundamento
  const largeDoc = [{
    name: 'termodinamica-extensa.txt',
    extension: '.txt',
    fullText: makeTopicBlock('Termodinamica', baseBody, 1600) // > 240k chars
  }];
  assert.ok(largeDoc[0].fullText.length > MAX_SOURCE_CHARS);

  const noMatch = selectContextForGeneration(largeDoc, {
    instructions: 'Enfócate en mitología nórdica y literatura medieval islandesa.'
  });
  assert.equal(noMatch.status, 'insufficient_match');
  assert.equal(noMatch.code, 'NO_RELEVANT_CONTEXT');
  assert.equal(noMatch.summary.matchedFragments, 0);

  // 3. Reintento explícito con contextMode: 'global-stratified' sí genera con cobertura estratificada
  const explicitGlobal = selectContextForGeneration(largeDoc, {
    instructions: 'Enfócate en mitología nórdica y literatura medieval islandesa.',
    contextMode: 'global-stratified'
  });
  assert.equal(explicitGlobal.status, 'ok');
  assert.equal(explicitGlobal.strategy, 'rag-stratified');
  assert.equal(explicitGlobal.summary.reason, 'explicit-global-coverage');
  assert.ok(explicitGlobal.evidenceBuild.formattedContext.length <= MAX_SOURCE_CHARS);
});

test('H5P-31 CA-5/CA-6: prompts distinguen full-context y rag-bm25, IPC valida contextMode y cancela ragWorker limpiamente', async () => {
  // 1. Prompt full-context vs rag-bm25
  const fullPrompt = buildActivityPrompt({
    activityType: 'questionset',
    text: '[E1|S1]\nTexto base.',
    instructions: '',
    count: 2,
    hasEvidenceMarkers: true,
    contextMode: 'full-context'
  });
  assert.doesNotMatch(fullPrompt.systemInstruction.parts[0].text, /selección acotada/);
  assert.match(fullPrompt.contents[0].parts[2].text, /^Material de referencia completo/);

  const ragPrompt = buildActivityPrompt({
    activityType: 'flashcards',
    text: '[E1|S1]\nFragmento recuperado.',
    instructions: 'Cifrado',
    count: 2,
    hasEvidenceMarkers: true,
    contextMode: 'rag-bm25'
  });
  assert.ok(ragPrompt.systemInstruction.parts[0].text.includes(RAG_CONTEXT_INSTRUCTION));
  assert.match(ragPrompt.contents[0].parts[2].text, /^Fragmentos seleccionados del material de referencia/);

  // 2. Validación estricta de contextMode en h5pHandlers.js
  const handlers = new Map();
  const ipcMain = { handle: (ch, fn) => handlers.set(ch, fn) };
  let receivedPayload = null;
  registerH5PIpcHandlers(
    ipcMain,
    () => true,
    { inspect: async () => ({ status: 'ok' }), release: async () => ({ status: 'ok' }) },
    {
      generateH5P: async (req) => { receivedPayload = req; return { status: 'ok' }; },
      cancelGeneration: async () => ({ status: 'ok', cancelled: false }),
      saveH5PFile: async () => ({ status: 'cancelled' }),
      prepareReviewed: async () => ({ status: 'ok' })
    },
    {}
  );
  const validId = randomUUID();
  const invalidModeRes = await handlers.get('h5p:generate')({}, {
    documentIds: [validId],
    activityType: 'flashcards',
    questionCount: 2,
    instructions: '',
    contextMode: 'vector-db'
  });
  assert.equal(invalidModeRes.status, 'error');
  assert.equal(invalidModeRes.code, 'INVALID_ARGUMENT');

  const validModeRes = await handlers.get('h5p:generate')({}, {
    documentIds: [validId],
    activityType: 'flashcards',
    questionCount: 2,
    instructions: '',
    contextMode: 'global-stratified'
  });
  assert.equal(validModeRes.status, 'ok');
  assert.equal(receivedPayload.contextMode, 'global-stratified');

  // 3. Cancelación durante ragWorker libera busy y no llama a Gemini
  let terminated = false;
  class HangingRagWorker extends EventEmitter {
    terminate() {
      terminated = true;
      setImmediate(() => this.emit('exit', 1));
      return Promise.resolve(1);
    }
  }
  const owner = createSender();
  const bigText = makeTopicBlock('Tema', 'Contenido extenso para activar ragWorker en prueba de cancelación.', 1400);
  let geminiCalled = false;
  const fakeSessionId = randomUUID();
  const fakeSession = { id: fakeSessionId, draftId: 'draft-hang', courseId: 'unassigned', busy: false };
  const genWithHang = createH5PGeneration({
    inspection: { getDocument: () => ({ name: 'grande.txt', fullText: bigText, text: bigText, extension: '.txt', sections: [] }) },
    storage: { getApiKey: () => 'AIza-test' },
    RagWorkerClass: HangingRagWorker,
    editor: {
      getSession: (_s, sid) => sid === fakeSessionId ? fakeSession : null,
      setSessionBusy: (_s, sid, busy) => { if (sid === fakeSessionId) fakeSession.busy = busy; }
    },
    generate: async () => { geminiCalled = true; return []; }
  });

  const pending = genWithHang.generateH5P({
    documentIds: [validId],
    activityType: 'flashcards',
    questionCount: 2,
    instructions: '',
    sessionId: fakeSessionId
  }, { sender: owner });
  await new Promise(resolve => setTimeout(resolve, 10));
  const cancelRes = await genWithHang.cancelGeneration({}, { sender: owner });
  assert.equal(cancelRes.status, 'ok');
  assert.equal(cancelRes.cancelled, true);
  const result = await pending;
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'GENERATION_CANCELLED');
  assert.equal(terminated, true);
  assert.equal(geminiCalled, false);
});

test('H5P-31 integración extremo a extremo: corpus > 230.000 chars con ragWorker real, editor H5P-30, trazabilidad H5P-37 y .h5p limpio', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'h5p31-e2e-'));
  try {
    const storage = new AcademicStorage(path.join(tmpDir, 'academic_store.json'));
    const course = storage.saveCourse({ name: 'Seguridad Informática', code: 'INF-310' });
    const draft = storage.saveDraft({ courseId: course.id, courseName: course.name, prompt: '', activityType: 'questionset', questionCount: 1, files: [] });

    const extensiveMarkdown = [
      '# Unidad 1: Arquitectura de computadores',
      makeTopicBlock('Arquitectura', 'Los procesadores segmentados ejecutan múltiples etapas de instrucción de forma paralela en el pipeline.', 950),
      '# Unidad 2: Criptografía aplicada',
      makeTopicBlock('Criptografia', 'Las firmas digitales con curvas elípticas garantizan autenticidad e integridad criptográfica mediante claves públicas y privadas.', 950)
    ].join('\n\n');
    assert.ok(extensiveMarkdown.length > 230000);

    const inspection = createDocumentInspection();
    const owner = createSender();
    const inspected = await inspection.inspect(
      { name: 'curso-extenso.md', bytes: new Uint8Array(Buffer.from(extensiveMarkdown, 'utf8')) },
      { sender: owner }
    );
    assert.equal(inspected.status, 'ok');
    assert.equal(inspected.characterCount, extensiveMarkdown.length);

    const editor = createH5PEditor({ storage, editorialDir: path.join(tmpDir, 'editorial') });
    const opened = await editor.openEditor({ draftId: draft.id }, { sender: owner });
    assert.equal(opened.status, 'ok');

    let lastGeneratedPromptText = '';
    let lastContextMode = '';
    let generateCalls = 0;
    const generation = createH5PGeneration({
      inspection,
      storage: { getApiKey: () => 'AIza-test-key' },
      editor,
      generate: async (text, _key, _instructions, _count, opts) => {
        generateCalls++;
        lastGeneratedPromptText = text;
        lastContextMode = opts.contextMode;
        const firstId = Array.from(opts.validEvidenceIds)[0];
        return [{
          pregunta: '¿Qué garantizan las firmas digitales con curvas elípticas?',
          opciones: ['Autenticidad e integridad', 'Compresión sin pérdida', 'Enrutamiento físico', 'Paginación virtual'],
          respuestaCorrecta: 'Autenticidad e integridad',
          retroalimentacion: 'Las firmas digitales verifican autenticidad e integridad mediante pares de claves.',
          evidenciaIds: [firstId]
        }];
      }
    });

    // 1. Consulta sin coincidencias léxicas en corpus extenso -> NO_RELEVANT_CONTEXT sin llamar a Gemini
    const noMatchRes = await generation.generateH5P({
      documentIds: [inspected.documentId],
      activityType: 'questionset',
      questionCount: 1,
      instructions: 'Enfócate en arqueología mesopotámica y escritura cuneiforme.',
      sessionId: opened.sessionId
    }, { sender: owner });
    assert.equal(noMatchRes.status, 'error');
    assert.equal(noMatchRes.code, 'NO_RELEVANT_CONTEXT');
    assert.equal(generateCalls, 0);

    // 2. Consulta temática real -> ragWorker + BM25 + evidencia H5P-37 mode='rag-bm25'
    const bm25Res = await generation.generateH5P({
      documentIds: [inspected.documentId],
      activityType: 'questionset',
      questionCount: 1,
      instructions: 'Enfócate en firmas digitales y curvas elípticas.',
      title: 'Criptografía aplicada',
      sessionId: opened.sessionId
    }, { sender: owner });
    assert.equal(bm25Res.status, 'ok');
    assert.equal(bm25Res.kind, 'editable');
    assert.equal(lastContextMode, 'rag-bm25');
    assert.ok(lastGeneratedPromptText.length <= MAX_SOURCE_CHARS);
    assert.equal(bm25Res.contextSummary.strategy, 'rag-bm25');
    assert.equal(bm25Res.activity.evidence.mode, 'rag-bm25');
    assert.ok(bm25Res.activity.evidence.fragments.every(f => f.section === 'Unidad 2: Criptografía aplicada'));

    // 3. Exportación revisada produce .h5p limpio sin extractos ni evidenciaIds
    const directOutPath = path.join(tmpDir, 'criptografia-final.h5p');
    storage.getApiKey = () => 'AIza-test-key';
    const generationWithSave = createH5PGeneration({
      inspection,
      storage,
      editor,
      dialog: { showSaveDialog: async () => ({ canceled: false, filePath: directOutPath }) },
      BrowserWindow: { fromWebContents: () => ({}) },
      app: { getPath: () => tmpDir },
      generate: async (_text, _key, _instructions, _count, opts) => {
        const firstId = Array.from(opts.validEvidenceIds)[0];
        return [{
          pregunta: '¿Qué garantiza la firma digital?',
          opciones: ['Autenticidad e integridad', 'Latencia cero', 'Compresión', 'Paginación'],
          respuestaCorrecta: 'Autenticidad e integridad',
          retroalimentacion: 'Garantiza autenticidad e integridad.',
          evidenciaIds: [firstId]
        }];
      }
    });
    const gen2 = await generationWithSave.generateH5P({
      documentIds: [inspected.documentId],
      activityType: 'questionset',
      questionCount: 1,
      instructions: 'Enfócate en firmas digitales.',
      title: 'Firma digital',
      sessionId: opened.sessionId
    }, { sender: owner });
    assert.equal(gen2.status, 'ok');
    const prep2 = await generationWithSave.prepareReviewed({
      sessionId: opened.sessionId,
      expectedRevision: gen2.activity.revision
    }, { sender: owner });
    assert.equal(prep2.status, 'ok');
    const save2 = await generationWithSave.saveH5PFile({
      packageId: prep2.packageId,
      suggestedName: 'firma-digital',
      courseId: course.id
    }, { sender: owner });
    assert.equal(save2.status, 'ok');
    assert.equal(save2.fileSaved, true);

    const zip = await JSZip.loadAsync(fs.readFileSync(directOutPath));
    const contentJson = await zip.file('content/content.json').async('string');
    assert.doesNotMatch(contentJson, /evidenciaIds|evidenceIds|curvas elípticas|pipeline/i);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
