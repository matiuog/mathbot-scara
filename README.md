# MathBot Control Studio

Aplicación local en español para modelar el SCARA, validar movimientos y operar en simulación con Sharpie y electroimán. El modo físico controla el Arduino UNO con MathBotMotion y distingue los pulsos confirmados de una posición medida. [Guía de control físico](docs/USO_FISICO.md).

## Panel de la rosa

Este panel de control usa Web Serial con el firmware [MathBotRosa](firmware/MathBotRosa/MathBotRosa.ino). Incluye simulación, visualización 3D, control por eje, cero manual, ajuste de Z y dibujo de la rosa. Requiere Python 3 para servir la interfaz localmente y Chrome para enlazar el Arduino UNO por USB.

```sh
./panel_rosa/start.command
```

Abre [el panel local](http://localhost:8419/) y pulsa **Probar simulación** para recorrer la interfaz sin el robot. La comunicación física requiere cargar primero el sketch MathBotRosa desde Arduino IDE y cerrar el Monitor Serie antes de conectar el panel. Los valores de perfil deben verificarse en el montaje real.

### Montaje de Física

El equipo comprueba la pieza con el sensor inductivo LJ18A3-8, enciende y apaga manualmente el electroimán NK25/20 de 12 V desde su circuito y controla el movimiento desde el panel del Mathbot. El sensor y el imán se operan por separado del movimiento. Las funciones **Recoger** y **Pulso del imán** del firmware son pruebas del circuito controlado por Arduino. Para el montaje manual, mantener el electroimán en su circuito independiente y coordinar la liberación cuando la pieza esté apoyada. El ciclo de traslado del sketch hace la subida y el giro. El descenso controlado del montaje final se comprueba por separado.

## Iniciar Control Studio

El dashboard de simulación y control físico MB1 se inicia desde la raíz del repositorio:

```sh
./start.sh
```

Abre [MathBot Control Studio](http://127.0.0.1:8420). El script inicia un solo proceso local. Para detenerlo usa `Ctrl+C`.

En una instalación nueva, instala Python ≥ 3.11, uv y Node.js con npm. Ejecuta `./start.sh --setup` para descargar las dependencias fijadas, compilar la interfaz e iniciar el servicio. Los arranques siguientes y el uso normal funcionan sin conexión a internet. La interfaz y la API comparten puerto y se enlazan solamente a loopback. `MATHBOT_PORT` permite usar un puerto local distinto. Usa el panel en el mismo equipo, incluidas pantallas táctiles conectadas a él.

## Demostración en simulación

1. En **Calibración**, acepta la postura nominal, selecciona **Establecer referencia** y ejecuta **Probar con movimientos pequeños**. Tras confirmar los sentidos y el retorno, pulsa **Validar referencia**.
2. Con Sharpie seleccionado, verifica el TCP nominal en la vista lateral. Usa la aproximación lenta para comprobar el contacto, valida el TCP y realiza una línea corta. Después retira a reposo.
3. En **Rosa polar**, pulsa **Optimizar posición y escala** y aplica la propuesta. La posición original, X = 160 mm con escala 0.45, se conserva para consultar el Avance I. Su primer punto queda por debajo del radio permitido por el límite nominal de J2. El optimizador la traslada y escala con una sola relación para los tres pétalos.
4. Usa **Animar vista previa** o **Ejecutar dibujo simulado**. El trazo distingue aproximación, contacto y retirada. En **CSV y reporte** puedes exportar coordenadas, articulaciones, arco y tiempo por segmento. Para comparar con el archivo de MATLAB, restaura el modelo, selecciona explícitamente **59.8° · MATLAB** y pulsa **Comparar CSV de MATLAB**.
5. Para clasificar, en **Calibración** lleva el brazo a reposo, confirma el cambio de cabezal a Electroimán y valida su TCP. En **Clasificación de metales**, elige **Acero apto**, confirma que la muestra es apta, previsualiza y ejecuta. El destino nominal gira 90° antihorarios, de (210, −65) a (65, 210) mm. Prueba después **Metal no ferromagnético**, **Sin detección** y **Sensor sin lectura**.
6. En **Diagnóstico** puedes simular desconexión, reconexión y latencia. Tras una parada bloqueante, confirma que el área está despejada, rearma, establece la referencia y valida de nuevo el TCP. En el ciclo repetitivo retira la muestra anterior y deja una lectura estable sin metal antes de presentar otra.

Las posiciones y parámetros se guardan en `config/local.json` al pulsar Guardar. La referencia vigente y la verificación del TCP se mantienen en la sesión en memoria. Los paneles de calibración y hardware permiten editar el papel, la geometría, los TCP y los obstáculos.

## Material de puesta en marcha

- [Inventario de evidencias, conexiones y mediciones pendientes](HARDWARE.md)
- [Calibración y primeras pruebas](CALIBRATION.md)
- [Parada, recuperación y límites del modelo](SAFETY.md)
- [Estado y cobertura](IMPLEMENTATION_STATUS.md)
- [Protocolo de diagnóstico y adaptación del firmware](docs/SERIAL.md)

## Mantenimiento

```sh
uv run pytest -q
npm --prefix frontend run build
node tests/browser.cjs docs
```

La prueba de navegador usa Chrome instalado y un servicio temporal aislado. El argumento `docs` actualiza las capturas de referencia.

El servicio usa FastAPI, WebSockets, NumPy y PySerial. React, TypeScript, Vite, Tailwind y Lucide están empaquetados localmente. `backend/robotics.py` contiene cinemática, validación y tiempos. `backend/automation.py` implementa el modelo de rosa y la planificación de traslado. `backend/controller.py` ejecuta la máquina de estados y el simulador. El firmware activo está en `firmware/MathBotMotion`. El sketch de diagnóstico pasivo está en `firmware/MathBotDiagnostic`.
