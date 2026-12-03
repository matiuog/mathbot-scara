# Estado de implementación

| Entrega | Estado |
| --- | --- |
| Aplicación local | Siete secciones en español, vistas superior y lateral, comunicación por WebSocket y diagnóstico por USB. |
| Control físico | Firmware MB1 para Arduino UNO y CNC Shield. Pines del montaje probado. Armado explícito, prueba por pulsos, referencia sin homing, control J1/J2/J3/Z y confirmación de ejecución. Requiere factor por eje, medidas y límites para el control por coordenadas. |
| Sharpie | Perfil de punta y plano del papel, prueba lenta, línea de ajuste y ejecución de rosa de tres pétalos con longitud de arco. Requiere TCP registrado para el cabezal instalado. |
| Electroimán | Entrada inductiva, salida temporizada y traslado programado. Requiere confirmar el circuito, el tiempo térmico, el TCP del imán y el del sensor. |
| Seguridad | Watchdog de USB en el Arduino, límites y tasas en pulsos, bloqueo y retención tras parada y referencia invalidada. |
| Simulación | Fuentes de estado separadas, escenarios de fallos, editor de parámetros y pruebas sin hardware. |

## Verificación

- Compilación de producción TypeScript/Vite y del firmware para Arduino UNO.
- Prueba del sketch de movimiento por pseudoterminal desde la API, con armado, jog, sincronización, flujo de más de 12 segmentos, sensor, temporizador, parada y watchdog.
- Firmware grabado con autorización del usuario. El Mac y Chrome identificaron el controlador MB1 con solo USB. [Captura en Diagnóstico](docs/arduino-desarmado.png). No se armaron los drivers durante esa comprobación.
