# Informe: cómo mejorar los videos largos

Fecha: 27-dic-2026. Revisé el código del flujo, el video terminado `largo-eb00c054` (6 min) y el video en curso `largo-17ee51bb` (9:34 min).

**[C]** = comprobado en código, archivos o mediciones. **[H]** = hipótesis o recomendación sin probar.

## Estado a 29-dic-2026

El video `largo-17ee51bb` se terminó el 28-dic y está [en YouTube](https://www.youtube.com/watch?v=jHrhqFpWxcU), subido como privado. El control de calidad no dio errores ni avisos. Coste registrado: $1.72.

**Hecho en el código.** Falta que lo revises viendo ese video completo:
- **1** Barras negras: prohibidas en el prompt y recortadas automáticamente.
- **2** Protagonista: el director de arte recibe el guion completo.
- **7** Imagen más clara: velo mucho más suave y guía de exposición.
- **8** Arranque: la primera imagen se ve desde el principio, con el título en una esquina durante 3.5 s.
- **9** Miniatura: texto propio de hasta 4 palabras y elección de la mejor escena ya generada. Hay una `-miniatura-nueva.jpg` posterior a la subida: comprobar cuál tiene YouTube.
- **10** Título, descripción y etiquetas a partir de todo el guion.
- **14** Control de calidad: revisa todo el video (barras, oscuridad, negros, congelados y silencios). Solo avisa. No detecta texto inventado ni personajes equivocados.

**Hecho después de ese video.** Falta probarlo en uno nuevo:
- **4** Música: 5 pistas en `assets/musica/` (fuera de git). Cada una se iguala de volumen antes de mezclarla, porque diferían hasta 20 dB.
- **5** Pausas en la voz: cada párrafo se sintetiza por separado y le sigue un silencio según cómo termina (normal 0.45 s, frase corta 0.8 s, pregunta 1 s, puntos suspensivos 1.4 s). Se ajusta en `pausas` de `nichos/motivacion/largo/config.json`. Con el guion de `largo-17ee51bb` añadiría unos 41 s.
- **11** Variedad de imágenes: plan visual conjunto con límites por motivo y lugar.
- **12** Guiones menos repetitivos: 2 o 3 historias distintas por video y memoria de los últimos 10. El guion recibe los nombres, principios, ejemplos y frases ya usados; si el esquema repite un nombre, se pide otro una vez. Ya incluye los dos videos existentes ("Clara", "Piénsalo un momento…"). Guion de prueba del 29-dic con un tema casi igual al del último video ($0.16): tres personas nuevas (Inés, Hugo, Leila), otros lugares y principios, y ningún nombre ni frase corta repetidos.
- **16** Relevo de Gemini: `gemini-3.1-flash-image` ya se puede elegir en todos los formularios. El 2.5 sigue por defecto porque responde y es más barato ($0.039 frente a $0.067 por imagen). Una imagen de prueba con el 3.1 funcionó el 29-dic (1376×768, 10 s, sin barras negras), pero escribió "SEA BREEZE" en un barco pese a pedir "no text"; falta usarlo en un video completo.

**Primer video con todo lo anterior:** `largo-eecf7c36` (29-dic, 5:31, $1.83, 58 min, sin subir). Historias nuevas, personajes estables, pausas y música correctas en las mediciones. Fallos vistos y corregidos en el código, sin probar aún con imágenes nuevas:
- Imágenes fuera de la historia (en el clímax la protagonista canta en un baño, no con el coro): el tope de lugares la sacaba de la escena. Ahora las escenas narradas en un lugar concreto lo conservan.
- Pantallas partidas e interfaces de YouTube: se rechazan.
- Pregunta duplicada como tarjeta y subtítulo: el subtítulo se oculta mientras se pronuncia.

Siguen abiertos: imagen algo oscura, y lentitud por la cuota de imágenes de Google (muchos errores 429).

## Pendientes al cierre del 29-dic-2026

**Por hacer tú**
- [ ] Confirmar en la Biblioteca de audio de YouTube que las 5 pistas son «Atribución no necesaria». Suenan también en idiomas y curso; para usarlas solo en motivación, moverlas a `assets/musica/motivacion/`.
- [ ] Ver `largo-17ee51bb` (privado en YouTube) y comprobar qué miniatura tiene.
- [ ] Probar en el navegador el selector de modelo de imagen (shorts, imágenes, curso y largo).

**Por validar en el próximo video largo**
- [ ] Que las imágenes sigan la historia y no salgan pantallas partidas ni interfaces. Solo se probó con respuestas simuladas.
- [ ] Que la pregunta no salga duplicada con el subtítulo.
- `largo-eecf7c36` se queda como está, por decisión del 29-dic: conserva esos fallos y no conviene publicarlo.

**Por implementar**
- [ ] Imagen algo oscura: muchas escenas nocturnas (7).
- [ ] Muchos errores 429 de Google al generar imágenes: probar a subir `LARGO_SEGUNDOS_ENTRE_IMAGENES` o pedir más cuota.
- [ ] Render lento: 20 min para 5:31 de video (15).
- [ ] Título del principio repetido en tarjeta y subtítulo, igual que pasaba con la pregunta.
- [ ] Texto inventado y personajes equivocados: el control de calidad no los detecta (14).
- [ ] Comparar voces de Google y OpenAI (6), imagen de referencia del protagonista (3) y revisión global del guion (13).
- [ ] Pasar a `gemini-3.1-flash-image` cuando Google apague el 2.5 (16): instrucciones en `CLAUDE.md`.
- [ ] Revisión periódica de APIs y precios: tocaba el 14-oct-2026.

Lo que sigue es el diagnóstico original, con las líneas de código de ese momento.

## Resumen

La base es buena: guion con historia y principios, subtítulos sincronizados palabra a palabra y volumen correcto (−14 LUFS). Lo que más resta calidad son las imágenes y el sonido:

1. **Barras negras dentro de las imágenes de Gemini.** Afecta a 11 de las 13 primeras del video en curso. Es un fallo nuevo, y conviene resolverlo antes de publicar.
2. **El protagonista de las imágenes no es el del guion.** El guion habla de Clara; la guía visual define a un hombre.
3. **No hay música ni efectos.** `assets/musica/` está vacía, así que los videos salen solo con voz.
4. **La voz lee sin pausas dramáticas.** Los saltos de párrafo se eliminan antes de generar el audio.
5. **Nadie revisa antes de publicar.** El control de calidad no detecta nada de lo anterior y el video se sube directamente como público.

## Hallazgos

| # | Hallazgo | Evidencia | Impacto | Esfuerzo | Coste por video |
|---|---|---|---|---|---|
| 1 | Barras negras integradas en las imágenes de Gemini | **[C]** 11 de 13 imágenes, con barras del 6–16 % del alto arriba y abajo. Con el zoom, además se moverían. **[H]** La causa probable es pedir "cinematic film stills" en la guía | Muy alto | Bajo: prohibirlas en el prompt y recortarlas al detectarlas | $0 |
| 2 | Protagonista equivocado | **[C]** La guía solo recibe los *títulos* de las secciones, no el guion ([escenasLargo.js:81](services/escenasLargo.js#L81)). En ambos videos el guion sigue a Clara y la guía fija a un hombre hispano. En `eb00c054` se alternan ambos, y ella cambia de cara y de ropa | Muy alto | Bajo: pasar el guion a la guía | ≈$0 |
| 3 | Sin referencia visual entre escenas | **[C]** Cada imagen se genera solo con texto. **[H]** Usar una imagen de referencia del personaje daría más consistencia | Alto | Medio | Una imagen más (≈$0.04) y algo de entrada |
| 4 | Sin música ni efectos | **[C]** `assets/musica/` solo contiene `.gitkeep`. La mezcla que baja la música al hablar ya está programada ([video.js](services/video.js)) | Alto | Muy bajo: añadir pistas con licencia | $0 con pistas gratuitas |
| 5 | Voz plana | **[C]** Los párrafos se unen con un espacio ([audioLargo.js:142](services/audioLargo.js#L142)). El silencio más largo es de 1.3 s, incluso tras "Piénsalo un momento…". Rango de volumen: 2.6 LU | Alto | Medio: pausas por párrafo, pregunta y principio | ≈$0 |
| 6 | Las instrucciones de interpretación no se usan con Google | **[C]** Solo se envían si el TTS es OpenAI ([audioLargo.js:166](services/audioLargo.js#L166)); ambos videos usaron Google | Medio | Bajo: comparar las dos voces | Similar según la tabla del proyecto |
| 7 | Imagen demasiado oscura | **[C]** Luma media de 14 a 37 sobre 255 en 7 de 8 fotogramas. Fotos ya oscuras reciben otro velo de hasta el 78 % en los bordes ([tema.js:45](remotion/tema.js#L45)) | Alto, sobre todo en móvil | Bajo | $0 |
| 8 | El arranque tapa el gancho | **[C]** Los primeros 4.5 s son un título sobre fondo casi negro ([lineaTiempoLargo.js:7](services/lineaTiempoLargo.js#L7)) mientras la voz ya dice el gancho | Alto **[H]** para retención | Bajo: imagen potente y título breve | $0 |
| 9 | Miniatura floja | **[C]** Usa siempre la primera escena ([largo.js:268](pipelines/largo.js#L268)) y el título entero: 10 palabras que tapan la cara sobre fondo negro | Alto **[H]** para clics | Medio: imagen propia y texto de 3–5 palabras | ≈$0.04–0.06 |
| 10 | El título puede contradecir el video | **[C]** Se genera con los primeros 300 caracteres. El título promete "mañana será más fácil"; el guion dice "Esperar no vuelve fácil lo difícil" | Alto | Bajo: usar todo el guion | <$0.01 |
| 11 | Imágenes poco variadas y con texto | **[C]** Escaleras en 3 escenas; mano sobre "borrar" en 2 seguidas, con "DELETE" escrito. En el video en curso abundan cuadernos, mesas y calendarios, y un prompt pide `labeled 'Drawing Time'` pese a estar prohibido | Medio | Medio: revisar los prompts en conjunto | ≈$0.01–0.03 |
| 12 | Guion repetitivo entre videos | **[C]** Los dos usan a "Clara", tres principios, "Piénsalo un momento…" y una tarea de dos minutos. Los ejemplos usados solo se recuerdan dentro del mismo video | Alto a medio plazo | Medio: memoria entre videos | ≈$0 |
| 13 | El guion no tiene revisión global | **[C]** Se escribe sección a sección y no hay pasada final | Medio | Medio | **[H]** ≈$0.05–0.10 |
| 14 | El control de calidad es solo técnico | **[C]** Mira 4 fotogramas ([qaVideo.js:5](services/qaVideo.js#L5)) y, por defecto, solo avisa. No comprueba barras, texto, oscuridad ni personaje | Alto | Medio | $0 lo técnico; más si revisa con IA |
| 15 | Render lento | **[C]** Pasaron unos 39 min entre la última imagen y el MP4 de 6 min. **[H]** El video en curso tardaría cerca de 1 h | Flujo | Medio | $0 |
| 16 | Modelo de Gemini con retirada anunciada | La documentación de Google, vista en resultados de búsqueda, indica 2-oct-2026 para `gemini-2.5-flash-image`; hoy **[C]** todavía responde. Mencionan `gemini-3.1-flash-image` como relevo, en versión preliminar (el 29-dic ya figura como estable) | Riesgo de otra parada | Bajo | $0.067 por imagen frente a $0.039: unos $1.8 más con 63 imágenes |

## Skills: no instalar ninguna por ahora

La primera versión de este informe recomendaba tres tras una lectura parcial. Después se revisó el contenido de cada una, sin instalarla ni ejecutarla. No se encontró nada malicioso.

| Skill | Veredicto | Motivos |
|---|---|---|
| [remotion-dev/skills](https://github.com/remotion-dev/skills) | **Solo una parte, más adelante** | Oficial. Ayudaría a ajustar textos que no caben y quizá al rendimiento, pero buena parte ya está hecha. Bastan `remotion-markup` y `remotion-docs`, solo en este proyecto. Tiene sentido al rediseñar tarjetas |
| [claude-youtube](https://github.com/AgriciDaniel/claude-youtube) | **No** | Muchas cifras sin fuente y algunas contradictorias. El proyecto ya cubre casi todo lo útil. Sus ideas aprovechables para título y miniatura ya están en los prompts |
| [ffmpeg-skill](https://github.com/kajisho5/ffmpeg-skill) | **No** | Sirve para retocar videos sueltos. Un error abierto (#977) sugiere que el reconocimiento de voz fallaría en este PC. Sus comprobaciones útiles ya están en el control de calidad propio |

Las skills ayudan a Claude a mejorar el código y los prompts. No actúan cuando el servidor genera un video.

## Plan por fases

**Fase 0. Antes de publicar el video en curso**
- Evitar que se suba como público sin revisarlo.
- Recortar las barras negras. No hace falta volver a pagar las imágenes.

**Fase 1. Arreglos rápidos, casi sin coste**
- Barras: prohibirlas en el prompt y recortarlas automáticamente (1).
- Pasar el guion completo a la guía visual y al título (2, 10).
- Añadir 5–10 pistas de música con licencia (4).
- Aclarar la imagen y rehacer los primeros 5 segundos (7, 8).
- Subir en privado por defecto y publicar tras tu revisión (14).

**Fase 2. Salto de calidad**
- Pausas reales y comparación de voces (5, 6).
- Imagen de referencia del protagonista (3).
- Miniatura propia (9).
- Control automático de barras, oscuridad y texto (14).
- Página para ver las imágenes y regenerar las malas antes del render.

**Fase 3. Mejora continua**
- Dar prioridad a la variedad entre videos (12): YouTube [excluye de la monetización](https://support.google.com/youtube/answer/1311392?hl=en) el contenido repetitivo o que parezca producido en masa.
- Revisión global del guion y memoria entre videos (12, 13).
- Efectos de sonido y más tipos de plano (11).
- Reducir el tiempo de render (15) y preparar el relevo de Gemini (16).
- Usar la retención real de YouTube para ajustar los prompts.

**Coste:** un video de 10 minutos con 63 imágenes ronda hoy los $3 ($0.50 de guion y audio más $2.46 de imágenes). Las fases 1 y 2 añadirían unos $0.10–0.20 **[H]**, sin contar las imágenes que decidas regenerar.

## Qué no pude comprobar

- No escuché el audio: lo evalué con mediciones. La naturalidad de la voz requiere tu oído.
- No tengo datos de retención ni de clics, así que su efecto es una estimación.
- Vi 8 fotogramas del video terminado, no el video completo.
- Las barras se midieron en las 13 imágenes del video en curso disponibles a las 22:28.
