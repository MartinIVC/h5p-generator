# h5p-rag-generator

Aplicación de escritorio Electron para organizar ramos y generar cuestionarios H5P a partir de documentos.

## Instalación y ejecución

Requiere Node.js y npm. Desde la raíz del repositorio:

```sh
cd backend && npm ci
cd ../frontend && npm ci
npm start
```

La suite disponible se ejecuta con `cd backend && npm test`. El script `test` de `frontend/package.json` aún es un marcador.

Si los datos locales no se pueden leer, la biblioteca muestra un error con la opción de reintentar. La aplicación conserva el archivo existente y no lo reemplaza por una biblioteca vacía.

## Avisos

La aplicación muestra el progreso y el resultado en cada operación. En segundo plano puede emitir un aviso del sistema cuando una actividad queda lista, falla la generación o preparación, se guarda un archivo H5P, o se crea o restaura una copia de seguridad. La preferencia está en **Opciones y Configuración** y requiere soporte del escritorio. Los avisos usan textos sin nombres de archivo, rutas, contenido ni claves. Consulta la [validación de H5P-27](docs/H5P-27-validacion.md).

## Generación y edición de actividades H5P

Selecciona documentos, inspecciónalos y pasa al Paso 2 (`#panel-selector`) para elegir uno de los **12 formatos interactivos H5P** organizados por categoría (`Evaluación`, `Práctica` y `Estudio`), ajustar su extensión (con botones rápidos `3`, `5` y `10` o límites propios del formato), definir el nombre/título y agregar instrucciones opcionales. El material seleccionado y las instrucciones se envían a Gemini; se requiere una clave configurada.

### Contexto completo y RAG textual local (`H5P-31`)

La ingesta admite hasta `5 MiB UTF-8` por documento y `20 MiB UTF-8` acumulados por sesión (`20` documentos máximo), mientras que el presupuesto hacia Gemini se mantiene estrictamente acotado a **`200.000` caracteres** sin truncamiento silencioso. Para lograrlo sin GPU, sin embeddings ni bases vectoriales, la aplicación usa una **arquitectura híbrida CPU-only con RAG textual (Okapi BM25 y muestreo estratificado)** en `backend/rag/` y `backend/ragWorker.js`:

- **Cuándo se usa contexto completo:** automáticamente en materiales breves (`<= 60.000` caracteres) y en evaluaciones globales que caben dentro del presupuesto directo (`<= 180.000` caracteres crudos), sin regresiones ni sobrecosto de recuperación.
- **Cuándo se usa recuperación textual (BM25 / estratificada):**
  - En materiales extensos (`> 180.000` caracteres) o consultas con enfoque temático específico sobre documentos amplios (`> 60.000` caracteres), el worker segmenta los documentos preservando metadatos reales (`page`, `section`, offsets) y selecciona fragmentos relevantes mediante **BM25 léxico** con diversidad por sección.
  - En materiales extensos con solicitud global (instrucciones vacías o genéricas), aplica **muestreo estratificado** por documento y sección para cubrir inicio, desarrollo y cierre en lugar de depender de un `top-k` único.
- **Beneficios y límites del RAG textual (no vectorial):** funciona de forma determinista y rápida solo con CPU (índices efímeros en memoria que se descartan al terminar o cancelar, sin persistencia ni datos en logs), pero **no usa embeddings semánticos**; por tanto, si una instrucción en material extenso utiliza sinónimos no presentes literalmente en el texto, puede no encontrar coincidencias (`NO_RELEVANT_CONTEXT`). En ese caso la app informa la insuficiencia sin inventar fundamento y permite ajustar los términos o pulsar **«Generar con cobertura global»** explícitamente. Consulta las mediciones y límites en [docs/H5P-31-evaluacion-rag.md](docs/H5P-31-evaluacion-rag.md).

- **Revisión, edición integrada y regeneración individual (`H5P-30` + `H5P-37` + `H5P-46`) para los 12 formatos H5P:** al generar cualquiera de los 12 formatos (`QuestionSet`, `MultiChoice`, `TrueFalse`, `SingleChoiceSet`, `Blanks`, `DragText`, `Summary`, `SortParagraphs`, `Crossword`, `FindTheWords`, `Accordion` y `Flashcards`), la aplicación abre el Paso 3 (**Revisar y exportar**), guarda el contenido editable y un mapa local acotado de evidencia (`userData/editorial/`, `0600`) y permite:
  - editar títulos, textos, alternativas, distractores (`2–3` en `Summary`), orden secuencial (`SortParagraphs`), vistas previas en vivo (`Blanks`/`DragText`), normalización y conectividad de palabras (`Crossword`/`FindTheWords`) y añadir/quitar/reordenar elementos respetando la cardinalidad de cada formato;
  - revisar documento, página/sección real (sin inventar páginas), extracto textual y acceso a la fuente (salto directo a página en PDF o visor de contexto extraído en formatos Office/borradores reabiertos), con confirmación y reasignación de fragmentos por ítem;
  - **regenerar un elemento individual** con una indicación opcional y vista comparativa («Versión actual» vs «Propuesta regenerada» + evidencia citada) antes de aceptar o descartar sin alterar el resto de la actividad; si se reabre un borrador/proyecto sin documentos en memoria, permite adjuntar fuentes efímeras solo durante la sesión.
  - confirmar la actividad completa antes de empaquetar el `.h5p` exacto; ni extractos privados ni referencias internas se incluyen en el `.h5p` ni en las copias v1. Los proyectos exportados conservan su copia editable local reabrible aunque el `.h5p` se haya movido o eliminado. Consulta la matriz de 12 formatos en [docs/H5P-46-matriz-edicion.md](docs/H5P-46-matriz-edicion.md) y la evaluación de trazabilidad en [docs/H5P-37-evaluacion-trazabilidad.md](docs/H5P-37-evaluacion-trazabilidad.md).

La generación y el botón **Probar clave** usan Gemini 3.5 Flash-Lite como modelo principal y Gemini 3.8 Flash como respaldo. Prueban el respaldo si Gemini indica que el modelo no está disponible, deniega el acceso específicamente al modelo o responde HTTP 503. La verificación tiene 15 segundos en total y hace como máximo una solicitud por modelo.

La generación hace hasta tres solicitudes en 90 segundos, con un máximo de 45 segundos por solicitud. El cambio de modelo y la espera ante fallos transitorios comparten este límite. Solicita a Gemini un esquema JSON específico del formato elegido. Después de validar la respuesta, puede pedir una única corrección dentro del mismo límite. Los errores de credenciales, permisos del proyecto, cuota y bloqueos de contenido terminan la operación.

Las plantillas pedagógicas versionadas de `backend/prompts.js` (`PROMPT_VERSION = 'h5p-14-v4'` y `ACTIVITY_PROMPT_VERSION = 'h5p-16-v1'`) solicitan contenido conceptual y cobertura equilibrada de los temas, respetando las directrices del docente. El docente debe revisar el contenido generado antes de usarlo con estudiantes: una evaluación real detectó una afirmación imprecisa aunque la estructura era válida (`docs/H5P-14-validacion.md`).

En preguntas de opción múltiple, las alternativas se exportan sin mezclar su orden; si Gemini agrega una enumeración completa de A a D, se eliminan esos prefijos al validar la respuesta del modelo, mientras que los prefijos escritos por el docente durante la revisión se conservan al exportar.

El backend cuenta con un catálogo estático y operativo de **12 formatos H5P** compatibles con `coreApi <= 1.24` (`QuestionSet`, `MultiChoice`, `TrueFalse`, `SingleChoiceSet`, `Blanks`, `DragText`, `Summary`, `SortParagraphs`, `Crossword`, `FindTheWords`, `Accordion` y `Flashcards`), descrito en [backend/templates/README.md](backend/templates/README.md) y [docs/H5P-15-estructura-plantillas.md](docs/H5P-15-estructura-plantillas.md) (decisiones arquitectónicas en [ADR-001](docs/adr/ADR-001-plantillas-estaticas-h5p.md), [ADR-002](docs/adr/ADR-002-ampliacion-catalogo-plantillas-h5p.md) y [ADR-003](docs/adr/ADR-003-motor-empaquetado-h5p.md)). La selección de formato y extensión se conserva en los borradores locales. Consulta la matriz de soporte y evidencia en [docs/H5P-30-validacion.md](docs/H5P-30-validacion.md). La validación en Lumi Desktop y Moodle de los paquetes modificados queda coordinada con `H5P-17`.


## Copias de seguridad

Las copias transportables v1 contienen los metadatos de la biblioteca, los borradores y la papelera. Excluyen los archivos `.h5p`, el contenido editable local y las instrucciones de generación. La biblioteca sigue leyendo las copias v1 anteriores. Al reemplazar la biblioteca, los registros importados reciben únicamente los datos de la copia, aunque sus identificadores coincidan con los de los registros locales.

## Distribución Linux y validación de H5P-19

Desde la raíz, después de instalar las dependencias:

```sh
npm run package:linux --prefix frontend
npm run test:packaged --prefix frontend
./dist/h5p-generator-linux-x64/h5p-generator
```

Se genera un directorio ejecutable en `dist/h5p-generator-linux-<arquitectura>`; debe distribuirse completo. El script reconstruye ese directorio y usa el runtime Electron instalado mediante el lockfile y `npm ci --omit=dev` para el backend. Copia únicamente los archivos de aplicación enumerados: excluye datos locales y credenciales. No produce un instalador ni incorpora firma de distribución.

La integración requiere una sesión gráfica Linux. Usa una copia temporal con perfil aislado, Gemini y diálogo simulados, y verifica el recorrido IPC, workers, errores, guardado y ausencia de puertos TCP de escucha. Consulta la [evidencia y comprobación manual pendiente](docs/H5P-19-validacion.md).

Para construir otra distribución sin reemplazar una que esté abierta, ambos scripts aceptan un nombre opcional con el prefijo `h5p-generator-linux-`:

```sh
npm run package:linux --prefix frontend -- h5p-generator-linux-x64-h5p19-fix
npm run test:packaged --prefix frontend -- h5p-generator-linux-x64-h5p19-fix
```
