# Modelo de base de datos

```mermaid
erDiagram
    parking_segments ||..o{ parking_payments : "parkingSegmentId"
    parking_sessions o|..o{ parking_payments : "parkingSessionId"
    payments ||--o| parking_payments : "paymentId"
    payments ||--o{ infraction_payment_items : "paymentId"
    infractions ||--o{ infraction_payment_items : "infractionId"
    infraction_tickets ||..o{ infractions : "ticketId"
    infraction_types ||..o{ infractions : "infractionTypeId"
    infraction_tickets ||..o{ infraction_photos : "ticketId"
    infraction_tickets ||..o| immobilizations : "ticketId"
    users o|..o{ payments : "recordedByUserId"
    users o|..o{ infraction_tickets : "issuedByUserId"
    users o|..o{ infractions : "cancelledByUserId"
    users o|..o{ immobilizations : "immobilizedByUserId"
    users o|..o{ immobilizations : "releasedByUserId"
```

- Los horarios, feriados y la tarifa son globales. PostgreSQL impide solapamientos de horarios en el mismo día y limita la tarifa a una fila.
- PostgreSQL impide solapamientos entre sesiones de una misma placa. Varios pagos de parqueo pueden ampliar la misma sesión y cada pago conserva el tramo seleccionado.
- `payments.id` es autogenerado y `idempotencyKey` es obligatorio y único entre ambos propósitos. `infraction_payment_items` identifica cada importe por el par `paymentId`, `infractionId`.
- El `id` de `infraction_tickets` es el número de boleta. Cada boleta admite una inmovilización. Las referencias a funcionarios admiten `null` hasta integrar SIAU.
- Las fotos tienen un UUID propio y conservan el nombre del archivo local.
