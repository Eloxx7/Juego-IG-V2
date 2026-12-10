# Runas XR

Juego WebXR (Three.js) para Meta Quest 3: dibuja runas en el aire con el mando o la mano para vencer a 4 criaturas.

| Runa | Hechizo | Vence a |
|---|---|---|
| ○ Círculo | Escudo (disco delante de ti, 4 s) | Sombra (se lanza contra ti, si choca con el escudo, muere) |
| △ Triángulo | Fuego (proyectil) | Cristal |
| :zap: Zigzag | Rayo (instantáneo) | Orbe |
| 🌀 Espiral | Hielo (proyectil) | Llama |

Cualquier otro hechizo sobre una criatura muestra *"Inmune"*.

## Combinaciones (ronda 2)
Al dibujar una runa queda **cargada** 0,8 s (una bola de su color en la punta del mando). Si empiezas otra runa distinta en ese tiempo, se funden en un hechizo combinado; si no, la cargada se lanza sola. El orden no importa.

| Runas | Hechizo | Vence a |
|---|---|---|
| ⚡ + △ | Plasma (proyectil) | Gólem |
| ⚡ + 🌀 | Tormenta helada (instantáneo) | Medusa |
| △ + 🌀 | Vapor (nube lenta) | Espectro |
| ○ + △ / ⚡ / 🌀 | Escudo ígneo / eléctrico / muro de hielo (duran 6 s; el muro es más grande) | Sombra |

La ronda 2 aparece al vencer la ronda 1. Las criaturas de la ronda 2 son inmunes a los hechizos simples. La ventana se ajusta con `COMBO_WINDOW` en `src/main.js`.

## Controles
- **Quest (mandos):** mantén el gatillo, dibuja la runa, suelta. El hechizo sale hacia donde apunta el mando, con autoapuntado suave.
- **Quest (manos):** igual, pellizcando índice y pulgar.
- **Grip (botón lateral):** reiniciar al ganar.
- **Escritorio:** dibuja con el ratón; `R` reinicia. 

## Arrancar
```bash
npm install
npm run dev              # servidor HTTPS en https://<IP-de-tu-PC>:5173
```

## Conectar las Meta Quest 3

```bash
npm install              # Si no se ha hecho ya
npm run dev -- --host 
```

En las Meta Quest 3 (misma wifi): abre el navegador, entra en `https://<IP>:5173`, acepta el aviso del certificado y pulsa **Entrar en AR** o **Entrar en VR**.

## Estructura
- `src/recognizer.js` — reconocedor $1 con plantillas generadas para las 4 runas en varios sentidos y puntos de inicio.
- `src/main.js` — escena, sesión XR, dibujo 3D, hechizos, HUD.
- `src/spells.js` — catálogo de hechizos y tabla de combinaciones.
- `src/creatures.js` — las 7 criaturas y sus debilidades.
- `src/fx.js` — partículas, rayos, textos flotantes y sonidos sintetizados.

El trazo 3D se proyecta sobre el plano perpendicular a la línea cabeza -> trazo antes de reconocerlo.
