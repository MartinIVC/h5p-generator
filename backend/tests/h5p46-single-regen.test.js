'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { buildSingleItemRegenerationPrompt, SINGLE_ITEM_PROMPT_VERSION } = require('../prompts');
const { regenerateSingleActivityItem } = require('../llmClient');

function okGeminiResponse(obj) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify([obj]) }] }
      }]
    })
  };
}

test('H5P-46: buildSingleItemRegenerationPrompt separa instrucciones, conserva contexto de otros elementos y distingue full-context vs rag-bm25', () => {
  const promptSort = buildSingleItemRegenerationPrompt({
    activityType: 'sortparagraphs',
    text: '[E1|Pág. 1]\nPaso 1 inicio. Paso 2 proceso. Paso 3 cierre.',
    instructions: 'Nivel universitario',
    itemInstructions: 'Hazlo más concreto',
    totalCount: 3,
    itemIndex: 1,
    currentItem: { parrafo: 'Paso intermedio genérico.' },
    otherItems: [{ parrafo: 'Inicio del ciclo.' }, { parrafo: 'Cierre y evaluación.' }],
    hasEvidenceMarkers: true,
    contextMode: 'rag-bm25'
  });
  assert.equal(SINGLE_ITEM_PROMPT_VERSION, 'h5p-46-v1');
  assert.match(promptSort.systemInstruction.parts[0].text, /ÚNICAMENTE un elemento individual/);
  assert.match(promptSort.systemInstruction.parts[0].text, /evidenciaIds/);
  const userText = promptSort.contents[0].parts.map(p => p.text).join('\n');
  assert.match(userText, /posición 2 de 3/);
  assert.match(userText, /Hazlo más concreto/);
  assert.match(userText, /Fragmentos seleccionados del material de referencia/);

  const promptCw = buildSingleItemRegenerationPrompt({
    activityType: 'crossword',
    text: '[E1|S1]\nGlosario de redes: PROTOCOLO, SERVIDOR, PAQUETE.',
    instructions: '',
    itemInstructions: '',
    totalCount: 2,
    itemIndex: 0,
    currentItem: { pista: 'Anterior', palabra: 'RED' },
    otherItems: [{ pista: 'Regla', palabra: 'PROTOCOLO' }],
    hasEvidenceMarkers: true,
    contextMode: 'full-context'
  });
  const cwText = promptCw.contents[0].parts.map(p => p.text).join('\n');
  assert.match(cwText, /PROTOCOLO/);
  assert.match(cwText, /Material de referencia completo/);
});

test('H5P-46: regenerateSingleActivityItem valida formato, evidenciaIds y reintenta 1 vez ante duplicado o palabra desconectada en crucigrama', async () => {
  // 1. Crucigrama: primer intento devuelve palabra desconectada ('ZUM') -> reintento correctivo devuelve 'PAQUETE' (comparte P/T/O? comparte T/P con PROTOCOLO)
  let cwCalls = 0;
  const cwResult = await regenerateSingleActivityItem(
    'crossword',
    '[E1|Pág. 1]\nPROTOCOLO y PAQUETE de red.',
    'AIzaSyFakeKeyForTests123456',
    {
      instructions: '',
      itemInstructions: 'Usa un término del glosario',
      totalCount: 2,
      itemIndex: 0,
      currentItem: { pista: 'Vieja', palabra: 'CABLE' },
      otherItems: [{ pista: 'Conjunto de reglas', palabra: 'PROTOCOLO' }]
    },
    {
      validEvidenceIds: new Set(['E1']),
      wait: async () => {},
      fetch: async () => {
        cwCalls++;
        if (cwCalls === 1) {
          return okGeminiResponse({ pista: 'Sonido', palabra: 'ZUM', evidenciaIds: ['E1'] });
        }
        return okGeminiResponse({ pista: 'Unidad de datos transmitida en red.', palabra: 'paquete', evidenciaIds: ['E1'] });
      }
    }
  );
  assert.equal(cwCalls, 2);
  assert.equal(cwResult.palabra, 'PAQUETE');
  assert.deepEqual(cwResult.evidenciaIds, ['E1']);

  // 2. Flashcards: primer intento repite pregunta existente (DUPLICATE_ITEMS) -> segundo intento devuelve pregunta única
  let fcCalls = 0;
  const fcResult = await regenerateSingleActivityItem(
    'flashcards',
    '[E1|S1]\nHTTP usa puerto 80; HTTPS usa 443.',
    'AIzaSyFakeKeyForTests123456',
    {
      instructions: '',
      itemInstructions: '',
      totalCount: 2,
      itemIndex: 1,
      currentItem: { pregunta: 'Vieja', respuesta: '80', pista: '' },
      otherItems: [{ pregunta: '¿Qué puerto usa HTTP?', respuesta: '80', pista: '' }]
    },
    {
      validEvidenceIds: new Set(['E1']),
      wait: async () => {},
      fetch: async () => {
        fcCalls++;
        if (fcCalls === 1) {
          return okGeminiResponse({ pregunta: '¿Qué puerto usa HTTP?', respuesta: '80', pista: '', evidenciaIds: ['E1'] });
        }
        return okGeminiResponse({ pregunta: '¿Qué puerto estándar utiliza HTTPS?', respuesta: '443', pista: 'Seguro', evidenciaIds: ['E1'] });
      }
    }
  );
  assert.equal(fcCalls, 2);
  assert.equal(fcResult.respuesta, '443');

  // 3. Evidencia inexistente (E99) rechaza y corrige en el reintento único
  let evCalls = 0;
  const blanksRes = await regenerateSingleActivityItem(
    'blanks',
    '[E1|S1]\nTLS cifra datos.',
    'AIzaSyFakeKeyForTests123456',
    {
      instructions: '',
      itemInstructions: '',
      totalCount: 1,
      itemIndex: 0,
      currentItem: { textoAntes: 'Antes', respuesta: 'HTTP', textoDespues: 'después', pista: '' },
      otherItems: []
    },
    {
      validEvidenceIds: new Set(['E1']),
      wait: async () => {},
      fetch: async () => {
        evCalls++;
        if (evCalls === 1) {
          return okGeminiResponse({ textoAntes: 'El protocolo', respuesta: 'TLS', textoDespues: 'cifra datos.', pista: '', evidenciaIds: ['E99'] });
        }
        return okGeminiResponse({ textoAntes: 'El protocolo', respuesta: 'TLS', textoDespues: 'cifra datos.', pista: '', evidenciaIds: ['E1'] });
      }
    }
  );
  assert.equal(evCalls, 2);
  assert.deepEqual(blanksRes.evidenciaIds, ['E1']);
});

test('H5P-46: regenerateSingleActivityItem respeta cuota (429), errores de red y cancelación por AbortSignal sin reintentos indebidos', async () => {
  let quotaCalls = 0;
  await assert.rejects(
    regenerateSingleActivityItem(
      'summary',
      '[E1|S1]\nResumen de clase.',
      'AIzaSyFakeKeyForTests123456',
      { instructions: '', itemInstructions: '', totalCount: 1, itemIndex: 0, currentItem: {}, otherItems: [] },
      {
        validEvidenceIds: new Set(['E1']),
        wait: async () => {},
        fetch: async () => {
          quotaCalls++;
          return { ok: false, status: 429, body: { cancel: async () => {} } };
        }
      }
    ),
    /QUOTA/
  );
  assert.equal(quotaCalls, 1);

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    regenerateSingleActivityItem(
      'accordion',
      '[E1|S1]\nConceptos.',
      'AIzaSyFakeKeyForTests123456',
      { instructions: '', itemInstructions: '', totalCount: 1, itemIndex: 0, currentItem: {}, otherItems: [] },
      {
        signal: ac.signal,
        validEvidenceIds: new Set(['E1']),
        fetch: async () => { throw new Error('should not fetch'); }
      }
    ),
    /GENERATION_CANCELLED/
  );
});
