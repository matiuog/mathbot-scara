# Control físico del MathBot

## Primera sesión

1. Enchufa el Arduino por USB con la potencia del shield y del electroimán aislada. Abre **Diagnóstico → MathBot físico → Buscar puertos**. El control usa el sketch `MathBotMotion` y 115200 baudios. Cierra el Monitor Serie de Arduino IDE para liberar el puerto.
2. Selecciona el puerto USB del UNO, confirma el aislamiento y pulsa **Conectar Arduino**. Debe aparecer **controlador MB1**, los motores desarmados y la referencia pendiente. Abrir serial puede reiniciar el UNO.
3. Con un soporte o sistema de retención que impida la caída del carro Z, deja el mecanismo lejos de los topes. Retira el cabezal para el primer ensayo. Si la fuente todavía llega al shield por jumpers finos, cambia esos cables de potencia antes de armar. Con el espacio libre y la alimentación adecuada para los cuatro drivers, confirma y pulsa **Armar motores**.
4. En **Prueba corta por pulsos**, selecciona un eje y comienza con 10 pulsos. Haz una sola prueba por orden. En el MathBot, J1 es X, J2 es Y, J3 es A y la altura es Z. La prueba usa 50 pulsos/s. El Arduino confirma el total emitido.
5. Antes de cortar la potencia o pulsar **Desarmar motores**, asegura el carro Z contra descenso. **Parar** interrumpe los pulsos inmediatamente e invalida la referencia. Deja energizados los drivers para retener Z hasta que puedas apoyarlo. Usa el corte físico si pierdes el control.

## Pasar de pulsos a posiciones

En **Hardware → Perfil físico** completa por eje el factor con signo, los límites con margen y la velocidad comprobada. Para obtener el factor, divide los pulsos que enviaste por el cambio observado en grados o milímetros. Por ejemplo, si envías +40 y el eje cambia −2°, el factor es −20 pulsos/°. Para la convención del modelo, desde arriba J1 y el ángulo relativo de J2 crecen en sentido antihorario. J3 crece respecto al segundo eslabón. En Z, el valor crece hacia arriba. Si el movimiento es demasiado pequeño para leerlo, usa marcas y repite ensayos cortos dentro de un recorrido despejado.

Guarda las longitudes entre ejes, la altura de la cara de la muñeca con Z en cero y la altura del papel, usando un plano común. Puedes usar las cotas del CAD como referencia de medición. El archivo del modelo da 228 y 136.5 mm de centro a centro. Los límites de Simulink y las relaciones de la transmisión son datos nominales del diseño. Los botones de escritorio funcionan con los valores que confirmes en el perfil físico.

En **Calibración**, con el brazo en una postura conocida y lejos de los topes, introduce J1, J2, J3 y Z y pulsa **Establecer referencia**. El firmware asigna los contadores sin moverse. La postura capturada es el origen y el reposo físico. Debe dejar espacio para subir y retirar el efector. Ejecuta la prueba lenta, observa el sentido y el regreso y valida. Tras un reset, desconexión, pausa física o una parada, repite la referencia. El sistema estima posiciones por pulsos, pues los motores carecen de encoders que confirmen el recorrido.

## Sharpie y electroimán

- El cabezal debe llegar al tope del receptor de J3. Coloca el pasador lateral con su clip y comprueba que el carro del Sharpie suba libremente y vuelva por resorte. Mide la punta con el marcador instalado y registra su TCP. Tras validar la referencia, guarda el TCP en **Calibración**, prueba la aproximación lenta y una línea corta. Luego usa la vista previa y el optimizador de **Rosa polar** antes de ejecutar. Si cambias la inserción o el apriete del collar, vuelve a medir el TCP.
- El firmware soporta un inductivo acondicionado en A2 y el módulo de electroimán en A1. Se habilitan desde **Hardware** al armar, después de registrar el nivel activo y los tiempos térmicos comprobados. Confirma la retención del cabezal, la protección de la salida y la separación del sensor. En **Calibración** registra el TCP de la cara magnética y el del sensor. La cota CAD de 34 mm y la diferencia de altura de 0.8 mm sirven para localizar las medidas. En **Clasificación**, prueba el sensor y el electroimán por separado. Define y valida recogida y depósito con una muestra ferromagnética apta y una bandeja de captura.
- Al planificar un traslado, la web calcula cuánto tiempo necesitará el imán con las velocidades físicas registradas. Si el trayecto supera el tiempo validado, acorta el recorrido o revisa las velocidades medidas. El Arduino fuerza el apagado al vencer ese tiempo. Una señal de metal por sí sola no confirma agarre.

## Estado de pruebas

El sketch Arduino fue compilado para UNO, cargado en la placa autorizada y reconocido por la web en estado desarmado con solo USB. La prueba del movimiento, la cola, el inductivo, el temporizador y el watchdog se hizo con el sketch ejecutado por un emulador de entrada y salida sobre puerto virtual. La escala, sentidos y límites deben comprobarse en el mecanismo antes de ejecutar con potencia.
