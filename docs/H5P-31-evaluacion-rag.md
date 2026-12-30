# H5P-31 · Arquitectura híbrida de contexto completo y RAG textual liviano (BM25)

Implementación, evaluación comparativa y mediciones CPU-only de [H5P-31](https://h5p-rag-generator.atlassian.net/browse/H5P-31) sobre `feat/h5p-31-rag-bm25`, coordinada con `H5P-20` (ingesta con metadatos reales), `H5P-30` (editor) y `H5P-37` (trazabilidad verificable).

## 1. Arquitectura híbrida (RAG textual CPU-only, no vectorial)

La aplicación conserva intacto el parser de texto completo (`backend/chunker.js`) y añade un módulo separado de preparación y recuperación textual local (`backend/rag/` + `backend/ragWorker.js`) **sin GPU, sin embeddings, sin bases vectoriales (FAISS/ChromaDB) y sin modelos locales pesados**.

| Caso de entrada | Condición determinista (`backend/rag/contextSelector.js`) | Ruta seleccionada | Comportamiento |
|---|---|---|---|
| **Material breve** | `<= 60.000` caracteres combinados | `full-context` | Envía el texto completo con marcadores `[E#]` en hilo rápido sin regresiones. |
| **Material moderado + petición global** | `60.001–180.000` caracteres sin tema específico en instrucciones | `full-context` | Envía el texto completo conservando cobertura íntegra. |
| **Material moderado + consulta temática** | `60.001–180.000` caracteres con términos temáticos en instrucciones | `rag-bm25` (con respaldo seguro a `full-context` si hay 0 coincidencias léxicas) | Recupera fragmentos pertinentes en `ragWorker.js` hasta ~`100.000` chars con diversidad por sección; si un sinónimo da 0 hits, envía contexto completo de forma segura. |
| **Material extenso + petición global** | `> 180.000` caracteres (hasta `5 MiB/doc`, `20 MiB/sesión`) sin tema específico | `rag-stratified` (`mode: 'rag-bm25'`) | Muestreo estratificado proporcional por documento y sección/posición (inicio, desarrollo y cierre) hasta ~`140.000` chars (`<= 200.000` formateado). |
| **Material extenso + consulta temática** | `> 180.000` caracteres con términos temáticos en instrucciones | `rag-bm25` | Ranking Okapi BM25 (`k1 = 1.5`, `b = 0.75`) con penalización suave de saturación por sección (`0.35`) en orden natural de lectura (`<= 200.000` formateado). |
| **Material extenso sin coincidencias** | `> 180.000` caracteres y `0` hits BM25 | `NO_RELEVANT_CONTEXT` | No inventa fundamento ni trunca en silencio. Informa el motivo y habilita el botón explícito **«Generar con cobertura global»** (`contextMode: 'global-stratified'`). |

Todas las rutas preservan los metadatos reales de `H5P-20` (`page` solo en PDF, `section` real en hojas/diapositivas/encabezados Markdown, `startOffset..endOffset`) y se conectan directamente a `buildEvidenceMapFromChunks` de `H5P-37`. Los índices BM25 viven únicamente en memoria efímera del worker y se destruyen al terminar o cancelar.

## 2. Evaluación comparativa: contexto completo vs. recuperación textual

Comparación determinista sobre el mismo material sintético universitario (4 unidades: *Seguridad*, *Bases de datos*, *Redes* y *Sistemas operativos*) y consignas equivalentes (`backend/tests/h5p31-hybrid-rag.test.js`):

| Escenario | Ruta ejecutada | Caracteres entrada | Caracteres enviados (formateado) | Fragmentos seleccionados | Documentos cubiertos | Observación de cobertura y fidelidad |
|---|---|---:|---:|---:|---:|---|
| **Documento breve (global)** | `full-context` | 9.715 | 10.211 | 15 / 15 | 1 / 1 | Cobertura 100 % sin overhead de recuperación; cero regresiones respecto al flujo previo. |
| **Multi-documento moderado (global)** | `full-context` | 94.732 | 99.228 | 147 / 147 | 3 / 3 | Conserva los tres documentos completos dentro del presupuesto de `200.000` caracteres. |
| **Multi-documento moderado (temático: copias y cifrado)** | `rag-bm25` | 94.732 | 34.263 | 42 / 120 | 1 / 3 | Reduce en ~65 % el contexto enviado concentrándolo exclusivamente en la unidad relevante, sin incluir temas ajenos. |
| **Material extenso > 200k (global)** | `rag-stratified` | 230.116 | 145.294 | 168 / 285 | 4 / 4 | Reparte cuotas proporcionales entre los 4 documentos y muestrea inicio, desarrollo y cierre; resuelve el antiguo bloqueo `SOURCE_TOO_LARGE` sin truncar al inicio. |
| **Material extenso > 200k (temático: TCP y normalización)** | `rag-bm25` | 230.116 | 103.797 | 122 / 285 | 2 / 4 | Recupera evidencia balanceada de los dos documentos solicitados (`Redes` y `Bases de datos`) manteniendo `<= 200.000` chars y procedencia exacta por sección. |
| **Material extenso > 400k (tema ausente)** | `NO_RELEVANT_CONTEXT` | 423.946 | 0 | 0 / 513 | 0 / 4 | Rechaza sin llamar a Gemini y evita alucinaciones por contexto irrelevante; permite reintento explícito con cobertura global estratificada. |

> **Nota de rigor:** las comparaciones automatizadas verifican cobertura temática, presupuesto, metadatos de procedencia y límites de contexto con respuestas simuladas de Gemini; no afirman mejora pedagógica automática sin revisión docente del contenido generado.

## 3. Medición de rendimiento y memoria (CPU-only)

Medido en Linux x64 (`AMD Ryzen 7 5700G`, CPU-only sin uso de GPU, Node `v26.13.1`, equipo de desarrollo con 15,5 GiB RAM; el RSS medido `<= 73,1 MiB` deja holgura amplia para equipos convencionales de **8 GB RAM sin GPU dedicada**):

| Prueba | Modo de ejecución | Tamaño entrada | Tiempo (ms) | RSS proceso (MiB) |
|---|---|---:|---:|---:|
| Breve (~10k) global | Sincrónico (fast-path) | 9.715 chars | **1,21 ms** | 53,4 MiB |
| Multi-doc (~95k) global | Sincrónico | 94.732 chars | **0,91 ms** | 54,7 MiB |
| Multi-doc (~95k) temático BM25 | Sincrónico | 94.732 chars | **7,82 ms** | 61,8 MiB |
| Extenso (~230k) estratificado | Sincrónico | 230.116 chars | **2,00 ms** | 63,1 MiB |
| Extenso (~230k) temático BM25 | Sincrónico | 230.116 chars | **13,93 ms** | 70,1 MiB |
| Extenso (~424k) estratificado | Sincrónico | 423.946 chars | **2,08 ms** | 70,8 MiB |
| Extenso (~424k) sin coincidencias | Sincrónico | 423.946 chars | **14,58 ms** | 71,6 MiB |
| **Extenso (~230k) temático BM25** | **`ragWorker.js` (`worker_thread`)** | **230.116 chars** | **37,47 ms** | **71,6 MiB** |
| **Extenso (~230k) estratificado** | **`ragWorker.js` (`worker_thread`)** | **230.116 chars** | **19,30 ms** | **73,1 MiB** |
| **Extenso (~424k) estratificado** | **`ragWorker.js` (`worker_thread`)** | **423.946 chars** | **19,93 ms** | **72,9 MiB** |

## 4. Limitaciones documentadas del enfoque léxico (BM25)

- **Sinónimos y paráfrasis no literales:** al no utilizar embeddings semánticos, si la instrucción usa palabras distintas a las del documento (por ejemplo, *«despacho dinámico»* cuando el apunte solo dice *«polimorfismo»*), BM25 puede otorgar puntaje bajo o nulo. En materiales moderados (`<= 180.000` chars) el selector aplica respaldo seguro a contexto completo; en materiales extensos (`> 180.000` chars) muestra `NO_RELEVANT_CONTEXT` con opción explícita de reintentar en cobertura global.
- **Consultas ambiguas o muy generales:** instrucciones cortas con términos genéricos (*«haz preguntas de aplicación»*) se clasifican como cobertura global para no sesgar la selección léxica.
- **Cobertura parcial en textos muy extensos:** en corpus de varios cientos de miles de caracteres, el muestreo estratificado selecciona fragmentos distribuidos de todo el documento sin superar `200.000` caracteres; no equivale a leer cada párrafo de un libro completo, por lo que el panel de trazabilidad (`H5P-37`) muestra explícitamente el modo `Recuperación textual (BM25)` y los extractos efectivamente usados.

## 5. Verificación ejecutada

1. `cd backend && npm test` (incluyendo `backend/tests/h5p31-hybrid-rag.test.js` y `backend/tests/h5p20-ingestion.test.js`).
2. `npm run package:linux --prefix frontend` (incluye `backend/rag/` y `backend/ragWorker.js`).
3. `npm run test:packaged --prefix frontend` (corpus real `> 220.000` chars en la app empaquetada, flujo `NO_RELEVANT_CONTEXT` + botón *«Generar con cobertura global»*, badge `Recuperación textual (BM25)` en Paso 3, ancho completo de `#generation-status`, `840 × 600` y WCAG AA).
