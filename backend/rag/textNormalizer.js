'use strict';

// Normalización léxica ligera en español (CPU-only, sin dependencias externas ni embeddings).
const SPANISH_STOPWORDS = new Set([
  'a', 'acerca', 'ademas', 'ahora', 'al', 'algo', 'algunas', 'algunos', 'alli', 'ante',
  'antes', 'aquel', 'aquella', 'aquellas', 'aquellos', 'aqui', 'asi', 'aun', 'aunque',
  'bajo', 'bien', 'cada', 'casi', 'como', 'con', 'contra', 'cual', 'cuales', 'cuando',
  'cuanto', 'cuantos', 'cuya', 'cuyo', 'de', 'debajo', 'debe', 'deben', 'deber', 'del',
  'demas', 'dentro', 'desde', 'despues', 'donde', 'durante', 'e', 'el', 'ella', 'ellas',
  'ello', 'ellos', 'en', 'encima', 'entonces', 'entre', 'era', 'eran', 'es', 'esa',
  'esas', 'ese', 'eso', 'esos', 'esta', 'estaba', 'estaban', 'estado', 'estan', 'estar',
  'estas', 'este', 'esto', 'estos', 'fue', 'fueron', 'fui', 'ha', 'haber', 'habia',
  'habian', 'hace', 'hacen', 'hacer', 'hacia', 'han', 'hasta', 'hay', 'he', 'hemos',
  'hoy', 'la', 'las', 'le', 'les', 'lo', 'los', 'luego', 'mas', 'me', 'mediante',
  'menos', 'mi', 'mientras', 'mis', 'misma', 'mismas', 'mismo', 'mismos', 'mucho',
  'muchos', 'muy', 'nada', 'ni', 'ningun', 'ninguna', 'no', 'nos', 'nosotros', 'nuestra',
  'nuestro', 'nunca', 'o', 'otra', 'otras', 'otro', 'otros', 'para', 'pero', 'poca',
  'poco', 'pocos', 'podemos', 'poder', 'podria', 'por', 'porque', 'pues', 'puede',
  'pueden', 'que', 'quien', 'quienes', 'se', 'sea', 'sean', 'segun', 'ser', 'sera',
  'si', 'sido', 'siempre', 'siendo', 'sin', 'sino', 'sobre', 'solamente', 'solo',
  'somos', 'son', 'soy', 'su', 'sus', 'tal', 'tales', 'tambien', 'tampoco', 'tan',
  'tanto', 'te', 'tenemos', 'tener', 'tengo', 'ti', 'tiene', 'tienen', 'toda', 'todas',
  'todavia', 'todo', 'todos', 'tras', 'tu', 'tus', 'u', 'un', 'una', 'unas', 'uno',
  'unos', 'usted', 'ustedes', 'va', 'vamos', 'van', 'varias', 'varios', 'veces', 'vez',
  'vosotros', 'vuestro', 'y', 'ya', 'yo',
  // Conectores frecuentes en inglés en bibliografía técnica universitaria
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'are', 'was', 'were', 'have',
  'has', 'not', 'but', 'into', 'about', 'only', 'also', 'can', 'will'
]);

// Vocabulario pedagógico o de formato que describe cómo generar, pero no un tema específico del documento.
const GENERIC_INSTRUCTION_TERMS = new Set([
  'actividad', 'actividades', 'acordeon', 'afirmacion', 'afirmaciones', 'alta', 'alto',
  'alternativa', 'alternativas', 'alumno', 'alumnos', 'analisis', 'analitico', 'aplicacion',
  'aplicada', 'aplicadas', 'aplicado', 'aplicados', 'aplicar', 'apunte', 'apuntes',
  'archivo', 'archivos', 'aumenta', 'avanzada', 'avanzadas', 'avanzado', 'avanzados',
  'baja', 'bajo', 'basada', 'basadas', 'basado', 'basados', 'basica', 'basicas',
  'basico', 'basicos', 'bloque', 'bloques', 'breve', 'breves', 'buen', 'buena', 'buenas',
  'calidad', 'cantidad', 'caso', 'casos', 'centra', 'centrada', 'centradas', 'centrado',
  'centrados', 'clara', 'claras', 'claro', 'claros', 'clase', 'clases', 'clave', 'claves',
  'cobertura', 'completa', 'completas', 'completo', 'completos', 'comprension', 'concepto',
  'conceptos', 'conceptual', 'conceptuales', 'concisa', 'concisas', 'conciso', 'concisos',
  'contenido', 'contenidos', 'contexto', 'correcta', 'correctas', 'correcto', 'correctos',
  'corta', 'cortas', 'corto', 'cortos', 'crea', 'crear', 'crucigrama', 'cubre', 'cubra',
  'cubrir', 'cuestionario', 'cuestionarios', 'curso', 'cursos', 'definicion', 'definiciones',
  'dificil', 'dificiles', 'dificultad', 'directa', 'directas', 'directo', 'directos',
  'disena', 'disenar', 'distractor', 'distractores', 'distribuye', 'distribuida',
  'distribuidas', 'distribuido', 'distribuidos', 'docente', 'docentes', 'documento',
  'documentos', 'ejemplo', 'ejemplos', 'ejercicio', 'ejercicios', 'elabora', 'elaborar',
  'elemento', 'elementos', 'enfoca', 'enfocada', 'enfocadas', 'enfocado', 'enfocados',
  'enfocar', 'enfoque', 'enunciado', 'enunciados', 'equilibrada', 'equilibrado', 'espanol',
  'esencial', 'esenciales', 'especifica', 'especificas', 'especifico', 'especificos',
  'estudiante', 'estudiantes', 'estudio', 'evalua', 'evaluacion', 'evaluaciones', 'evaluar',
  'evita', 'evitar', 'examen', 'explicacion', 'explicaciones', 'extensa', 'extenso',
  'facil', 'faciles', 'falso', 'feedback', 'flashcard', 'flashcards', 'formal', 'formales',
  'formativa', 'formativas', 'formativo', 'formativos', 'formato', 'formatos', 'fuente',
  'fuentes', 'fundamental', 'fundamentales', 'genera', 'generar', 'general', 'generales',
  'global', 'globales', 'grado', 'guia', 'h5p', 'haz', 'hacer', 'idea', 'ideas', 'idioma',
  'importante', 'importantes', 'incluye', 'incluir', 'indicacion', 'indicaciones',
  'instruccion', 'instrucciones', 'interactiva', 'interactivo', 'intermedia', 'intermedias',
  'intermedio', 'intermedios', 'item', 'items', 'larga', 'largo', 'lectura', 'letra',
  'letras', 'logica', 'logico', 'lumi', 'material', 'materiales', 'media', 'medio',
  'moodle', 'multiple', 'nivel', 'niveles', 'objetivo', 'objetivos', 'opcion', 'opciones',
  'orden', 'ordena', 'ordenar', 'palabra', 'palabras', 'panel', 'paneles', 'parrafo',
  'parrafos', 'pedagogica', 'pedagogico', 'pista', 'pistas', 'practica', 'practicas',
  'practico', 'practicos', 'pregunta', 'preguntas', 'prepara', 'preparar', 'primer',
  'primera', 'primero', 'principal', 'principales', 'prioriza', 'priorizar', 'profesor',
  'profesora', 'progresivo', 'prueba', 'pruebas', 'quiz', 'razonamiento', 'reactivo',
  'reactivos', 'redacta', 'redactar', 'repaso', 'respuesta', 'respuestas', 'resumen',
  'retroalimentacion', 'revisa', 'revisar', 'seccion', 'secciones', 'seleccion',
  'selecciona', 'seleccionar', 'sencilla', 'sencillo', 'sintesis', 'sopa', 'tarjeta',
  'tarjetas', 'tema', 'temas', 'tematica', 'tematico', 'teorica', 'teoricas', 'teorico',
  'teoricos', 'termino', 'terminos', 'texto', 'textos', 'tipo', 'tipos', 'titulo', 'tono',
  'unidad', 'unidades', 'universitaria', 'universitario', 'usa', 'usar', 'util', 'utiliza',
  'utilizar', 'variada', 'variadas', 'variado', 'variados', 'verdadero', 'vocabulario'
]);

const EXPLICIT_GLOBAL_PATTERNS = [
  /\btodo\s+el\s+(?:documento|material|texto|archivo|contenido|apunte)\b/,
  /\btodos\s+los\s+(?:temas|documentos|archivos|capitulos|modulos|conceptos)\b/,
  /\b(?:cobertura|evaluacion|cuestionario|prueba|repaso)\s+(?:global|general|completa|integral)\b/,
  /\b(?:abarca|abarque|cubre|cubra)\s+todo\b/,
  /\bdistribuido\s+en\s+todo\b/
];

function normalizeText(text) {
  if (typeof text !== 'string' || !text) return '';
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Reducción morfológica muy conservadora para plurales regulares en español,
 * orientada a mejorar la recuperación léxica sin fusionar raíces no relacionadas.
 * @param {string} token
 * @returns {string}
 */
function lightStemSpanish(token) {
  if (token.length < 4 || /^\d+$/.test(token)) return token;
  if (token.length >= 6 && token.endsWith('ces')) {
    return `${token.slice(0, -3)}z`;
  }
  if (token.length >= 6 && token.endsWith('iones')) {
    return `${token.slice(0, -2)}`;
  }
  if (token.length >= 6 && /(?:res|les|nes|des)$/.test(token)) {
    return token.slice(0, -2);
  }
  if (token.length >= 5 && token.endsWith('s') && !/(?:is|us|os|as)$/.test(token)) {
    return token.slice(0, -1);
  }
  if (token.length >= 5 && (token.endsWith('os') || token.endsWith('as'))) {
    return token.slice(0, -1);
  }
  return token;
}

const GENERIC_STEMS = new Set(
  Array.from(GENERIC_INSTRUCTION_TERMS).map(term => lightStemSpanish(normalizeText(term)))
);

/**
 * Tokeniza texto normalizado en términos indexables para BM25.
 * @param {string} text
 * @param {{ removeStopwords?: boolean, stem?: boolean, minLength?: number }} [options]
 * @returns {string[]}
 */
function tokenize(text, { removeStopwords = true, stem = true, minLength = 2 } = {}) {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const rawMatches = normalized.match(/[a-z0-9]+/g);
  if (!rawMatches) return [];
  const tokens = [];
  for (const raw of rawMatches) {
    if (raw.length < minLength) continue;
    if (/^\d+$/.test(raw) && raw.length < 2) continue;
    if (removeStopwords && SPANISH_STOPWORDS.has(raw)) continue;
    const finalToken = stem ? lightStemSpanish(raw) : raw;
    if (finalToken.length < minLength) continue;
    if (removeStopwords && SPANISH_STOPWORDS.has(finalToken)) continue;
    tokens.push(finalToken);
  }
  return tokens;
}

/**
 * Analiza las instrucciones docentes para distinguir una consulta temática específica
 * de una petición global o puramente estilística (ej. «dificultad media»).
 * Nunca usa el título del archivo para imponer filtros temáticos restrictivos.
 * @param {string} instructions
 * @returns {{ isThematic: boolean, explicitGlobal: boolean, queryTokens: string[], rawTokens: string[] }}
 */
function analyzeQueryIntent(instructions) {
  const normalized = normalizeText(typeof instructions === 'string' ? instructions : '').trim();
  if (!normalized) {
    return { isThematic: false, explicitGlobal: false, queryTokens: [], rawTokens: [] };
  }
  const explicitGlobal = EXPLICIT_GLOBAL_PATTERNS.some(pattern => pattern.test(normalized));
  const rawTokens = tokenize(normalized, { removeStopwords: true, stem: true, minLength: 2 });
  const seen = new Set();
  const topicTokens = [];

  for (const token of rawTokens) {
    if (/^\d+$/.test(token)) continue;
    if (GENERIC_STEMS.has(token) || GENERIC_INSTRUCTION_TERMS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    topicTokens.push(token);
  }

  return {
    isThematic: topicTokens.length > 0 && !explicitGlobal,
    explicitGlobal,
    queryTokens: topicTokens,
    rawTokens
  };
}

module.exports = {
  SPANISH_STOPWORDS,
  GENERIC_INSTRUCTION_TERMS,
  normalizeText,
  lightStemSpanish,
  tokenize,
  analyzeQueryIntent
};
