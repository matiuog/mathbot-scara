# Calibración y primera conexión

La guía vigente está en [Control físico del MathBot](docs/USO_FISICO.md). Incluye conexión por USB, prueba de a un eje, medición del factor con signo, referencia manual sin finales de carrera y el ajuste de ambos cabezales.

## Geometría de herramienta

Usa un plano fijo del laboratorio como datum. Mide la cota de muñeca con Z del carro en cero y la superficie del papel desde ese mismo plano. Registra el espesor de la tabla por separado. En el modelo, `Z_TCP = Z_carro + altura_muñeca_en_cero + offset_Z`. Para XY, el TCP gira con la orientación acumulada J1 + J2 + J3 + montaje. Introduce el vector desde el punto de muñeca hasta el punto funcional en el marco de montaje. El sensor y la cara magnética tienen offsets independientes.

Para el Sharpie, comprueba el cierre del collar y el movimiento de la corredera con resorte. Registra la punta real y su profundidad de inserción. Prueba una aproximación lenta y una línea corta, con el primer contacto observado y la compresión limitada. **Contacto sobre el papel** es relativo a su superficie. Usa separación suficiente al retirar la punta.

Para el electroimán, mide el centro de la cara activa, el TCP del sensor y la altura del hombro de la pieza. Registra recogida y depósito con la cara a la altura de contacto de la carga sobre su apoyo. Empieza por una prueba en seco y caracteriza el sensor y el tiempo térmico con la pieza apoyada.
