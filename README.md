# Sistema Municipal de Parqueos de Sacaba

API municipal de estacionamiento tarifado, infracciones y pagos.

## Desarrollo local

Requiere npm, PostgreSQL con `btree_gist` y Node.js 24.11 o posterior. También admite Node.js 20.19+ y 22.13+ en sus respectivas ramas.

1. Instala las dependencias con `npm ci`.
2. Copia `.env.template` a `.env`, configura `DATABASE_URL` con una base local descartable y usa `NODE_ENV=development` para sincronizar el esquema.
3. Ejecuta `npm run start:dev` y abre [Swagger](http://localhost:3000/docs).

Consulta el [modelo de datos](docs/database.md) y las [decisiones de diseño](docs/decisions.md).
