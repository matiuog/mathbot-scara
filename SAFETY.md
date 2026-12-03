# Parada y límites

El Arduino arranca desarmado. El modo físico requiere que el operador habilite los drivers de forma explícita. Con el shield actual, D8 habilita los cuatro drivers a la vez.

- El botón rojo y la pausa física cortan pulsos, purgan la cola y borran la referencia. El Arduino mantiene energizados los drivers si lo estaban, porque cortar su retención puede soltar el carro Z. Con el carro apoyado se pueden desarmar los motores. Un reinicio o corte de la fuente puede quitar la retención de inmediato.
- El watchdog interno corta pulsos si se pierde el enlace. Si la web pierde la confirmación de parada se muestra ese estado. Asegura el carro y usa un corte físico independiente si pierdes el control. El botón web no sustituye ese corte.
- La salida del electroimán conserva, como máximo, su tiempo autorizado y se apaga al vencer. Usa una bandeja de captura y evita manos bajo la carga. Si vence durante un movimiento, el Arduino bloquea el recorrido.
- El backend comprueba herramienta, TCP, singularidades, límites, obstáculos, superficie y envolvente aproximada de carga. El firmware verifica además objetivos en pulsos y tasas por eje. El sistema no mide pérdida de pasos ni incorpora un modelo completo de autocolisión, flexión o movimiento de cables. El recorrido se ensaya primero despacio, con energía controlada y supervisión.
- Las pruebas por pulsos sirven para medir el signo y la escala con el espacio libre y sin carga. Cada prueba se confirma por separado. Los finales de carrera están fuera de uso en este firmware.
