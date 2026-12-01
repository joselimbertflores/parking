# Modelo de base de datos

El diagrama muestra las relaciones y los campos principales.

```mermaid
erDiagram
    parking_segments ||..o{ parking_sessions : "parkingSegmentId"
    parking_segments ||..o{ parking_payments : "parkingSegmentId"
    parking_sessions o|..o{ parking_payments : "parkingSessionId"
    users o|..o{ payments : "recordedByUserId"
    payments ||--o| parking_payments : "paymentId"
    payments ||--o{ infraction_payment_items : "paymentId"
    infractions ||--o{ infraction_payment_items : "infractionId"
    parking_segments o|..o{ infraction_tickets : "parkingSegmentId"
    users ||..o{ infraction_tickets : "issuedByUserId"
    infraction_tickets ||..|{ infractions : "ticketId"
    infraction_types ||..o{ infractions : "infractionTypeId"
    users o|..o{ infractions : "cancelledByUserId"
    infraction_tickets ||..|{ infraction_photos : "ticketId"
    infraction_tickets ||..o| immobilizations : "ticketId"
    users ||..o{ immobilizations : "recordedByUserId"
    users o|..o{ immobilizations : "releasedByUserId"

    parking_segments {
        integer id PK
        varchar code UK
        boolean active
    }
    parking_sessions {
        integer id PK
        integer parkingSegmentId FK
        varchar plate
        enum vehicleType
        timestamptz startsAt
        timestamptz expiresAt
    }
    payments {
        uuid id PK
        enum purpose
        numeric amount
        enum method
        enum status
        integer recordedByUserId FK
        timestamptz createdAt
        timestamptz paidAt
    }
    parking_payments {
        uuid paymentId PK, FK
        integer parkingSegmentId FK
        integer parkingSessionId FK
        varchar plate
        enum vehicleType
        integer durationMinutes
        integer intervalMinutes
        timestamptz quotedExpiresAt
    }
    infraction_payment_items {
        uuid paymentId PK, FK
        integer infractionId PK, FK
        numeric amount
    }
    infraction_types {
        integer id PK
        varchar code UK
        varchar name
        numeric amount
        boolean active
    }
    infraction_tickets {
        integer id PK
        varchar number UK
        varchar plate
        enum vehicleType
        integer parkingSegmentId FK
        varchar location
        text observations
        integer issuedByUserId FK
        timestamptz issuedAt
    }
    infractions {
        integer id PK
        integer ticketId FK
        integer infractionTypeId FK
        numeric amount
        enum status
        timestamptz cancelledAt
        integer cancelledByUserId FK
        text cancellationReason
    }
    infraction_photos {
        integer id PK
        integer ticketId FK
        varchar path
        timestamptz createdAt
    }
    immobilizations {
        integer id PK
        integer ticketId FK, UK
        timestamptz immobilizedAt
        integer recordedByUserId FK
        timestamptz releasedAt
        integer releasedByUserId FK
    }
    users {
        integer id PK
        varchar identityUserId UK
    }
    parking_rates {
        integer id PK
        integer intervalMinutes
        numeric amount
    }
    parking_schedules {
        integer id PK
        smallint dayOfWeek
        time startTime
        time endTime
    }
    parking_holidays {
        integer id PK
        date date UK
    }
```

- Horario, feriados y tarifa se configuran de forma global. PostgreSQL impide los solapamientos entre intervalos del mismo día y limita la tarifa a una fila (`id = 1`).
- Cada pago de parqueo tiene un detalle con el mismo UUID que el pago. El servicio vincula el detalle a una sesión en la misma transacción que registra o confirma el pago. Una sesión puede reunir varios pagos, lo que conserva el importe y la fecha de cada ampliación.
- PostgreSQL exige que el efectivo tenga estado `confirmed`. La referencia al usuario que registró el pago admite un valor nulo mientras se prueba el efectivo sin autenticación.
- Una boleta agrupa una o más infracciones y fotografías y admite una única inmovilización opcional. Las claves foráneas vinculan cada registro a su boleta. La validación de los mínimos corresponde al futuro registro de boletas. Cada ítem de pago guarda el importe aplicado a una infracción.
