# Protocolo serial de MathBot

## Control activo MB1

El sketch `firmware/MathBotMotion/MathBotMotion.ino` usa USB a 115200 baudios. Al arrancar deja ENABLE inactivo, espera una orden de armado independiente y envía estado cada 60 ms. Los pines de sensor y electroimán permanecen deshabilitados hasta que la web configura los niveles confirmados.

El estado tiene el formato `MB1 ms armado retención referencia movimiento fallo completado j1 j2 j3 z entrada metal imán`. Los contadores se reportan en pulsos y el valor −1 expresa una entrada o salida deshabilitada. Los mensajes `C<ID> <operación> [argumentos]` reciben `OK <ID>` o `ERR <ID>`. La web distingue aceptación de ejecución y jamás reintenta una orden sin acuse.

| Operación | Efecto |
| --- | --- |
| `K` | Latido del enlace, sin código de orden ni efecto sobre el armado. |
| `I`, `A`, `D` | Configuración opcional de E/S, armado explícito y desarmado. |
| `J` | Prueba por pulsos de un solo eje, ±1–50 a 50 pulsos/s. |
| `L`, `R` | Configura límites y tasa por eje, y asigna referencia a los contadores sin movimiento. |
| `B`, `Q`, `G` | Abre un trayecto, encola segmentos consecutivos y arranca. Los segmentos contienen tiempo y cuatro contadores objetivo. |
| `X` | Interrumpe los pulsos, vacía la cola e invalida la referencia. Retiene los drivers si estaban energizados. |
| `M` | Temporizador del electroimán en milisegundos. Cero solicita apagar fuera de movimiento. |

La cola tiene 12 posiciones y la web repone según el último segmento terminado; el Arduino genera los pulsos con interpolación coordinada y verifica tasas y límites de los cuatro ejes. Un segmento final cierra el trayecto. Un hueco antes de él genera parada. La falta de latido por 850 ms interrumpe el movimiento y bloquea la continuación. El temporizador de la bobina es local e independiente del navegador.

## Diagnóstico pasivo anterior

El sketch `MathBotDiagnostic` y su formato JSON `mathbot-diag/1` siguen disponibles con **Abrir solo para diagnóstico**. En ese modo la aplicación no transmite. El sketch de prueba de motores a 9600 baudios y con letras no tiene el protocolo MB1 y se puede restaurar desde [MathBotBench](../firmware/MathBotBench/MathBotBench.ino) si se necesita repetir esa prueba de banco.
