# H5P-20: Ingesta de texto completo, metadatos y límites efectivos

## Alcance y separación de responsabilidades

La capa de ingesta (`backend/chunker.js`, `backend/inspectionWorker.js` y `frontend/ipc/documentInspection.js`) extrae y normaliza texto completo junto con metadatos estructurales verificables. Quedan deliberadamente fuera de esta capa la segmentación semántica, el ranking BM25/RAG (`H5P-31`), los modelos locales y el OCR (`H5P-47`).

## Formatos admitidos (13)

Alineados entre `backend/chunker.js`, `frontend/ipc/h5pHandlers.js` y `frontend/js/upload.js`:

- **Texto plano:** `.txt`, `.md`, `.csv` (detección automática de `utf-8-bom`, `utf-16le`, `utf-16be`, `utf-8` estricto y respaldo `windows-1252`).
- **PDF:** `.pdf` (`pdf-parse` v2).
- **Word:** `.docx` (`mammoth`), `.doc` (`word-extractor`).
- **Hojas de cálculo:** `.xlsx`, `.xls` (`xlsx`).
- **Presentaciones y suites ofimáticas:** `.pptx`, `.odp`, `.odt`, `.ods`, `.rtf` (`officeparser` v8).

## Contrato de metadatos

- **Compatibilidad hacia atrás:** `extractTextFromFile` y `extractTextFromBuffer` siguen devolviendo `Promise<string>`.
- **Extracción estructurada:** `extractDocumentFromFile` y `extractDocumentFromBuffer` devuelven:
  - `fileName`, `extension`, `encoding` (`null` en binarios).
  - `fullText`, `characterCount`, `byteLength` (UTF-8), `sourceByteLength` (archivo original).
  - `numPages`: entero positivo **solo** cuando el parser informa paginación real (`.pdf`); `null` en todos los demás formatos (no se inventan páginas).
  - `sections` y `sectionCount`: arreglo de `{ kind, index, label, startOffset, endOffset, characterCount }` cuando el parser entrega unidades reales (`page` en PDF, `sheet` en XLS/XLSX/ODS, `slide` en PPTX/ODP).
- **Aislamiento IPC (`h5p:inspect-document`):** la sesión interna del proceso principal conserva `documentId`, `position`, `fullText`/`text`, `characterCount`, `byteLength`, `numPages`, `sectionCount`, `sections` y `encoding` aislados por `WebContents`. Hacia el renderer solo se retornan metadatos seguros (`documentId`, `name`, `size`, `position`, `characterCount`, `numPages`, `sectionCount`), nunca texto ni contenido privado.

## Límites efectivos (sin truncamiento silencioso)

El antiguo criterio de 30 páginas con confirmación fue reemplazado por límites explícitos basados en recursos, distinguiendo **ingesta en sesión** de **presupuesto de envío directo a Gemini**:

| Capa | Límite efectivo | Código de error | Dónde se aplica |
| :--- | :--- | :--- | :--- |
| Tamaño físico por archivo | **50 MiB** | `FILE_TOO_LARGE` / `INVALID_ARGUMENT` | `upload.js`, `h5pHandlers.js`, `chunker.js` |
| Legibilidad mínima | **5 caracteres** tras limpieza | `UNREADABLE_DOCUMENT` / `INSPECTION_FAILED` | `chunker.js`, `inspectionWorker.js` |
| Texto extraído por documento | **5 MiB UTF-8** | `TEXT_TOO_LARGE` | `chunker.js`, `inspectionWorker.js`, `documentInspection.js` |
| Documentos por sesión | **20 documentos** | `LIMIT_REACHED` | `documentInspection.js`, `upload.js`, `h5pHandlers.js` |
| Memoria de texto por sesión | **20 MiB UTF-8** acumulados | `SESSION_MEMORY_LIMIT` | `documentInspection.js` |
| Tiempo máximo de inspección | **60 segundos** por documento | `TIMEOUT` | `documentInspection.js` |
| Presupuesto directo a Gemini | **200.000 caracteres** combinados | `SOURCE_TOO_LARGE` | `h5pGeneration.js`, `llmClient.js` |

### Comportamiento ante material extenso

- Un documento o conjunto de documentos que supere los **200.000 caracteres** pero esté dentro de **5 MiB UTF-8** por archivo y **20 MiB UTF-8** por sesión **se ingiere completo con sus metadatos** (preparado para selección/ranking en `H5P-31`).
- Mientras no esté activo el flujo híbrido de `H5P-31`, si el texto combinado supera **200.000 caracteres** al solicitar generación, `h5pGeneration.js` rechaza la operación explícitamente con `SOURCE_TOO_LARGE` sin truncar texto en silencio.
- Al liberar un documento (`h5p:release-document`), navegar fuera de `index.html` o cerrar la ventana, la memoria acumulada de la sesión se descuenta o limpia por completo.

## Validación

    node --test backend/tests/chunker.test.js backend/tests/document-inspection.test.js backend/tests/h5p20-ingestion.test.js backend/tests/generation.test.js backend/tests/h5p24-generation.test.js