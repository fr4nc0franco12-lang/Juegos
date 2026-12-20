# 🎯 Tocá lo tuyo

Juego para jugar en familia con los celulares apoyados en el centro de la mesa. Hasta 10 jugadores, partidas de 1 minuto.

## Cómo se juega
- Cada jugador tiene un color y un símbolo (👑 ⭐ 🌙 ☀️ 💎 🔥 🌸 💧 🍀 ⚡).
- Aparecen símbolos en los celus. Cuando ves **tu símbolo** en cualquier celu, lo tocás: **+1**. Desaparece a los 2 segundos.
- Aparecen **bombas 💣**. Si la bomba está en el celu de otro, la tocás y **le resta 1** al dueño de ese celu.
- Si la bomba aparece en **tu celu**, la **arrastrás fuera de la pantalla** para desactivarla.
- A los 60 segundos todos los celus muestran el ranking. Hay botón de revancha.

## Dueño de la partida
El primero que entra es el dueño (🎮): es el único que elige el juego, da "Seguir", "Revancha" o "Volver al menú". Si se le apaga el celu, pasa a ser dueño el siguiente conectado. En los duelos 1 vs 1 cada pareja igual toca "¡Listo!".
El dueño tiene un botón **⏹ Terminar** (abajo a la derecha) para cortar cualquier juego o el campeonato y volver al menú.

## Torneo de duelos (nuevo)
Desde el menú se elige un juego suelto o el **Campeonato** (los 7 juegos seguidos, puntos 4/3/2/1/0 por puesto; en los juegos en equipo, 3 puntos a cada uno del equipo ganador, 1 al segundo y 0 al tercero. Con menos de 4 jugadores, los juegos en equipo se saltean):
- **Botones** (todos contra todos): el juego de arriba.
- **Duelo del vaquero** (1 vs 1): salen colores de distracción; tocá solo en **VERDE**. Tocar mal te traba 1,5 s. Gana quien llega a 3.
- **Tira y afloja** (1 vs 1): tocá con un dedo para empujar la barra hacia el rival.
- **Papa caliente** (todos contra todos): la papa cae en un celu; si cae en el tuyo, tocala y sale volando a otro al azar. La mecha dura un tiempo secreto; cuando explota, quemadura 🔥 para el dueño del celu. Gana quien tenga menos quemaduras (si empatan, el que tuvo la papa menos tiempo). A mitad de partida aparece una segunda papa.
- **🎨 Conquista** (equipos, 4 o más): cada casillero tiene una bolita que cambia de color. Tocalo cuando la bolita sea del color de tu equipo y queda pintado de tu color. Los dorados ⭐ valen 5. Dura 1 minuto; gana el equipo con más puntos.
- **💣 Código secreto** (equipos, 4 o más): a uno del equipo le aparece un desafío (un color, una cuenta, una adivinanza…) y a otro las 4 respuestas. El que ve el desafío le dice al otro qué tocar. Si toca mal, la bomba vuelve a empezar. Bombas de 4, 5 y 6 pasos; gana el primer equipo que desactiva las 3. Los desafíos fijos están en `desafios.js`.
- **Globo con preguntas** (1 vs 1): se infla el globo de quien tiene el turno; respondé bien para pasárselo al rival. Si respondés mal, sigue inflándose. El que explota pierde.

Equipos: siempre 2, sorteados al azar (con 9 jugadores, 3 equipos de 3). Si queda uno más de un lado, en Conquista los puntos del equipo chico se multiplican para compensar.

Los duelos se sortean al azar, todos a la vez, y se evita repetir rival entre juego y juego. Con cantidad impar hay un descanso; con 3 ganadores se juega un triangular. Las preguntas están en `preguntas.js` (se pueden agregar: `[pregunta, correcta, falsa1, falsa2]`).
En Render hay que subir también `preguntas.js` y `desafios.js` (están en la raíz, junto a `server.js`).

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

## Probar solo
- **Bots 🤖**: en el menú, el dueño tiene "🤖 + Bot" (y "Sacar bots"). Los bots juegan todos los juegos solos. En Código secreto, si un bot tiene que decirte algo, te aparece escrito.
- **Varias pestañas**: agregá `?j=2`, `?j=3`… al final de la dirección y cada pestaña es un jugador distinto (ej: `https://juegos-b3ia.onrender.com/?j=2`).
