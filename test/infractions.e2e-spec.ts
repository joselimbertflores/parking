import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { mkdtemp, open, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import request from 'supertest';
import { DataSource, In } from 'typeorm';
import type { EntitySubscriberInterface } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { VehicleType } from '../src/common/enums/vehicle-type.enum.js';
import { Immobilization } from '../src/modules/infractions/entities/immobilizations.entity.js';
import { InfractionPhoto } from '../src/modules/infractions/entities/infraction-photos.entity.js';
import { InfractionTicket } from '../src/modules/infractions/entities/infraction-tickets.entity.js';
import { InfractionType } from '../src/modules/infractions/entities/infraction-types.entity.js';
import { Infraction } from '../src/modules/infractions/entities/infractions.entity.js';
import { InfractionsModule } from '../src/modules/infractions/infractions.module.js';
import { InfractionPaymentItem } from '../src/modules/payments/entities/infraction-payment-items.entity.js';
import { Payment } from '../src/modules/payments/entities/payments.entity.js';
import { PaymentsModule } from '../src/modules/payments/payments.module.js';
import { InfractionPaymentsService } from '../src/modules/payments/services/infraction-payments.service.js';
import { UsersModule } from '../src/modules/users/users.module.js';

vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, open: vi.fn(fs.open) };
});

const temporaryCluster = Boolean(process.env.PG_CLUSTER_CONF_ROOT && process.env.PGPORT);
const databaseUrl = temporaryCluster ? undefined : process.env.PARKING_TEST_DATABASE_URL;
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jAU4AAAAASUVORK5CYII=',
  'base64',
);
const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgICAgMCAgIDAwMDBAYEBAQEBAgGBgUGCQgKCgkICQkKDA8MCgsOCwkJDRENDg8QEBEQCgwSExIQEw8QEBD/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  'base64',
);
const webp = Buffer.from('UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAgA0JaQAA3AA/vuUAAA=', 'base64');
const infractions = '/api/infractions';
const payments = '/api/payments/infractions';

describe.skipIf(!databaseUrl && !temporaryCluster)('Flujo de infracciones', () => {
  let app: INestApplication;
  let appUrl: string;
  let http: ReturnType<typeof request>;
  let adminConnection: DataSource;
  let dataSource: DataSource;
  let photosDir: string;
  let types: InfractionType[];
  const schema = 'test_infractions_' + randomUUID().replaceAll('-', '');

  beforeAll(async () => {
    const connection = databaseUrl
      ? { url: databaseUrl }
      : {
          host: '127.0.0.1',
          port: Number(process.env.PGPORT),
          username: process.env.PGUSER,
          password: process.env.PGPASSWORD,
          database: process.env.PGDATABASE,
        };
    adminConnection = await new DataSource({ type: 'postgres', ...connection }).initialize();
    await adminConnection.query(`CREATE SCHEMA "${schema}"`);
    photosDir = await mkdtemp(join(tmpdir(), 'infraction-photos-'));
    vi.stubEnv('INFRACTION_PHOTOS_DIR', relative(process.cwd(), photosDir));
    const module = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'postgres',
          ...connection,
          schema,
          autoLoadEntities: true,
          synchronize: true,
        }),
        InfractionsModule,
        UsersModule,
        PaymentsModule,
      ],
    }).compile();
    vi.unstubAllEnvs();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    dataSource = app.get(DataSource);
    types = await dataSource.getRepository(InfractionType).save([
      { name: 'Tipo A', amount: '50.10', active: true },
      { name: 'Tipo B', amount: '24.25', active: true },
      { name: 'Tipo histórico', amount: '13.00', active: false },
    ]);
    await app.listen(0, '127.0.0.1');
    appUrl = await app.getUrl();
    http = request(appUrl);
  }, 20_000);

  beforeEach(() => {
    vi.stubEnv('HOST', `${appUrl}/`);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  afterAll(async () => {
    await app?.close();
    if (adminConnection?.isInitialized) {
      await adminConnection.query(`DROP SCHEMA "${schema}" CASCADE`);
      await adminConnection.destroy();
    }
    if (photosDir) {
      await rm(photosDir, { recursive: true, force: true });
    }
  });

  const ticketForm = (plate: string, requestImmobilization?: boolean, location = 'Av. Central') => {
    const form = http
      .post(`${infractions}/tickets`)
      .field('plate', plate)
      .field('vehicleType', VehicleType.Car)
      .field('location', location);
    return requestImmobilization === undefined
      ? form
      : form.field('requestImmobilization', String(requestImmobilization));
  };
  const photo = (form: ReturnType<typeof ticketForm>) => form.attach('photos', png, 'photo.png');
  const createTicket = async (plate: string, requestImmobilization?: boolean, typeIds = [types[0].id, types[1].id]) => {
    const form = ticketForm(plate, requestImmobilization).field('infractionTypeIds', typeIds.join(','));
    const { body } = await photo(form).expect(201);
    return body as {
      id: number;
      infractions: { id: number }[];
      immobilizationId: number;
      photoUrls: string[];
    };
  };
  const pay = (method: 'qr' | 'cash', infractionIds: number[], key: string = randomUUID()) =>
    http.post(`${payments}/${method}`).set('Idempotency-Key', key).send({ infractionIds });
  const cancel = (id: number, reason = ' Error en la boleta. ') =>
    http.patch(`${infractions}/${id}/cancel`).send({ reason });
  const confirm = (id: number) => http.post(`${infractions}/immobilizations/${id}/confirm`);
  const notLocated = (id: number) => http.post(`${infractions}/immobilizations/${id}/not-located`);
  const release = (id: number) => http.post(`${infractions}/immobilizations/${id}/release`);
  const immobilizations = () => http.get(`${infractions}/immobilizations`);
  const pendingReleases = () => http.get(`${infractions}/immobilizations/pending-release`);

  it('registra la boleta y guarda cada fotografía según su contenido', async () => {
    const { body } = await ticketForm('1234 - abc', true)
      .set('Host', 'api-interna.example')
      .field('observations', ' Frente al mercado. ')
      .field('infractionTypeIds', String(types[0].id))
      .field('infractionTypeIds', String(types[1].id))
      .attach('photos', png, { filename: 'evidence.jpeg', contentType: 'image/jpeg' })
      .attach('photos', jpeg, { filename: 'second.webp', contentType: 'image/webp' })
      .attach('photos', webp, { filename: 'third.png', contentType: 'image/png' })
      .expect(201);
    expect(body).toMatchObject({
      id: expect.any(Number),
      plate: '1234ABC',
      location: 'Av. Central',
      observations: 'Frente al mercado.',
      issuedByUserId: null,
      immobilizationId: expect.any(Number),
      infractions: [
        { infractionTypeId: types[0].id, typeName: 'Tipo A', amount: '50.10', status: 'pending' },
        { infractionTypeId: types[1].id, typeName: 'Tipo B', amount: '24.25', status: 'pending' },
      ],
    });
    const ticketId = Number(body.id);
    expect(await dataSource.manager.findOneBy(InfractionTicket, { id: ticketId })).toMatchObject({
      issuedByUserId: null,
    });
    expect(await dataSource.manager.findOneBy(Immobilization, { id: Number(body.immobilizationId) })).toMatchObject({
      status: 'pending',
      immobilizedAt: null,
      immobilizedByUserId: null,
      releasedAt: null,
    });
    const images = [
      { format: 'png', bytes: png },
      { format: 'jpeg', bytes: jpeg },
      { format: 'webp', bytes: webp },
    ];
    const records = await dataSource.manager.findBy(InfractionPhoto, { ticketId });
    const photoUrls = body.photoUrls as string[];
    expect(photoUrls).toHaveLength(images.length);
    expect(body).not.toHaveProperty('photos');
    for (const [index, { format, bytes }] of images.entries()) {
      const record = records.find(({ fileName }) => fileName.endsWith(`.${format}`));
      expect(record?.fileName.split('.')).toEqual([expect.stringMatching(/^[a-f\d-]{36}$/), format]);
      expect(photoUrls[index]).toBe(`${appUrl}${infractions}/photos/${record?.id}`);

      const response = await fetch(photoUrls[index]);
      expect(response.status).toBe(200);
      expect(response.headers.get('Content-Type')).toBe(`image/${format}`);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    }
    await expect(
      dataSource.manager.insert(InfractionPhoto, { ticketId, fileName: records[0].fileName }),
    ).rejects.toMatchObject({ driverError: { code: '23505' } });
    const photoList = `${infractions}/tickets/${ticketId}/photos`;
    const sortedUrls = photoUrls.toSorted();
    await http.get(photoList).expect(200, { photoUrls: sortedUrls });
    const publicBaseUrl = 'https://parking.example/municipio';
    vi.stubEnv('HOST', `${publicBaseUrl}/`);
    const publicPhotoUrls = sortedUrls.map((url) => `${publicBaseUrl}${new URL(url).pathname}`);
    await http.get(photoList).expect(200, { photoUrls: publicPhotoUrls });
    await http.get(infractions).expect(400);
    const byPlate = await http.get(infractions).query({ plate: '1234-abC' }).expect(200);
    expect(byPlate.body).toEqual([
      expect.objectContaining({ id: ticketId, infractions: body.infractions, photoUrls: publicPhotoUrls }),
    ]);
    const byTicket = await http.get(infractions).query({ ticketId }).expect(200);
    expect(byTicket.body).toEqual(byPlate.body);
    await http.get(infractions).query({ ticketId, plate: '1234ABC' }).expect(200, byTicket.body);
    await http.get(infractions).query({ ticketId, plate: 'OTHER' }).expect(200, []);
    const catalog = await http.get(`${infractions}/types`).expect(200);
    expect(catalog.body).toEqual([
      { id: types[0].id, name: 'Tipo A', amount: '50.10' },
      { id: types[1].id, name: 'Tipo B', amount: '24.25' },
    ]);
  });

  it('agrupa las fotos por boleta y devuelve una lista vacía para boletas sin fotos', async () => {
    const plate = 'BOLETASFOTOS';
    const first = await createTicket(plate);
    const second = await createTicket(plate);
    const withoutPhotos = await dataSource.manager.save(InfractionTicket, {
      plate,
      vehicleType: VehicleType.Car,
      location: 'Av. Central',
      issuedAt: new Date(),
    });

    const { body } = await http.get(infractions).query({ plate }).expect(200);
    expect(body).toHaveLength(3);
    expect(body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: first.id, photoUrls: first.photoUrls }),
        expect.objectContaining({ id: second.id, photoUrls: second.photoUrls }),
        expect.objectContaining({ id: withoutPhotos.id, photoUrls: [] }),
      ]),
    );
  });

  it('valida los campos, el contenido y los límites de las fotografías', async () => {
    const form = (plate: string) => ticketForm(plate).field('infractionTypeIds', String(types[0].id));
    await form('NO-PHOTOS').expect(400);
    await photo(ticketForm('NO-TYPES')).expect(400);
    await photo(ticketForm('INACTIVE-TYPE').field('infractionTypeIds', String(types[2].id))).expect(404);
    await photo(form('FAKE-PHOTO'))
      .attach('photos', Buffer.from('texto'), { filename: 'photo.png', contentType: 'image/png' })
      .expect(400);
    await form('LARGE-PHOTO')
      .attach('photos', Buffer.alloc(5 * 1024 * 1024 + 1), 'large.png')
      .expect(413);
    const maxSizePhoto = Buffer.alloc(5 * 1024 * 1024);
    png.copy(maxSizePhoto);
    await form('MAX-SIZE-PHOTO').attach('photos', maxSizePhoto, 'max-size.png').expect(201);
    const tooManyPhotos = form('EXTRA-PHOTOS');
    for (let i = 0; i < 6; i++) photo(tooManyPhotos);
    await tooManyPhotos.expect(400);
    const first = await photo(form('SAME-PLATE')).expect(201);
    const second = await photo(form('SAME-PLATE').field('requestImmobilization', 'false')).expect(201);
    expect([first.body.immobilizationId, second.body.immobilizationId]).toEqual([null, null]);
    expect(second.body.id).not.toBe(first.body.id);
    expect(
      await dataSource.manager.countBy(InfractionTicket, {
        plate: In(['NOPHOTOS', 'NOTYPES', 'INACTIVETYPE', 'FAKEPHOTO', 'LARGEPHOTO', 'EXTRAPHOTOS']),
      }),
    ).toBe(0);
  });

  it('rechaza IDs de ruta mal formados', async () => {
    for (const id of ['abc', '1.5']) {
      await http.get(`${infractions}/tickets/${id}/photos`).expect(400);
      await http.get(`${infractions}/photos/${id}`).expect(400);
      await http.patch(`${infractions}/${id}/cancel`).send({ reason: 'Error en la boleta.' }).expect(400);
      for (const action of ['confirm', 'not-located', 'release']) {
        await http.post(`${infractions}/immobilizations/${id}/${action}`).expect(400);
      }
    }
    await http.get(`${infractions}/photos/0`).expect(400);
    await http.get(`${infractions}/photos/${randomUUID()}`).expect(404);
    await http.get(`${infractions}/tickets/0/photos`).expect(404);
  });

  it('valida los IDs de los DTO y deja que NestJS responda a errores de la base de datos', async () => {
    for (const field of ['number', 'parkingSegmentId', 'immobilize']) {
      const form = ticketForm('OBSOLETE-FIELD').field('infractionTypeIds', String(types[0].id));
      await photo(form.field(field, '1')).expect(400);
    }
    await photo(ticketForm('BAD-LOCATION', false, ' ').field('infractionTypeIds', String(types[0].id))).expect(400);
    for (const ticketId of ['ABC', '0', '1.5', '2147483648']) {
      await http.get(infractions).query({ ticketId }).expect(400);
    }
    await photo(ticketForm('INVALID-TYPE-ID').field('infractionTypeIds', '0')).expect(400);
    for (const id of [0, 1.5]) {
      await pay('cash', [id]).expect(400);
    }
    await pay('cash', [999_999]).expect(404);
    await pay('cash', [2_147_483_648]).expect(500);
  });

  it('revierte la boleta y borra también una fotografía escrita parcialmente', async () => {
    const plate = 'PARTIALWRITE';
    const originalOpen = vi.mocked(open).getMockImplementation()!;
    const filesBefore = (await readdir(photosDir)).sort();
    vi.mocked(open)
      .mockImplementationOnce(originalOpen)
      .mockImplementationOnce(async (...args) => {
        const file = await originalOpen(...args);
        vi.spyOn(file, 'writeFile').mockImplementationOnce(async () => {
          await file.write(png.subarray(0, 8));
          throw new Error('Escritura interrumpida.');
        });
        return file;
      });
    const form = ticketForm(plate, true).field('infractionTypeIds', String(types[0].id));
    await photo(photo(form)).expect(500);
    expect(await dataSource.manager.existsBy(InfractionTicket, { plate })).toBe(false);
    expect((await readdir(photosDir)).sort()).toEqual(filesBefore);
  });

  it('limpia fotografías si PostgreSQL rechaza COMMIT por una restricción diferida', async () => {
    const plate = 'REJECTEDCOMMIT';
    const filesBefore = (await readdir(photosDir)).sort();
    await dataSource.query(`CREATE TABLE "${schema}".allowed_files (name varchar PRIMARY KEY)`);
    await dataSource.query(`ALTER TABLE "${schema}".infraction_photos
      ADD CONSTRAINT test_allowed_file FOREIGN KEY ("fileName") REFERENCES "${schema}".allowed_files(name)
      DEFERRABLE INITIALLY DEFERRED NOT VALID`);
    try {
      await photo(ticketForm(plate).field('infractionTypeIds', String(types[0].id))).expect(500);
      expect(await dataSource.manager.existsBy(InfractionTicket, { plate })).toBe(false);
      expect((await readdir(photosDir)).sort()).toEqual(filesBefore);
    } finally {
      await dataSource.query(`ALTER TABLE "${schema}".infraction_photos DROP CONSTRAINT test_allowed_file`);
      await dataSource.query(`DROP TABLE "${schema}".allowed_files`);
    }
  });

  it('conserva la evidencia cuando la respuesta al registro falla después de COMMIT', async () => {
    const plate = 'COMMITRESPONSE';
    const subscriber: EntitySubscriberInterface = {
      afterTransactionCommit() {
        throw new Error('Confirmación sin respuesta.');
      },
    };
    dataSource.subscribers.push(subscriber);
    try {
      await photo(ticketForm(plate).field('infractionTypeIds', String(types[0].id))).expect(500);
    } finally {
      dataSource.subscribers.pop();
    }
    const ticket = await dataSource.manager.findOneByOrFail(InfractionTicket, { plate });
    const { id } = await dataSource.manager.findOneByOrFail(InfractionPhoto, { ticketId: ticket.id });
    await http.get(`${infractions}/photos/${id}`).expect(200);
  });

  it('anula solo pendientes y libera una boleta con infracciones pagadas y anuladas', async () => {
    const ticket = await createTicket('RELEASE', true);
    const [toCancel, toPay] = ticket.infractions.map(({ id }) => id);
    expect((await immobilizations().expect(200)).body).toContainEqual(
      expect.objectContaining({
        id: ticket.immobilizationId,
        ticketId: ticket.id,
        status: 'pending',
        immobilizedAt: null,
        location: 'Av. Central',
      }),
    );
    await release(ticket.immobilizationId).expect(409);
    const engrampe = await confirm(ticket.immobilizationId).expect(200);
    expect(engrampe.body).toMatchObject({
      status: 'immobilized',
      immobilizedAt: expect.any(String),
      immobilizedByUserId: null,
    });
    await confirm(ticket.immobilizationId).expect(409);
    expect((await pendingReleases().expect(200)).body).toEqual([]);
    await cancel(toCancel, '   ').expect(400);
    expect((await cancel(toCancel).expect(200)).body).toMatchObject({
      status: 'cancelled',
      cancelledByUserId: null,
      cancellationReason: 'Error en la boleta.',
    });
    expect(await dataSource.manager.findOneBy(Infraction, { id: toCancel })).toMatchObject({
      cancelledByUserId: null,
      cancelledAt: expect.any(Date),
    });
    await cancel(toCancel).expect(409);
    await pay('cash', [toCancel]).expect(409);
    await release(ticket.immobilizationId).expect(409);
    await pay('cash', [toPay]).expect(201);
    await cancel(toPay).expect(409);
    const ready = await pendingReleases().expect(200);
    expect(ready.body).toEqual([expect.objectContaining({ id: ticket.immobilizationId, status: 'immobilized' })]);
    const operational = await immobilizations().expect(200);
    expect(operational.body.filter(({ id }: { id: number }) => id === ticket.immobilizationId)).toEqual(ready.body);
    expect(await dataSource.manager.findOneBy(Immobilization, { id: ticket.immobilizationId })).toMatchObject({
      status: 'immobilized',
      releasedAt: null,
    });
    const releases = await Promise.all([release(ticket.immobilizationId), release(ticket.immobilizationId)]);
    expect(releases.map(({ status }) => status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect(await dataSource.manager.findOneBy(Immobilization, { id: ticket.immobilizationId })).toMatchObject({
      status: 'released',
      releasedByUserId: null,
      releasedAt: expect.any(Date),
    });
    expect((await immobilizations().expect(200)).body).not.toContainEqual(
      expect.objectContaining({ id: ticket.immobilizationId }),
    );
    await http.get(new URL(ticket.photoUrls[0]).pathname).expect(200);
  });

  it('cancela la solicitud cuando un pago y una anulación concurrentes resuelven toda la boleta', async () => {
    const { immobilizationId, infractions: entries } = await createTicket('SETTLED', true);
    await Promise.all([pay('cash', [entries[0].id]).expect(201), cancel(entries[1].id).expect(200)]);
    expect(await dataSource.manager.findOneBy(Immobilization, { id: immobilizationId })).toMatchObject({
      status: 'cancelled',
      immobilizedAt: null,
      releasedAt: null,
    });
    await confirm(immobilizationId).expect(409);
    await notLocated(immobilizationId).expect(409);
    await release(immobilizationId).expect(409);
    await pendingReleases().expect(200, []);
  });

  it('serializa el último pago con la confirmación del engrampe', async () => {
    const { immobilizationId, infractions: entries } = await createTicket('SETTLEMENT-RACE', true, [types[0].id]);
    const [confirmation] = await Promise.all([confirm(immobilizationId), pay('cash', [entries[0].id]).expect(201)]);
    const immobilization = await dataSource.manager.findOneByOrFail(Immobilization, { id: immobilizationId });
    if (confirmation.status === 200) {
      expect(immobilization).toMatchObject({
        status: 'immobilized',
        immobilizedAt: expect.any(Date),
        releasedAt: null,
      });
      expect((await pendingReleases().expect(200)).body).toContainEqual(
        expect.objectContaining({ id: immobilizationId }),
      );
      await release(immobilizationId).expect(200);
    } else {
      expect(confirmation.status).toBe(409);
      expect(immobilization).toMatchObject({ status: 'cancelled', immobilizedAt: null, releasedAt: null });
      await pendingReleases().expect(200, []);
    }
  });

  it('conserva las infracciones pendientes cuando el vehículo no se localiza', async () => {
    const { id, immobilizationId, infractions: entries } = await createTicket('NOT-LOCATED', true);
    const result = await notLocated(immobilizationId).expect(200);
    expect(result.body).toMatchObject({ status: 'not_located', immobilizedAt: null });
    await notLocated(immobilizationId).expect(409);
    await confirm(immobilizationId).expect(409);
    expect(await dataSource.manager.countBy(Infraction, { ticketId: id, status: 'pending' })).toBe(entries.length);
    expect((await immobilizations().expect(200)).body).not.toContainEqual(
      expect.objectContaining({ id: immobilizationId }),
    );
    await pay(
      'cash',
      entries.map(({ id }) => id),
    ).expect(201);
    expect(await dataSource.manager.findOneBy(Immobilization, { id: immobilizationId })).toMatchObject({
      status: 'not_located',
    });
    await release(immobilizationId).expect(409);
  });

  it('impide confirmar dos engrampes concurrentes para la misma placa hasta el retiro físico', async () => {
    const [left, right] = await Promise.all([
      createTicket('9999-xyz', true, [types[0].id]),
      createTicket('9999 XYZ', true, [types[0].id]),
    ]);
    const [first, second] = await Promise.all([confirm(left.immobilizationId), confirm(right.immobilizationId)]);
    expect([first.status, second.status].sort((a, b) => a - b)).toEqual([200, 409]);
    const [active, pending] = first.status === 200 ? [left, right] : [right, left];
    await pay('cash', [active.infractions[0].id]).expect(201);
    await confirm(pending.immobilizationId).expect(409);
    await release(active.immobilizationId).expect(200);
    await confirm(pending.immobilizationId).expect(200);
  });

  it.each(['cash', 'qr'])('exige una clave UUID v4 para %s', async (method) => {
    await http
      .post(`${payments}/${method}`)
      .send({ infractionIds: [1] })
      .expect(400);
    await http
      .post(`${payments}/${method}`)
      .set('Idempotency-Key', 'invalid')
      .send({ infractionIds: [1] })
      .expect(400);
  });

  it('liquida el efectivo una sola vez con la misma clave y protege los grupos solapados', async () => {
    const ticket = await createTicket('CASH');
    const ids = ticket.infractions.map(({ id }) => id);
    const key = randomUUID();
    const competitorKey = randomUUID();
    const [first, replay, competitor] = await Promise.all([
      pay('cash', ids, key),
      pay('cash', [...ids].reverse(), key.toUpperCase()),
      pay('cash', ids, competitorKey),
    ]);
    expect(first.status).toBe(replay.status);
    expect([first.status, competitor.status].sort((a, b) => a - b)).toEqual([201, 409]);
    const winner = first.status === 201 ? first : competitor;
    const winningId = String(winner.body.id);
    const winningKey = first.status === 201 ? key : competitorKey;
    if (first.status === 201) {
      expect(replay.body).toEqual(first.body);
    }
    const [a, b] = await Promise.all([pay('cash', ids, winningKey), pay('cash', [...ids].reverse(), winningKey)]);
    expect(a.status).toBe(201);
    expect(b.body).toEqual(a.body);
    expect(a.body).toMatchObject({ id: winningId, status: 'confirmed', method: 'cash', amount: '74.35' });
    expect(winningId).not.toBe(winningKey);
    expect(await dataSource.manager.findOneBy(Payment, { id: winningId })).toMatchObject({
      idempotencyKey: winningKey,
      purpose: 'infraction',
      recordedByUserId: null,
    });
    const items = await dataSource.manager.find(InfractionPaymentItem, { where: { infractionId: In(ids) } });
    expect(items).toHaveLength(2);
    expect(items.map(({ amount }) => amount).sort()).toEqual(['24.25', '50.10']);
    await pay('cash', [ids[0]], winningKey).expect(409);
    await pay('qr', ids, winningKey).expect(409);
    await pay('cash', [ids[0], ids[0]]).expect(400);
    await http.get(`${payments}/${winningId}`).expect(200, a.body);
    await http.get(`${payments}/${winningKey}`).expect(404);
    await http.get(`/api/payments/${winningId}`).expect(404);
  });

  it('no duplica un UUID reutilizado concurrentemente para grupos disjuntos', async () => {
    const [left, right] = await Promise.all([
      createTicket('KEY-LEFT', false, [types[0].id]),
      createTicket('KEY-RIGHT', false, [types[0].id]),
    ]);
    const ids = [left.infractions[0].id, right.infractions[0].id];
    const key = randomUUID();
    const responses = await Promise.all(ids.map((id) => pay('cash', [id], key)));
    expect(responses.map(({ status }) => status).sort((a, b) => a - b)).toEqual([201, 409]);
    expect(await dataSource.manager.countBy(Infraction, { id: In(ids), status: 'paid' })).toBe(1);
    const { id } = await dataSource.manager.findOneByOrFail(Payment, { idempotencyKey: key });
    expect(await dataSource.manager.countBy(InfractionPaymentItem, { paymentId: id })).toBe(1);
  });

  it('revierte el pago y las infracciones juntas si falla la liquidación', async () => {
    const ticket = await createTicket('PAYMENT-ROLLBACK');
    const ids = ticket.infractions.map(({ id }) => id);
    const key = randomUUID();
    const subscriber: EntitySubscriberInterface<Infraction> = {
      listenTo: () => Infraction,
      afterUpdate() {
        throw new Error('Liquidación interrumpida.');
      },
    };
    dataSource.subscribers.push(subscriber);
    try {
      await pay('cash', ids, key).expect(500);
    } finally {
      dataSource.subscribers.pop();
    }
    expect(await dataSource.manager.countBy(Infraction, { id: In(ids), status: 'pending' })).toBe(2);
    expect(await dataSource.manager.countBy(InfractionPaymentItem, { infractionId: In(ids) })).toBe(0);
    expect(await dataSource.manager.countBy(Payment, { idempotencyKey: key })).toBe(0);
    await pay('cash', ids, key).expect(201);
  });

  it('confirma automáticamente el grupo QR y responde de forma idempotente a reintentos', async () => {
    const ticket = await createTicket('QR', true);
    const ids = ticket.infractions.map(({ id }) => id);
    const key = randomUUID();
    const [{ body: pending }, { body: replayed }] = await Promise.all([
      pay('qr', ids, key).expect(201),
      pay('qr', [...ids].reverse(), key).expect(201),
    ]);
    const id = String(pending.id);
    expect(id).not.toBe(key);
    expect(pending).toMatchObject({ status: 'pending', paidAt: null });
    expect(replayed).toEqual(pending);
    expect(await dataSource.manager.countBy(Payment, { idempotencyKey: key })).toBe(1);
    expect(await dataSource.manager.findOneBy(Immobilization, { id: ticket.immobilizationId })).toMatchObject({
      status: 'pending',
    });
    await vi.waitFor(
      async () => {
        const { body } = await http.get(`${payments}/${id}`).expect(200);
        expect(body).toMatchObject({ status: 'confirmed', amount: '74.35', infractionIds: ids });
      },
      { timeout: 4500, interval: 100 },
    );
    const confirmation = app.get(InfractionPaymentsService);
    const [first, replay] = await Promise.all([confirmation.confirmQrPayment(id), confirmation.confirmQrPayment(id)]);
    expect(first).toEqual(replay);
    expect(first.status).toBe('confirmed');
    await pay('qr', ids, key)
      .expect(201)
      .expect(({ body }) => {
        expect(body).toMatchObject({ id, status: 'confirmed' });
      });
    expect(await dataSource.manager.findOneBy(Immobilization, { id: ticket.immobilizationId })).toMatchObject({
      status: 'cancelled',
      immobilizedAt: null,
    });
    await confirm(ticket.immobilizationId).expect(409);
  }, 7000);

  it('falla un QR completo cuando una infracción del grupo se paga o se anula primero', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const confirmation = app.get(InfractionPaymentsService);
    const left = await createTicket('QR-OVERLAP');
    const right = await createTicket('QR-CANCELLATION');
    const ids = left.infractions.map(({ id }) => id);
    const rightIds = right.infractions.map(({ id }) => id);
    const key = randomUUID();
    const otherKey = randomUUID();
    const { body: first } = await pay('qr', ids, key).expect(201);
    const { body: second } = await pay('qr', rightIds, otherKey).expect(201);
    await pay('cash', [ids[0]]).expect(201);
    await cancel(rightIds[0]).expect(200);
    const results = await Promise.all([
      confirmation.confirmQrPayment(first.id),
      confirmation.confirmQrPayment(first.id),
      confirmation.confirmQrPayment(second.id),
    ]);
    expect(results.map(({ status }) => status)).toEqual(['failed', 'failed', 'failed']);
    await pay('qr', ids, key).expect(201, { ...first, status: 'failed' });
    expect(await dataSource.manager.countBy(Infraction, { id: In([ids[1], rightIds[1]]), status: 'pending' })).toBe(2);
  });

  it('permite el flujo sin credenciales ni opciones de simulación de parqueo', async () => {
    vi.stubEnv('SIMULATE_QR_PAYMENTS', 'false');
    vi.stubEnv('NODE_ENV', 'production');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const ticket = await createTicket('WITHOUT-CREDENTIALS', true);
    await immobilizations().expect(200);
    await http.get(new URL(ticket.photoUrls[0]).pathname).expect(200);
    const [cash, qr] = ticket.infractions.map(({ id }) => id);
    await pay('cash', [cash]).expect(201);
    await pay('qr', [qr]).expect(201);
  });

  it('documenta el formulario, las fotografías, los listados y los parámetros de infracciones en Swagger', () => {
    const document = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    const ticket = document.paths[`${infractions}/tickets`].post;
    expect(ticket?.security).toBeUndefined();
    expect(ticket?.responses).toHaveProperty('201');
    expect(ticket?.requestBody).toMatchObject({
      content: {
        'multipart/form-data': {
          schema: { $ref: '#/components/schemas/CreateInfractionTicketFormDto' },
        },
      },
    });
    const ticketFormSchema = document.components?.schemas?.CreateInfractionTicketFormDto;
    expect(ticketFormSchema).toMatchObject({
      required: expect.arrayContaining(['plate', 'vehicleType', 'location', 'infractionTypeIds', 'photos']),
      properties: {
        requestImmobilization: { type: 'boolean', default: false },
        photos: { type: 'array', items: { type: 'string', format: 'binary' }, minItems: 1, maxItems: 5 },
      },
    });
    expect(ticketFormSchema).not.toHaveProperty('properties.immobilize');
    expect(ticketFormSchema).not.toMatchObject({ required: expect.arrayContaining(['requestImmobilization']) });
    const photoList = document.paths[`${infractions}/tickets/{id}/photos`].get;
    expect(photoList?.responses['200']).toMatchObject({
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/InfractionPhotoUrlsDto' },
        },
      },
    });
    expect(document.components?.schemas?.InfractionPhotoUrlsDto).toMatchObject({
      required: ['photoUrls'],
      properties: { photoUrls: { type: 'array', items: { type: 'string', format: 'uri' } } },
    });
    const photoDownload = document.paths[`${infractions}/photos/{id}`].get;
    expect(photoDownload?.parameters).toEqual([
      expect.objectContaining({ in: 'path', name: 'id', required: true, schema: { type: 'string', format: 'uuid' } }),
    ]);
    const binary = { schema: { type: 'string', format: 'binary' } };
    expect(photoDownload?.responses['200']).toMatchObject({
      content: { 'image/jpeg': binary, 'image/png': binary, 'image/webp': binary },
    });
    const paymentResponse = {
      content: { 'application/json': { schema: { $ref: '#/components/schemas/InfractionPaymentStatusDto' } } },
    };
    for (const method of ['cash', 'qr']) {
      const payment = document.paths[`${payments}/${method}`].post;
      expect(payment?.parameters).toContainEqual(
        expect.objectContaining({ in: 'header', name: 'Idempotency-Key', required: true }),
      );
      expect(payment?.requestBody).toMatchObject({
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateInfractionPaymentDto' } } },
      });
      expect(payment?.responses['201']).toMatchObject(paymentResponse);
    }
    const paymentStatus = document.paths[`${payments}/{id}`].get;
    expect(paymentStatus?.parameters).toEqual([
      expect.objectContaining({ in: 'path', name: 'id', schema: { type: 'string', format: 'uuid' } }),
    ]);
    expect(paymentStatus?.responses['200']).toMatchObject(paymentResponse);
    expect(document.components?.schemas?.InfractionPaymentStatusDto).toMatchObject({
      properties: {
        amount: { type: 'string' },
        status: { enum: ['pending', 'confirmed', 'failed'] },
        paidAt: { type: 'string', format: 'date-time', nullable: true },
        infractionIds: { type: 'array', items: { type: 'integer' } },
      },
    });
    const lookup = document.paths[infractions].get;
    expect(lookup?.description).toContain('`photoUrls`');
    expect(lookup?.parameters).toContainEqual(
      expect.objectContaining({ in: 'query', name: 'ticketId', schema: expect.objectContaining({ type: 'integer' }) }),
    );
    for (const path of ['immobilizations', 'immobilizations/pending-release']) {
      expect(document.paths[`${infractions}/${path}`].get?.responses['200']).toMatchObject({
        content: {
          'application/json': {
            schema: { type: 'array', items: { $ref: '#/components/schemas/OperationalImmobilizationDto' } },
          },
        },
      });
    }
    const cancellation = document.paths[`${infractions}/{id}/cancel`].patch;
    expect(cancellation?.requestBody).toMatchObject({
      content: { 'application/json': { schema: { $ref: '#/components/schemas/CancelInfractionDto' } } },
    });
    const operationPaths = ['confirm', 'not-located', 'release'].map(
      (action) => document.paths[`${infractions}/immobilizations/{id}/${action}`].post,
    );
    for (const operation of [photoList, cancellation, ...operationPaths]) {
      expect(operation?.responses).toHaveProperty('200');
      expect(operation?.parameters).toEqual([
        expect.objectContaining({ in: 'path', name: 'id', required: true, schema: { type: 'number' } }),
      ]);
    }
  });
});
