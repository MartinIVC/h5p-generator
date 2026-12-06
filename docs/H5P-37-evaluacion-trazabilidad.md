# H5P-37 · Trazabilidad verificable del contenido educativo generado

Implementación y evaluación de [H5P-37](https://h5p-rag-generator.atlassian.net/browse/H5P-37) sobre la rama `feat/h5p-37-trazabilidad-evidencia` (integrada con `develop` `cd12385`, incluyendo `H5P-30` y `H5P-20`).

## 1. Alcance y matriz de formatos soportados

### 1.1 Formatos H5P

| Formato H5P | Generación con `evidenciaIds` | Visualización e interacción | Persistencia local y exportación `.h5p` |
|---|---|---|---|
| `questionset` (`H5P.QuestionSet 1.17`) | **Sí** (exigido y validado contra mapa de evidencia) | **Paso 3 editable:** panel de evidencia por pregunta, estado (`linked` / `needs_review` / `insufficient`), reasignación local desde catálogo, confirmación de evidencia vigente y salto a fuente/contexto guardado | Persiste en `userData/editorial/` (`0600`, <= 1 MiB, catálogo <= 450 KiB). **Excluida por completo de `.h5p`, `academic_store.json` y copias v1** |
| `multichoice` (`H5P.MultiChoice 1.14`) | **Sí** | **Paso 3 editable:** igual que `QuestionSet` (1 reactivo) | Persiste en `userData/editorial/` (`0600`). **Excluida de `.h5p` y copias v1** |
| `truefalse` (`H5P.TrueFalse 1.8`) | **Sí** | **Paso 3 editable:** igual que `QuestionSet` (1 afirmación) | Persiste en `userData/editorial/` (`0600`). **Excluida de `.h5p` y copias v1** |
| `singlechoiceset`, `blanks`, `dragtext`, `summary`, `sortparagraphs`, `crossword`, `findthewords`, `accordion`, `flashcards` (9 formatos) | **Sí** (contrato genérico en `prompts.js`, `activityValidation.js`, `llmClient.js` y `h5pGeneration.js`) | **Paso 2 (solo lectura, previo a `H5P-46`):** panel desplegable *«Trazabilidad del contenido generado»* con documento, página/sección real, extracto y botón **«Ver en fuente»** antes de guardar | Transitoria en sesión del Paso 2; **`evidenciaIds` se eliminan antes de invocar `h5pPackageWorker.js`**. Edición y persistencia local de estos 9 formatos quedan coordinadas con `H5P-46` |

### 1.2 Metadatos reales por formato de documento fuente (sin inventar páginas)

| Extensión | Parser | `page` | `section` | Offsets (`startOffset..endOffset`) | Visor al pulsar «Ver en fuente» |
|---|---|---|---|---|---|
| `.pdf` | `pdf-parse@2.4.5` (`TextResult.pages`) | Real (1-based) | `null` | Sí | Visor PDF `<canvas>` (`pdfjs-dist@5.4.296`) saltando a la página exacta + banner de extracto |
| `.md` | Decodificador UTF/Win-1252 + encabezados ATX | `null` | Real (encabezado `#`) | Sí | Visor de texto `<pre>` + banner de extracto |
| `.xlsx`, `.xls` | `xlsx@0.18.5` (`SheetNames`) | `null` | Real (`Hoja: <nombre>`) | Sí | Visor de contexto extraído (fragmento citado + fragmentos vecinos de la misma hoja/documento) |
| `.pptx`, `.odp` | `officeparser@8.3.0` (AST `slide`) | `null` | Real (`Diapositiva N`) | Sí | Visor de contexto extraído (fragmento citado + fragmentos vecinos) |
| `.ods` | `officeparser@8.3.0` (AST `sheet`) | `null` | Real (`Hoja: <nombre>`) | Sí | Visor de contexto extraído (fragmento citado + fragmentos vecinos) |
| `.odt` | `officeparser@8.3.0` | `null` | `null` | Sí | Visor de contexto extraído (fragmento citado + fragmentos vecinos) |
| `.txt`, `.csv` | Decodificador UTF/Win-1252 | `null` | `null` | Sí | Visor de texto `<pre>` + banner de extracto |
| `.docx`, `.doc`, `.rtf` | `mammoth` / `word-extractor` / `officeparser` | `null` | `null` | Sí | Visor de contexto extraído (fragmento citado + fragmentos vecinos) |
| Cualquier archivo no cargado en sesión (borrador/proyecto reabierto) | Catálogo persistido en `editorial/` | Conservado (`number \| null`) | Conservado (`string \| null`) | Conservado | Visor de contexto guardado con aviso explícito *«Archivo original no cargado en esta sesión»* |

## 2. Evaluación con material sintético multi-documento (CA-7)

Se diseñó y ejecutó un corpus sintético universitario compuesto por cuatro fuentes simultáneas (`metodologia.pdf` de 2 páginas, `didactica.md` con encabezados, `estadistica.txt` sin paginación y `datos.xlsx` con hoja `Resultados`) mediante respuestas simuladas de Gemini, probado de forma determinista en `backend/tests/h5p37-synthetic-eval.test.js` y `backend/tests/h5p37-metadata-evidence.test.js` (junto con diapositivas reales `.pptx`).

### 2.1 Resultados observados

1. **Procedencia honesta entre múltiples documentos:**
   - Los fragmentos de `metodologia.pdf` conservaron `page: 1` y `page: 2`; `didactica.md` registró `section: "Evaluacion formativa"` y `"Rubricas"` con `page: null`; `datos.xlsx` registró `section: "Hoja: Resultados"` con `page: null`; `estadistica.txt` registró `page: null` y `section: null` con offsets exactos. Ningún parser inventó páginas.
   - Tanto la ruta de contexto completo (`buildEvidenceMapFromDocuments`, `mode: 'full-context'`) como la ruta compatible con futuro RAG textual BM25 (`buildEvidenceMapFromChunks`, `mode: 'rag-bm25'`) produjeron el mismo contrato de evidencia y validación.
2. **Respaldo verificable en preguntas, respuestas y retroalimentación:**
   - En reactivos fieles que sintetizan dos documentos (`metodologia.pdf` pág. 2 + `datos.xlsx` hoja `Resultados`), `evidenciaIds` permitió abrir exactamente ambos fragmentos y verificar que enunciado, alternativa correcta y retroalimentación coinciden con las fuentes.
3. **Límite semántico comprobado (por qué un ID válido NO prueba fidelidad automática):**
   - Inspirado en el hallazgo documentado en `docs/H5P-14-validacion.md`, se evaluó un reactivo que extrapola causalidad (*«La correlación garantiza causalidad directa»*) citando un ID real y existente (`E1` de `metodologia.pdf`, pág. 1).
   - **Resultado:** la validación estructural acepta `E1` porque existe en el contexto enviado, pero al mostrar el extracto original al docente en el Paso 3 (*«...sin probar causalidad directa»*), la contradicción queda inmediatamente expuesta para corrección manual. Por ello la interfaz incluye de forma permanente el aviso de incertidumbre y nunca declara verificación automática de verdad ni afirma mejora pedagógica sin evidencia empírica.
4. **Rechazo de referencias inexistentes y preservación ante edición:**
   - IDs fabricados (`E99`, `E404`) o arreglos vacíos en la respuesta del LLM son rechazados con `INVALID_RESPONSE (reason: 'INVALID_EVIDENCE')` activando como máximo 1 reintento correctivo.
   - Al editar un ítem en el Paso 3, solo ese ítem pasa a `needs_review` (conservando sus referencias previas para revisión/reasignación), mientras los demás ítems conservan intactos sus vínculos `linked`.
   - Si el docente intenta exportar con elementos en `needs_review` o `insufficient`, el editor solicita confirmación explícita (sin bloquear preguntas propias ni borradores legados).

### 2.2 Limitaciones registradas

- **Sin verificación semántica automática:** la existencia de `evidenciaIds` facilita la auditoría humana, pero no sustituye la lectura docente ni demuestra por sí sola mejora pedagógica.
- **Evaluación automatizada con LLM simulado:** las pruebas de `h5p37-synthetic-eval.test.js` y `test:packaged` verifican el contrato, la UI y el caso de contradicción semántica de forma determinista con respuestas simuladas; la calidad real de las citas devueltas por Gemini en cada documento particular sigue requiriendo revisión docente antes de publicar.
- **Sin OCR ni paginación inferida:** PDFs escaneados como imagen continúan rechazándose en ingesta; formatos sin paginación fija (`.docx`, `.doc`, `.odt`, `.txt`, `.csv`, `.rtf`, `.md`, `.xlsx`, `.xls`, `.ods`, `.pptx`, `.odp`) muestran `section` (cuando el parser la determina) y rango de caracteres (`startOffset–endOffset`), nunca páginas inventadas.
- **Límite de almacenamiento local del catálogo:** cada archivo editorial en `userData/editorial/` conserva el tope total de `1 MiB` (`0600`), con un presupuesto específico de `450 KiB` / `300` fragmentos / `1.200` caracteres por extracto para `activity.evidence`. Si un corpus excepcional excede ese límite, se priorizan siempre los fragmentos referenciados y se indica `poolTruncated: true`.
- **Coordinación pendiente con `H5P-31` y `H5P-46`:** la interfaz `buildEvidenceMapFromChunks` ya está probada para recibir fragmentos BM25 de `H5P-31`, y los 9 formatos H5P que hoy muestran trazabilidad de solo lectura en Paso 2 heredarán edición y persistencia de evidencia en `H5P-46` (junto con la regeneración individual por elemento).

## 3. Verificación ejecutada

1. **Suite automatizada Node (`cd backend && npm test`):** `146/146` pruebas aprobadas (`0` fallos, 7 suites), incluyendo todas las pruebas de `H5P-20` y:
   - `backend/tests/h5p37-metadata-evidence.test.js` (PDF multipágina, MD, XLSX, PPTX real, TXT, contexto completo, RAG BM25, compactación y detección de referencias inválidas).
   - `backend/tests/h5p37-llm-validation.test.js` (`activitySchema` con `evidenciaIds` en los 12 formatos, rechazo de `E99`/`E404`, reintento correctivo y deduplicación).
   - `backend/tests/h5p37-editor-storage-export.test.js` (preservación/invalidación selectiva al editar/reordenar/añadir, persistencia `0600`, recuperación sin `.h5p` y exclusión total en `academic_store.json`, copias v1 y `.h5p`).
   - `backend/tests/h5p37-renderer-evidence.test.js` (renderizado de evidencia, incertidumbre, archivo ausente, resumen Paso 2 y contratos IPC `setItemEvidence`/`confirmItemEvidence`).
   - `backend/tests/h5p37-synthetic-eval.test.js` (evaluación multi-documento y límite semántico CA-7).
2. **Empaquetado Linux (`npm run package:linux --prefix frontend`):** `dist/h5p-generator-linux-x64` generado incluyendo `backend/evidence.js` y `frontend/js/editor/editorEvidence.js`.
3. **Integración empaquetada Electron (`npm run test:packaged --prefix frontend`):** `PASS` (código `0`) comprobando layout de 3 columnas en escritorio (`Preguntas` | `Pregunta` | `Fuentes`), PDF multipágina con salto directo a `Página 2 / 2`, reasignación por modal, recarga sin archivo original con visor de contexto guardado, confirmación ante evidencia pendiente, trazabilidad Paso 2 en `Flashcards`, `.h5p` limpio sin extractos ni IDs, ventana `840 × 600` y contraste WCAG AA >= 4,5:1 en temas claro y oscuro.
