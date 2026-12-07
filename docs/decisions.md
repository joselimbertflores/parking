# Decisiones de diseño

## Pagos

- Los cuatro endpoints de creación requieren `Idempotency-Key`. El frontend genera un UUID v4 por cada intento nuevo y lo reutiliza solo en sus reintentos. Si coinciden el propósito, el método y los datos, la API devuelve el estado actual. Si difieren, devuelve `409 Conflict`. La consulta usa el `id` del pago.
- Un bloqueo transaccional por clave serializa los reintentos desde la primera solicitud. Los bloqueos por placa e infracción protegen la compra o liquidación entre pagos distintos.

## Parqueo

- Mientras se define la normativa municipal, una placa con infracciones pendientes de pago no puede comprar ni ampliar estacionamiento. La regla se aplica al iniciar la compra y al confirmar un QR pendiente.
- El tiempo comprado vale en cualquier tramo tarifado habilitado. La verificación y la ampliación usan la placa. Cada pago conserva el tramo seleccionado para reportes.
- Se cobra en la hora local de Sacaba (`America/La_Paz`), excluyendo pausas y feriados. Si queda tiempo para un bloque parcial al cierre, se cobra completo. Las ampliaciones parten del vencimiento vigente. En la consulta de opciones, `plate` permite calcular los bloques restantes para esa placa.
- El QR conserva el importe y el tamaño del bloque cotizados. Se confirma ese mismo día si un bloque completo sigue cabiendo o un bloque parcial conserva el cierre cotizado. Para simularlo, usa `NODE_ENV=development` y `SIMULATE_QR_PAYMENTS=true`. El efectivo de parqueo sin autenticación solo se permite en desarrollo.

## Infracciones

- La boleta requiere al menos una infracción y una foto, y fija los importes del catálogo al emitirse. Conserva las fotos tras una anulación o ante un resultado incierto del registro.
- La creación de la boleta y el listado de sus fotos devuelven `photoUrls`. La API genera las URLs de acceso público con `HOST`, su URL base HTTP(S) visible desde el frontend, antes de `/api`.
- El pago liquida todo el grupo en una transacción. El QR simulado falla si alguna infracción dejó de estar pendiente antes de la confirmación.
- Resolver la última infracción cancela la solicitud de engrampe si sigue pendiente. El engrampe se serializa por placa. El desengrampe solo se registra tras resolver todas las infracciones de la boleta y confirmar el retiro físico.
