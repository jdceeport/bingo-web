# Bingo musical 🎵

https://jdceeport.github.io/bingo-web/

La música suena aparte (la app de Spotify, YouTube, un CD…), en un altavoz. Esta web lleva lo demás: las listas de canciones, los cartones de 4 × 4 en el móvil de cada jugador (de 2 a 10) y la comprobación de línea y bingo.

- **Dirigir**: hay que entrar con una cuenta de Google de la familia (`mt_es_familia()` en Supabase).
- **Jugar**: sin cuenta, con el QR o el código de la partida.

## Cómo está hecho

- `index.html`: toda la web. No hay que construir nada.
- `sql/bingo.sql`: las tablas `bingo_*` y las funciones con las reglas, en Supabase (proyecto «mis-tareas»). Las tablas están cerradas; solo se entra por las funciones. A un jugador no se le dice qué ha sonado hasta que acaba la partida.
- `sql/bingo-2.sql`: el segundo cambio, que va después. Si alguien canta con canciones sin apuntar, no se rechaza: se avisa a todos y quien dirige dice si vale. Para publicar, primero este SQL en Supabase y después la web (la página nueva necesita las funciones nuevas).
- `supabase.js` y `qr.js` (qrcode-generator, licencia MIT): librerías servidas desde aquí.
- La web no usa la API de Spotify: sus normas no permiten hacer juegos con ella. Solo guarda el enlace de la lista para abrirla.
- Las partidas sin usar se borran a los 3 días, al crear otra.

## Pruebas (no tocan los datos reales)

1. `npm install`
2. `node pruebas/probar-base.js`: las reglas, en un Postgres local.
3. `node pruebas/servidor.js`: la web entera en http://localhost:8123 con esa base local.
