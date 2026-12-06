# H5P-46 · Matriz de edición de 12 formatos y regeneración individual

## Resumen funcional

`H5P-46` extiende el editor integrado del **Paso 3 («Revisar y exportar»)** de 3 formatos MVP a los **12 formatos H5P** del catálogo y habilita la **regeneración individual de elementos con vista comparativa** integrada con trazabilidad de evidencia (`H5P-37`) y selección híbrida de contexto / RAG textual BM25 (`H5P-31`).

- Ninguna actividad de los 12 formatos se exporta ya directamente desde el Paso 2 sin pasar por revisión y confirmación en el editor.
- La regeneración individual nunca sobrescribe un borrador ni un elemento automáticamente: la propuesta permanece en memoria del proceso principal hasta que el docente pulsa **«Aceptar propuesta»** o **«Descartar y conservar actual»**.
- Las operaciones respetan el aislamiento de procesos (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), el control optimista (`expectedRevision`), los permisos locales `0600` bajo `userData/editorial/` y la exclusión total de extractos/referencias de evidencia del `.h5p` final y de las copias de seguridad v1.

---

## Matriz de los 12 formatos editables

| Formato (`activityType`) | Biblioteca H5P | Cardinalidad | Campos editables y límites | Validaciones específicas | Regeneración individual |
| :--- | :--- | :---: | :--- | :--- | :---: |
| `questionset` | `H5P.QuestionSet 1.17` | 1–20 | `question` (2000), `options[4]` (1000 c/u), `correctOptionId`, `feedback` (2000) | 4 opciones distintas, 1 correcta obligatoria | Sí |
| `multichoice` | `H5P.MultiChoice 1.14` | 1 (fijo) | `question` (2000), `options[4]` (1000 c/u), `correctOptionId`, `feedback` (2000) | 4 opciones distintas, 1 correcta obligatoria | Sí |
| `truefalse` | `H5P.TrueFalse 1.8` | 1 (fijo) | `statement` (2000), `isTrue`, `feedbackOnCorrect` (2000), `feedbackOnIncorrect` (2000) | Respuesta booleana obligatoria | Sí |
| `singlechoiceset` | `H5P.SingleChoiceSet 1.11` | 1–20 | `question` (2000), `options[4]` (1000 c/u), `correctOptionId` | 4 opciones distintas, sin retroalimentación por ítem | Sí |
| `blanks` | `H5P.Blanks 1.14` | 1–20 | `textBefore` (1000), `answer` (120), `textAfter` (1000), `tip` (240) | Vista previa en vivo; prohíbe `*`, `:`, `/`, saltos de línea según campo; exige contexto antes o después | Sí |
| `dragtext` | `H5P.DragText 1.10` | 1–20 | `textBefore` (1000), `word` (80), `textAfter` (1000), `tip` (200) | Vista previa en vivo; prohíbe `*`, `:`, `\`, saltos de línea según campo; exige contexto antes o después | Sí |
| `summary` | `H5P.Summary 1.10` | 1–20 | `correctStatement` (600), `distractors[2..3]` (600 c/u), `tip` (240) | `addDistractor`/`removeDistractor` acotado a 2–3; sin duplicados entre correcta y distractores | Sí |
| `sortparagraphs` | `H5P.SortParagraphs 0.11` | 3–20 | `paragraph` (1000) | Mínimo 3 párrafos; orden lateral = secuencia correcta; párrafos únicos | Sí (con posición secuencial) |
| `crossword` | `H5P.Crossword 0.5` | 2–20 | `clue` (300), `word` (64 en borrador → 3–18 letras `A–ZÑ`) | Mínimo 2 palabras; chip de normalización en vivo; unicidad; grafo conexo de letras compartidas (`DISCONNECTED_WORDS`) | Sí (valida conectividad con el resto) |
| `findthewords` | `H5P.FindTheWords 1.4` | 3–20 | `word` (64 en borrador → 3–18 letras `a–zñ`) | Mínimo 3 palabras; chip de normalización en vivo; palabras únicas | Sí |
| `accordion` | `H5P.Accordion 1.0` | 1–20 | `title` (160), `explanation` (2000) | Títulos de panel únicos | Sí |
| `flashcards` | `H5P.Flashcards 1.7` | 1–20 | `question` (600), `answer` (200), `tip` (300) | Preguntas únicas | Sí |

---

## Protocolo de regeneración individual (`h5p:regenerate-item` y `h5p:resolve-regeneration`)

1. **Precondiciones y fuentes:**
   - Antes de abrir el modal se vacía (`flush`) la cola de autoguardado para sincronizar `expectedRevision`.
   - En sesiones del asistente se reutilizan los `documentIds` activos en memoria.
   - En borradores o proyectos reabiertos desde la biblioteca (donde el texto original no se almacena en disco por privacidad), el diálogo muestra los nombres originales recordados (`sourceFiles`) y permite adjuntar documentos efímeros (`inspectDocument`) que se liberan automáticamente al cerrar la sesión o exportar.
2. **Selección de contexto (`H5P-31`) y llamada a Gemini:**
   - Reutiliza `prepareContextSelection` / `ragWorker.js` (`full-context`, `rag-bm25` o `global-stratified`), manteniendo el presupuesto de `<= 200.000` caracteres y emitiendo `NO_RELEVANT_CONTEXT` con botón de 1 clic *«Reintentar con cobertura global»* cuando corresponda.
   - `buildSingleItemRegenerationPrompt` (`SINGLE_ITEM_PROMPT_VERSION = 'h5p-46-v1'`) envía el resumen del elemento actual, la lista de los demás elementos (para evitar duplicados y preservar conectividad en crucigramas o coherencia ordinal en párrafos), las instrucciones base y una indicación puntual opcional (`<= 500` caracteres).
   - `regenerateSingleActivityItem` reutiliza el presupuesto estándar (`MODELS`, hasta 3 intentos, 45 s por intento, 90 s globales, `AbortSignal` cancelable vía `h5p:cancel-generation`) y realiza a lo sumo 1 reintento correctivo si la propuesta incumple esquema, unicidad, conectividad de crucigrama o `evidenciaIds` válidos.
3. **Propuesta pendiente y resolución explícita:**
   - La propuesta se almacena solo en memoria de la sesión (`session.pendingRegeneration`) — **0 escrituras en disco** mientras el docente compara la versión actual frente a la propuesta y su evidencia citada.
   - **Descartar (`decision: 'reject'`):** limpia `pendingRegeneration` con 0 escrituras en disco y sin cambiar `revision`.
   - **Aceptar (`decision: 'accept'`):** verifica `expectedRevision === baseRevision`, ejecuta `replaceActivityItem` (reemplazando únicamente el elemento destino, fusionando los nuevos fragmentos citados en el catálogo `H5P-37`, marcando solo ese elemento como `evidenceStatus: 'needs_review'`, incrementando `revision` y limpiando `reviewedRevision`), persiste atómicamente en `userData/editorial/` e invalida cualquier `.h5p` preparado previamente.
   - Cualquier edición concurrente o cierre de sesión descarta `pendingRegeneration`.

---

## Cobertura de pruebas automatizadas

- `backend/tests/h5p46-adapters-12.test.js`: roundtrip completo de los **12 formatos** (`createEditableActivity` → edición → confirmación → `toPackageItems` → `buildH5PContent` → `packH5PPackage` → `validateH5PPackage`), verificación de ausencia de evidencia en `.h5p`, reglas de caracteres prohibidos, conectividad de crucigrama, cardinalidades mínimas y fusión de evidencia en `replaceActivityItem`.
- `backend/tests/h5p46-single-regen.test.js`: prompts de regeneración individual (`full-context` y `rag-bm25`), reintento correctivo ante `DISCONNECTED_WORDS`, `DUPLICATE_ITEMS` e `INVALID_EVIDENCE`, manejo de `QUOTA` (429) y cancelación por `AbortSignal`.
- `backend/tests/h5p46-editor-ipc-regen.test.js`: canales IPC `h5p:regenerate-item` y `h5p:resolve-regeneration`, verificación de 0 escrituras al rechazar, preservación de ediciones manuales en otros ítems al aceptar, invalidación de paquetes preparados previos, `OTHER_ITEMS_INVALID`, conflictos concurrentes e integración `H5P-31` con corpus `> 220.000` caracteres (`NO_RELEVANT_CONTEXT` + `global-stratified`).
- `backend/tests/h5p46-renderer-12.test.js`: renderizado de los 12 formatos en `editorForms.js`, validación y salto al primer error en `editorState.js` y escape HTML / vistas comparativas en `editorRegeneration.js`.
- `scripts/packaged-smoke.cjs`: pruebas integradas en la aplicación Electron empaquetada (edición de formatos expandidos, modal de regeneración individual con descarte y aceptación, contraste WCAG AA y responsividad `840 × 600` sin desbordamiento horizontal).
