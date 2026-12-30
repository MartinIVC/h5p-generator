# H5P-17 — Validación de los 12 formatos H5P en Lumi Desktop y Moodle 4.5 LTS

- **Fecha:** 2026-12-07
- **Ticket Jira:** [H5P-17 — Validar los 12 formatos H5P en Lumi y Moodle](https://h5p-rag-generator.atlassian.net/browse/H5P-17)
- **Responsable:** Martín Verdugo Carvajal
- **Rama / base validada:** `feat/h5p-17-validacion-lumi-moodle` sobre `develop` (`bd3ed86`)
- **Material fuente empleado:** [H5P-14-material-evaluacion.md](H5P-14-material-evaluacion.md) (material sintético de fundamentos de seguridad informática; **0 datos personales, institucionales ni claves**)

---

## 1. Identificación del entorno validado y declaración de alcance

| Componente | Versión / identificación exacta | Observaciones |
| --- | --- | --- |
| Aplicación `h5p-generator` | `v1.0.0` sobre `develop` (`bd3ed86`) + correcciones de `H5P-17` | Empaquetado vía tubería productiva (`extractDocumentFromFile` → `buildEvidenceMapFromDocuments` → `createEditableActivity` → `confirmActivityReview` → `toPackageItems` → `backend/h5pPackageWorker.js` → `writeH5PFile` → `validateH5PPackage`) |
| Runtime aplicación | Electron `^44.4.5` · Node.js `v26.13.1` · Linux x64 | Verificado también con `npm test` (`169/169`), `package:linux` y `test:packaged` |
| Bundle de bibliotecas H5P | `backend/templates/libraries-bundle.zip` (`maxCoreApi: "1.24"`, 36 bibliotecas) | SHA-256 `ab5139687c100f6a54e8228f8e4380e4a53f735dc11659fbf42b4d15bd811d44` |
| Lumi Desktop | `Lumi 1.0.3` (`Lumi-1.0.3.AppImage`, perfil aislado sin bibliotecas preinstaladas) | Prueba autocontenida: los 12 `.h5p` cargan sin descargar bibliotecas externas |
| Moodle | **Moodle `4.5.17 LTS`** (`Build: 20261207`, versión `2024100717`, PHP `8.3` Apache, PostgreSQL `16`) | Instancia local efímera en Docker (`http://127.0.0.1:8088`), idioma `es`, seleccionada para igualar la rama **Moodle 4.5 LTS** detectada públicamente en `lms.ucm.cl` (campo `showloginform` de `MDL-82234` en `tool_mobile_get_public_config`) |
| Núcleo H5P de Moodle | `mod_h5pactivity` (core) + Banco de contenido · **H5P Core API `1.28`** | Las 36 bibliotecas del bundle (`coreApi <= 1.24`) se instalaron directamente desde los `.h5p` en `/h5p/libraries.php` sin usar H5P Hub |
| Roles validados en Moodle | **Administrador** (instalación inicial de bibliotecas), **Docente** (`docente_prueba`, rol `editingteacher` sin `moodle/h5p:updatelibraries`) y **Estudiante** (`estudiante_prueba`, rol `student`) | Sesiones separadas en Chromium |

> **Declaración explícita de alcance (criterio H5P-17):** Esta validación certifica compatibilidad en **Lumi Desktop `1.0.3`** y en una instancia local limpia de **Moodle `4.5.17 LTS`** con `mod_h5pactivity` core. Dado que en el LMS institucional (`lms.ucm.cl`) la cuenta disponible posee únicamente rol Estudiante, **queda pendiente la validación directa con rol Docente/Administrador sobre `lms.ucm.cl`** (y sobre instalaciones Moodle con plugins distintos como `mod_hvp` o políticas restrictivas de bibliotecas).

---

## 2. Defectos reales detectados durante la validación y correcciones aplicadas

La ejecución contra Moodle real (`4.5.17 LTS`) y Lumi real (`1.0.3`) descubrió **dos defectos productivos** que no habían sido detectados por las pruebas unitarias previas:

### Defecto 1 (Bloqueante en Moodle 4.x) — Rechazo `not-in-whitelist` por entradas de directorio en el ZIP

- **Síntoma reproducible en `bd3ed86`:** Al subir cualquier paquete `.h5p` al Banco de contenido o a `/h5p/libraries.php` en Moodle `4.5.17`, `H5PValidator::isValidPackage()` (`h5p/h5plib/v128/joubel/core/h5p.classes.php`, líneas 878–890) rechaza el archivo con `errormsg=not-in-whitelist`:
  `Archivo "content/" no permitido. Solamente están permitidos archivos con las extensiones siguientes: json png jpg ...`
- **Causa raíz:** `createBasePackageZip()` ([backend/h5pTemplates.js](../backend/h5pTemplates.js)) invocaba `outZip.folder(...)` y `packH5PFromPrepared()` ([backend/h5pPacker.js](../backend/h5pPacker.js)) invocaba `zip.file('content/content.json', ...)` con la opción por defecto de JSZip (`createFolders: true`). Esto incluía entradas de directorio explícitas (`content/`, `EmbeddedJS-1.0/`, etc.) que Lumi ignora pero Moodle evalúa contra su regex de extensiones permitidas.
- **Corrección implementada:**
  1. `backend/h5pTemplates.js` (`createBasePackageZip`): omite entradas `item.dir` y escribe archivos con `{ createFolders: false }`.
  2. `backend/h5pPacker.js` (`packH5PFromPrepared`): escribe `h5p.json` y `content/content.json` con `{ createFolders: false }`.
  3. `backend/h5pTemplates.js` (`validateH5PPackage`): rechaza cualquier entrada `entry.dir` o ruta terminada en `/` con `INVALID_PACKAGE_PATH`.
  4. `backend/tests/h5p-templates.test.js`: nueva prueba de regresión que verifica **0 entradas de directorio** y cumplimiento estricto de la lista blanca de extensiones de Moodle para los 12 formatos.
- **Resultado tras corrección:** 12/12 paquetes aceptados en Moodle `4.5.17` (`36/36` bibliotecas instaladas en `mdl_h5p_libraries`, `12/12` subidos al Banco de contenido y `12/12` creados como `mod_h5pactivity`).

### Defecto 2 (Visual/UX en Lumi y Moodle) — Placeholders `@score` / `@total` sin interpolar en `overallFeedback`

- **Síntoma reproducible en `bd3ed86`:** En `H5P.Crossword` (capturado en Lumi `1.0.3`), el texto de resultado mostraba literalmente `Obtuviste @score de @total puntos.`.
- **Causa raíz verificada en el JS de las bibliotecas del bundle:**
  - `H5P.SingleChoiceSet 1.11.44` reemplaza `:numcorrect` y `:maxscore` (no `@score`/`@total`).
  - `H5P.SortParagraphs 0.11.9` y `H5P.Crossword 0.5.13` pasan `determineOverallFeedback()` directamente a `setFeedback()` sin interpolar marcadores (la puntuación numérica ya se muestra en la barra de puntaje).
- **Corrección implementada:**
  - [backend/templates/singlechoiceset/content/content.json](../backend/templates/singlechoiceset/content/content.json): actualizado a `"Obtuviste :numcorrect de :maxscore puntos."`.
  - [backend/templates/sortparagraphs/content/content.json](../backend/templates/sortparagraphs/content/content.json) y [backend/templates/crossword/content/content.json](../backend/templates/crossword/content/content.json): reemplazado por 3 bandas de retroalimentación en español (`0–59`, `60–99`, `100–100`) sin tokens crudos.
  - Prueba de regresión añadida en `backend/tests/h5p-templates.test.js`.
- **Resultado tras corrección:** Verificado visualmente en Lumi y Moodle (`Obtuviste 3 de 3 puntos.` en `SingleChoiceSet`, `¡Excelente! Completaste correctamente el crucigrama.` en `Crossword` y `¡Excelente! Ordenaste todos los párrafos correctamente.` en `SortParagraphs`).

---

## 3. Inventario y auditoría previa de los 12 paquetes `.h5p`

Todos los paquetes se generaron desde el motor productivo corregido, aprobaron `validateH5PPackage`, contienen **0 entradas de directorio** y **0 fugas** de `evidenciaIds`, `evidenceIds`, extractos privados, rutas absolutas ni claves API:

| # | Archivo | Formato / biblioteca principal | Ítems | Bibliotecas ZIP | `maxCoreApi` | Tamaño | SHA-256 (12 hex) | Privacidad (`leaks`) |
| --- | --- | --- | ---: | ---: | --- | ---: | --- | --- |
| 1 | `01-questionset.h5p` | `H5P.QuestionSet 1.17.6` | 3 | 15 | `1.24` | 935,2 KiB | `db9821ebd5b0` | `0` |
| 2 | `02-multichoice.h5p` | `H5P.MultiChoice 1.14.7` | 1 | 10 | `1.19` | 733,8 KiB | `a55be1b3615b` | `0` |
| 3 | `03-truefalse.h5p` | `H5P.TrueFalse 1.8.11` | 1 | 8 | `1.19` | 678,1 KiB | `9f978459b149` | `0` |
| 4 | `04-singlechoiceset.h5p` | `H5P.SingleChoiceSet 1.11.44` | 3 | 11 | `1.24` | 814,5 KiB | `52646a464542` | `0` |
| 5 | `05-blanks.h5p` | `H5P.Blanks 1.14.13` | 3 | 10 | `1.19` | 744,6 KiB | `a2910e1b915f` | `0` |
| 6 | `06-dragtext.h5p` | `H5P.DragText 1.10.17` | 3 | 10 | `1.19` | 906,6 KiB | `e4f6d9afe164` | `0` |
| 7 | `07-summary.h5p` | `H5P.Summary 1.10.22` | 3 | 9 | `1.24` | 711,8 KiB | `d0007bd01615` | `0` |
| 8 | `08-sortparagraphs.h5p` | `H5P.SortParagraphs 0.11.9` | 4 | 9 | `1.14` | 740,7 KiB | `86f3cebaf355` | `0` |
| 9 | `09-crossword.h5p` | `H5P.Crossword 0.5.13` | 5 | 13 | `1.24` | 1078,2 KiB | `5270cdceae85` | `0` |
| 10 | `10-findthewords.h5p` | `H5P.FindTheWords 1.4.4` | 5 | 6 | `1.3` | 607,5 KiB | `9464884bc3e7` | `0` |
| 11 | `11-accordion.h5p` | `H5P.Accordion 1.0.33` | 4 | 3 | `1.5` | 540,1 KiB | `93be92185bbd` | `0` |
| 12 | `12-flashcards.h5p` | `H5P.Flashcards 1.7.10` | 4 | 6 | `1.24` | 661,0 KiB | `fb465d96665d` | `0` |

---

## 4. Matriz completa de resultados (`formato × plataforma × criterio`)

### 4.1 Lumi Desktop `1.0.3` (12/12 PASS)

| # | Formato | Vista Ejecutar | Vista Editar | Interacción y render ES | Puntaje | Retroalimentación | Reintento | Resultado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `QuestionSet` | PASS | PASS | PASS (3 preguntas, avance y pantalla final) | `2/3` → `3/3` | PASS (`Obtuviste 3 de 3 puntos.`) | PASS (`endGame`) | **PASS** |
| 2 | `MultiChoice` | PASS | PASS | PASS (incluye escape `<sensibles>`) | `0/1` → `1/1` | PASS (por opción) | PASS | **PASS** |
| 3 | `TrueFalse` | PASS | PASS | PASS (Verdadero/Falso) | `0/1` → `1/1` | PASS (`feedbackOnWrong` / `Correct`) | PASS | **PASS** |
| 4 | `SingleChoiceSet` | PASS | PASS | PASS (3 preguntas + `autoContinue`) | `2/3` → `3/3` | PASS (`Obtuviste 3 de 3 puntos.`) | PASS | **PASS** |
| 5 | `Blanks` | PASS | PASS | PASS (3 espacios + 3 pistas + insensible a mayúsculas) | `2/3` → `3/3` | PASS (`Obtuviste 3 de 3 puntos.`) | PASS | **PASS** |
| 6 | `DragText` | PASS | PASS | PASS (3 palabras + pistas) | `1/3` → `3/3` | PASS (`Obtuviste 3 de 3 puntos.`) | PASS | **PASS** |
| 7 | `Summary` | PASS | PASS | PASS (distractor marcado + 3 afirmaciones) | `2/3` | PASS (conteo de errores y progreso) | **N/A** (1) | **PASS** |
| 8 | `SortParagraphs` | PASS | PASS | PASS (4 párrafos + botones subir/bajar) | `0/4` → `4/4` | PASS (`¡Excelente! Ordenaste...`) | PASS | **PASS** |
| 9 | `Crossword` | PASS | PASS | PASS (5 palabras conectadas, 34 celdas) | `0/5` → `5/5` | PASS (`¡Excelente! Completaste...`) | PASS | **PASS** |
| 10 | `FindTheWords` | PASS | PASS | PASS (grilla con `ñ` y `contraseña`) | `max=5` | PASS (visual + solución + puntaje) | PASS | **PASS** |
| 11 | `Accordion` | PASS | PASS | PASS (4 paneles desplegables, `<CIA>` escapado) | **N/A** (2) | **N/A** (2) | **N/A** (2) | **PASS** |
| 12 | `Flashcards` | PASS | PASS | PASS (4 tarjetas; `/` escapado en `Copia/respaldo aislado`) | `3/4` → `4/4` | PASS (`4 de 4 correctas`) | PASS (3) | **PASS** |

### 4.2 Moodle `4.5.17 LTS` — Roles Docente y Estudiante (12/12 PASS con 2 notas upstream documentadas)

| # | Formato | Banco de contenido (Docente) | Actividad `mod_h5pactivity` (Docente) | Render e interacción (Estudiante) | Puntaje / Reintento (Estudiante) | Informe de intentos H5P (Docente / BD) | Calificación en Gradebook (Docente / BD) | Finalización de actividad (Docente / BD) | Resultado |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `QuestionSet` | PASS | PASS (`cmId=2`) | PASS | `2/3` → `3/3` (reintento OK) | PASS (2 intentos; máx. `3/3`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 2 | `MultiChoice` | PASS | PASS (`cmId=3`) | PASS | `0/1` → `1/1` (reintento OK) | PASS (2 intentos; máx. `1/1`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 3 | `TrueFalse` | PASS | PASS (`cmId=4`) | PASS | `0/1` → `1/1` (reintento OK) | PASS (2 intentos; máx. `1/1`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 4 | `SingleChoiceSet` | PASS | PASS (`cmId=5`) | PASS | `2/3` → `3/3` (reintento OK) | PASS (2 intentos; máx. `3/3`, `completion=NULL`) | **N/A upstream** (4) | **N/A con nota** (4) | **PASS con nota (4)** |
| 5 | `Blanks` | PASS | PASS (`cmId=6`) | PASS | `2/3` → `3/3` (reintento OK) | PASS (2 intentos; máx. `3/3`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 6 | `DragText` | PASS | PASS (`cmId=7`) | PASS | `1/3` → `3/3` (reintento OK) | PASS (2 intentos; máx. `3/3`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 7 | `Summary` | PASS | PASS (`cmId=8`) | PASS | `2/3` (reintento **N/A** (1)) | PASS (1 intento; `2/3`, `completion=NULL`) | **N/A upstream** (4) | **N/A con nota** (4) | **PASS con nota (4)** |
| 8 | `SortParagraphs` | PASS | PASS (`cmId=9`) | PASS | `0/4` → `4/4` (reintento OK) | PASS (2 intentos; máx. `4/4`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 9 | `Crossword` | PASS | PASS (`cmId=10`) | PASS | `0/5` → `5/5` (reintento + persistencia de estado OK) | PASS (máx. `5/5`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 10 | `FindTheWords` | PASS | PASS (`cmId=11`) | PASS (5 palabras incl. `contraseña` con `ñ`) | `5/5` (botón Reintentar OK) | PASS (1 intento; `5/5`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |
| 11 | `Accordion` | PASS | PASS (`cmId=12`, sin nota) | PASS (4 paneles) | **N/A** (2) | **N/A** (2) | **N/A** (2) | PASS (`Ver la actividad` / `consumed`) | **PASS** |
| 12 | `Flashcards` | PASS | PASS (`cmId=13`) | PASS (`Copia/respaldo aislado`) | `3/4` → `4/4` (reintento OK) | PASS (2 intentos; máx. `4/4`, `completion=1`) | **`100,00`** (`100 %`) | PASS (Completada) | **PASS** |

### Justificaciones técnicas de `N/A` y hallazgos operacionales

1. **Reintento en `H5P.Summary 1.10.22` (`N/A`):** La biblioteca oficial de Joubel no implementa botón de reintento en su interfaz autónoma; para realizar un nuevo intento el estudiante recarga la actividad.
2. **Puntaje, retroalimentación, reintento y calificación en `H5P.Accordion 1.0.33` (`N/A`):** Tipo de estudio/consulta sin evaluación; no implementa `getScore()`/`getMaxScore()`/`resetTask()` y emite únicamente el evento xAPI `consumed` (`completion: true`). En Moodle se configura con calificación *Ninguna* y finalización por *Ver la actividad* (verificada en verde).
3. **Reintento en `H5P.Flashcards 1.7.10`:** La biblioteca oculta el botón *Reintentar* cuando el intento obtiene `100 %` (`4/4`) y lo muestra cuando el puntaje es inferior al máximo (`3/4`), comportamiento verificado en ambas plataformas.
4. **Propagación a Gradebook en `H5P.SingleChoiceSet 1.11.44` y `H5P.Summary 1.10.22` (comportamiento upstream de Joubel + Moodle `mod_h5pactivity`):**
   - Ambas bibliotecas **sí envían xAPI a Moodle 4.5.17** y registran todos los intentos y sub-respuestas con sus puntajes exactos en `mdl_h5pactivity_attempts` y en el **Informe de intentos H5P** del docente (`SingleChoiceSet`: intentos `2/3` y `3/3`; `Summary`: intento `2/3`).
   - Sin embargo, en las bibliotecas oficiales de Joubel (`single-choice-set.js` y `summary.js`), el método `getXAPIData()` construye el objeto `result` padre sin invocar `.completion(true)`. Debido a que `mod_h5pactivity` en Moodle (`classes/local/manager.php`, `get_users_scaled_score()`) filtra estrictamente `WHERE a.completion = 1`, Moodle **no propaga automáticamente esas dos calificaciones al Libro de calificaciones** ni marca la condición *Recibir una calificación*.
   - **Recomendación docente para Moodle:** Para actividades calificables con nota automática en el Libro de calificaciones de Moodle 4.5, emplear `QuestionSet`, `MultiChoice`, `TrueFalse`, `Blanks`, `DragText`, `SortParagraphs`, `Crossword`, `FindTheWords` o `Flashcards` (**9/9 probados con `100,00` en Gradebook**); para `SingleChoiceSet` y `Summary`, usar finalización *Ver la actividad* o revisar sus puntajes en el *Informe de intentos H5P*.
5. **Hallazgo operacional de despliegue en Moodle (`moodle/h5p:updatelibraries`):** En una instancia Moodle nueva con `0` bibliotecas H5P preinstaladas, el rol `editingteacher` no posee por defecto la capacidad `moodle/h5p:updatelibraries`, por lo que al intentar subir un `.h5p` Moodle informa `Falta biblioteca principal ...`. Una vez que el administrador instala los tipos de contenido (desde `/h5p/libraries.php` o sincronización con H5P Hub), cualquier docente sin privilegios administrativos sube y publica los 12 formatos normalmente.

---

## 5. Evidencia visual sanitizada

Todas las capturas corresponden a material sintético y usuarios de prueba (`Docente Prueba`, `Estudiante Prueba`), verificadas visualmente sin datos privados, claves ni rutas del sistema:

### Lumi Desktop `1.0.3`
- [QuestionSet — resultado final 3/3](evidencia-h5p-17/lumi-01-questionset.png)
- [SingleChoiceSet — resultado 3/3 tras corrección de `:numcorrect`/`:maxscore`](evidencia-h5p-17/lumi-04-singlechoiceset.png)
- [Crossword — vista Ejecutar 5/5 tras corrección de `overallFeedback`](evidencia-h5p-17/lumi-09-crossword-view.png)
- [Crossword — vista Editar (`coreApi <= 1.24`)](evidencia-h5p-17/lumi-09-crossword-edit.png)
- [Flashcards — resultados 4/4 con escape de `/` en `Copia/respaldo aislado`](evidencia-h5p-17/lumi-12-flashcards.png)

### Moodle `4.5.17 LTS`
- [Banco de contenido (Docente) — 12 paquetes H5P cargados](evidencia-h5p-17/moodle-01-contentbank-12.png)
- [Crossword (Estudiante) — 5/5 resuelto](evidencia-h5p-17/moodle-02-student-crossword.png)
- [FindTheWords (Estudiante) — 5/5 resuelto con `ñ` (`contraseña`)](evidencia-h5p-17/moodle-03-student-findthewords.png)
- [Libro de calificaciones / Gradebook (Docente) — `900,00 / 900` (`100,00 %`)](evidencia-h5p-17/moodle-04-teacher-gradebook.png)
- [Informe de finalización de actividad (Docente)](evidencia-h5p-17/moodle-05-teacher-completion.png)
- [Informe de intentos H5P de `SingleChoiceSet` (Docente) — 2 intentos registrados](evidencia-h5p-17/moodle-06-teacher-attempts-singlechoiceset.png)

---

## 6. Regresión automatizada tras las correcciones

- `cd backend && npm test`: **169 / 169 pruebas aprobadas** (incluye validación de 0 entradas de directorio, lista blanca de extensiones de Moodle y ausencia de placeholders crudos en `overallFeedback`).
- `npm run package:linux --prefix frontend`: empaquetado Linux generado sin errores (`dist/h5p-generator-linux-x64`).
- `npm run test:packaged --prefix frontend`: recorrido E2E empaquetado aprobado (`PASS`, código de salida `0`).
