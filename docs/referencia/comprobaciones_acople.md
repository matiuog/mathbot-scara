# Comprobaciones del acople J3

## Ensayos físicos pendientes

1. Medir J3 y presentar la placa. Comprobar el asiento, el accionamiento de ambos botones, la retención a tracción y la extracción manual con la polea y la carcasa instaladas. El pasador disponible deberá corresponder al agujero y a los 11.5 mm del paquete, con retención positiva y control del juego.
2. Ensayar el deslizamiento, la alineación del agujero contra tope, el asentamiento en ambas repisas y que el clip quede cerrado. Hacer la prueba de **200 g de carga útil** en un útil de banco con el acople, incluyendo masa propia y solicitaciones representativas, antes de probar movimientos del SCARA.
3. Pesar cada componente y comprobar juego, deformación, fatiga de las capas, soporte del imán y ensayo de tracción normal con la pieza de **70 g**. Repetir agarre con descentrado controlado y con la ruta de cables definitiva. Los 900 g observados en banco corresponden a una prueba del imán.
4. Confirmar Z y barrido en seco. Con los valores del simulador, la cara de J3 queda a `72.5 + qZ` mm de la mesa. La punta Sharpie extendida toca en `qZ ≈ 83.5 mm`, y el conjunto magnético con el blanco apoyado, en `qZ ≈ 36.43 mm`. Para el magnético sin pieza, la funda llega a la mesa cerca de `qZ ≈ 32.69 mm`. El rango simulado es 0–170 mm y ±162° en J3. Para operación, establecer los límites del montaje real y revisar que el lazo libre mantenga distancia a tapa, finales de carrera, mesa y pasador. [Parámetros de la simulación](scara_htm_params.m)
5. Registrar ensayos térmicos con tensión, corriente, temperatura ambiente y tiempos reales de encendido y descanso. Medir la bobina y el plástico junto al pasador hasta estabilización o fin del ciclo. Revisar el envejecimiento de la funda y el calentamiento transmitido por los pernos. Definir el material y el ciclo útil a partir de las mediciones.

### Estimación mecánica inicial

Se presupuestaron **0.40 kg de equipo móvil** sin carga útil. Se asignaron 50 g a los impresos, 105 g para bobina y núcleo por su envolvente sólida, 160 g para sensor y tuercas por su envolvente sólida, 15 g de aluminio, 28 g de cerámicos, guías, pasadores y tornillería, y 42 g de cable móvil, conector y margen. Sustituir esas cifras por pesadas. Para revisar las reacciones del brazo, sumar también las masas propias de J3, polea y rodamientos. Se adoptaron aceleraciones provisionales de 2 m/s² en vertical y horizontal.

| Condición | Masa sobre el acople | Fuerza vertical de cálculo | Fuerza horizontal |
|---|---:|---:|---:|
| Demostración, 70 g | 0.47 kg | 5.55 N | 0.94 N |
| Verificación, 200 g | 0.60 kg | 7.09 N | 1.20 N |

- Con 7.09 N y 206 mm² aproximados de apoyo, la presión media de las repisas es 0.034 MPa. Si se aplica esa fuerza completa al pasador Ø4, el cortante medio en dos planos es 0.28 MPa y la presión nominal en la lengüeta es 0.22 MPa. El ligamento mínimo a la cara superior e inferior de la lengüeta es 1.85 mm, y al extremo del tope, 3.35 mm. Revisar entallas, juego y material impreso mediante el ensayo.
- Para aluminio con E≈69 GPa, sección 22 × 3 mm y brazo efectivo de 14 mm, la carga vertical da ~3.0 MPa y ~0.002 mm de deflexión elástica. Una fuerza lateral de 1.20 N con 70 mm de brazo da ~2.55 MPa y ~0.040 mm. La flexión se estimó con viga ideal, con radio, agujeros y unión pendientes de ensayo.
- Con excentricidad radial presupuestada de 35 mm y brazo vertical de 109 mm, el momento flector local sobre J3 ronda 0.38 N·m. Con el brazo extendido a 364.5 mm, el aporte de la herramienta al momento flector en J1 ronda 2.96 N·m. Para giro de J3, 0.60 kg dentro de un radio de 65 mm y 3.49 rad/s² dan un aporte inercial de ~0.009 N·m. Medir tracción de cable y rozamiento antes de juzgar margen de par y repetibilidad.

## Verificación digital

La comprobación de mallas de referencia y las cifras de carga corresponden al modelo nominal. Las pruebas en el brazo y el ensayo térmico quedan pendientes.

| Archivo nativo reabierto | Operaciones reconstruidas | Sólidos CAD cerrados | Sólidos reimportados de STEP |
|---|---:|---:|---:|
| Sharpie | 110 | 25 | 25 |
| Electroimán provisional | 153 | 42 | 42 |
| Portabobinas de pestañas | 173 | 47 | 47 |
| Prototipos de ajuste | 40 | 5 | — |

- Los ensambles reconstruyeron en SolidCraft 0.30.1 con las mallas de contexto incorporadas. Al reimportar los STEP se conservaron los nombres y las cotas de caja de los sólidos dentro de 0.02 mm. El receptor en sus ejes de montaje mide 39 × 78 × 16.85 mm. La placa de prueba mide 39 × 78 × 4.5 mm y el collar corto tiene 7 mm de altura.
- Los diez STL individuales o combinados del paquete están orientados en Z ≥ 0 y dieron mallas cerradas al verificar aristas. Dos STL de cupones contienen dos cuerpos separados para imprimir en la misma cama.
- Se probaron cambios en `copa_d`, `carrera`, `ran_ancho`, `sensor_x` y `saliente_h` en copias del CAD. El sensor y su oreja libraron el soporte en ambos extremos de ajuste, a X=31 y 37 mm. Al aumentar el saliente a 6.3 mm, el espesor de la base se recalculó y la pieza siguió en 70.00 g.
- La posición de agarre dio contacto con el núcleo, 1.10 mm libres a la funda, 1.70 mm al hilo más cercano y 6.80 mm a la cara del sensor. En el conjunto de dibujo se verificó la posición extrema de 4 mm de carrera. El solape nominal de las calzas con el marcador representa compresión elástica de 0.1 mm radial. La inspección de sólidos encontró cero interferencias en los dos ensambles magnéticos y únicamente el contacto elástico previsto en el Sharpie.
- Para la retirada se comprobó el cabezal magnético a +14 mm de deslizamiento y fuera del receptor a +31 mm, con el pasador lateral y el enchufe retirados. El barrido muestreado de los pasadores de J3 en las mallas entre −162° y +162° mantuvo al menos 12.5 mm hasta la tapa. Quedan por medir el juego real, el accionamiento de los retenes y el movimiento del cable hacia el punto fijo.
