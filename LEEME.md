# 🎯 Tocá lo tuyo

Juego para jugar en familia con los celulares apoyados en el centro de la mesa. Hasta 6 jugadores, partidas de 1 minuto.

## Cómo se juega
- Cada jugador tiene un color y un símbolo (👑 ⭐ 🌙 ☀️ 💎 🔥).
- Aparecen símbolos en los celus. Cuando ves **tu símbolo** en cualquier celu, lo tocás: **+1**. Desaparece a los 2 segundos.
- Aparecen **bombas 💣**. Si la bomba está en el celu de otro, la tocás y **le resta 1** al dueño de ese celu.
- Si la bomba aparece en **tu celu**, la **arrastrás fuera de la pantalla** para desactivarla.
- A los 60 segundos todos los celus muestran el ranking. Hay botón de revancha.

## Cómo ponerlo a andar (una sola vez por noche)
1. En una compu de la casa (Windows, Mac o Linux) instalá **Node.js** (nodejs.org, versión LTS). No hace falta instalar nada más.
2. Descomprimí esta carpeta y, dentro de ella, abrí una terminal y ejecutá:  `node server.js`
3. Va a mostrar una o más direcciones tipo `http://192.168.0.15:3000`.
4. Cada celu (conectado **al mismo WiFi**) abre esa dirección en el navegador, pone su nombre y toca **Entrar**.
5. Cuando estén todos, cualquiera toca **¡Empezar!**

La compu tiene que quedar prendida mientras juegan, pero **no hace falta mirarla**: es solo el "árbitro".

## Para probar sola/o
Abrí la dirección en varias pestañas del navegador de la compu (cada pestaña es un jugador). Se puede probar con 1 solo jugador.

## Consejos
- Pongan el brillo de los celus alto y la pantalla en "no apagar" (o toquen la pantalla antes de empezar).
- El botón ↻ da vuelta la pantalla 180°, útil para el celu que queda del otro lado de la mesa.
- Si un celu se desconecta, vuelve a abrir la dirección y toca "Volver a entrar".
- Si no se conectan: revisá que todos estén en el mismo WiFi (no datos móviles) y que el firewall de la compu deje pasar a Node.

## Ajustes
Al principio de `server.js` hay un bloque `CFG` para cambiar la duración de la partida, cuánto dura cada símbolo, la cantidad de bombas y la velocidad.

## Nota de diseño
Como los celus están en la mesa, el juego no sabe **quién** toca. Por eso el punto va al dueño del **símbolo** tocado, y la bomba le resta al dueño del **celu** donde aparece.
