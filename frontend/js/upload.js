/**
 * upload.js
 * Componente modular para la carga de documentos (Paso 1) y la configuración de actividad e instrucciones (Paso 2).
 * Inserta la interfaz dinámicamente y gestiona la lista enumerada de archivos.
 * Valida los formatos que el extractor del backend puede procesar.
 */

(function () {
  'use strict';

  // Mantener la selección alineada con los formatos soportados por backend/chunker.js.
  const ALLOWED_EXTENSIONS = [
    'pdf', 'txt', 'md', 'csv',
    'docx', 'doc',
    'xlsx', 'xls',
    'pptx', 'odp', 'odt', 'ods', 'rtf'
  ];
  const SUPPORTED_FORMATS_LABEL = 'PDF, DOC/DOCX, XLS/XLSX, PPTX, ODT/ODS/ODP y TXT/MD/CSV/RTF';

  // String para el atributo accept del input file
  const ACCEPT_ATTR = ALLOWED_EXTENSIONS.map(ext => `.${ext}`).join(',');

  // Catálogo completo de 12 formatos alineado con backend/templates/manifest.json (H5P-15 / H5P-16).
  const ACTIVITY_CATEGORIES = [
    { id: 'all', label: 'Todos' },
    { id: 'evaluation', label: 'Evaluación' },
    { id: 'practice', label: 'Práctica' },
    { id: 'study', label: 'Estudio' }
  ];

  const DEFAULT_PROMPT_PLACEHOLDER = 'Ejemplo: Enfoca la actividad en los conceptos clave de la unidad con dificultad intermedia y lenguaje claro…';

  const ACTIVITY_CARDS = [
    {
      type: 'questionset',
      label: 'Cuestionario',
      library: 'H5P.QuestionSet 1.17',
      category: 'evaluation',
      categoryLabel: 'Evaluación',
      minCount: 1,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'pregunta',
      unitPlural: 'preguntas',
      scopeBadge: '1 a 20 preguntas',
      defaultFileName: 'cuestionario',
      description: 'Secuencia evaluativa con navegación, progreso y puntaje final.',
      promptPlaceholder: 'Ejemplo: Evalúa los conceptos principales de la unidad con preguntas de aplicación de dificultad media…'
    },
    {
      type: 'multichoice',
      label: 'Opción Múltiple',
      library: 'H5P.MultiChoice 1.14',
      category: 'evaluation',
      categoryLabel: 'Evaluación',
      minCount: 1,
      maxCount: 1,
      defaultCount: 1,
      fixedCount: 1,
      unitSingular: 'pregunta',
      unitPlural: 'preguntas',
      scopeBadge: '1 pregunta individual',
      defaultFileName: 'opcion-multiple',
      description: 'Reactivo individual autónomo con cuatro alternativas y retroalimentación.',
      promptPlaceholder: 'Ejemplo: Plantea un caso práctico breve sobre el tema central y explica por qué la alternativa correcta lo resuelve…'
    },
    {
      type: 'truefalse',
      label: 'Verdadero o Falso',
      library: 'H5P.TrueFalse 1.8',
      category: 'evaluation',
      categoryLabel: 'Evaluación',
      minCount: 1,
      maxCount: 1,
      defaultCount: 1,
      fixedCount: 1,
      unitSingular: 'afirmación',
      unitPlural: 'afirmaciones',
      scopeBadge: '1 afirmación',
      defaultFileName: 'verdadero-falso',
      description: 'Afirmación conceptual con retroalimentación diferenciada según la respuesta.',
      promptPlaceholder: 'Ejemplo: Redacta una afirmación conceptual frecuente donde los estudiantes suelen confundirse y aclara el fundamento…'
    },
    {
      type: 'singlechoiceset',
      label: 'Selección única',
      library: 'H5P.SingleChoiceSet 1.11',
      category: 'evaluation',
      categoryLabel: 'Evaluación',
      minCount: 1,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'pregunta',
      unitPlural: 'preguntas',
      scopeBadge: '1 a 20 preguntas',
      defaultFileName: 'seleccion-unica',
      description: 'Ronda ágil de preguntas breves con respuesta inmediata y avance continuo.',
      promptPlaceholder: 'Ejemplo: Crea una ronda rápida de repaso sobre definiciones clave antes de la evaluación sumativa…'
    },
    {
      type: 'blanks',
      label: 'Rellenar los espacios',
      library: 'H5P.Blanks 1.14',
      category: 'practice',
      categoryLabel: 'Práctica',
      minCount: 1,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'enunciado',
      unitPlural: 'enunciados',
      scopeBadge: '1 a 20 enunciados',
      defaultFileName: 'rellenar-espacios',
      description: 'Oraciones con espacios para escribir términos clave del material.',
      promptPlaceholder: 'Ejemplo: Prioriza los términos técnicos clave del capítulo con oraciones claras y contexto suficiente…'
    },
    {
      type: 'dragtext',
      label: 'Arrastrar las palabras',
      library: 'H5P.DragText 1.10',
      category: 'practice',
      categoryLabel: 'Práctica',
      minCount: 1,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'enunciado',
      unitPlural: 'enunciados',
      scopeBadge: '1 a 20 enunciados',
      defaultFileName: 'arrastrar-palabras',
      description: 'Enunciados interactivos para arrastrar conceptos a su posición correcta.',
      promptPlaceholder: 'Ejemplo: Usa enunciados breves para asociar cada concepto principal con su función o característica…'
    },
    {
      type: 'summary',
      label: 'Resumen interactivo',
      library: 'H5P.Summary 1.10',
      category: 'practice',
      categoryLabel: 'Práctica',
      minCount: 1,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'bloque',
      unitPlural: 'bloques',
      scopeBadge: '1 a 20 bloques',
      defaultFileName: 'resumen-interactivo',
      description: 'Construcción guiada de un resumen eligiendo la afirmación correcta.',
      promptPlaceholder: 'Ejemplo: Sintetiza las ideas centrales en orden progresivo para repasar al cierre de la clase…'
    },
    {
      type: 'sortparagraphs',
      label: 'Ordenar los párrafos',
      library: 'H5P.SortParagraphs 0.11',
      category: 'practice',
      categoryLabel: 'Práctica',
      minCount: 3,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'párrafo',
      unitPlural: 'párrafos',
      scopeBadge: '3 a 20 párrafos',
      defaultFileName: 'ordenar-parrafos',
      description: 'Secuencia de pasos o procesos para ordenar lógica o cronológicamente.',
      promptPlaceholder: 'Ejemplo: Secuencia las etapas del proceso descrito en los apuntes desde el inicio hasta el resultado final…'
    },
    {
      type: 'crossword',
      label: 'Crucigrama',
      library: 'H5P.Crossword 0.5',
      category: 'practice',
      categoryLabel: 'Práctica',
      minCount: 2,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'palabra',
      unitPlural: 'palabras',
      scopeBadge: '2 a 20 palabras',
      defaultFileName: 'crucigrama',
      description: 'Cuadrícula interactiva de vocabulario técnico generado con pistas.',
      promptPlaceholder: 'Ejemplo: Selecciona vocabulario técnico esencial de la unidad con pistas directas para primer año…'
    },
    {
      type: 'findthewords',
      label: 'Sopa de letras',
      library: 'H5P.FindTheWords 1.4',
      category: 'practice',
      categoryLabel: 'Práctica',
      minCount: 3,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'palabra',
      unitPlural: 'palabras',
      scopeBadge: '3 a 20 palabras',
      defaultFileName: 'sopa-de-letras',
      description: 'Cuadrícula para localizar conceptos fundamentales del documento.',
      promptPlaceholder: 'Ejemplo: Incluye los términos fundamentales del glosario principal, evitando palabras demasiado largas…'
    },
    {
      type: 'accordion',
      label: 'Acordeón de conceptos',
      library: 'H5P.Accordion 1.0',
      category: 'study',
      categoryLabel: 'Estudio',
      minCount: 1,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'panel',
      unitPlural: 'paneles',
      scopeBadge: '1 a 20 paneles',
      defaultFileName: 'acordeon-conceptos',
      description: 'Paneles desplegables de consulta y síntesis estructurada por tema.',
      promptPlaceholder: 'Ejemplo: Organiza los conceptos clave en paneles concisos con un ejemplo práctico en cada explicación…'
    },
    {
      type: 'flashcards',
      label: 'Tarjetas didácticas',
      library: 'H5P.Flashcards 1.7',
      category: 'study',
      categoryLabel: 'Estudio',
      minCount: 1,
      maxCount: 20,
      defaultCount: 5,
      fixedCount: null,
      unitSingular: 'tarjeta',
      unitPlural: 'tarjetas',
      scopeBadge: '1 a 20 tarjetas',
      defaultFileName: 'tarjetas-didacticas',
      description: 'Tarjetas de repaso activo con pregunta, pista y comprobación directa.',
      promptPlaceholder: 'Ejemplo: Genera tarjetas de estudio con preguntas directas, respuestas cortas y pistas útiles para autoevaluación…'
    }
  ];

  const QUICK_COUNTS = [3, 5, 10];
  const ACTIVITY_CARD_MAP = new Map(ACTIVITY_CARDS.map(card => [card.type, card]));
  const DEFAULT_FILE_NAMES = new Set(ACTIVITY_CARDS.map(card => card.defaultFileName));
  const EDITABLE_ACTIVITY_TYPES = new Set(ACTIVITY_CARDS.map(card => card.type));
  const DIRECT_FULL_THRESHOLD_CHARS = 60000;
  const MAX_DIRECT_CONTEXT_CHARS = 180000;

  function getInspectionMeta(file) {
    const entry = state.inspections.get(file);
    if (!entry) return null;
    if (typeof entry === 'string') {
      return { documentId: entry, characterCount: null, numPages: null, sectionCount: 0 };
    }
    return entry;
  }

  function getInspectionId(file) {
    return getInspectionMeta(file)?.documentId || null;
  }

  function formatInspectionSummary(meta) {
    if (!meta || !Number.isInteger(meta.characterCount)) return '';
    const parts = [];
    if (Number.isInteger(meta.numPages) && meta.numPages > 0) {
      parts.push(`${meta.numPages} ${meta.numPages === 1 ? 'pág.' : 'págs.'}`);
    } else if (Number.isInteger(meta.sectionCount) && meta.sectionCount > 0) {
      parts.push(`${meta.sectionCount} ${meta.sectionCount === 1 ? 'sección' : 'secciones'}`);
    }
    parts.push(`${meta.characterCount.toLocaleString('es-CL')} caracteres`);
    return parts.join(' · ');
  }

  function buildContextStrategyBannerHtml(files) {
    const metas = files.map(file => getInspectionMeta(file)).filter(Boolean);
    const allHaveChars = metas.length === files.length && metas.every(m => Number.isInteger(m.characterCount));
    const docCount = files.length;
    const docLabel = docCount === 1 ? 'documento' : 'documentos';
    if (!allHaveChars) {
      return `
        <div id="selector-context-banner" class="selector-context-banner" data-mode="full" role="status">
          <span class="selector-context-pill">Contexto completo</span>
          <span class="selector-context-text">${docCount} ${docLabel} inspeccionado${docCount === 1 ? '' : 's'} y listo${docCount === 1 ? '' : 's'} para generar.</span>
        </div>`;
    }
    const totalChars = metas.reduce((sum, m, idx) => sum + m.characterCount + (idx > 0 ? 2 : 0), 0);
    const totalLabel = totalChars.toLocaleString('es-CL');
    if (totalChars > MAX_DIRECT_CONTEXT_CHARS) {
      return `
        <div id="selector-context-banner" class="selector-context-banner" data-mode="rag" role="status">
          <span class="selector-context-pill">Recuperación textual local (BM25)</span>
          <span class="selector-context-text">Material extenso (${docCount} ${docLabel} · ${totalLabel} caracteres). Se seleccionarán fragmentos relevantes con tus instrucciones o una muestra estratificada de todo el material si las dejas vacías.</span>
        </div>`;
    }
    if (totalChars > DIRECT_FULL_THRESHOLD_CHARS) {
      return `
        <div id="selector-context-banner" class="selector-context-banner" data-mode="hybrid" role="status">
          <span class="selector-context-pill">Híbrido · Contexto completo / BM25</span>
          <span class="selector-context-text">${docCount} ${docLabel} · ${totalLabel} caracteres. Se enviará el texto completo en evaluaciones globales o fragmentos BM25 si enfocas un tema específico.</span>
        </div>`;
    }
    return `
      <div id="selector-context-banner" class="selector-context-banner" data-mode="full" role="status">
        <span class="selector-context-pill">Contexto completo</span>
        <span class="selector-context-text">${docCount} ${docLabel} · ${totalLabel} caracteres listos para envío directo a Gemini.</span>
      </div>`;
  }

  function getActivityCard(activityType) {
    return ACTIVITY_CARD_MAP.get(activityType) || null;
  }

  function normalizeCountForCard(value, card) {
    if (!card) return Number.isInteger(value) && value >= 1 && value <= 20 ? value : 5;
    if (card.fixedCount !== null) return card.fixedCount;
    if (Number.isInteger(value) && value >= card.minCount && value <= card.maxCount) return value;
    return Math.min(card.maxCount, Math.max(card.minCount, card.defaultCount));
  }

  // Estado interno del módulo
  const state = {
    files: [],
    prompt: '',
    courseId: null,
    courseName: '',
    draftId: null,
    restoredFiles: [],
    inspections: new Map(),
    inspectionVersion: 0,
    inspecting: false,
    inspectionProgress: '',
    inspectionError: '',
    activityType: null,
    activeCategory: 'all',
    questionCount: 5,
    lastVariableCount: 5,
    hasEditable: false
  };
  let draftSaveTimer = null;
  let inFlightDraftSave = null;
  let draftStatus = null;
  let draftContextToken = 0;
  let flushDraftHandler = async () => {};
  let leaveWizardHandler = () => {};
  let draftDeletedHandler = () => {};

  /**
   * Obtiene la extensión en minúsculas de un nombre de archivo.
   * @param {string} filename
   * @returns {string}
   */
  function getFileExtension(filename) {
    if (!filename || typeof filename !== 'string' || !filename.includes('.')) {
      return '';
    }
    return filename.split('.').pop().toLowerCase();
  }

  /**
   * Determina si el formato de archivo es aceptado.
   * @param {string} filename
   * @returns {boolean}
   */
  function isFormatAllowed(filename) {
    const ext = getFileExtension(filename);
    return ALLOWED_EXTENSIONS.includes(ext);
  }

  /**
   * Da formato legible en Bytes, KB, MB o GB al tamaño de un archivo.
   * @param {number} bytes
   * @returns {string}
   */
  function formatFileSize(bytes) {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
  }

  /**
   * Construye el markup HTML del panel de subida.
   * @returns {string}
   */
  function getTemplate() {
    return `
      <div class="upload-card-wrapper">
        <header class="upload-panel-header">
          <span class="home-kicker">PASO 01 / EL PUNTO DE PARTIDA</span>
          <h2 class="upload-panel-title">Dale forma a tu próxima actividad.</h2>
          <p class="upload-panel-subtitle">
            Añade apuntes y documentos en los formatos compatibles para inspeccionar el material base de tu actividad.
          </p>
          <div class="draft-resume-notice hidden" id="draft-resume-notice" role="status" aria-live="polite">
            <strong>Estás retomando un borrador.</strong>
            <span id="draft-resume-files"></span>
          </div>
          <p class="draft-save-status" id="draft-save-status" role="status">Los borradores se guardan en este equipo; los documentos no se copian.</p>
        </header>

        <div class="upload-main-grid">
          <!-- Columna izquierda: Zona de carga y Botón Upload -->
          <div class="upload-dropzone" id="upload-dropzone" aria-describedby="upload-dropzone-desc upload-formats-hint">
            <input type="file" id="upload-file-input" class="hidden" multiple accept="${ACCEPT_ATTR}" />
            
            <div class="upload-icon-circle">
              <svg class="icon-svg" viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="17 8 12 3 7 8"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
              </svg>
            </div>

            <h3 class="upload-dropzone-title">Arrastra y suelta tus archivos aquí</h3>
            <p class="upload-dropzone-desc" id="upload-dropzone-desc">Arrastra los documentos hasta aquí o selecciónalos desde tu equipo.</p>

            <button type="button" class="btn-primary" id="btn-trigger-upload">
              <svg class="icon-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
                <polyline points="17 8 12 3 7 8"></polyline>
                <line x1="12" y1="3" x2="12" y2="15"></line>
              </svg>
              <span>Elegir documentos</span>
            </button>

            <span class="upload-formats-hint" id="upload-formats-hint">Formatos disponibles: ${SUPPORTED_FORMATS_LABEL}.</span>
          </div>

          <!-- Columna derecha: Lista de archivos enumerada al lado del botón upload -->
          <div class="file-list-card">
            <div class="file-list-header">
              <div class="file-list-title-wrap">
                <h3 class="file-list-title">Archivos seleccionados</h3>
                <span class="file-badge-count" id="file-count-badge" aria-label="Cantidad de archivos">0</span>
              </div>
              <button type="button" class="btn-text-danger hidden" id="btn-clear-all" title="Eliminar todos los archivos seleccionados">
                Limpiar todo
              </button>
            </div>

            <div class="file-list-scroll">
              <div class="file-list-content" id="file-list-content">
                <!-- Se llena dinámicamente con la lista enumerada o el estado vacío -->
              </div>
            </div>
          </div>
        </div>

        <!-- Acciones del pie del panel -->
        <footer class="upload-footer-actions">
          <div class="upload-summary-info" id="upload-summary-info" role="status" aria-atomic="true">
            No se han seleccionado archivos
          </div>
          <button type="button" class="btn-primary" id="btn-next-step" disabled>
            <span>Inspeccionar documentos</span>
            <svg class="icon-svg" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="5" y1="12" x2="19" y2="12"></line>
              <polyline points="12 5 19 12 12 19"></polyline>
            </svg>
          </button>
        </footer>
      </div>
    `;
  }

  /**
   * Genera el HTML del estado vacío cuando no hay archivos.
   * @returns {string}
   */
  function getEmptyStateTemplate() {
    return `
      <div class="file-list-empty">
        <svg class="icon-svg file-list-empty-icon" viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
          <polyline points="14 2 14 8 20 8"></polyline>
          <line x1="12" y1="18" x2="12" y2="12"></line>
          <line x1="9" y1="15" x2="15" y2="15"></line>
        </svg>
        <p class="file-list-empty-title">No hay archivos seleccionados</p>
        <p class="file-list-empty-desc">
          Usa el botón de subida o arrastra tus documentos para enumerarlos aquí.
        </p>
      </div>
    `;
  }

  /**
   * Genera el HTML de la lista enumerada de archivos con soporte de estado de error.
   * @param {Array<File>} files
   * @returns {string}
   */
  function getFileListTemplate(files) {
    const items = files.map((file, index) => {
      const num = index + 1;
      const sizeStr = formatFileSize(file.size);
      const safeName = escapeHtml(file.name);
      const allowed = isFormatAllowed(file.name);
      const ext = getFileExtension(file.name);

      if (!allowed) {
        // Renderizado de archivo con error (marcado en rojo según paleta de colores)
        return `
          <li class="file-item file-item-error" data-index="${index}">
            <span class="file-item-number" aria-hidden="true">${num}</span>
            <svg class="icon-svg file-item-icon file-item-icon-error" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path>
              <line x1="12" y1="9" x2="12" y2="13"></line>
              <line x1="12" y1="17" x2="12.01" y2="17"></line>
            </svg>
            <div class="file-item-info">
              <div class="file-item-title-row">
                <span class="file-item-name" title="${safeName}">${safeName}</span>
                <span class="file-item-error-tag">Error</span>
              </div>
              <span class="file-item-error-msg">Formato ${ext ? `.${escapeHtml(ext)}` : 'desconocido'} no admitido</span>
            </div>
            <button type="button" class="btn-icon file-item-remove" data-action="remove" data-index="${index}" title="Quitar archivo no admitido" aria-label="Quitar ${safeName}">
              <svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </li>
        `;
      }

      // Renderizado normal de archivo válido
      const inspectionSummary = formatInspectionSummary(getInspectionMeta(file));
      const metaDisplay = inspectionSummary ? `${sizeStr} · ${inspectionSummary}` : sizeStr;
      return `
        <li class="file-item" data-index="${index}">
          <span class="file-item-number" aria-hidden="true">${num}</span>
          <svg class="icon-svg file-item-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
            <line x1="16" y1="13" x2="8" y2="13"></line>
            <line x1="16" y1="17" x2="8" y2="17"></line>
            <polyline points="10 9 9 9 8 9"></polyline>
          </svg>
          <div class="file-item-info">
            <span class="file-item-name" title="${safeName}">${safeName}</span>
            <span class="file-item-size">${escapeHtml(metaDisplay)}</span>
          </div>
          <button type="button" class="btn-icon file-item-preview" data-action="preview" data-index="${index}" title="Previsualizar archivo" aria-label="Previsualizar ${safeName}">
            <svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
              <circle cx="12" cy="12" r="3"></circle>
            </svg>
          </button>
          <button type="button" class="btn-icon file-item-remove" data-action="remove" data-index="${index}" title="Quitar archivo" aria-label="Quitar ${safeName}">
            <svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </li>
      `;
    }).join('');

    return `<ol class="file-items-list" aria-label="Lista de archivos subidos">${items}</ol>`;
  }

  /**
   * Sanitiza strings para inserción segura en atributos y texto.
   * @param {string} str
   * @returns {string}
   */
  function escapeHtml(str) {
    if (window.uiEscapeHtml) return window.uiEscapeHtml(str);
    return String(str ?? '').replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[ch]);
  }

  /**
   * Inicializa el panel upload cuando el DOM esté disponible.
   */
  function initUploadPanel() {
    const container = document.getElementById('panel-upload');
    if (!container) {
      console.warn('Contenedor #panel-upload no encontrado en el DOM.');
      return;
    }

    // Insertar markup en el contenedor
    container.innerHTML = getTemplate();

    // Cachear referencias del DOM
    const uploadCard = container.querySelector('.upload-card-wrapper');
    const dropzone = container.querySelector('#upload-dropzone');
    const fileInput = container.querySelector('#upload-file-input');
    const btnTriggerUpload = container.querySelector('#btn-trigger-upload');
    const fileCountBadge = container.querySelector('#file-count-badge');
    const btnClearAll = container.querySelector('#btn-clear-all');
    const fileListContent = container.querySelector('#file-list-content');
    const summaryInfo = container.querySelector('#upload-summary-info');

    function updatePromptCounter(counterEl = document.getElementById('upload-prompt-counter')) {
      if (!counterEl) return;
      const len = state.prompt.length;
      counterEl.textContent = `${len.toLocaleString('es-CL')} / 10.000 caracteres`;
      counterEl.classList.toggle('is-limit', len >= 10000);
    }

    function syncPromptDom() {
      const activePromptInput = document.getElementById('upload-prompt-input');
      if (activePromptInput && activePromptInput.value !== state.prompt) {
        activePromptInput.value = state.prompt;
      }
      updatePromptCounter();
    }

    function formatDraftTime(iso, includeDate = false) {
      if (!iso) return '';
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return '';
      return includeDate
        ? d.toLocaleString('es-CL')
        : d.toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    }
    const btnNextStep = container.querySelector('#btn-next-step');
    const btnNextStepLabel = btnNextStep?.querySelector('span');
    const resumeNotice = container.querySelector('#draft-resume-notice');
    const resumeFiles = container.querySelector('#draft-resume-files');
    draftStatus = container.querySelector('#draft-save-status');

    let activeGenerationCanceller = null;

    function getCourseName() {
      return window.coursesManager?.getActiveCourse()?.name || 'Proyecto sin ramo';
    }

    async function saveDraftNow() {
      window.clearTimeout(draftSaveTimer);
      if (inFlightDraftSave) {
        try { await inFlightDraftSave; } catch {}
      }
      if (!state.courseId || (!state.draftId && state.files.length === 0 && !state.prompt.trim() && !state.activityType)) return state.draftId;
      if (!window.coursesManager?.saveDraft) return state.draftId;

      const contextToken = draftContextToken;
      const courseId = state.courseId;
      const draftId = state.draftId;
      if (draftStatus) {
        draftStatus.setAttribute('role', 'status');
        draftStatus.setAttribute('aria-live', 'polite');
        draftStatus.textContent = 'Guardando borrador…';
      }
      const run = (async () => {
        try {
          const saved = await window.coursesManager.saveDraft({
            id: draftId,
            courseId,
            courseName: state.courseName || getCourseName(),
            prompt: state.prompt,
            activityType: state.activityType,
            questionCount: state.questionCount,
            files: state.files.map(file => ({
              name: file.name,
              size: file.size,
              lastModified: file.lastModified
            }))
          });
          if (contextToken === draftContextToken && state.courseId === courseId) {
            state.draftId = saved.id;
            if (typeof saved.hasEditable === 'boolean') state.hasEditable = saved.hasEditable;
            const savedTime = formatDraftTime(saved.updatedAt, false);
            if (draftStatus) {
              draftStatus.setAttribute('role', 'status');
              draftStatus.setAttribute('aria-live', 'polite');
              draftStatus.textContent = savedTime
                ? `Borrador guardado · ${savedTime}. Los documentos no se copiaron.`
                : 'Borrador guardado. Los documentos no se copiaron.';
            }
            return saved.id;
          }
          return null;
        } catch (err) {
          if (contextToken === draftContextToken) {
            const errorMsg = 'No se pudo guardar el borrador. Mantén esta ventana abierta y vuelve a intentarlo.';
            if (draftStatus) {
              draftStatus.setAttribute('role', 'alert');
              draftStatus.setAttribute('aria-live', 'assertive');
              draftStatus.textContent = errorMsg;
            }
            if (container.classList.contains('hidden')) {
              window.uiMessage?.(errorMsg, 'error');
            }
          }
          return null;
        }
      })();
      inFlightDraftSave = run;
      try {
        return await run;
      } finally {
        if (inFlightDraftSave === run) inFlightDraftSave = null;
      }
    }

    flushDraftHandler = saveDraftNow;

    function scheduleDraftSave() {
      window.clearTimeout(draftSaveTimer);
      draftSaveTimer = window.setTimeout(saveDraftNow, 350);
    }

    function forgetInspection(file) {
      const id = getInspectionId(file);
      state.inspections.delete(file);
      if (id) window.academicAPI?.releaseDocument(id).catch(() => {});
    }

    function invalidateSelection() {
      state.inspectionVersion++;
      state.inspecting = false;
      state.inspectionProgress = '';
      state.inspectionError = '';
    }

    function cancelActiveWizardOperations() {
      invalidateSelection();
      if (typeof activeGenerationCanceller === 'function') {
        activeGenerationCanceller();
      }
    }

    leaveWizardHandler = cancelActiveWizardOperations;

    draftDeletedHandler = (deletedDraftId) => {
      if (!deletedDraftId) return;
      if (window.editorManager?.getDraftId?.() === deletedDraftId && window.editorManager?.hasActiveSession?.()) {
        void window.editorManager.closeSession({ flushFirst: false });
      }
      if (state.draftId !== deletedDraftId) return;
      window.clearTimeout(draftSaveTimer);
      draftContextToken++;
      cancelActiveWizardOperations();
      state.files.forEach(forgetInspection);
      state.files = [];
      state.prompt = '';
      state.courseId = null;
      state.courseName = '';
      state.draftId = null;
      state.restoredFiles = [];
      state.activityType = null;
      state.activeCategory = 'all';
      state.questionCount = 5;
      state.lastVariableCount = 5;
      state.hasEditable = false;
      syncPromptDom();
      resumeNotice.classList.add('hidden');
      updateUI();
    };

    function applyDraftContext(detail = {}) {
      const nextCourseId = detail.courseId || 'unassigned';
      const draft = detail.draft || null;
      const isSameLiveDraft = Boolean(draft && draft.id === state.draftId && state.courseId === nextCourseId);

      if (!isSameLiveDraft) {
        if (window.editorManager?.hasActiveSession?.()) {
          void window.editorManager.closeSession({ flushFirst: true });
        }
        if (state.courseId && (state.draftId || state.files.length || state.prompt.trim() || state.activityType)) {
          saveDraftNow();
        }
        window.clearTimeout(draftSaveTimer);
        draftContextToken++;
        cancelActiveWizardOperations();
        state.files.forEach(forgetInspection);
        state.files = [];
        state.prompt = '';
        state.draftId = null;
        state.activityType = null;
        state.activeCategory = 'all';
        state.questionCount = 5;
        state.lastVariableCount = 5;
        state.hasEditable = false;
      }
      state.courseId = nextCourseId;
      state.courseName = draft?.courseName || getCourseName();

      if (draft) {
        state.draftId = draft.id;
        state.hasEditable = Boolean(draft.hasEditable);
        state.prompt = draft.prompt || '';
        const restoredCard = getActivityCard(draft.activityType);
        const restoredType = restoredCard ? restoredCard.type : null;
        const restoredCount = normalizeCountForCard(draft.questionCount, restoredCard);
        state.activityType = restoredType;
        state.activeCategory = 'all';
        state.questionCount = restoredCount;
        state.lastVariableCount = restoredCard?.fixedCount !== null && restoredCard
          ? 5
          : restoredCount;
        state.restoredFiles = isSameLiveDraft && state.files.length
          ? []
          : (Array.isArray(draft.files) ? draft.files : []);
        const hasSavedPrompt = Boolean(state.prompt.trim());
        resumeFiles.textContent = state.restoredFiles.length
          ? `Selecciona de nuevo ${state.restoredFiles.length} ${state.restoredFiles.length === 1 ? 'documento' : 'documentos'} para continuar. Puedes elegir archivos de reemplazo.${hasSavedPrompt ? ' Tus instrucciones guardadas estarán en el Paso 2.' : ''}`
          : isSameLiveDraft && state.files.length
            ? 'Los archivos siguen disponibles en esta sesión.'
            : hasSavedPrompt
              ? 'Tus instrucciones y configuración se conservaron para el Paso 2.'
              : 'Tu configuración se conservó para el Paso 2.';
        resumeNotice.classList.toggle('hidden', isSameLiveDraft && state.files.length > 0);
        const restoredTime = formatDraftTime(draft.updatedAt, true);
        if (draftStatus) {
          draftStatus.setAttribute('role', 'status');
          draftStatus.setAttribute('aria-live', 'polite');
          draftStatus.textContent = restoredTime
            ? `Borrador de ${draft.courseName || getCourseName()} · guardado ${restoredTime}.`
            : `Borrador de ${draft.courseName || getCourseName()}.`;
        }
      } else {
        state.activityType = null;
        state.activeCategory = 'all';
        state.questionCount = 5;
        state.lastVariableCount = 5;
        state.restoredFiles = [];
        resumeNotice.classList.add('hidden');
        if (draftStatus) {
          draftStatus.setAttribute('role', 'status');
          draftStatus.setAttribute('aria-live', 'polite');
          draftStatus.textContent = 'Los borradores se guardan en este equipo; los documentos no se copian.';
        }
      }

      syncPromptDom();
      updateUI();
    }

    /**
     * Renderiza la lista de archivos y actualiza los indicadores y validaciones.
     */
    function updateUI() {
      const count = state.files.length;
      fileCountBadge.textContent = count;
      uploadCard?.setAttribute('aria-busy', String(state.inspecting));
      if (btnNextStepLabel) {
        btnNextStepLabel.textContent = state.inspecting ? 'Inspeccionando…' : 'Inspeccionar documentos';
      }

      if (count === 0) {
        fileListContent.innerHTML = getEmptyStateTemplate();
        btnClearAll.classList.add('hidden');
        btnNextStep.disabled = true;
        summaryInfo.className = 'upload-summary-info';
        summaryInfo.setAttribute('role', 'status');
        summaryInfo.setAttribute('aria-live', 'polite');
        summaryInfo.innerHTML = state.restoredFiles.length
          ? `Este borrador recuerda ${state.restoredFiles.length} documento${state.restoredFiles.length === 1 ? '' : 's'}. Selecciónalo${state.restoredFiles.length === 1 ? '' : 's'} otra vez para continuar.`
          : 'No se han seleccionado archivos';
        return;
      }

      fileListContent.innerHTML = getFileListTemplate(state.files);
      btnClearAll.classList.remove('hidden');

      const validFiles = state.files.filter(f => isFormatAllowed(f.name));
      const errorFiles = state.files.filter(f => !isFormatAllowed(f.name));
      const hasErrors = errorFiles.length > 0;

      // El botón solo se habilita si no hay errores y hay al menos un archivo válido
      btnNextStep.disabled = state.inspecting || hasErrors || validFiles.length === 0 || count > 20;

      if (state.inspecting) {
        summaryInfo.className = 'upload-summary-info';
        summaryInfo.setAttribute('role', 'status');
        summaryInfo.setAttribute('aria-live', 'polite');
        summaryInfo.textContent = state.inspectionProgress || 'Inspeccionando documentos…';
      } else if (state.inspectionError || count > 20) {
        summaryInfo.className = 'upload-summary-info has-error';
        summaryInfo.setAttribute('role', 'alert');
        summaryInfo.setAttribute('aria-live', 'assertive');
        summaryInfo.textContent = state.inspectionError || 'Puedes inspeccionar hasta 20 documentos.';
      } else if (hasErrors) {
        summaryInfo.className = 'upload-summary-info has-error';
        summaryInfo.setAttribute('role', 'alert');
        summaryInfo.setAttribute('aria-live', 'assertive');
        const errPlural = errorFiles.length === 1 ? 'archivo con formato no permitido' : 'archivos con formatos no permitidos';
        summaryInfo.innerHTML = `<strong>Formato no disponible:</strong> ${errorFiles.length} ${errPlural}. Formatos permitidos: ${SUPPORTED_FORMATS_LABEL}.`;
      } else {
        summaryInfo.className = 'upload-summary-info';
        summaryInfo.setAttribute('role', 'status');
        summaryInfo.setAttribute('aria-live', 'polite');
        const totalBytes = validFiles.reduce((acc, f) => acc + (f.size || 0), 0);
        const plural = count === 1 ? 'archivo' : 'archivos';
        const metas = validFiles.map(f => getInspectionMeta(f));
        const allInspectedChars = metas.length > 0 && metas.every(m => m && Number.isInteger(m.characterCount));
        const charsSuffix = allInspectedChars
          ? ` · ${metas.reduce((sum, m, idx) => sum + m.characterCount + (idx > 0 ? 2 : 0), 0).toLocaleString('es-CL')} caracteres inspeccionados`
          : '';
        summaryInfo.innerHTML = `<strong>${count}</strong> ${plural} válido${count === 1 ? '' : 's'} (${formatFileSize(totalBytes)} en total${charsSuffix})`;
      }
    }

    /**
     * Añade archivos acumulativamente, evitando duplicados exactos.
     * @param {FileList|Array<File>} newFiles
     */
    function addFiles(newFiles) {
      if (!newFiles || newFiles.length === 0) return;
      const previousCount = state.files.length;

      Array.from(newFiles).forEach((newFile) => {
        // Evita duplicados basados en nombre, tamaño y fecha
        const exists = state.files.some((f) =>
          f.name === newFile.name &&
          f.size === newFile.size &&
          f.lastModified === newFile.lastModified
        );
        if (!exists) {
          state.files.push(newFile);
        }
      });

      if (state.files.length === previousCount) {
        window.uiMessage?.(
          newFiles.length === 1 ? 'Ese archivo ya está en la lista.' : 'Esos archivos ya están en la lista.',
          'info'
        );
        return;
      }
      invalidateSelection();
      updateUI();
      fileListContent.querySelectorAll('.file-item').forEach((item, index) => {
        item.classList.toggle('is-new', index >= previousCount);
      });
      if (state.restoredFiles.length) {
        state.restoredFiles = [];
        resumeNotice.classList.add('hidden');
      }
      scheduleDraftSave();
    }

    /**
     * Remueve un archivo por su índice.
     * @param {number} index
     */
    function removeFile(index) {
      if (index >= 0 && index < state.files.length) {
        forgetInspection(state.files[index]);
        invalidateSelection();
        state.files.splice(index, 1);
        if (state.files.length === 0 && window.previewManager && window.previewManager.isOpen()) {
          window.previewManager.close();
        }
        updateUI();
        scheduleDraftSave();
      }
    }

    /**
     * Elimina todos los archivos seleccionados.
     */
    function clearAllFiles() {
      state.files.forEach(forgetInspection);
      invalidateSelection();
      state.files = [];
      fileInput.value = '';
      if (window.previewManager && window.previewManager.isOpen()) {
        window.previewManager.close();
      }
      updateUI();
      scheduleDraftSave();
    }

    // --- Listeners de Eventos ---

    // Disparador de selección de archivos desde botón
    btnTriggerUpload.addEventListener('click', (e) => {
      e.stopPropagation();
      fileInput.click();
    });

    // Evento de cambio en el input de archivos
    fileInput.addEventListener('change', () => {
      if (fileInput.files && fileInput.files.length > 0) {
        addFiles(fileInput.files);
        fileInput.value = ''; // Permite volver a seleccionar el mismo archivo si se quitó
      }
    });

    // Drag and Drop en la dropzone
    dropzone.addEventListener('dragenter', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('drag-active');
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.add('drag-active');
    });

    dropzone.addEventListener('dragleave', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!dropzone.contains(e.relatedTarget)) {
        dropzone.classList.remove('drag-active');
      }
    });

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dropzone.classList.remove('drag-active');

      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        addFiles(e.dataTransfer.files);
      }
    });

    // Delegación de eventos para la lista de archivos (previsualizar o remover archivo)
    fileListContent.addEventListener('click', (e) => {
      // Acción de previsualizar (solo sobre archivos con formato admitido)
      const previewBtn = e.target.closest('[data-action="preview"]');
      if (previewBtn) {
        e.stopPropagation();
        const idx = parseInt(previewBtn.getAttribute('data-index'), 10);
        if (!isNaN(idx) && window.previewManager) {
          const clickedFile = state.files[idx];
          const validFiles = state.files.filter(f => isFormatAllowed(f.name));
          const validIdx = validFiles.indexOf(clickedFile);
          if (validIdx >= 0) {
            window.previewManager.open(validFiles, validIdx);
          }
        }
        return;
      }

      // Acción de remover
      const removeBtn = e.target.closest('[data-action="remove"]');
      if (removeBtn) {
        e.stopPropagation();
        const idx = parseInt(removeBtn.getAttribute('data-index'), 10);
        if (!isNaN(idx)) {
          removeFile(idx);
        }
      }
    });

    // Botón de limpiar todo
    btnClearAll.addEventListener('click', (e) => {
      e.stopPropagation();
      clearAllFiles();
    });

    document.addEventListener('h5p:start-project-creation', event => applyDraftContext(event.detail));

    function updateStepIndicators(activeStep) {
      [1, 2, 3].forEach(step => {
        const indicator = document.getElementById(`step-indicator-${step}`);
        if (!indicator) return;
        indicator.classList.toggle('active', step === activeStep);
        indicator.classList.toggle('completed', step < activeStep);
        if (step === activeStep) indicator.setAttribute('aria-current', 'step');
        else indicator.removeAttribute('aria-current');
      });
    }

    function returnToMaterial() {
      const panelUpload = document.getElementById('panel-upload');
      const panelSelector = document.getElementById('panel-selector');
      if (!panelUpload || !panelSelector) return;
      panelSelector.classList.add('hidden');
      panelUpload.classList.remove('hidden');
      updateUI();
      updateStepIndicators(1);
      document.getElementById('btn-next-step')?.focus();
    }

    // Inspeccionar el material antes de configurar la actividad.
    btnNextStep.addEventListener('click', async () => {
      if (state.inspecting || !state.files.length || state.files.length > 20 || state.files.some(file => !isFormatAllowed(file.name))) return;
      if (!window.academicAPI?.inspectDocument) {
        state.inspectionError = 'No se pudo iniciar la inspección. Vuelve a intentarlo.';
        updateUI();
        return;
      }
      const version = state.inspectionVersion;
      const files = [...state.files];
      let newlyInspectedCount = 0;
      state.inspecting = true;
      state.inspectionError = '';
      state.inspectionProgress = files.length === 1
        ? 'Inspeccionando documento…'
        : `Inspeccionando documento 1 de ${files.length}…`;
      updateUI();
      try {
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          if (version !== state.inspectionVersion) return;
          if (state.inspections.has(file)) continue;
          state.inspectionProgress = files.length === 1
            ? 'Inspeccionando documento…'
            : `Inspeccionando documento ${i + 1} de ${files.length}…`;
          updateUI();
          if (!file.size || file.size > 50 * 1024 * 1024) {
            state.inspectionError = `El documento ${i + 1} debe tener contenido y pesar como máximo 50 MiB.`;
            return;
          }
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (version !== state.inspectionVersion) return;
          const result = await window.academicAPI.inspectDocument({ name: file.name, bytes });
          if (version !== state.inspectionVersion) {
            if (result?.status === 'ok') await window.academicAPI.releaseDocument(result.documentId).catch(() => {});
            return;
          }
          if (result?.status !== 'ok') {
            state.inspectionError = `Documento ${i + 1}: ${result?.message || 'No se pudo inspeccionar el documento. Inténtalo nuevamente.'}`;
            return;
          }
          state.inspections.set(file, {
            documentId: result.documentId,
            characterCount: Number.isInteger(result.characterCount) ? result.characterCount : null,
            numPages: Number.isInteger(result.numPages) ? result.numPages : null,
            sectionCount: Number.isInteger(result.sectionCount) ? result.sectionCount : 0
          });
          newlyInspectedCount++;
        }
      } catch {
        if (version === state.inspectionVersion) state.inspectionError = 'No se pudo inspeccionar el documento. Inténtalo nuevamente.';
        return;
      } finally {
        if (version === state.inspectionVersion) {
          state.inspecting = false;
          state.inspectionProgress = '';
          updateUI();
        }
      }
      if (version !== state.inspectionVersion) return;
      const panelUpload = document.getElementById('panel-upload');
      const panelSelector = document.getElementById('panel-selector');
      if (!panelUpload || !panelSelector || panelUpload.classList.contains('hidden')) return;

      const categoryCounts = {
        all: ACTIVITY_CARDS.length,
        evaluation: ACTIVITY_CARDS.filter(card => card.category === 'evaluation').length,
        practice: ACTIVITY_CARDS.filter(card => card.category === 'practice').length,
        study: ACTIVITY_CARDS.filter(card => card.category === 'study').length
      };

      const categoryTabsHtml = ACTIVITY_CATEGORIES.map(cat => `
        <button type="button" class="activity-category-tab${state.activeCategory === cat.id ? ' selected' : ''}" data-category-filter="${cat.id}" aria-pressed="${state.activeCategory === cat.id ? 'true' : 'false'}">
          <span>${escapeHtml(cat.label)}</span>
          <span class="activity-category-count">${categoryCounts[cat.id]}</span>
        </button>`).join('');

      const activeCardsHtml = ACTIVITY_CARDS.map(card => `
        <button type="button" class="activity-type-card" data-activity-type="${card.type}" data-category="${card.category}" aria-pressed="false">
          <div class="activity-card-top">
            <span class="activity-card-library">${escapeHtml(card.library)}</span>
            <span class="activity-card-check" aria-hidden="true">✓ Elegido</span>
          </div>
          <strong class="activity-card-title">${escapeHtml(card.label)}</strong>
          <span class="activity-card-desc">${escapeHtml(card.description)}</span>
          <div class="activity-card-footer">
            <span class="activity-card-scope">${escapeHtml(card.scopeBadge)}</span>
          </div>
        </button>`).join('');

      const quickButtonsHtml = QUICK_COUNTS.map(num => `
        <button type="button" class="btn-quick-count" data-count="${num}" aria-pressed="false">${num}</button>`).join('');

      const initialCard = getActivityCard(state.activityType);
      const initialFileName = initialCard ? initialCard.defaultFileName : 'cuestionario';
      const contextStrategyBannerHtml = buildContextStrategyBannerHtml(files);

      panelSelector.innerHTML = `
        <section class="upcoming-step-card activity-selector-card" id="activity-selector-card" aria-labelledby="selector-title">
          <header class="selector-panel-header">
            <span class="home-kicker">PASO 02 / CONFIGURACIÓN DE ACTIVIDAD</span>
            <h2 id="selector-title" class="selector-panel-title" tabindex="-1">Configura tu actividad H5P</h2>
            <p class="selector-intro">Elige entre los 12 formatos interactivos, define su extensión e incluye instrucciones opcionales. Al generar, el material seleccionado y tus instrucciones se enviarán a Gemini.</p>
          </header>

          ${contextStrategyBannerHtml}

          <div class="selector-section-bar">
            <h3 class="selector-section-title">1. Formato interactivo</h3>
            <div class="activity-category-tabs" role="group" aria-label="Filtrar formatos H5P por categoría">
              ${categoryTabsHtml}
            </div>
          </div>

          <div id="selected-format-hidden-notice" class="selected-format-hidden-notice hidden" role="status" aria-live="polite">
            <span id="selected-format-hidden-text"></span>
            <button type="button" class="btn-text-subtle" id="btn-show-selected-format">Mostrar categoría</button>
          </div>

          <div class="activity-selector-grid" role="group" aria-label="Formatos H5P disponibles">
            ${activeCardsHtml}
          </div>

          <div class="generation-fields">
            <h3 class="selector-section-title">2. Parámetros e instrucciones</h3>
            <div class="generation-fields-row">
              <div class="generation-field-group">
                <label for="question-count" id="question-count-label">Cantidad de elementos</label>
                <div class="question-count-control">
                  <div class="quick-count-group" role="group" aria-label="Selección rápida de cantidad">
                    ${quickButtonsHtml}
                  </div>
                  <input id="question-count" type="number" min="1" max="20" value="${state.questionCount}" inputmode="numeric">
                </div>
                <p id="question-count-hint" class="generation-field-hint">Selecciona un formato para ajustar su extensión o usa un botón rápido.</p>
              </div>
              <div class="generation-field-group">
                <label for="h5p-name">Nombre y título de la actividad</label>
                <input id="h5p-name" type="text" maxlength="180" value="${initialFileName}" autocomplete="off">
                <p class="generation-field-hint">Se usará como título en H5P y nombre sugerido al guardar.</p>
              </div>
            </div>

            <div class="upload-prompt-section">
              <div class="upload-prompt-header">
                <label for="upload-prompt-input" class="upload-prompt-label">
                  Instrucciones para la actividad (opcional)
                </label>
                <span id="upload-prompt-counter" class="upload-prompt-counter" aria-live="polite">0 / 10.000 caracteres</span>
              </div>
              <textarea
                id="upload-prompt-input"
                class="upload-prompt-textarea"
                rows="3"
                maxlength="10000"
                aria-describedby="upload-prompt-counter"
                placeholder="${escapeHtml(initialCard?.promptPlaceholder || DEFAULT_PROMPT_PLACEHOLDER)}"></textarea>
            </div>
          </div>

          <div id="generation-progress" class="generation-progress-banner hidden" role="status" aria-live="polite" aria-atomic="true" aria-hidden="true">
            <span class="generation-spinner" aria-hidden="true"></span>
            <span id="generation-progress-step"></span>
            <button type="button" class="btn-secondary btn-cancel-generation" id="btn-cancel-generation">Cancelar</button>
          </div>
          <p id="generation-status" role="status" aria-live="polite" aria-atomic="true"></p>
          <div id="generation-fallback-bar" class="generation-fallback-bar hidden" aria-hidden="true">
            <span class="generation-fallback-hint">Si prefieres abarcar todo el material sin filtrar por esas palabras clave, puedes reintentar con muestreo estratificado.</span>
            <button type="button" class="btn-secondary btn-sm" id="btn-retry-global-coverage">Generar con cobertura global</button>
          </div>
          <div id="step2-traceability-container" class="step2-traceability-container hidden"></div>

          <footer class="upcoming-step-actions selector-footer-actions">
            <button type="button" class="btn-secondary" id="btn-back-to-material">
              <svg class="icon-svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
              <span>Volver al material</span>
            </button>
            <div class="selector-primary-actions">
              <button type="button" class="btn-secondary hidden" id="btn-open-existing-editor">Abrir editor</button>
              <button type="button" class="btn-secondary hidden" id="btn-reveal-saved-h5p">Ver en carpeta</button>
              <button type="button" class="btn-primary hidden" id="btn-save-h5p">Guardar archivo H5P</button>
              <button type="button" class="btn-primary" id="btn-generate-h5p" disabled>Generar Evaluación</button>
            </div>
          </footer>
        </section>`;
      panelUpload.classList.add('hidden');
      panelSelector.classList.remove('hidden');
      updateStepIndicators(2);
      if (newlyInspectedCount > 0) {
        window.uiMessage?.(
          files.length === 1
            ? 'Documento inspeccionado y listo para configurar.'
            : `${files.length} documentos inspeccionados y listos para configurar.`,
          'success'
        );
      }

      const selectorCard = document.getElementById('activity-selector-card');
      const backButton = document.getElementById('btn-back-to-material');
      const generateButton = document.getElementById('btn-generate-h5p');
      const saveButton = document.getElementById('btn-save-h5p');
      const revealSavedButton = document.getElementById('btn-reveal-saved-h5p');
      const openExistingEditorButton = document.getElementById('btn-open-existing-editor');
      const status = document.getElementById('generation-status');
      const fallbackBar = document.getElementById('generation-fallback-bar');
      const retryGlobalButton = document.getElementById('btn-retry-global-coverage');
      const step2TraceabilityEl = document.getElementById('step2-traceability-container');
      const progressBanner = document.getElementById('generation-progress');
      const progressStep = document.getElementById('generation-progress-step');
      const cancelButton = document.getElementById('btn-cancel-generation');
      const countLabel = document.getElementById('question-count-label');
      const countInput = document.getElementById('question-count');
      const countHint = document.getElementById('question-count-hint');
      const nameInput = document.getElementById('h5p-name');
      const promptInput = document.getElementById('upload-prompt-input');
      const promptCounter = document.getElementById('upload-prompt-counter');
      const hiddenFormatNotice = document.getElementById('selected-format-hidden-notice');
      const hiddenFormatText = document.getElementById('selected-format-hidden-text');
      const showSelectedFormatBtn = document.getElementById('btn-show-selected-format');
      const categoryTabButtons = Array.from(panelSelector.querySelectorAll('.activity-category-tab'));
      const activeCardButtons = Array.from(panelSelector.querySelectorAll('.activity-type-card'));
      const quickCountButtons = Array.from(panelSelector.querySelectorAll('.btn-quick-count'));

      let packageId = null;
      let lastTraceability = null;
      let lastSavedProjectId = null;
      let isGenerating = false;
      let generation = null;
      let isSaving = false;

      const focusControl = control => {
        if (!window.uiDialog?.isOpen()) control.focus();
      };
      const isCurrentView = version => version === state.inspectionVersion &&
        generateButton.isConnected && !panelSelector.classList.contains('hidden');

      backButton?.addEventListener('click', () => {
        if (isGenerating || isSaving) return;
        returnToMaterial();
      });

      const setGlobalFallbackVisible = (visible) => {
        if (!fallbackBar) return;
        fallbackBar.classList.toggle('hidden', !visible);
        fallbackBar.setAttribute('aria-hidden', String(!visible));
        if (retryGlobalButton) retryGlobalButton.disabled = !visible || isGenerating || isSaving;
      };

      const showStatus = (message, tone = 'info', { allowGlobalFallback = false } = {}) => {
        const normalizedTone = tone === true ? 'error' : (tone === false ? 'info' : tone);
        const isError = normalizedTone === 'error';
        status.setAttribute('role', isError ? 'alert' : 'status');
        status.setAttribute('aria-live', isError ? 'assertive' : 'polite');
        status.setAttribute('aria-atomic', 'true');
        if (message) {
          status.dataset.state = normalizedTone;
        } else {
          delete status.dataset.state;
        }
        status.textContent = message;
        setGlobalFallbackVisible(Boolean(allowGlobalFallback && message));
      };

      const invalidatePreparedPackage = () => {
        packageId = null;
        lastTraceability = null;
        lastSavedProjectId = null;
        saveButton.classList.add('hidden');
        revealSavedButton?.classList.add('hidden');
        setGlobalFallbackVisible(false);
        if (step2TraceabilityEl) {
          step2TraceabilityEl.innerHTML = '';
          step2TraceabilityEl.classList.add('hidden');
        }
      };

      const openSourceFromLoadedFiles = (payload) => {
        const docName = payload?.fragment?.documentName;
        if (!docName) return false;
        const idx = state.files.findIndex(file => file && file.name === docName);
        if (idx >= 0 && window.previewManager?.open) {
          window.previewManager.open(state.files, idx, {
            initialPage: payload.fragment.page,
            evidenceContext: payload
          });
          return true;
        }
        return false;
      };

      step2TraceabilityEl?.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-action="open-step2-evidence-source"]');
        if (!btn || !lastTraceability?.fragments) return;
        const evidenceId = btn.dataset.evidenceId;
        const fragment = lastTraceability.fragments.find(frag => frag.id === evidenceId);
        if (!fragment) return;
        const surroundingFragments = window.H5PEditorEvidence?.getSurroundingFragments
          ? window.H5PEditorEvidence.getSurroundingFragments(lastTraceability.fragments, evidenceId)
          : [fragment];
        const payload = {
          fragment,
          surroundingFragments,
          sourceAvailable: state.files.some(file => file && file.name === fragment.documentName)
        };
        if (!openSourceFromLoadedFiles(payload)) {
          window.previewManager?.openEvidenceContext?.(payload);
        }
      });

      const syncSelectorUI = () => {
        const controlsLocked = isGenerating || isSaving;
        const selectedCard = getActivityCard(state.activityType);
        const isFixedSingle = Boolean(selectedCard && selectedCard.fixedCount !== null);
        const minCount = selectedCard ? selectedCard.minCount : 1;
        const maxCount = selectedCard ? selectedCard.maxCount : 20;

        categoryTabButtons.forEach(tab => {
          const isCurrent = tab.dataset.categoryFilter === state.activeCategory;
          tab.classList.toggle('selected', isCurrent);
          tab.setAttribute('aria-pressed', String(isCurrent));
          tab.disabled = controlsLocked;
        });

        activeCardButtons.forEach(card => {
          const isSelected = card.dataset.activityType === state.activityType;
          const visible = state.activeCategory === 'all' || card.dataset.category === state.activeCategory;
          card.classList.toggle('hidden', !visible);
          card.classList.toggle('selected', isSelected);
          card.setAttribute('aria-pressed', String(isSelected));
          card.disabled = controlsLocked;
        });

        const selectedHiddenByFilter = Boolean(
          selectedCard && state.activeCategory !== 'all' && selectedCard.category !== state.activeCategory
        );
        if (hiddenFormatNotice && hiddenFormatText) {
          hiddenFormatNotice.classList.toggle('hidden', !selectedHiddenByFilter);
          if (selectedHiddenByFilter) {
            hiddenFormatText.textContent = `Formato seleccionado: ${selectedCard.label} (en ${selectedCard.categoryLabel}).`;
          }
        }
        if (showSelectedFormatBtn) showSelectedFormatBtn.disabled = controlsLocked;
        if (retryGlobalButton && fallbackBar && !fallbackBar.classList.contains('hidden')) {
          retryGlobalButton.disabled = controlsLocked;
        }

        if (countLabel) {
          countLabel.textContent = selectedCard
            ? `Cantidad de ${selectedCard.unitPlural}`
            : 'Cantidad de elementos';
        }

        countInput.min = String(minCount);
        countInput.max = String(maxCount);

        if (isFixedSingle) {
          state.questionCount = selectedCard.fixedCount;
          countInput.value = String(selectedCard.fixedCount);
          countInput.disabled = true;
          countHint.textContent = `${selectedCard.library} exporta un reactivo individual (1 ${selectedCard.unitSingular}).`;
        } else {
          countInput.disabled = controlsLocked;
          countHint.textContent = selectedCard
            ? `Elige entre ${minCount} y ${maxCount} ${selectedCard.unitPlural} o usa un botón rápido.`
            : 'Elige entre 1 y 20 elementos o usa un botón rápido.';
        }

        const parsedCount = isFixedSingle ? selectedCard.fixedCount : Number(countInput.value);
        const countValid = Number.isInteger(parsedCount) && parsedCount >= minCount && parsedCount <= maxCount;

        quickCountButtons.forEach(btn => {
          const value = Number(btn.dataset.count);
          const allowedForFormat = !isFixedSingle && value >= minCount && value <= maxCount;
          const isActive = allowedForFormat && countValid && parsedCount === value;
          btn.classList.toggle('selected', isActive);
          btn.setAttribute('aria-pressed', String(isActive));
          btn.disabled = controlsLocked || !allowedForFormat;
        });

        nameInput.disabled = controlsLocked;
        if (promptInput) {
          promptInput.disabled = controlsLocked;
          promptInput.placeholder = selectedCard?.promptPlaceholder || DEFAULT_PROMPT_PLACEHOLDER;
        }
        if (backButton) backButton.disabled = controlsLocked;
        if (revealSavedButton) revealSavedButton.disabled = controlsLocked;
        if (openExistingEditorButton) {
          const canResumeEditor = Boolean(state.hasEditable && state.draftId);
          openExistingEditorButton.classList.toggle('hidden', !canResumeEditor);
          openExistingEditorButton.disabled = controlsLocked;
        }
        saveButton.disabled = controlsLocked;
        generateButton.disabled = controlsLocked || !selectedCard || !countValid;
      };

      const returnFromEditorToConfig = async () => {
        const panelExport = document.getElementById('panel-export');
        const currentEditorState = window.editorManager?.getState?.();
        if (currentEditorState?.exportState === 'exported' && !currentEditorState?.sessionId) {
          if (state.courseId && state.courseId !== 'unassigned') {
            await window.coursesManager?.navigateToCourseDetail?.(state.courseId);
          } else {
            await window.coursesManager?.navigateToHome?.();
          }
          return;
        }
        if (panelExport) panelExport.classList.add('hidden');
        panelSelector.classList.remove('hidden');
        updateStepIndicators(2);
        const topbarTitle = document.getElementById('app-topbar-title');
        if (topbarTitle) topbarTitle.textContent = 'Nueva actividad';
        syncSelectorUI();
        focusControl(document.getElementById('selector-title') || generateButton);
      };

      const openStep3WithSession = (sessionDto) => {
        const panelExport = document.getElementById('panel-export');
        if (!panelExport || !window.editorManager) return;
        panelUpload.classList.add('hidden');
        panelSelector.classList.add('hidden');
        panelExport.classList.remove('hidden');
        updateStepIndicators(3);
        const topbarTitle = document.getElementById('app-topbar-title');
        if (topbarTitle) topbarTitle.textContent = 'Revisar y exportar';
        window.editorManager.mountSession(sessionDto, {
          origin: 'wizard',
          onBack: returnFromEditorToConfig,
          onCreateAnother: ({ courseId } = {}) => {
            window.coursesManager?.startProjectCreation?.(courseId || state.courseId || 'unassigned', null);
          },
          liveSourceNames: state.files.map(file => file?.name).filter(Boolean),
          getActiveDocumentIds: () => state.files.map(file => getInspectionId(file)).filter(Boolean),
          onOpenSource: openSourceFromLoadedFiles
        });
      };

      openExistingEditorButton?.addEventListener('click', async () => {
        if (isGenerating || isSaving || !state.draftId) return;
        const activeSessionId = window.editorManager?.getSessionId?.();
        const activeDraftId = window.editorManager?.getDraftId?.();
        if (activeSessionId && activeDraftId === state.draftId && window.editorManager?.getState?.()?.activity) {
          const panelExport = document.getElementById('panel-export');
          if (panelExport) {
            panelSelector.classList.add('hidden');
            panelExport.classList.remove('hidden');
            updateStepIndicators(3);
            const topbarTitle = document.getElementById('app-topbar-title');
            if (topbarTitle) topbarTitle.textContent = 'Revisar y exportar';
            window.editorManager.syncCompactMode?.();
            document.getElementById('editor-panel-title')?.focus();
            return;
          }
        }
        try {
          await window.editorManager?.closeSession?.({ flushFirst: true });
          const opened = await window.academicAPI?.openEditor?.({ draftId: state.draftId });
          if (opened?.status !== 'ok' || !opened.activity) {
            showStatus(opened?.message || 'No se pudo abrir el editor de este borrador.', 'error');
            return;
          }
          openStep3WithSession(opened);
        } catch {
          showStatus('No se pudo abrir el editor de este borrador.', 'error');
        }
      });

      const setGeneratingState = (active, stageMessage = '') => {
        isGenerating = active;
        if (active) showStatus('');
        selectorCard?.classList.toggle('is-generating', active);
        progressBanner.classList.toggle('hidden', !active);
        progressBanner.setAttribute('aria-hidden', String(!active));
        progressStep.textContent = active ? stageMessage : '';
        if (cancelButton) {
          cancelButton.disabled = !active;
          cancelButton.textContent = 'Cancelar';
        }
        syncSelectorUI();
      };

      async function cancelGeneration(operation) {
        if (!operation || operation.cancelRequested) return;
        operation.cancelRequested = true;
        if (!operation.requestSent) {
          if (isCurrentView(operation.version)) {
            setGeneratingState(false);
            showStatus('La generación fue cancelada.');
            focusControl(generateButton);
          }
          generation = null;
          activeGenerationCanceller = null;
          return;
        }
        cancelButton.disabled = true;
        progressStep.textContent = 'Cancelando generación…';
        try {
          const result = await window.academicAPI.cancelGeneration();
          if (result?.status === 'ok' && result.cancelled) return;
        } catch {
          // La generación puede continuar si no se pudo solicitar su cancelación.
        }
        if (generation === operation && isCurrentView(operation.version)) {
          operation.cancelRequested = false;
          progressStep.textContent = 'No se pudo solicitar la cancelación. La generación sigue en curso.';
          cancelButton.disabled = false;
          focusControl(cancelButton);
        }
      }

      cancelButton?.addEventListener('click', () => cancelGeneration(generation));

      categoryTabButtons.forEach(tab => {
        tab.addEventListener('click', () => {
          if (isGenerating) return;
          const nextCategory = tab.dataset.categoryFilter;
          if (!nextCategory || !Object.hasOwn(categoryCounts, nextCategory)) return;
          state.activeCategory = nextCategory;
          syncSelectorUI();
        });
      });

      showSelectedFormatBtn?.addEventListener('click', () => {
        const selectedCard = getActivityCard(state.activityType);
        if (isGenerating || !selectedCard) return;
        state.activeCategory = selectedCard.category;
        syncSelectorUI();
      });

      activeCardButtons.forEach(cardBtn => {
        cardBtn.addEventListener('click', () => {
          if (isGenerating) return;
          const clickedType = cardBtn.dataset.activityType;
          const clickedCard = getActivityCard(clickedType);
          if (!clickedCard) return;

          const nextType = state.activityType === clickedType ? null : clickedType;
          const nextCard = getActivityCard(nextType);
          state.activityType = nextType;

          if (nextCard) {
            if (nextCard.fixedCount !== null) {
              state.questionCount = nextCard.fixedCount;
            } else {
              const clamped = Math.min(nextCard.maxCount, Math.max(nextCard.minCount, state.lastVariableCount));
              state.questionCount = clamped;
              countInput.value = String(clamped);
            }
            const currentName = nameInput.value.trim();
            if (!currentName || DEFAULT_FILE_NAMES.has(currentName)) {
              nameInput.value = nextCard.defaultFileName;
            }
          } else {
            state.questionCount = state.lastVariableCount;
            countInput.value = String(state.questionCount);
          }

          invalidatePreparedPackage();
          showStatus('');
          syncSelectorUI();
          scheduleDraftSave();
        });
      });

      quickCountButtons.forEach(btn => {
        btn.addEventListener('click', () => {
          const selectedCard = getActivityCard(state.activityType);
          if (isGenerating || (selectedCard && selectedCard.fixedCount !== null)) return;
          const minCount = selectedCard ? selectedCard.minCount : 1;
          const maxCount = selectedCard ? selectedCard.maxCount : 20;
          const value = Number(btn.dataset.count);
          if (!Number.isInteger(value) || value < minCount || value > maxCount) return;
          state.questionCount = value;
          state.lastVariableCount = value;
          countInput.value = String(value);
          invalidatePreparedPackage();
          showStatus('');
          syncSelectorUI();
          scheduleDraftSave();
        });
      });

      countInput.addEventListener('input', () => {
        const selectedCard = getActivityCard(state.activityType);
        if (isGenerating || (selectedCard && selectedCard.fixedCount !== null)) return;
        const minCount = selectedCard ? selectedCard.minCount : 1;
        const maxCount = selectedCard ? selectedCard.maxCount : 20;
        const unitLabel = selectedCard ? selectedCard.unitPlural : 'elementos';
        const rawValue = countInput.value.trim();
        if (rawValue === '') {
          showStatus('');
          invalidatePreparedPackage();
          syncSelectorUI();
          return;
        }
        const value = Number(rawValue);
        if (Number.isInteger(value) && value >= minCount && value <= maxCount) {
          state.questionCount = value;
          state.lastVariableCount = value;
          showStatus('');
          scheduleDraftSave();
        } else {
          showStatus(`Elige entre ${minCount} y ${maxCount} ${unitLabel}.`, true);
        }
        invalidatePreparedPackage();
        syncSelectorUI();
      });

      countInput.addEventListener('blur', () => {
        const selectedCard = getActivityCard(state.activityType);
        if (isGenerating || (selectedCard && selectedCard.fixedCount !== null)) return;
        const minCount = selectedCard ? selectedCard.minCount : 1;
        const maxCount = selectedCard ? selectedCard.maxCount : 20;
        const unitLabel = selectedCard ? selectedCard.unitPlural : 'elementos';
        const rawValue = countInput.value.trim();
        const value = Number(rawValue);
        if (!rawValue || !Number.isInteger(value) || value < minCount || value > maxCount) {
          showStatus(`Elige entre ${minCount} y ${maxCount} ${unitLabel}.`, true);
        }
      });

      if (promptInput) {
        promptInput.value = state.prompt;
        updatePromptCounter(promptCounter);
        promptInput.addEventListener('input', (e) => {
          if (isGenerating) return;
          const nextPrompt = e.target.value.slice(0, 10000);
          if (e.target.value.length > 10000) e.target.value = nextPrompt;
          state.prompt = nextPrompt;
          updatePromptCounter(promptCounter);
          invalidatePreparedPackage();
          scheduleDraftSave();
        });
      }

      syncSelectorUI();

      async function runGeneration({ contextMode = 'auto' } = {}) {
        const selectedCard = getActivityCard(state.activityType);
        if (!selectedCard) {
          showStatus('Selecciona un tipo de actividad antes de generar.', true);
          activeCardButtons.find(btn => !btn.classList.contains('hidden'))?.focus();
          return;
        }
        const count = selectedCard.fixedCount !== null ? selectedCard.fixedCount : Number(countInput.value);
        if (!Number.isInteger(count) || count < selectedCard.minCount || count > selectedCard.maxCount) {
          showStatus(`Elige entre ${selectedCard.minCount} y ${selectedCard.maxCount} ${selectedCard.unitPlural}.`, true);
          countInput.focus();
          return;
        }
        state.questionCount = count;
        if (selectedCard.fixedCount === null) state.lastVariableCount = count;
        if (state.prompt.length > 10000) { showStatus('Las instrucciones no pueden superar 10.000 caracteres.', true); return; }
        const requestedTitle = nameInput.value.trim();
        if (requestedTitle.length > 180 || /[\x00-\x1f\x7f]/.test(requestedTitle)) {
          showStatus('Escribe un nombre de actividad válido (máximo 180 caracteres).', true);
          nameInput.focus();
          return;
        }
        if (!window.configManager || !window.academicAPI?.generateH5P) { showStatus('No se pudo iniciar la generación.', true); return; }
        if (isGenerating || isSaving) return;

        const isEditableFormat = EDITABLE_ACTIVITY_TYPES.has(selectedCard.type);
        const existingMountedMatches = Boolean(
          state.draftId &&
          window.editorManager?.getDraftId?.() === state.draftId &&
          window.editorManager?.getState?.()?.activity
        );
        if (isEditableFormat && (state.hasEditable || existingMountedMatches)) {
          const confirmed = await window.uiDialog?.confirm?.({
            title: '¿Reemplazar el contenido editable actual?',
            message: 'Este borrador ya contiene una actividad generada. Si vuelves a generar, se perderán los cambios realizados en el editor.',
            confirmLabel: 'Regenerar actividad'
          });
          if (!confirmed) return;
        }

        const operation = { version: state.inspectionVersion, requestSent: false, cancelRequested: false };
        generation = operation;
        activeGenerationCanceller = () => cancelGeneration(operation);
        setGeneratingState(true, 'Comprobando la configuración de Gemini…');
        const isCurrent = () => generation === operation && isCurrentView(operation.version);
        let temporarySessionId = null;
        try {
          await window.configManager.refreshStatus();
          if (!isCurrent() || operation.cancelRequested) return;
          if (!window.configManager.hasApiKey()) {
            setGeneratingState(false);
            await window.configManager.requireApiKey(() => {
              if (isCurrentView(operation.version)) runGeneration({ contextMode });
            }, () => isCurrentView(operation.version));
            return;
          }
          invalidatePreparedPackage();
          const documentIds = state.files.map(file => getInspectionId(file));
          const payload = {
            documentIds,
            activityType: selectedCard.type,
            questionCount: count,
            instructions: state.prompt
          };
          if (requestedTitle) payload.title = requestedTitle;
          if (contextMode === 'global-stratified') payload.contextMode = 'global-stratified';

          if (isEditableFormat) {
            progressStep.textContent = 'Preparando borrador y sesión de edición…';
            const ensuredDraftId = await saveDraftNow();
            if (!isCurrent() || operation.cancelRequested) return;
            if (!ensuredDraftId) {
              setGeneratingState(false);
              showStatus('No se pudo preparar el borrador antes de generar. Inténtalo nuevamente.', 'error');
              focusControl(generateButton);
              return;
            }
            let sessionId = null;
            if (window.editorManager?.getDraftId?.() === ensuredDraftId && window.editorManager?.getSessionId?.()) {
              await window.editorManager.flush();
              sessionId = window.editorManager.getSessionId();
            } else {
              await window.editorManager?.closeSession?.({ flushFirst: true });
              const opened = await window.academicAPI.openEditor({ draftId: ensuredDraftId });
              if (!isCurrent() || operation.cancelRequested) {
                if (opened?.status === 'ok' && opened.sessionId) {
                  await window.academicAPI.closeEditor({ sessionId: opened.sessionId }).catch(() => {});
                }
                return;
              }
              if (opened?.status !== 'ok' || !opened.sessionId) {
                setGeneratingState(false);
                showStatus(opened?.message || 'No se pudo iniciar la sesión del editor.', 'error');
                focusControl(generateButton);
                return;
              }
              sessionId = opened.sessionId;
              temporarySessionId = sessionId;
            }
            payload.sessionId = sessionId;
          }

          progressStep.textContent = contextMode === 'global-stratified'
            ? 'Seleccionando muestra representativa del material y generando con Gemini…'
            : (isEditableFormat
              ? 'Generando contenido editable con Gemini…'
              : 'Generando y preparando la actividad H5P…');
          operation.requestSent = true;
          const result = await window.academicAPI.generateH5P(payload);
          if (!isCurrent()) {
            if (temporarySessionId) {
              await window.academicAPI.closeEditor({ sessionId: temporarySessionId }).catch(() => {});
              temporarySessionId = null;
            }
            return;
          }
          setGeneratingState(false);
          if (isEditableFormat) {
            if (result?.status !== 'ok' || result.kind !== 'editable') {
              if (temporarySessionId) {
                await window.academicAPI.closeEditor({ sessionId: temporarySessionId }).catch(() => {});
                temporarySessionId = null;
              }
              const tone = result?.code === 'GENERATION_CANCELLED' ? 'info' : 'error';
              const canRetryGlobal = result?.code === 'NO_RELEVANT_CONTEXT';
              showStatus(result?.message || 'No se pudo generar la actividad.', tone, { allowGlobalFallback: canRetryGlobal });
              focusControl(canRetryGlobal && retryGlobalButton ? retryGlobalButton : generateButton);
              return;
            }
            temporarySessionId = null;
            state.hasEditable = true;
            Promise.resolve(window.coursesManager?.refreshDrafts?.()).catch(() => {});
            openStep3WithSession(result);
            return;
          }
          if (result?.status !== 'ok' || result.kind !== 'package') {
            const tone = result?.code === 'GENERATION_CANCELLED' ? 'info' : 'error';
            const canRetryGlobal = result?.code === 'NO_RELEVANT_CONTEXT';
            showStatus(result?.message || 'No se pudo generar la actividad.', tone, { allowGlobalFallback: canRetryGlobal });
            focusControl(canRetryGlobal && retryGlobalButton ? retryGlobalButton : generateButton);
            return;
          }
          packageId = result.packageId;
          lastTraceability = result.traceability || null;
          saveButton.classList.remove('hidden');
          if (step2TraceabilityEl && lastTraceability && window.H5PEditorEvidence?.renderReadOnlyTraceabilityHtml) {
            const liveSet = new Set(state.files.map(file => file?.name).filter(Boolean));
            const html = window.H5PEditorEvidence.renderReadOnlyTraceabilityHtml(lastTraceability, { liveSourceNames: liveSet });
            step2TraceabilityEl.innerHTML = html;
            step2TraceabilityEl.classList.toggle('hidden', !html);
          }
          const unit = result.questionCount === 1 ? selectedCard.unitSingular : selectedCard.unitPlural;
          const ragNote = result.contextSummary?.mode === 'rag-bm25'
            ? ` Se seleccionaron ${result.contextSummary.selectedFragments} fragmentos mediante recuperación textual local.`
            : '';
          showStatus(`${selectedCard.label} preparada con ${result.questionCount} ${unit}.${ragNote} Puedes revisar su trazabilidad aquí, guardarlo y revisarlo en Lumi. Comprueba las respuestas y explicaciones antes de usarlo con estudiantes.`, 'success');
          focusControl(saveButton);
        } catch {
          if (temporarySessionId) {
            await window.academicAPI.closeEditor({ sessionId: temporarySessionId }).catch(() => {});
            temporarySessionId = null;
          }
          if (isCurrent()) {
            setGeneratingState(false);
            showStatus('No se pudo generar la actividad. Inténtalo nuevamente.', 'error');
            focusControl(generateButton);
          }
        } finally {
          if (generation === operation) {
            generation = null;
            activeGenerationCanceller = null;
            if (isGenerating && isCurrentView(operation.version)) setGeneratingState(false);
          }
        }
      }

      generateButton.addEventListener('click', () => runGeneration({ contextMode: 'auto' }));
      retryGlobalButton?.addEventListener('click', () => runGeneration({ contextMode: 'global-stratified' }));
      saveButton.addEventListener('click', async () => {
        if (!packageId || isSaving || isGenerating) return;
        const suggestedName = nameInput.value.trim();
        const baseName = suggestedName.replace(/\.h5p$/i, '').trim();
        if (!baseName || /[\\/:*?"<>|\x00-\x1f\x7f]/.test(suggestedName) || suggestedName === '.' || suggestedName === '..' || baseName === '.' || baseName === '..') {
          showStatus('Escribe un nombre de archivo válido (sin barras ni caracteres especiales como : * ? " < > |).', 'error'); nameInput.focus(); return;
        }
        const saveContext = {
          version: state.inspectionVersion,
          draftToken: draftContextToken,
          draftId: state.draftId,
          courseId: state.courseId || 'unassigned',
          packageId
        };
        const isCurrent = () => isCurrentView(saveContext.version) &&
          draftContextToken === saveContext.draftToken && packageId === saveContext.packageId;
        isSaving = true;
        const originalSaveLabel = saveButton.textContent;
        saveButton.textContent = 'Guardando…';
        syncSelectorUI();
        showStatus('Elige dónde guardar el archivo…', 'progress');
        try {
          const result = await window.academicAPI.saveH5PFile({
            packageId: saveContext.packageId, suggestedName, courseId: saveContext.courseId
          });
          const savedFileLabel = typeof result?.fileName === 'string' && result.fileName.trim() ? `«${result.fileName.trim()}»` : 'el archivo H5P';
          const savedFolderLabel = typeof result?.folderName === 'string' && result.folderName.trim() ? ` en la carpeta «${result.folderName.trim()}»` : '';
          const savedMessage = result?.projectSaved
            ? `Archivo ${savedFileLabel} guardado${savedFolderLabel} y registrado en tus proyectos.`
            : `Archivo ${savedFileLabel} guardado${savedFolderLabel}. Aviso: no se pudo registrar en tus proyectos.`;
          const savedTone = result?.projectSaved ? 'success' : 'warning';
          if (!isCurrent()) {
            if (result?.status === 'ok') window.uiMessage?.(savedMessage, savedTone);
            return;
          }
          if (result?.status === 'cancelled') { showStatus('Guardado cancelado. Puedes intentarlo nuevamente.', 'info'); return; }
          if (result?.status !== 'ok') { showStatus(result?.message || 'No se pudo guardar el archivo.', 'error'); return; }
          if (saveContext.draftId && state.draftId === saveContext.draftId) {
            const completedDraftId = saveContext.draftId;
            window.clearTimeout(draftSaveTimer);
            state.draftId = null;
            draftContextToken++;
            saveContext.draftToken = draftContextToken;
            window.coursesManager?.deleteDraft?.(completedDraftId).catch(() => {});
          }
          if (result.projectSaved && typeof result.projectId === 'string' && result.projectId) {
            lastSavedProjectId = result.projectId;
            revealSavedButton?.classList.remove('hidden');
          } else {
            lastSavedProjectId = null;
            revealSavedButton?.classList.add('hidden');
          }
          if (result.projectSaved) {
            Promise.resolve(window.coursesManager?.onProjectExported?.(saveContext.courseId)).catch(() => {});
          }
          showStatus(savedMessage, savedTone);
        } catch {
          if (isCurrent()) showStatus('No se pudo guardar el archivo. Inténtalo nuevamente.', 'error');
        } finally {
          isSaving = false;
          if (isCurrent()) {
            saveButton.textContent = originalSaveLabel;
            syncSelectorUI();
          }
        }
      });
      revealSavedButton?.addEventListener('click', async () => {
        if (!lastSavedProjectId || !window.academicAPI?.revealProjectFile) return;
        try {
          const result = await window.academicAPI.revealProjectFile(lastSavedProjectId);
          if (result?.status === 'ok') return;
          if (result?.status === 'missing') {
            showStatus('El archivo .h5p ya no se encuentra en esa ubicación. Pudo moverse o eliminarse.', true);
            return;
          }
          showStatus('No se pudo abrir la carpeta del archivo guardado.', true);
        } catch {
          showStatus('No se pudo abrir la carpeta del archivo guardado.', true);
        }
      });
      document.getElementById('selector-title')?.focus();
    });

    // Prevenir comportamiento por defecto de arrastrar archivos a nivel de ventana
    window.addEventListener('dragover', (e) => e.preventDefault(), false);
    window.addEventListener('drop', (e) => e.preventDefault(), false);

    // Render inicial
    updateUI();
  }

  // Interfaz pública para interoperabilidad con otros módulos
  window.uploadManager = {
    getFiles: () => state.files.filter(f => isFormatAllowed(f.name)),
    getAllFiles: () => [...state.files],
    hasErrors: () => state.files.some(f => !isFormatAllowed(f.name)),
    getPrompt: () => state.prompt,
    getActivityType: () => state.activityType,
    getQuestionCount: () => state.questionCount,
    getActivityConfig: () => ({ activityType: state.activityType, questionCount: state.questionCount }),
    getDocumentIds: () => state.files.length && state.files.every(file => Boolean(getInspectionId(file)))
      ? state.files.map(file => getInspectionId(file)) : [],
    flushDraft: () => flushDraftHandler(),
    leaveWizard: () => leaveWizardHandler(),
    onDraftDeleted: (draftId) => draftDeletedHandler(draftId),
    getDraftId: () => state.draftId,
    hasEditable: () => state.hasEditable,
    clearFiles: () => {
      const btnClearAll = document.getElementById('btn-clear-all');
      if (btnClearAll) btnClearAll.click();
    }
  };

  // Inicializar al cargar el DOM o inmediatamente si ya cargó
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUploadPanel);
  } else {
    initUploadPanel();
  }
})();
