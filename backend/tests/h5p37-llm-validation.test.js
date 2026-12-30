'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  generateQuestionsFromChunk,
  generateActivityFromChunk,
  activitySchema,
  validateActivityItemsWithEvidence
} = require('../llmClient');
const { ACTIVITY_SPECS } = require('../prompts');
const { buildEvidenceMapFromDocuments } = require('../evidence');

function geminiJson(items) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      candidates: [{
        finishReason: 'STOP',
        content: { parts: [{ text: JSON.stringify(items) }] }
      }]
    })
  };
}

test('H5P-37 CA-2: activitySchema exige evidenciaIds en los 12 formatos solo cuando withEvidence es true', () => {
  for (const type of Object.keys(ACTIVITY_SPECS)) {
    const plain = activitySchema(type, ACTIVITY_SPECS[type].minCount);
    assert.equal(plain.items.required.includes('evidenciaIds'), false, `${type} sin evidencia`);
    assert.equal(plain.items.properties.evidenciaIds, undefined, `${type} sin evidencia`);

    const withEv = activitySchema(type, ACTIVITY_SPECS[type].minCount, { withEvidence: true });
    assert.equal(withEv.items.required.includes('evidenciaIds'), true, `${type} con evidencia`);
    assert.equal(withEv.items.properties.evidenciaIds.minItems, 1, `${type} minItems`);
  }
});

test('H5P-37 CA-2: valida evidenciaIds existentes y rechaza referencias inexistentes o vacías con reintento correctivo único', async () => {
  const built = buildEvidenceMapFromDocuments([
    { name: 'fisica.txt', text: 'La segunda ley de Newton establece que la fuerza neta es igual a masa por aceleracion.' }
  ]);
  const validItem = {
    pregunta: '¿Qué relaciona la segunda ley de Newton?',
    opciones: ['Fuerza, masa y aceleración', 'Carga y voltaje', 'Presión y volumen', 'Trabajo y calor'],
    respuestaCorrecta: 'Fuerza, masa y aceleración',
    retroalimentacion: 'Según el material, F = m * a.',
    evidenciaIds: ['E1']
  };

  // Intento 1 devuelve ID inexistente (E99); el reintento correctivo recibe diagnóstico y corrige a E1.
  const calls = [];
  const res = await generateQuestionsFromChunk(built.formattedContext, 'AIzaSyFakeKeyForTests123456', 'Nivel universitario', 1, {
    activityType: 'questionset',
    validEvidenceIds: built.validIds,
    wait: async () => {},
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      if (calls.length === 1) {
        return geminiJson([{ ...validItem, evidenciaIds: ['E99'] }]);
      }
      return geminiJson([validItem]);
    }
  });

  assert.equal(calls.length, 2);
  assert.match(calls[0].systemInstruction.parts[0].text, /evidenciaIds/);
  assert.equal(calls[0].generationConfig.responseJsonSchema.items.required.includes('evidenciaIds'), true);
  assert.match(calls[1].contents[0].parts.at(-1).text, /evidenciaIds/);
  assert.deepEqual(res[0].evidenciaIds, ['E1']);
  assert.equal(res[0].pregunta, validItem.pregunta);

  // Si ambos intentos devuelven ID inexistente, rechaza con INVALID_EVIDENCE sin aceptar contenido parcial.
  await assert.rejects(
    generateQuestionsFromChunk(built.formattedContext, 'AIzaSyFakeKeyForTests123456', '', 1, {
      activityType: 'multichoice',
      validEvidenceIds: built.validIds,
      wait: async () => {},
      fetch: async () => geminiJson([{ ...validItem, evidenciaIds: ['E404'] }])
    }),
    err => err.message === 'INVALID_RESPONSE' && err.reason === 'INVALID_EVIDENCE'
  );
});

test('H5P-37 CA-2/CA-6: TrueFalse y formatos no-MVP (ej. flashcards) validan evidenciaIds de extremo a extremo', async () => {
  const built = buildEvidenceMapFromDocuments([
    { name: 'historia.txt', text: 'La imprenta de tipos moviles acelero la difusion de libros en Europa durante el siglo XV.' }
  ]);

  const tfRes = await generateActivityFromChunk('truefalse', built.formattedContext, 'AIzaSyFakeKeyForTests123456', '', 1, {
    validEvidenceIds: built.validIds,
    fetch: async () => geminiJson([{
      afirmacion: 'La imprenta de tipos móviles aceleró la difusión de libros en el siglo XV.',
      esVerdadera: true,
      retroalimentacionCorrecta: 'Correcto, el texto lo afirma explícitamente.',
      retroalimentacionIncorrecta: 'Revisa el fragmento sobre el siglo XV.',
      evidenciaIds: ['E1', 'E1']
    }])
  });
  assert.equal(tfRes[0].esVerdadera, true);
  assert.deepEqual(tfRes[0].evidenciaIds, ['E1'], 'debe deduplicar IDs repetidos');

  const fcRes = await generateActivityFromChunk('flashcards', built.formattedContext, 'AIzaSyFakeKeyForTests123456', '', 1, {
    validEvidenceIds: built.validIds,
    fetch: async () => geminiJson([{
      pregunta: '¿Qué invento aceleró la difusión de libros en el siglo XV?',
      respuesta: 'Imprenta de tipos móviles',
      pista: 'Siglo XV en Europa',
      evidenciaIds: ['E1']
    }])
  });
  assert.equal(fcRes[0].respuesta, 'Imprenta de tipos móviles');
  assert.deepEqual(fcRes[0].evidenciaIds, ['E1']);

  assert.throws(
    () => validateActivityItemsWithEvidence('truefalse', [{
      afirmacion: 'Texto', esVerdadera: false, retroalimentacionCorrecta: 'ok', retroalimentacionIncorrecta: 'no', evidenciaIds: []
    }], 1, built.validIds),
    err => err.message === 'INVALID_RESPONSE' && err.reason === 'INVALID_EVIDENCE'
  );
});
