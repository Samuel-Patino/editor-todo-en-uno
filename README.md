# Editor Todo en Uno

Aplicación web instalable (PWA) para editar **fotos y videos sin perder calidad**. Todo se procesa en el
dispositivo: las fotos y videos nunca se suben a ningún servidor.

## Cómo probarla en tu PC

```
node server.js
```

Abre http://localhost:5173 en Chrome o Edge.

## Cómo instalarla en el móvil

Para instalarla (y para que funcionen la cámara y el modo sin conexión) la página tiene que estar en **HTTPS**.
Basta con subir esta carpeta tal cual a un hosting estático gratuito, por ejemplo:

- **Netlify Drop** (app.netlify.com/drop): arrastra la carpeta y listo.
- **GitHub Pages** o **Cloudflare Pages**.

Después:
- **iPhone/iPad (Safari):** Compartir → *Añadir a pantalla de inicio*.
- **Android/PC (Chrome/Edge):** botón *Instalar como aplicación* en la pantalla de inicio de la app, o menú ⋮ → *Instalar*.

## Sin pérdida de calidad: qué significa en cada caso

| Situación | Resultado |
|---|---|
| Foto sin cambios | Se guarda el archivo original bit a bit |
| Foto editada → PNG | 0 % de pérdida, resolución completa (verificado: con ajustes en cero la salida es idéntica píxel a píxel) |
| Recortar, rotar 90°, voltear foto | Copia exacta de píxeles |
| Marcos y lienzo | Se añaden *alrededor*: la foto conserva todos sus píxeles |
| Video sólo recortado | Se copia sin recomprimir (el corte se ajusta al fotograma clave) |
| Video con ediciones | Resolución y fps originales, bitrate muy alto ("casi sin pérdida"). Un video editado siempre necesita volver a codificarse |

Notas: los metadatos EXIF/GPS no se copian a la foto exportada. Las fotos muy grandes (p. ej. 48 MP) pueden
superar el límite de memoria de algunos navegadores móviles; la app avisa y ofrece abrirlas reducidas.

## Qué incluye

**Foto:** Retoque IA de un toque · Plantillas (Para ti, Favoritos, Mías, Instagram, Flash, Selfie, Navidad,
Invierno, Vacaciones, Film, Retro) y guardar las tuyas · Retoques de cara (forma, ratio, mandíbula, mentón,
ángulo, ojos, iris, nariz, cejas, boca, expresión, facelift) · Reshape (licuar) · Maquillaje · Pinceles de piel
(suavizar, corrector, curar granitos, iluminar, mate, fade, arrugas, ojeras, detalle, textura, estructura,
blanquear dientes) · Ocultar cara · Tono de piel · Cuerpo manual · Pincel de ajustes · Filtros · Ajustes
(recortar, arreglo inteligente, luz, color, detalle, mejorar calidad, mejorar cara, flash, quitar brillo, HSL,
curvas) · Remover normal / mágico (toca el objeto) / mosaico · Efectos · Dibujar · Texto · Stickers (y recorte
propio con IA) · Recorte de fondo · Expandir · Marcos · Lienzo · Collage · Edición por lotes.

**Video:** línea de tiempo con miniaturas · dividir, recortar, velocidad y curvas de velocidad, volumen,
animaciones, borrar, duplicar, reemplazar, recorte, rotar, voltear, reversa, congelar, opacidad, máscara, croma,
quitar fondo (personas), filtros, ajustes con HSL, efectos, encuadre, retoque, mejorar calidad, reducir ruido,
cambiador de voz, extraer audio · transiciones · música, efectos de sonido, grabar voz · texto con estilos y
animaciones, stickers, superposición (PIP), dibujo · formato (9:16, 16:9, 1:1…) y fondo (color, desenfocado,
imagen) · exportación MP4 · Teleprompter.

**Pendiente (marcado como "pronto" en la app):** Look IA, Editor IA con referencia, Arte IA y Avatares
(requieren un modelo generativo en la nube), súper-resolución IA, selección por IA para ajustes locales,
remover extraños automático, subtítulos y letras automáticos, texto a voz, keyframes, estabilizar, seguimiento
de cámara, efectos IA y de cuerpo para video, corte automático, guion a video, espacio en la nube.

## Estructura

```
index.html, manifest.webmanifest, sw.js   PWA
js/app.js                                 inicio y navegación
js/core/      gl.js (motor GPU), overlay.js (texto/stickers), ai.js (MediaPipe), warp.js (remodelado),
              inpaint*.js (relleno inteligente), presets.js (filtros/plantillas), ui.js, zip.js
js/photo/     editor.js + herramientas (basic, beauty, objects)
js/video/     editor.js, compose.js, export.js, audio.js
js/collage.js, js/batch.js, js/teleprompter.js
vendor/       Mediabunny (video, MPL-2.0) y MediaPipe Tasks Vision 0.10.21 (IA, Apache-2.0)
```

Los modelos de IA (caras, segmentación, selección mágica) se descargan de Google la primera vez que se usa
cada función y quedan guardados para funcionar sin conexión.
