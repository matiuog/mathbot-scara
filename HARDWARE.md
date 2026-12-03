# Hardware de MathBot

El montaje de Física usa el NK25/20 de 12 V con mando manual independiente. Los esquemas históricos de salida A1 y de la bobina de 5 V se conservan como referencia del modo MB1. Consulta el [montaje de Física](README.md#montaje-de-física) para el control manual.

## Evidencia del proyecto

| Estado | Hallazgo | Evidencia |
| --- | --- | --- |
| Confirmado por el usuario | Circuito del inductivo y del electroimán construido. Switches y finales de carrera sin conectar. | Solicitud de implementación. |
| Confirmado en archivos | Los sketches `banco_servos.ino` y `brazo_3ejes.ino` usan Servo a 115200 baudios, correspondientes al prototipo anterior. |  |
| Confirmado en archivos | J1 es la base, J2 el codo, J3 la rotación de la muñeca y Z el carro vertical. L1 = 228 mm y L2 = 136.5 mm en el modelo, medidos entre ejes sobre las mallas. | [Modelo cinemático](docs/referencia/scara_htm_params.m) |
| Confirmado en archivos | Ensambles STEP para el Sharpie y electroimán, soporte de sensor con centro nominal a 34 mm del imán y ajuste de ±3 mm. Contacto del Sharpie dependiente de inserción y compresión del mecanismo. | [Comprobaciones del acople](docs/referencia/comprobaciones_acople.md) |
| Registrado por el usuario | Alto del electroimán 64.29 mm, diámetro de bobina 15.6 mm, cara activa de aproximadamente 9.52 mm al ras y salida inferior de cables. | Dimensiones suministradas en la solicitud. |
| Registrado por el usuario | Muestra de aproximadamente 70 g, límite de carga útil de 200 g. Capacidad de unos 900 g observada/referida para el imán en banco. | [Comprobaciones del acople](docs/referencia/comprobaciones_acople.md) |
| Referencia documental | UNO, CNC Shield V3, cuatro A4988 NEMA 17, microstepping 1/4, reducción J1 20:1, J2 16:1, J3 4.5:1 y husillo T8 de avance estimado de 8 mm/vuelta. | [Simulación del proyecto](docs/referencia/scara_htm_params.m) · [Diseño del autor](https://howtomechatronics.com/projects/scara-robot-how-to-build-your-own-arduino-based-robot/) |
| Pendiente de medir | Sentido y factor en pulsos por unidad, límites, carrera útil, velocidades y retención mecánica de Z. | Las pruebas previas confirmaron respuesta de motores. |
| Pendiente | Sufijo y lógica efectivos del LJ18A3-8, valores de salida de la interfaz, actuador con su controlador definitivo, retención bajo temperatura y tiempo máximo seguro del imán. | Se requiere cotejo con etiquetas y medición. |

La prueba de motores compartida por el usuario confirmó los cuatro canales. La muñeca pequeña está en A y la elevación en Z. Esta asignación reemplaza el orden J3/Z del plano de referencia para el software del montaje actual. El sketch de prueba usaba 9600 baudios. MathBotMotion usa 115200 y conserva los pines de esa prueba. El puerto USB puede cambiar al reconectar.

## Tabla de conexiones

Las conexiones del plano de noviembre son referencias para cotejar con el cableado construido. La columna de verificación física registra la evidencia disponible para esta entrega.

| Circuito | En el plano o diseño | Verificación física |
| --- | --- | --- |
| J1, base | Canal X, STEP D2, DIR D5. | Respondió en la prueba reportada. |
| J2, codo | Canal Y, STEP D3, DIR D6. | Respondió en la prueba reportada. |
| J3, muñeca | Canal A, STEP D12, DIR D13. | Motor pequeño y dos puentes D12/D13 probados por el usuario. |
| Z, carro vertical | Canal Z, STEP D4, DIR D7. | Respondió en la prueba reportada. |
| Habilitación de drivers | D8 común, activo en LOW. | Usado en el sketch de prueba confirmado por el usuario. |
| Servo del diseño de referencia | A0/Abort para MG996R de la garra original. | Disponibilidad de la garra y uso de A0 pendientes en este montaje. |
| Sensor, alimentación | LJ18A3-8-Z/BX NPN NO. Marrón a +12 V, azul a GND, negro a entrada acondicionada por PC817. R1/R2 de 1 kΩ y R3 de 10 kΩ en el esquema. | Etiqueta, tipo NPN/PNP, NO/NC, corriente y patillaje pendientes. |
| Sensor, señal lógica | A2/Resume, LOW con detección, HIGH sin detección. PC817 y lógica de 5 V del UNO. GND común. | A2 y niveles alto/bajo pendientes de medir. Comprobar resultado con cable abierto. |
| Electroimán, control | A1/Hold hacia IN del módulo Adafruit 5648, HIGH activo según el plano. | Pin, polaridad, dispositivo instalado y apagado al arrancar pendientes. |
| Electroimán, potencia | Plano de noviembre con regulador 12 V → 5 V y bobina de 5 V / 0.4 A. La propuesta de septiembre consideraba un circuito de 12 V diferente. | Medir la tensión y la corriente de la unidad instalada. Cotejar protección de transitorio y masa. |
| Finales de carrera | J1/J2/J3/Z. | Sin conectar según el usuario. Homing manual. |
| USB | MathBotMotion usa 115200 baudios. | UNO identificado y firmware cargado con autorización. |

El informe eléctrico de noviembre usa otro orden de muñeca y carro. Para los motores del montaje actual rige la prueba física del usuario. Planos del sensor y del electroimán. [sensor PC817](docs/referencia/sensor_LJ18A3_PC817_A2.svg) y [electroimán MOSFET](docs/referencia/electroiman_5V_A1.svg). La interfaz acondiciona niveles y comparte GND según ese plano. Antes de probar la entrada, mide el punto lógico por separado y comprueba su compatibilidad con el controlador real.

## Datos para completar la puesta en marcha

1. Levantar el mapa controlador → canal → driver → motor y registrar fusible, fuentes, VREF/corriente, microstepping, poleas, avance de Z, signos de los cuatro ejes y comportamiento de ENABLE durante reset y pérdida de alimentación.
2. Medir L1/L2, carrera de Z, planos de referencia, altura de muñeca, límites mecánicos, zona libre de cables, holgura y repetibilidad en ambos sentidos. Medir masas, geometría y TCP de ambos cabezales y el offset del sensor como punto independiente.
3. Medir la altura real del papel con respecto al mismo plano de la muñeca, inserción y repetibilidad del Sharpie, compresión residual del resorte y GND de referencia. Los radios de 90 y 240 mm del Avance I eran estimaciones de otro planteamiento y quedan como históricos.
4. Probar el inductivo con acero, aluminio, plástico y estación vacía, en diferentes alturas, con motores, soporte e imán presentes. Verificar interferencia y distinguir metal de aptitud ferromagnética.
5. Caracterizar el electroimán con la muestra real apoyada y captura de caída. Medir tiempo de liberación, curvas térmicas y retención en el peor contacto. Los 200 g son el límite declarado del proyecto. La capacidad reportada de 900 g no establece el régimen seguro.
6. Registrar los resultados en `physical` de la configuración JSON. Su valor inicial es `null` para cada dato pendiente. El modo activo utiliza esos valores al armar y al fijar la referencia.

## Referencia exclusivamente para el simulador

El modelo nominal usa L1/L2 de 228/136.5 mm, altura de cara de muñeca de 72.5 mm a Z = 0, muñeca J3 rotacional y Z entre 0 y 170 mm. El TCP Sharpie inicial usa Z = −156 mm, inferido del contacto nominal a qZ ≈ 83.5 mm documentado en el CAD. El cabezal magnético usa un TCP nominal a −105 mm y un sensor 34 mm desplazado, con +0.8 mm de diferencia de altura entre caras. El blanco CAD de 70 g mide 96 × 34 mm con altura total 8.64 mm; el simulador usa una envolvente de 51 mm de radio. El papel, las velocidades, las aceleraciones y las posturas de la configuración nominal son parámetros de demostración.
