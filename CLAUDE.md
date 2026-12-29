# CLAUDE.md — Contexto del proyecto

## Qué es este proyecto

Servidor Express (Node.js) que genera YouTube Shorts de forma automática. El usuario elige un **nicho** y un **tema**; el sistema produce guion, audio, imágenes y video, y los envía a Telegram. Opcionalmente sube el video a YouTube.

El pipeline está completamente parametrizado por nicho: cada nicho tiene su propia configuración y prompts externos (archivos `.txt`), por lo que no hay texto de dominio hardcodeado en el JS.

---

## Arrancar el servidor

```bash
node server.js
# o con hot-reload:
npm run dev
# tests (node --test, sin APIs de pago: axios se mockea)
npm test
```

Puerto por defecto: 3000. Cambiar con `PORT=` en `.env`.

---

## Arquitectura del pipeline

```
POST /generar  { tema, nicho, editarGuion, ... }   → routes/shorts.js (validación + res.json({id}))
  └── pipelines/short.js ejecutar(params, emit)      (Promise; rechaza si falla)
  └── cargarNicho(id)                → services/nichos.js
  └── generarGuion(tema, id, nichoConfig)     → services/guion.js
  └── [PAUSA OPCIONAL si editarGuion=true]
       └── POST /continuar/:id       → reanuda con guion editado
  └── (en paralelo)
       ├── generarCaption(guion, nichoConfig) → services/caption.js
       ├── generarAudio(guion, id, voz, tts)  → services/audio.js
       └── generarImagenes(...)               → services/imagenes.js
              └── generarStoryboard(...)      → services/storyboard.js
  └── renderizarVideo(...)           → services/video.js
  └── enviarTelegram(...)            → services/telegram.js
  └── [OPCIONAL] subirYoutube(...)   → services/youtube.js
  └── guardarEntrada(...)            → utils/historial.js
```

**Short animado** (`visual: 'animado'` en POST /generar, o `defaults.visual` del nicho; default `imagenes`): sin modelo de imagen. La etapa `imagenes` se sustituye por `escenas` (`services/directorAnimado.js`: GPT-4o elige ids del catálogo, `normalizarPlan` los valida siempre, también al reanudar) y `subtitulos` guarda los tiempos por palabra en `estado.sincronia` (Whisper o estimación). `services/lineaTiempoShort.js` (pura) construye los props y `services/videoAnimado.js` renderiza la composición `Short` de Remotion y codifica con el perfil de la plataforma; no hay fallback a FFmpeg. Subtítulos siempre activos. SSE propios: `escenas_listas`, `video_progreso {porcentaje}`.

**Catálogo animado** (`remotion/catalogo/`: personajes, vestuarios, acciones, expresiones, escenarios, iconos + `Fondos.jsx`/`Objetos.jsx`/`Iconos.jsx`; motor en `remotion/personajes/`): ESM puro con extensión en los imports, cargable desde Node con `import()`. Las poses se definen sobre un cuerpo de referencia y se adaptan a cada personaje. Cada pieza nueva necesita `uso` (lo lee el director) y cada personaje, colores en `ropa` para todos los vestuarios. Icono nuevo = entrada en `iconos.js` + dibujo en `Iconos.jsx` (dentro de un círculo de radio 11); cada escena lleva como máximo uno (`icono`, `''` = ninguno) y su sitio lo decide el código. Si cambia una pose, `CENTRO` o `encuadre` (`Short.jsx`), revisar `POSICION_ICONO` (un test vigila que no toque al personaje, pero no rótulo ni márgenes). Revisar con `node scripts/muestra-animada.js lamina [prefijo de la hoja, p. ej. Iconos]`.

El progreso se emite al cliente como **Server-Sent Events (SSE)** durante toda la ejecución.

**Antes de publicar** (short: Telegram/YouTube; curso/largo: YouTube) corre el QA del video (`lib/entrega.controlarVideo` → SSE `qa_resultado {ok, modo, errores, avisos}`; en `bloquear` con errores lanza `ErrorQa` (`code 'QA_VIDEO'`) y quita `video` del checkpoint para que el resume re-renderice; en `avisar` entrega y anexa los hallazgos al mensaje de Telegram). Cada `ejecutar` (y las rutas `util`) corre dentro de `ejecutarConCostes`: comprueba presupuesto al empezar (ruta → 402 `codigo: 'PRESUPUESTO'`; pipeline → `pipeline_error` sin dejar checkpoint), emite SSE `costes {totalUsd, porServicio}` antes de `finalizado`/`pipeline_error` y guarda `costeUsd` (acumulado entre reanudaciones) en checkpoint, historial y resultado. Short: `plataformas` (POST /generar) → render principal con el perfil de la 1.ª, etapa `plataformas` que exporta el resto a `video-<id>-<plataforma>.mp4` (SSE `plataformas_listas`), todas a Telegram; YouTube sube la versión `youtube_shorts`.

**Capas:** `server.js` es solo bootstrap (CORS → rate limit → API key → json → static → routers → error handler). `routes/*.js` validan y responden; `pipelines/{short,curso,largo}.js` exportan `ejecutar(params, emit) → Promise<resultado>` (emiten `pipeline_error` y relanzan si fallan; reutilizables desde un scheduler). `lib/sse.js` `crearCanal(nombre, { aliasError })` guarda un buffer de eventos por id y lo reenvía al conectar (respeta `Last-Event-ID`); se borra 10 min después de `finalizado`/`pipeline_error`. Evento de error canónico: `pipeline_error`; alias temporales `error_pipeline` (shorts) y `error` (util) hasta migrar los HTML.

---

## Sistema de nichos

### Cómo funciona

`services/nichos.js` expone dos funciones:
- `listarNichos()` — lee las carpetas de `nichos/` y devuelve array `[{ id, nombre, descripcion, defaults }]`
- `cargarNicho(id)` — carga `config.json` + los 5 archivos de prompts `.txt` y devuelve un objeto `nichoConfig`

El objeto `nichoConfig` que viaja por todo el pipeline tiene esta forma:

```js
{
  id, nombre, descripcion, idioma,
  defaults: { voz, tts, estilo, escenario, cantidadImagenes, modeloImagen, apiImagen },
  guion:    { palabrasObjetivo, tono, estructura, modelo? },  // modelo: borrador (gpt-4o | gpt-4o-mini, default gpt-4o); la mejora siempre gpt-4o
  caption:  { estilo, ctaDefault, hashtagsBase },
  imagenes: { estiloNarrativo, arcoNarrativo, requiereStoryboard, tipoEscenas },
  automatizacion: { tendencias },   // scheduler: false en salud_*
  youtube:  { categoria, canal? },  // categoria: categoryId de YouTube (default 27); canal: subida del scheduler
  prompts:  { guionBorrador, guionMejora, caption, imagenes, storyboard,          // strings
              youtubeTitulo, youtubeDescripcion, youtubeTags,                    // prompt-youtube-*.txt
              imagenesBloque }                                                   // opcional (null si falta)
}
```

`cargarNicho` cachea en memoria (se invalida por mtime/tamaño de cualquier archivo del nicho) y devuelve una copia. Si faltan los `prompt-youtube-*.txt`, `generarMetadatosShorts` usa los prompts internos originales (español, tono motivacional). Si falta `prompt-imagenes-bloque.txt` se usa `prompts/shorts/imagenes-bloque.txt`.

Prompts compartidos (no por nicho): `prompts/curso/` (guion, humanización, `youtube-*.txt` de curso y largo), `prompts/largo/` (esquema, sección, formatos, director de arte), `prompts/shorts/`. Se leen con `utils/prompts.js:leerPromptArchivo(carpeta, archivo)`, que valida ambos nombres contra path traversal.

### Placeholders en prompts

`utils/prompts.js:renderPrompt(template, vars)` reemplaza `{{key}}` con los valores del objeto `vars`. Los servicios llaman a `renderPrompt` pasando los datos del nicho y del request antes de llamar a la API.

### Perfiles de video largo

`services/perfilesLargo.js` (`listarPerfilesLargo()`, `cargarPerfilLargo(id)`, caché por mtime, id validado). El perfil `idiomas` es built-in: config en `prompts/largo/perfil.json` y prompts de `prompts/largo/` (YouTube de `prompts/curso/`). Cualquier nicho con `nichos/<id>/largo/config.json` + `esquema.txt` y `seccion.txt` (obligatorios; el resto cae a `prompts/largo/`) es un perfil: `requiereIdioma`, `minutos{min,max,default}`, `formatos`, `defaults`, `palabrasPorMinuto`, `secciones`, `tono`, `ttsInstrucciones`, `pausas{parrafo,frase,pregunta,suspenso}` (segundos de silencio tras cada párrafo del monólogo, que se sintetiza por separado; sin él se lee seguido), `tarjetas`, `render`, `musica`, `memoria`, `youtube.categoria`, `textos` (frases de dominio antes fijas en el JS). `tarjetas` limita el `visual` por sección: idiomas `puntosClave/ejemplos/tabla/quiz`; motivación `frasesClave/cita/principio/pregunta` (frases/cita/pregunta se descartan si no se pronuncian literalmente). `pipelines/largo.construirParams(datos)` aplica defaults/límites del perfil (rutas y scheduler la usan); sin `nicho` = `idiomas` (también en estados antiguos). Música: `assets/musica/<perfil>/` o `assets/musica/`. En Remotion `tema` = id del perfil (`remotion/tema.js`, `TarjetasMotivacion.jsx`); los subtítulos se ocultan durante frases clave, citas y mientras se pronuncia la pregunta de su tarjeta.

### Añadir un nuevo nicho

1. Crear `nichos/<id>/config.json` — copiar estructura de un nicho existente
2. Crear los prompts `.txt` en esa misma carpeta (5 base + 3 `prompt-youtube-*.txt`) y `youtube.categoria` en el config
3. Listo — `GET /nichos` lo detecta automáticamente

---

## Mapa de dependencias

`MAPA.md` (generado por `npm run mapa` / `scripts/mapa.js`) lista por módulo qué requiere, quién lo usa, qué exporta y qué prompts lee, más endpoints → route y HTML → endpoints. Se regenera solo al iniciar cada sesión (hook `SessionStart` en `.claude/settings.local.json`) y no se commitea. Consultarlo antes de buscar a mano relaciones entre archivos; dentro de una sesión puede no reflejar los cambios hechos en ella.

## Archivos clave

| Archivo | Responsabilidad |
|---|---|
| `server.js` | Bootstrap: middlewares, static, montaje de routers |
| `routes/*.js` | `shorts`, `util`, `curso`, `largo`, `youtube`: validación + respuesta |
| `pipelines/*.js` | `short`, `curso`, `largo`: lógica async `ejecutar(params, emit)`. `largo` guarda checkpoint por etapa en `output/largo/<id>-estado.json` (guion → audio → escenas → imagenes → video → youtube) y `reanudar(id, emit)` salta lo ya hecho (imágenes por escena). Al subir genera `<id>.srt` (de los segmentos alineados) y `<id>-miniatura.jpg`. `lib/opcionesYoutube.ajustarPublicacion` corre `publishAt` por días si ya pasó al terminar el render |
| `lib/sse.js` | Canal SSE reutilizable con replay |
| `lib/checkpoint.js` | `crearCheckpoint({ ruta, id, previo, params, dependencias, fijas })` para short/curso: `completa`/`invalidar` (arrastra dependientes salvo las etapas fijas de publicación), `fallo`, `guardar` atómico. Estados en `output/videos/short-<id>-estado.json` y `output/curso/<id>-estado.json` |
| `lib/entrega.js` | Puerta de QA previa a publicar (`controlarVideo`, `textoQa`), `seguimientoCostes(estado)` (`guardarCon` persiste el gasto en el checkpoint tras cada llamada de pago, para no perderlo si se mata el servidor) y `presupuestoDisponible(res)` (402) para rutas |
| `lib/opcionesYoutube.js` | `resolverOpcionesYoutube(body, modo)`: canal/privacidad/fecha |
| `middleware/seguridad.js` | Rate limiting, validación, sanitización, magic bytes |
| `services/nichos.js` | Loader de nichos (caché por mtime, valida el id) |
| `services/guion.js` | Genera guion en 2 pasos (borrador con `guion.modelo` del nicho, mejora con GPT-4o) |
| `services/caption.js` | Genera caption con GPT-4o-mini |
| `services/imagenes.js` | Genera prompts visuales + llama a gpt-image-2 / Google `gemini-2.5-flash-image` o `gemini-3.1-flash-image` (Vertex `generateContent`, `GOOGLE_IMAGEN_LOCATION` default `global`, 9:16 → 768×1344). `generarImagenes(opciones)` y `generarImagenesSecuencial(opciones)` reciben un objeto. Shorts: la 1.ª imagen (referencia automática OpenAI) en serie y el resto en paralelo (3 OpenAI / 2 Google) con limitador por tiempo `MS_ENTRE_IMAGENES` |
| `services/storyboard.js` | Genera storyboard estructurado por nicho |
| `services/audio.js` | Síntesis TTS (Google Neural2 o OpenAI) |
| `services/subtitulos.js` | Genera subtítulos SRT con Whisper (OpenAI) |
| `services/video.js` | Renderizado FFmpeg: shorts 1080×1920 con xfade (`generarVideo(..., { plataforma })`, `exportarPlataforma(base, id, salida)` copia o recodifica al perfil); largo/curso (`generarVideoEscenas`) con Ken Burns + xfade alineados a `inicio/fin`, render por segmentos ~120 s en paralelo, ASS quemado, música opcional de `assets/musica/` igualada a -16 LUFS antes de atenuarla, con ducking (`sidechaincompress`) y loudnorm 2 pasadas (-14 LUFS, TP -2). `renderizarAudioEscenas`/`unirVideoAudio` reutilizados por Remotion |
| `services/videoRemotion.js` | Render alternativo de largo con Remotion (`LARGO_RENDER=remotion`): bundle cacheado por proceso, imágenes servidas en 127.0.0.1 con token, video mudo + cadena de audio de `video.js`. Si falla, cae a FFmpeg. Fuente en `remotion/` (fuente Inter local) |
| `services/lineaTiempoLargo.js` | Construye los props de Remotion (pura): subtítulos palabra a palabra, capítulos, texto clave y tarjetas de `visual` (ejemplo/quiz si se pronuncian, tabla al mencionarse o al 35 %, puntos clave al final) sin solaparse |
| `services/telegram.js` | Envío de archivos y mensajes a Telegram (caption una sola vez: pie del video, o texto aparte si supera 1024) |
| `services/youtube.js` | Subida a YouTube (OAuth2 por canal con scopes `upload` + `force-ssl`, metadata GPT desde `nichos/<id>/prompt-youtube-*.txt` o `prompts/curso/youtube-*.txt`, `categoryId` del nicho). `subirVideo` declara `containsSyntheticMedia` (default true), `defaultLanguage`, y tras el insert intenta miniatura, subtítulos (`captions.insert`) y playlist: sus fallos van a `avisos` y nunca rompen la subida |
| `services/guionLargo.js` | Guion largo por secciones (esquema + sección a sección) con `OPENAI_MODELO_GUION`, monólogo o diálogo F/M, gancho inicial, ejemplos usados prohibidos en secciones siguientes. Prompts y vars del perfil de largo; cada sección trae `visual` saneado según `perfil.tarjetas`. `chat()` auxiliar (director de arte, curso) usa `OPENAI_MODELO_LARGO_AUX` |
| `services/audioLargo.js` | TTS troceado (≤4000 bytes; ≤2500 en HD), perfil HD (Chirp 3 HD / `gpt-4o-mini-tts` con `instructions`) salvo `LARGO_TTS_HD=false`, secciones en WAV, capítulos, segmentos por oración con `palabras` alineadas por Whisper, loudnorm (-16 LUFS) y MP3 48 kHz 192k |
| `services/alineacion.js` | Whisper con timestamps por palabra + alineación difusa monótona con las oraciones del guion (fallback proporcional si confianza < 0.6) |
| `services/escenasLargo.js` | Agrupa la línea de tiempo en escenas (~N s), director de arte (guía de estilo + prompt/texto por escena, prompts en `prompts/largo/`), imágenes por escena y ASS con texto clave (la guía recibe el guion completo como `{{guion}}` para que el protagonista coincida; `services/bandasNegras.js` recorta las barras negras, horizontales o laterales, que a veces dibuja Gemini) (sin repetir el de las 3 escenas previas; `quitarCitas` elimina fragmentos entrecomillados del prompt de imagen). Horizontal (largo) o vertical (`/curso/generar`, prompts de guion en `prompts/curso/`) |
| `services/memoriaGuiones.js` | Memoria entre videos largos de los perfiles con `memoria: true` (hoy motivación): `memoria-guiones.json` (raíz, gitignored, fuera de la retención; últimos 10 por nicho) guarda nombres, principios, ejemplos y frases cortas de cada guion. Llega a los prompts como `{{memoria}}`; si el esquema repite un nombre se pide otro una vez. No excluye nombres que pida el tema |
| `services/planVisual.js` | Plan visual conjunto de todas las escenas (prompt opcional `director-plan.txt` del perfil; hoy solo motivación): topes por motivo (8 %) y lugar (15 %) comprobados en código, hasta 2 rondas de corrección. Las escenas `ancla` (la narración sitúa a alguien haciendo algo en un lugar) no cuentan para el tope de lugar y conservan su lugar al corregirse; pantallas partidas e interfaces se rechazan; si falla, los lotes van sin plan. La guía puede traer `reparto` (un protagonista por historia) y cada escena `personaje`: el prompt de imagen describe solo a ese |
| `services/openai.js` | `chat({ model, prompt|messages, json, maxTokens, temperature, reasoningEffort, timeout })`: única vía a Chat Completions (timeout 120 s, 300 s en modelos de razonamiento, reintento con backoff ante 429/5xx). En modelos de razonamiento envía `max_completion_tokens` con reserva y omite `temperature` |
| `services/googleAuth.js` | Singleton de `GoogleAuth` + `obtenerAccessToken()` (TTS e imágenes de Vertex) |
| `utils/prompts.js` | `renderPrompt()`, `joinHashtags()` y `leerPromptArchivo(carpeta, archivo)` (validado) |
| `utils/estilos.js` | Mapas de estilos/escenarios (ES → EN) para prompts |
| `utils/archivos.js` | Rutas y URLs de output (`urlAudio`, `urlImagen`, `urlVideo`, `rutaVideoPlataforma`/`urlVideoPlataforma`, `urlCurso`, `urlDeRuta`), creación de carpetas y `escribirJsonAtomico()` (tmp + rename, reintento EBUSY/EPERM) para JSON de estado |
| `utils/constantes.js` | `LANG_NAMES`, idiomas y niveles de curso/largo, `MS_ENTRE_IMAGENES`; reexporta modelos de imagen de `seguridad.js` |
| `utils/concurrencia.js` | `ejecutarConLimite(tareas, limite)` y `crearLimitadorTiempo(ms)` (espaciado entre peticiones de imagen, compartido por workers y reintentos) |
| `utils/log.js` | `ts()` para timestamps de log |
| `utils/plataformas.js` | Perfiles de exportación de shorts (`youtube_shorts`, `instagram_reels`, `tiktok`: resolución, fps, códecs, safe zones, duración máx.); `validarPlataformas(lista)` (máx. 3, error `status 400`), `listarPlataformas()` |
| `services/qaVideo.js` | `verificarVideo(ruta, esperado)` con ffprobe/ffmpeg (resolución, duración vs audio, cuadros negros/congelados, silencio/saturación, SRT; en una pasada por todo el video: tramos en negro y silencios, y con `esperado.pantallaCompleta` (largo) también barras negras, imagen congelada y brillo, siempre como avisos) → `{ ok, errores, avisos, metricas }`, nunca lanza por checks fallidos; `modoQa()` (`QA_VIDEO`, `QA_VIDEO_ESTRICTO`) |
| `services/costes.js` | Contabilidad por trabajo con `AsyncLocalStorage` (`ejecutarConCostes`, `registrarCoste` desde openai/imagenes/audio/subtitulos/alineacion), gasto diario en `output/costes.json`, `verificarPresupuesto`/`asegurarPresupuesto` (`ErrorPresupuesto`), `estimarShort`. Tabla de precios `PRECIOS_BASE` (sobrescribible con `COSTES_PRECIOS_JSON`) |
| `utils/historial.js` | Historial unificado `historial.json` con `tipo: 'short' \| 'curso' \| 'largo'` (sin `tipo` = short; 50 por tipo; escritura atómica). `GET /historial` devuelve shorts por defecto (`?tipo=curso\|largo\|todos`); `/reenviar/:id` solo shorts |
| `public/js/api.js` | Incluido en todos los HTML: guarda la `API_KEY` en localStorage (la pide con `prompt` ante un 401), la envía en `x-api-key` en `fetch`, como `?apiKey=` en `EventSource` y como cookie `SameSite=Strict` para `/output/*` y `/youtube/auth` |
| `test/*.test.js` | Tests con `node --test` (sin dependencias): funciones puras, SSE, cola, ideas, tendencias, retención, historial, API key e imágenes/YouTube con axios mockeado |
| `lib/cola.js` | Cola global en memoria (`MAX_PIPELINES`): short, curso, largo y util de imágenes/audio esperan slot y emiten SSE `en_cola { posicion }`. El short libera el slot durante la pausa de `editarGuion` y lo vuelve a pedir al confirmar |
| `services/ideas.js` | Lee `ideas.csv` (solo lectura; `nicho,idea_base,prioridad[,canal]`, ver `ideas.example.csv`); estado de uso en `ideas-estado.json` (escritura atómica). Elige la no usada de mayor prioridad rotando nichos; resetea al agotarse |
| `services/tendencias.js` | Titular reciente de Google News RSS (timeout 10 s, saneado ≤120 chars). Desactivado con `automatizacion.tendencias: false` en el `config.json` del nicho (`salud_*`). `ideas-largo.csv` admite cabecera `nicho,idioma,nivel,tema,prioridad[,canal]` (sin cabecera `nicho` = formato antiguo de idiomas) |
| `services/retencion.js` | Borra trabajos de `output/` más antiguos que `OUTPUT_RETENCION_DIAS`, agrupados por UUID (todo el trabajo o nada; nunca archivos sueltos en `output/`, dotfiles, `_placeholder-*`, symlinks ni trabajos activos) |
| `services/cuotaYoutube.js` | Cuota diaria de la YouTube API (`youtube-cuota.json`, día del Pacífico, `YOUTUBE_CUOTA_DIARIA`). `subirVideo` lanza `ErrorCuota` antes de `videos.insert` (1600) si no alcanza; los extras se omiten con aviso |
| `services/miniatura.js` | `generarMiniatura({ imagenFondo, titulo, rutaDestino, orientacion })`: JPG 1280×720 (o vertical) con FFmpeg, título vía `textfile` (nunca en el filtergraph), <2 MB. Con `texto` (≤4 palabras) usa letra mayor a la izquierda; en largo lo elige junto con la escena `yt.elegirPortada` (prompt opcional `youtube-miniatura.txt` del perfil: preselecciona 8 escenas por descripción y luego mira las imágenes con `prompts/largo/miniatura-revision.txt` para evitar caras cortadas). Fuente TTF/OTF de `assets/fuentes/` o negrita del sistema (FreeType no lee los WOFF2 de Remotion) |
| `scheduler.js` | `node-cron` en el mismo proceso. Sin `scheduler-tareas.json`: un short diario como siempre (`SCHEDULER_CRON`; idea + tendencia → `pipelines/short` vía cola; sube `unlisted` si hay canal en el CSV o `youtube.canal` del nicho). Con `scheduler-tareas.json` (ver `.example`, gitignored): varias tareas `short`/`largo` con cron, canal, privacidad, `publicarA: 'HH:MM'` (→ `publishAt` siguiente ocurrencia en `SCHEDULER_TZ`, ≥30 min, DST-safe) y `nichos`; los largos toman tema de `ideas-largo.csv` (`idioma,nivel,tema,prioridad[,canal]`). Shorts sin `publicarA` usan `youtube.publicarA`/`horarios` del nicho si existen. Estado por tarea, recuperación de ejecución perdida, avisos a Telegram. Antes de cada run comprueba el presupuesto (si no alcanza: se omite, no marca la idea y avisa); un bloqueo de QA se avisa como tal. `SCHEDULER_PLATAFORMAS` para los shorts; la idea viaja en el checkpoint (`ideaScheduler`) y se marca si el short se termina luego vía `POST /reanudar/:id`. También agenda la retención |

---

## Endpoints principales

| Método | Ruta | Descripción |
|---|---|---|
| `GET` | `/nichos` | Lista nichos disponibles |
| `POST` | `/generar` | Pipeline completo (video); `plataformas` opcional (array de ids, default `['youtube_shorts']`; inválido → 400; sin presupuesto → 402) |
| `GET` | `/plataformas` | Perfiles de exportación disponibles |
| `POST` | `/reanudar/:id` | Reanuda un short desde su checkpoint; body opcional con opciones de YouTube |
| `GET` | `/reanudables` | Shorts sin terminar con checkpoint |
| `POST` | `/continuar/:id` | Confirma guion editado y reanuda pipeline pausado |
| `GET` | `/progreso/:id` | SSE de progreso del pipeline principal |
| `GET` | `/historial` | Últimas 50 generaciones |
| `POST` | `/reenviar/:id` | Reenvía un video a Telegram |
| `GET` | `/galeria` | Imágenes de la sesión actual |
| `POST` | `/util/guion` | Solo guion + caption → Telegram |
| `POST` | `/util/imagenes` | Solo imágenes → Telegram |
| `POST` | `/util/imagenes-directas` | Imágenes con prompt directo |
| `POST` | `/util/audio` | Solo audio → Telegram |
| `POST` | `/util/subir-referencia` | Sube imagen de referencia (multipart) |
| `GET` | `/youtube/canales` | Lista canales con estado OAuth |
| `GET` | `/youtube/auth` | Inicia flujo OAuth2 para un canal |
| `GET` | `/youtube/callback` | Callback OAuth2 de Google |
| `POST` | `/curso/generar` | Genera audio/video para curso de idiomas |
| `GET` | `/curso/archivos` | Lista archivos generados del curso |
| `POST` | `/curso/reanudar/:id` | Reanuda un curso desde su checkpoint |
| `GET` | `/curso/reanudables` | Cursos sin terminar con checkpoint |
| `POST` | `/largo/generar` | Video largo horizontal por perfil (`nicho`, default `idiomas`; minutos según perfil y `LARGO_MAX_MINUTOS`) |
| `GET` | `/largo/perfiles` | Perfiles de video largo (idiomas + nichos con `largo/`) |
| `GET` | `/largo/progreso/:id` | SSE del video largo |
| `GET` | `/largo/archivos` | Lista videos largos generados (`output/largo/*.json`), con `reanudable`/`etapaPendiente` |
| `POST` | `/largo/reanudar/:id` | Reanuda un largo fallido desde su checkpoint (`<id>-estado.json`); body opcional con opciones de YouTube |
| `GET` | `/scheduler/estado` | Estado del scheduler, cola, ideas, retención y `costes` (`modo`, `gastoDelDia`, topes) |
| `POST` | `/scheduler/ejecutar` | Disparo manual (solo con `SCHEDULER_ENABLED=true`); body opcional `{ tarea: '<id>' }` |

---

## Revisión de seguridad post-implementación

Después de implementar cualquier característica o modificación, **revisar automáticamente el código introducido** en busca de vulnerabilidades comunes (OWASP Top 10, inyección de comandos, exposición de secretos, validación de entrada, etc.) y devolver un informe corto con el siguiente formato:

```
### Revisión de seguridad
- **Vulnerabilidades encontradas**: [lista o "ninguna"]
- **Riesgo**: [Alto / Medio / Bajo / Ninguno]
- **Soluciones propuestas**:
  1. ...
  2. ...
```

Si no se detectan vulnerabilidades, indicarlo brevemente. El informe debe ser conciso (máx. 10 líneas).

---

## Convenciones del proyecto

- **dotenv**: se carga solo en la línea 1 de `server.js`; un script que requiera servicios por separado debe llamar a `require('dotenv').config()` antes.
- **Compatibilidad hacia atrás**: si no llega `nicho` en el request, usar `'motivacion'` por defecto.
- **Defaults del nicho**: si el usuario no especifica voz/tts/estilo, se usan los defaults del `config.json` del nicho.
- **IDs únicos**: cada generación usa un UUID (`uuid`) para nombrar archivos; nunca se sobreescriben entre generaciones simultáneas.
- **Placeholders vacíos**: `renderPrompt` deja el placeholder vacío si la clave no existe (no lanza error).
- **Historial**: `guardarEntrada` guarda siempre `nicho`, `nombreNicho` y `parametros`; entradas antiguas sin `nicho` son compatibles.
- **Edición de guion**: si `editarGuion=true` en POST /generar, el pipeline se pausa tras `guion_listo` esperando `POST /continuar/:id` con el guion confirmado (timeout 10 min). El guion editado reemplaza al original en audio, imágenes, caption, YouTube y historial.

---

## Variables de entorno requeridas

```
OPENAI_API_KEY
GOOGLE_APPLICATION_CREDENTIALS
GOOGLE_PROJECT_ID
GOOGLE_LOCATION
TELEGRAM_BOT_TOKEN
TELEGRAM_CHAT_ID
FFMPEG_PATH
PORT              (opcional, default 3000)
API_KEY           (opcional — exige la clave: header x-api-key en cualquier ruta; ?apiKey= solo en rutas SSE; cookie apiKey solo en GET /output/* y /youtube/auth. El frontend estático y /youtube/callback no la exigen. El frontend la pide y guarda vía public/js/api.js)
CORS_ORIGIN       (opcional — default http://localhost:PORT)
LARGO_MAX_MINUTOS (opcional — duración máxima de videos largos, default 30)
LARGO_SEGUNDOS_POR_IMAGEN (opcional — default de segundos por imagen en videos largos, 10–120, default 20)
LARGO_MUSICA      (opcional — "false" desactiva la música de fondo; si no, usa una pista de assets/musica/ si existe)
LARGO_TTS_HD      (opcional — "false" vuelve a Neural2/tts-1 en largo y curso; default HD)
LARGO_ALINEAR     (opcional — "false" desactiva la alineación con Whisper; default activa)
LARGO_RENDER      (opcional — ffmpeg | remotion, default ffmpeg; remotion ~4× tiempo real en un PC de 4 núcleos)
LARGO_REMOTION_CONCURRENCIA / LARGO_REMOTION_GL (opcional — ajustes de Remotion; GL default angle en Windows)
OPENAI_MODELO_GUION (opcional — modelo del guion largo, default gpt-6.1-sol)
OPENAI_MODELO_LARGO_AUX (opcional — modelo del director de arte y curso, default gpt-4o)
LARGO_SEGUNDOS_ENTRE_IMAGENES (opcional — separación mínima entre peticiones de imagen en videos largos para no pasar la cuota por minuto, 0–60, default 10)
GOOGLE_IMAGEN_LOCATION (opcional — región de Vertex para imágenes Gemini, default global)
YOUTUBE_CUOTA_DIARIA (opcional — unidades/día de la YouTube API, default 10000)
MAX_PIPELINES     (opcional — pipelines simultáneos en la cola global, default 1)
SCHEDULER_ENABLED (opcional — "true" activa el video automático diario; desactivado por defecto)
SCHEDULER_CRON    (opcional — cron del video diario, default "0 9 * * *")
SCHEDULER_TZ      (opcional — zona horaria del scheduler y la retención, default America/Mexico_City)
OUTPUT_RETENCION_DIAS (opcional — borra trabajos de output/ con más de N días, a las 03:30 y al arrancar; 0 o sin definir = desactivado)
ANIMADO_RENDER_720 (opcional — "true" renderiza los shorts animados a 720p y los reescala a 1080p: ~30 % menos de tiempo; default false)
SCHEDULER_PLATAFORMAS (opcional — lista separada por comas para los shorts automáticos, validada; default youtube_shorts)
QA_VIDEO          (opcional — "false" desactiva el QA previo a publicar; default activo en modo avisar)
QA_VIDEO_ESTRICTO (opcional — "true" = modo bloquear: con errores de QA no se entrega y el video queda reanudable)
COSTES_MODO       (opcional — observe | warn | cap, default observe; solo cap bloquea)
COSTES_TOPE_DIARIO_USD / COSTES_TOPE_TRABAJO_USD (opcional — topes en USD, default 10 / 2)
COSTES_PRECIOS_JSON (opcional — ruta a un JSON que sobrescribe la tabla de precios)
MEMORIA_GUIONES_ARCHIVO (opcional — ruta de la memoria de guiones largos, default memoria-guiones.json)
COSTES_ARCHIVO    (opcional — ruta del gasto diario, default output/costes.json)
```

---

## Notas de modelos / APIs externas

**Remotion**: licencia gratuita para individuos y empresas de ≤3 personas. `npm test` no bundlea ni renderiza Remotion.

**Modelos de imagen**: la lista de modelos permitidos y los defaults viven solo en `middleware/seguridad.js` (`MODELOS_OPENAI`, `MODELOS_GOOGLE`, `MODELO_IMAGEN_*`). `gpt-image-1` (retirado el 23-oct-2026) ya no se usa: `normalizarModeloImagen` lo trata como alias de `gpt-image-2`. `gpt-image-1-mini` también está retirado (la API responde 400 aunque `/v1/models` lo listara): `migrarImagenRetirada`/`resolverImagen` lo pasan a Google `gemini-2.5-flash-image`, default de largo, curso y scheduler, también al reanudar. Si un modelo no existe, `services/imagenes.js` lanza `ErrorModeloImagen` (`code 'MODELO_IMAGEN'`) y el trabajo aborta sin reintentar ni usar placeholders. Vertex retiró todos los endpoints de Imagen (30-jun-2026): los ids `imagen-*`/`imagegeneration@006` son alias de `gemini-2.5-flash-image`. Este tenía retirada anunciada para el 2-oct-2026 pero seguía respondiendo el 29-dic-2026 y es el default por precio ($0.039 frente a $0.067 por imagen); el relevo `gemini-3.1-flash-image` se elige en los formularios. Cuando Vertex lo retire: cambiar `MODELO_IMAGEN_GOOGLE_DEFAULT` y pasar el 2.5 a `ALIAS_MODELOS`.

**Revisión periódica de APIs**: revisar cada 30 días el estado/pricing/deprecations de OpenAI (GPT-4o, GPT-4o-mini, gpt-image-2, Whisper) y Google Cloud (Text-to-Speech Neural2, gemini-2.5-flash-image, gemini-3.1-flash-image, Vertex AI).
- Revisar también la tabla de precios `PRECIOS_BASE` de `services/costes.js` (o el JSON de `COSTES_PRECIOS_JSON`): los topes de presupuesto dependen de ella.
- Última revisión: 2026-09-14
- Próxima revisión: 2026-10-14

---

## Estado actual del sistema

Implementación completa. Ver `PROGRESO.md` para el detalle de cada fase y sesión.

**Nichos listos (9):** `motivacion`, `curiosidades`, `filosofia`, `misterio`, `ia_tecnologia`, `historia`, `guerra`, `salud_ejercicio`, `salud_alimentacion`.

**Funcionalidades activas:**
- Pipeline completo de video con SSE en tiempo real
- Edición de guion antes de continuar (toggle activable en el formulario)
- Subida automática a YouTube con OAuth2 por canal
- Subtítulos con Whisper + quemados en video con FFmpeg
- Imagen de referencia opcional (consistencia visual entre imágenes OpenAI)
- Seguridad completa (rate limiting, path traversal, magic bytes, sanitización)
- Servicio de videos de curso (audios/videos educativos multiidioma)
- Frontend multi-servicio: index con links a todos los servicios
