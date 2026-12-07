import { ValidationPipe } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Test } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { DataSource, IsNull } from 'typeorm';
import type { EntitySubscriberInterface } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { VehicleType } from '../src/common/enums/vehicle-type.enum.js';
import { InfractionTicket } from '../src/modules/infractions/entities/infraction-tickets.entity.js';
import { InfractionType } from '../src/modules/infractions/entities/infraction-types.entity.js';
import { Infraction } from '../src/modules/infractions/entities/infractions.entity.js';
import { InfractionsModule } from '../src/modules/infractions/infractions.module.js';
import { ParkingHoliday } from '../src/modules/parking/entities/parking-holidays.entity.js';
import { ParkingRate } from '../src/modules/parking/entities/parking-rates.entity.js';
import { ParkingSchedule } from '../src/modules/parking/entities/parking-schedules.entity.js';
import { ParkingSegment } from '../src/modules/parking/entities/parking-segments.entity.js';
import { ParkingSession } from '../src/modules/parking/entities/parking-sessions.entity.js';
import { ParkingPayment } from '../src/modules/payments/entities/parking-payments.entity.js';
import { Payment } from '../src/modules/payments/entities/payments.entity.js';
import { PaymentsModule } from '../src/modules/payments/payments.module.js';
import { PaymentsService } from '../src/modules/payments/services/payments.service.js';
import { User } from '../src/modules/users/entities/users.entity.js';
import { UsersModule } from '../src/modules/users/users.module.js';

const temporaryCluster = Boolean(process.env.PG_CLUSTER_CONF_ROOT && process.env.PGPORT);
const databaseUrl = temporaryCluster ? undefined : process.env.PARKING_TEST_DATABASE_URL;
const at = (time: string, day = '18') => new Date(`2026-11-${day}T${time}:00-04:00`);
const verification = '/api/parking/verification';
const cash = '/api/payments/cash';
const qr = '/api/payments/qr';

// Ejecutar con pg_virtualenv -t o con la URL de una base de datos descartable.
describe.skipIf(!databaseUrl && !temporaryCluster)('Control municipal y pagos', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let dataSource: DataSource;
  let paymentsService: PaymentsService;
  let segment: ParkingSegment;
  let otherSegment: ParkingSegment;
  let controller: User;
  let manager: User;

  const paymentInput = (plate: string, durationMinutes = 120) => ({
    plate,
    vehicleType: VehicleType.Motorcycle,
    parkingSegmentId: segment.id,
    durationMinutes,
  });
  const postPayment = (path: string, key: string = randomUUID()) => http.post(path).set('Idempotency-Key', key);
  const createCash = (input: ReturnType<typeof paymentInput>, controllerId: number) =>
    paymentsService.createCash(input, controllerId, randomUUID());
  const getOptions = (id = segment.id) => http.get(`/api/parking/segments/${id}/options`);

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
    const module = await Test.createTestingModule({
      imports: [
        TypeOrmModule.forRoot({
          type: 'postgres',
          ...connection,
          autoLoadEntities: true,
          synchronize: true,
        }),
        InfractionsModule,
        UsersModule,
        PaymentsModule,
      ],
    }).compile();
    app = module.createNestApplication({ logger: false });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        transform: true,
        whitelist: true,
        forbidNonWhitelisted: true,
      }),
    );

    dataSource = app.get(DataSource);
    paymentsService = app.get(PaymentsService);
    const location = {
      streetName: 'Avenida Central',
      reference: 'Calle 1',
      side: null,
      active: true,
    };
    [segment, otherSegment] = await dataSource.getRepository(ParkingSegment).save([
      { ...location, code: 'TR-001' },
      { ...location, code: 'TR-002' },
    ]);
    [controller, manager] = await dataSource.getRepository(User).save([
      {
        identityUserId: 'test-controller',
        fullName: 'Controladora de prueba',
        roles: ['controller'],
      },
      {
        identityUserId: 'test-manager',
        fullName: 'Gestora de prueba',
        roles: ['manager'],
      },
    ]);
    await dataSource.getRepository(ParkingRate).insert({ intervalMinutes: 30, amount: '1.25' });
    await dataSource.getRepository(ParkingSchedule).insert([
      { dayOfWeek: 3, startTime: '08:00', endTime: '12:00' },
      { dayOfWeek: 3, startTime: '14:00', endTime: '18:00' },
      { dayOfWeek: 4, startTime: '08:00', endTime: '12:00' },
      { dayOfWeek: 6, startTime: '08:00', endTime: '12:00' },
    ]);
    await dataSource.getRepository(ParkingHoliday).insert({ date: '2026-11-19', name: 'Feriado de prueba' });

    const session = (plate: string, start: string, end: string, day = '18') => ({
      plate,
      vehicleType: VehicleType.Car,
      startsAt: at(start, day),
      expiresAt: at(end, day),
    });
    await dataSource
      .getRepository(ParkingSession)
      .insert([
        session('1234ABC', '10:00', '10:30'),
        session('1234ABC', '08:00', '08:30'),
        session('1234ABC', '19:30', '20:30', '17'),
        session('1234ABC', '09:00', '09:30'),
        session('HISTORY', '09:00', '09:30'),
        session('ATEND', '09:30', '10:00'),
        session('FUTURE', '10:01', '10:31'),
        session('BRIDGE', '11:55', '14:10'),
      ]);

    await app.listen(0, '127.0.0.1');
    http = request(await app.getUrl());
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  }, 20_000);

  beforeEach(() => {
    vi.setSystemTime(at('10:00'));
  });

  afterAll(async () => {
    vi.useRealTimers();
    await app?.close();
  });

  it('normaliza la placa y devuelve únicamente la sesión vigente', async () => {
    const { body } = await http.get(verification).query({ plate: '1234- aBc' }).expect(200);
    expect(body).toEqual({
      plate: '1234ABC',
      session: {
        id: expect.any(Number),
        plate: '1234ABC',
        vehicleType: 'car',
        startsAt: at('10:00').toISOString(),
        expiresAt: at('10:30').toISOString(),
        remainingSeconds: 1800,
      },
    });
  });

  it.each(['UNKNOWN', 'HISTORY', 'ATEND', 'FUTURE'])('devuelve null para %s sin sesión vigente', async (plate) => {
    await http.get(verification).query({ plate }).expect(200, {
      plate,
      session: null,
    });
  });

  it('impide solapar dos sesiones de una placa incluso al escribir directamente en PostgreSQL', async () => {
    await expect(
      dataSource.getRepository(ParkingSession).insert({
        plate: '1234ABC',
        vehicleType: VehicleType.Car,
        startsAt: at('10:15'),
        expiresAt: at('10:45'),
      }),
    ).rejects.toMatchObject({ driverError: { code: '23P01' } });
  });

  it('conserva la vigencia durante una pausa del horario de cobro', async () => {
    vi.setSystemTime(at('13:59'));
    const duringBreak = await http.get(verification).query({ plate: 'BRIDGE' }).expect(200);
    expect(duringBreak.body).toMatchObject({
      session: { remainingSeconds: 660 },
    });
    await getOptions().expect(200, []);
    await postPayment(qr).send(paymentInput('BRIDGE', 30)).expect(409);
    await expect(createCash(paymentInput('BRIDGE', 30), controller.id)).rejects.toMatchObject({
      status: 409,
    });
  });

  it('valida los parámetros y conserva el acceso a los tramos por código', async () => {
    await http.get(verification).expect(400);
    await http.get(verification).query({ plate: '!!!' }).expect(400);
    await http.get(verification).query({ plate: '1234ABC', segmentId: segment.id }).expect(400);
    await http.get('/api/parking/segments/by-code/tr-002').expect(200, otherSegment);
    await http.get('/api/parking/segments').query({ search: ' tr-002 ' }).expect(200, [otherSegment]);
    await http.get(`/api/parking/segments/${segment.id}/monitoring`).expect(404);
  });

  it('acepta IDs enteros de tramo y rechaza valores no enteros en la ruta', async () => {
    await getOptions().expect(200);
    await getOptions().query({ plate: '!!!' }).expect(400);
    await http.get('/api/parking/segments/0/options').expect(404);
    for (const id of ['1.5', 'abc']) {
      const segmentPath = `/api/parking-segments/${id}`;
      await http.get(`/api/parking/segments/${id}/options`).expect(400);
      await http.patch(segmentPath).send({ active: true }).expect(400);
      await http.delete(segmentPath).expect(400);
    }
  });

  it('registra el importe, la sesión y el controlador para un pago en efectivo', async () => {
    vi.setSystemTime(at('11:30'));
    const result = await createCash(paymentInput('cas-h123'), controller.id);
    expect(result).toEqual({
      id: expect.any(String),
      amount: '5.00',
      method: 'cash',
      status: 'confirmed',
      paidAt: at('11:30'),
      session: {
        id: expect.any(Number),
        startsAt: at('11:30'),
        expiresAt: at('15:30'),
      },
    });

    const payment = await dataSource.getRepository(ParkingPayment).findOneOrFail({
      where: { paymentId: result.id },
      relations: { payment: true },
    });
    expect(payment).toMatchObject({
      plate: 'CASH123',
      parkingSegmentId: segment.id,
      parkingSessionId: result.session.id,
      payment: {
        purpose: 'parking',
        amount: '5.00',
        method: 'cash',
        status: 'confirmed',
        paidAt: at('11:30'),
        recordedByUserId: controller.id,
      },
    });
    const session = await dataSource.getRepository(ParkingSession).findOneByOrFail({ id: result.session.id });
    expect(session).toMatchObject({
      plate: 'CASH123',
      vehicleType: VehicleType.Motorcycle,
      expiresAt: at('15:30'),
    });
  });

  it.each([false, true])('revierte la sesión si falla la escritura del pago (ampliación=%s)', async (extend) => {
    const input = paymentInput(extend ? 'ROLLBACKEXT' : 'ROLLBACK', 30);
    const original = extend ? await createCash(input, controller.id) : null;
    let failedPaymentId: string | undefined;
    const failure: EntitySubscriberInterface<ParkingPayment> = {
      listenTo: () => ParkingPayment,
      async beforeInsert({ entity, manager }) {
        if (entity.plate === input.plate) {
          failedPaymentId = entity.paymentId;
          const session = await manager.findOneBy(ParkingSession, {
            plate: entity.plate,
          });
          expect(session?.id).toBe(entity.parkingSessionId);
          expect(session?.expiresAt).toEqual(at(extend ? '11:00' : '10:30'));
          throw new Error('Fallo de escritura del pago');
        }
      },
    };
    dataSource.subscribers.push(failure);
    try {
      await expect(createCash(input, controller.id)).rejects.toThrow('Fallo de escritura del pago');
      const sessions = await dataSource.getRepository(ParkingSession).findBy({ plate: input.plate });
      expect(sessions).toEqual(original ? [expect.objectContaining(original.session)] : []);
      expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: input.plate })).toBe(original ? 1 : 0);
      expect(failedPaymentId).toEqual(expect.any(String));
      expect(await dataSource.getRepository(Payment).findOneBy({ id: failedPaymentId })).toBeNull();
    } finally {
      dataSource.subscribers.splice(dataSource.subscribers.indexOf(failure), 1);
    }
  });

  it('amplía en otro tramo desde el vencimiento vigente y conserva el tramo de cada pago', async () => {
    const input = paymentInput('cas-h ext', 30);
    const original = await createCash(input, controller.id);
    vi.setSystemTime(at('10:10'));

    const result = await createCash(
      { ...input, vehicleType: VehicleType.Car, parkingSegmentId: otherSegment.id },
      controller.id,
    );
    expect(result).toMatchObject({
      amount: '1.25',
      paidAt: at('10:10'),
      session: { id: original.session.id, startsAt: original.session.startsAt, expiresAt: at('11:00') },
    });
    const sessions = await dataSource.getRepository(ParkingSession).findBy({ plate: 'CASHEXT' });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject(result.session);
    expect(sessions[0].vehicleType).toBe(VehicleType.Motorcycle);
    const payments = await dataSource.getRepository(ParkingPayment).find({
      where: { parkingSessionId: result.session.id },
      relations: { payment: true },
    });
    expect(payments).toHaveLength(2);
    expect(payments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          parkingSegmentId: segment.id,
          payment: expect.objectContaining({ id: original.id, paidAt: at('10:00'), amount: '1.25' }),
        }),
        expect.objectContaining({
          parkingSegmentId: otherSegment.id,
          payment: expect.objectContaining({ id: result.id, paidAt: at('10:10'), amount: '1.25' }),
        }),
      ]),
    );
  });

  it('rechaza una compra que se solapa con una sesión que todavía no empezó', async () => {
    const input = { ...paymentInput('FUTURE', 30), parkingSegmentId: otherSegment.id };
    await getOptions(otherSegment.id).query({ plate: input.plate }).expect(200, []);
    await expect(createCash(input, controller.id)).rejects.toMatchObject({ status: 409 });
    await postPayment(qr).send(input).expect(409);
    expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(1);
    expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: input.plate })).toBe(0);
  });

  it('permite una compra que empieza justo cuando vence la sesión anterior', async () => {
    const sessions = dataSource.getRepository(ParkingSession);
    const previous = await sessions.findOneByOrFail({ plate: 'ATEND' });
    const result = await createCash(paymentInput('ATEND', 30), controller.id);
    expect(result.session).toMatchObject({ startsAt: at('10:00'), expiresAt: at('10:30') });
    expect(result.session.id).not.toBe(previous.id);
    await expect(sessions.findOneBy({ id: previous.id })).resolves.toEqual(previous);
  });

  it('acumula dos cobros en efectivo simultáneos de distintos tramos en la misma sesión', async () => {
    const input = paymentInput('CONCURRENT');
    const [first, second] = await Promise.all([
      createCash(input, controller.id),
      createCash({ ...input, plate: 'con-current', parkingSegmentId: otherSegment.id }, controller.id),
    ]);
    expect(first.session.id).toBe(second.session.id);
    expect(await dataSource.getRepository(ParkingSession).findBy({ plate: input.plate })).toEqual([
      expect.objectContaining({ id: first.session.id, startsAt: at('10:00'), expiresAt: at('16:00') }),
    ]);
    expect(await dataSource.getRepository(ParkingPayment).countBy({ parkingSessionId: first.session.id })).toBe(2);
  });

  it('registra ambos cobros simultáneos para placas distintas en el mismo tramo', async () => {
    const [first, second] = await Promise.all([
      createCash(paymentInput('CONCURRENT1'), controller.id),
      createCash(paymentInput('CONCURRENT2'), controller.id),
    ]);
    expect(first.session.id).not.toBe(second.session.id);
    expect(first.session.startsAt).toEqual(second.session.startsAt);

    const payments = dataSource.getRepository(ParkingPayment);
    await expect(payments.findOneByOrFail({ paymentId: first.id })).resolves.toMatchObject({
      plate: 'CONCURRENT1',
      parkingSegmentId: segment.id,
      parkingSessionId: first.session.id,
    });
    await expect(payments.findOneByOrFail({ paymentId: second.id })).resolves.toMatchObject({
      plate: 'CONCURRENT2',
      parkingSegmentId: segment.id,
      parkingSessionId: second.session.id,
    });
  });

  it('exige un controlador real y reutiliza las validaciones del pago QR', async () => {
    const input = paymentInput('UNAUTHORIZED');
    await expect(createCash(input, manager.id)).rejects.toMatchObject({ status: 403 });
    await expect(createCash(input, 2147483647)).rejects.toMatchObject({ status: 403 });
    await expect(createCash({ ...input, durationMinutes: 31 }, controller.id)).rejects.toMatchObject({
      status: 400,
    });
    vi.setSystemTime(at('12:00'));
    await expect(createCash(input, controller.id)).rejects.toMatchObject({ status: 409 });
    expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: input.plate })).toBe(0);
  });

  describe('Registro de efectivo sin autenticación', () => {
    afterEach(() => vi.unstubAllEnvs());

    it.each(['production', 'test'])('rechaza el cobro por HTTP con NODE_ENV=%s', async (environment) => {
      vi.stubEnv('NODE_ENV', environment);
      const input = paymentInput('BLOCKED');
      await postPayment(cash).send(input).expect(403);
      expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(0);
      expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: input.plate })).toBe(0);
    });

    it('deduplica el efectivo concurrente y permite ampliar con otra clave', async () => {
      vi.stubEnv('NODE_ENV', 'development');
      const input = paymentInput('CASHRETRY', 30);
      const key = randomUUID();
      const [{ body: first }, { body: replay }] = await Promise.all([
        postPayment(cash, key).send(input).expect(201),
        postPayment(cash, key.toUpperCase())
          .send({ ...input, plate: 'cash-retry' })
          .expect(201),
      ]);
      expect(first.id).not.toBe(key);
      expect(first.session.expiresAt).toBe(at('10:30').toISOString());
      expect(replay).toEqual(first);
      await http.get(`/api/payments/${key}`).expect(404);
      await http.get(`/api/payments/${first.id}`).expect(200);

      for (const change of [
        { durationMinutes: 60 },
        { plate: 'OTHER' },
        { parkingSegmentId: otherSegment.id },
        { vehicleType: VehicleType.Car },
      ]) {
        await postPayment(cash, key)
          .send({ ...input, ...change })
          .expect(409);
      }
      await postPayment(qr, key).send(input).expect(409);
      await postPayment('/api/payments/infractions/cash', key)
        .send({ infractionIds: [1] })
        .expect(409);

      const { body: extension } = await postPayment(cash).send(input).expect(201);
      expect(extension.id).not.toBe(first.id);
      expect(extension.session).toEqual({ ...first.session, expiresAt: at('11:00').toISOString() });
      await postPayment(cash, key)
        .send(input)
        .expect(201, { ...first, session: extension.session });
      expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: input.plate })).toBe(2);
    });

    it('crea y amplía una sesión en desarrollo con pagos confirmados sin controlador', async () => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.setSystemTime(at('17:15'));
      const input = paymentInput('CASHDEV', 30);
      await postPayment(cash)
        .send({ ...input, recordedByUserId: controller.id })
        .expect(400);
      const { body: first } = await postPayment(cash).send(input).expect(201);
      expect(first).toEqual({
        id: expect.any(String),
        amount: '1.25',
        method: 'cash',
        status: 'confirmed',
        paidAt: at('17:15').toISOString(),
        session: { id: expect.any(Number), startsAt: at('17:15').toISOString(), expiresAt: at('17:45').toISOString() },
      });

      vi.setSystemTime(at('17:20'));
      const { body: second } = await postPayment(cash).send(input).expect(201);
      expect(second).toMatchObject({
        amount: '1.25',
        method: 'cash',
        status: 'confirmed',
        session: { ...first.session, expiresAt: at('18:00').toISOString() },
      });
      await postPayment(cash).send(input).expect(409);

      const saved = await dataSource.getRepository(ParkingPayment).find({
        where: { plate: input.plate },
        relations: { payment: true },
        order: { payment: { paidAt: 'ASC' } },
      });
      expect(saved).toEqual(
        [first.id, second.id].map((id) =>
          expect.objectContaining({
            paymentId: id,
            parkingSessionId: first.session.id,
            payment: expect.objectContaining({ method: 'cash', status: 'confirmed', recordedByUserId: null }),
          }),
        ),
      );
      await expect(dataSource.getRepository(Payment).update(first.id, { status: 'pending' })).rejects.toMatchObject({
        driverError: { code: '23514' },
      });
    });
  });

  describe('Restricción por infracciones pendientes', () => {
    const conflict = 'El vehículo tiene infracciones pendientes de pago';
    let infractionType: InfractionType;

    beforeAll(async () => {
      infractionType = await dataSource.manager.save(InfractionType, {
        name: 'Infracción de prueba',
        amount: '20.00',
        active: true,
      });
    });

    beforeEach(() => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('SIMULATE_QR_PAYMENTS', 'false');
    });

    afterEach(() => vi.unstubAllEnvs());

    async function recordInfraction(plate: string) {
      const ticket = await dataSource.manager.save(InfractionTicket, {
        plate,
        vehicleType: VehicleType.Car,
        location: 'Avenida Central',
        issuedAt: new Date(),
      });
      return dataSource.manager.save(Infraction, {
        ticketId: ticket.id,
        infractionTypeId: infractionType.id,
        amount: infractionType.amount,
        status: 'pending',
      });
    }

    it('bloquea nuevas compras por placa hasta pagar o anular todas las infracciones pendientes', async () => {
      const first = await recordInfraction('COMPRAOBSERVADA');
      const second = await recordInfraction('COMPRAOBSERVADA');
      const input = paymentInput('compra-observada', 30);

      for (const path of [cash, qr]) {
        const { body } = await postPayment(path).send(input).expect(409);
        expect(body.message).toBe(conflict);
      }
      expect(await dataSource.manager.countBy(ParkingPayment, { plate: 'COMPRAOBSERVADA' })).toBe(0);

      await http.get('/api/infractions').query({ plate: input.plate }).expect(200);
      await postPayment('/api/payments/infractions/cash')
        .send({ infractionIds: [first.id] })
        .expect(201);
      const { body } = await postPayment(qr).send(input).expect(409);
      expect(body.message).toBe(conflict);
      await http.patch(`/api/infractions/${second.id}/cancel`).send({ reason: 'Error en la boleta.' }).expect(200);

      await postPayment(cash).send(input).expect(201);
      await postPayment(qr).send(input).expect(201);
    });

    it('bloquea ampliaciones y confirmaciones nuevas sin afectar la sesión ni los reintentos', async () => {
      const input = paymentInput('AMPLIACIONOBSERVADA', 30);
      const cashKey = randomUUID();
      const qrKey = randomUUID();
      const { body: paid } = await postPayment(cash, cashKey).send(input).expect(201);
      const { body: pendingQr } = await postPayment(qr, qrKey).send(input).expect(201);
      await recordInfraction(input.plate);

      for (const path of [cash, qr]) {
        const { body } = await postPayment(path).send(input).expect(409);
        expect(body.message).toBe(conflict);
      }
      await expect(paymentsService.confirmQrPayment(pendingQr.id)).rejects.toMatchObject({
        status: 409,
        message: conflict,
      });
      await postPayment(cash, cashKey).send(input).expect(201, paid);
      await postPayment(qr, qrKey).send(input).expect(201, pendingQr);

      const { body } = await http.get(verification).query({ plate: input.plate }).expect(200);
      expect(body.session).toMatchObject(paid.session);
      expect(await dataSource.manager.countBy(ParkingPayment, { plate: input.plate })).toBe(2);
    });
  });

  it.each([cash, qr])('exige una clave UUID v4 para %s', async (path) => {
    const input = paymentInput('NO-KEY');
    await http.post(path).send(input).expect(400);
    await postPayment(path, 'invalid').send(input).expect(400);
  });

  it.each([
    ['11:45', 270, '11.25'],
    ['17:15', 60, '2.50'],
    ['17:45', 30, '1.25'],
    ['17:51', 30, '1.25'],
    ['17:59', 30, '1.25'],
  ])(
    'ofrece y cobra el último bloque completo con vigencia hasta el cierre a las %s',
    async (time, durationMinutes, amount) => {
      vi.setSystemTime(at(time));
      const input = paymentInput(`CLOSE${time.replace(':', '')}`, durationMinutes);
      const { body } = await getOptions().expect(200);
      expect(body).toEqual(
        Array.from({ length: durationMinutes / 30 }, (_, index) => ({
          durationMinutes: (index + 1) * 30,
          amount: ((index + 1) * 1.25).toFixed(2),
        })),
      );
      const result = await createCash(input, controller.id);
      expect(result).toMatchObject({
        amount,
        session: { startsAt: at(time), expiresAt: at('18:00') },
      });
      await expect(
        dataSource.getRepository(ParkingPayment).findOneByOrFail({ paymentId: result.id }),
      ).resolves.toMatchObject({ durationMinutes, intervalMinutes: 30 });
    },
  );

  it('ofrece un solo bloque a las 17:30 y permite comprarlo hasta las 18:00', async () => {
    vi.setSystemTime(at('17:30'));
    await getOptions().expect(200, [{ durationMinutes: 30, amount: '1.25' }]);
    await postPayment(qr).send(paymentInput('EXACT', 60)).expect(409);
    await expect(createCash(paymentInput('EXACT', 30), controller.id)).resolves.toMatchObject({
      amount: '1.25',
      session: { expiresAt: at('18:00') },
    });
  });

  it('ofrece los bloques restantes de una sesión desde cualquier tramo habilitado', async () => {
    vi.setSystemTime(at('17:15'));
    const input = paymentInput('EXTENDCLOSE', 30);
    const original = await createCash(input, controller.id);
    vi.setSystemTime(at('17:20'));
    const closing = at('18:00').toISOString();
    const otherPurchase = { ...input, parkingSegmentId: otherSegment.id };
    const remaining = [{ durationMinutes: 30, amount: '1.25' }];
    await getOptions().query({ plate: input.plate }).expect(200, remaining);
    await getOptions(otherSegment.id).query({ plate: 'extend-close' }).expect(200, remaining);
    const { body } = await postPayment(qr).send(otherPurchase).expect(201);
    expect(body).toMatchObject({ amount: '1.25', quotedExpiresAt: closing });
    vi.setSystemTime(at('17:25'));
    await expect(paymentsService.confirmQrPayment(body.id)).resolves.toMatchObject({
      status: 'confirmed',
      session: { id: original.session.id, startsAt: original.session.startsAt, expiresAt: at('18:00') },
    });
    const options = [
      { durationMinutes: 30, amount: '1.25' },
      { durationMinutes: 60, amount: '2.50' },
    ];
    await getOptions().expect(200, options);
    await getOptions(otherSegment.id).query({ plate: input.plate }).expect(200, []);
    await postPayment(qr).send(input).expect(409);
    await expect(createCash(input, controller.id)).rejects.toMatchObject({ status: 409 });
    expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: input.plate })).toBe(2);
  });

  it.each([
    ['18:00', '18'],
    ['12:00', '18'],
    ['13:30', '18'],
    ['11:45', '19'],
    ['11:45', '22'],
  ])('bloquea opciones y compras a las %s del día %s sin cobro', async (time, day) => {
    vi.setSystemTime(at(time, day));
    await getOptions().expect(200, []);
    const input = paymentInput('OUTSIDE', 30);
    await postPayment(qr).send(input).expect(409);
    await expect(createCash(input, controller.id)).rejects.toMatchObject({ status: 409 });
  });

  it('usa el cierre del sábado y exige un tramo activo', async () => {
    vi.setSystemTime(at('11:45', '21'));
    await getOptions().expect(200, [{ durationMinutes: 30, amount: '1.25' }]);
    const input = paymentInput('SATURDAY', 30);
    const { body } = await postPayment(qr).send(input).expect(201);
    await expect(paymentsService.confirmQrPayment(body.id)).resolves.toMatchObject({
      amount: '1.25',
      session: { expiresAt: at('12:00', '21') },
    });
    const segments = dataSource.getRepository(ParkingSegment);
    await segments.update(otherSegment.id, { active: false });
    try {
      await http.get(`/api/parking/segments/${otherSegment.id}/options`).expect(404);
      await postPayment(qr)
        .send({ ...input, parkingSegmentId: otherSegment.id })
        .expect(404);
    } finally {
      await segments.update(otherSegment.id, { active: true });
    }
  });

  it('permite confirmar un QR previo a la desactivación y conserva las sesiones pagadas', async () => {
    const input = { ...paymentInput('QRINACTIVE', 30), parkingSegmentId: otherSegment.id };
    const paid = await createCash({ ...input, plate: 'PAIDINACTIVE' }, controller.id);
    const { body } = await postPayment(qr).send(input).expect(201);
    const segments = dataSource.getRepository(ParkingSegment);
    await segments.update(otherSegment.id, { active: false });
    try {
      const newPurchase = { ...input, plate: 'NEWINACTIVE' };
      await http.get(`/api/parking/segments/${otherSegment.id}/options`).expect(404);
      await postPayment(qr).send(newPurchase).expect(404);
      await expect(createCash(newPurchase, controller.id)).rejects.toMatchObject({ status: 404 });

      vi.setSystemTime(at('10:05'));
      const confirmed = await paymentsService.confirmQrPayment(body.id);
      expect(confirmed).toMatchObject({
        status: 'confirmed',
        session: { startsAt: at('10:05'), expiresAt: at('10:35') },
      });
      await expect(paymentsService.confirmQrPayment(body.id)).resolves.toEqual(confirmed);
      await expect(paymentsService.getStatus(paid.id)).resolves.toMatchObject({
        status: 'confirmed',
        session: paid.session,
      });
    } finally {
      await segments.update(otherSegment.id, { active: true });
    }
  });

  it('rechaza el QR si se elimina el tramo antes de guardar la intención', async () => {
    const segments = dataSource.getRepository(ParkingSegment);
    const temporarySegment = await segments.save({
      code: 'TR-DELETED',
      streetName: 'Calle temporal',
      reference: 'Cruce de prueba',
      active: true,
    });
    const input = { ...paymentInput('QRDELETED'), parkingSegmentId: temporarySegment.id };
    let failedPaymentId: string | undefined;
    const removeBeforeInsert: EntitySubscriberInterface<ParkingPayment> = {
      listenTo: () => ParkingPayment,
      async beforeInsert({ entity }) {
        if (entity.parkingSegmentId === temporarySegment.id) {
          failedPaymentId = entity.paymentId;
          await segments.delete(temporarySegment.id);
        }
      },
    };
    dataSource.subscribers.push(removeBeforeInsert);
    try {
      await postPayment(qr).send(input).expect(404);
      expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: input.plate })).toBe(0);
      expect(failedPaymentId).toEqual(expect.any(String));
      expect(await dataSource.getRepository(Payment).findOneBy({ id: failedPaymentId })).toBeNull();
    } finally {
      dataSource.subscribers.splice(dataSource.subscribers.indexOf(removeBeforeInsert), 1);
    }
  });

  it('recalcula las opciones al cambiar el horario y rechaza un QR con otro cierre', async () => {
    vi.setSystemTime(at('17:51'));
    const paid = await createCash(paymentInput('PAIDCLOSE', 30), controller.id);
    const existing = await postPayment(qr).send(paymentInput('OLDCLOSE', 30)).expect(201);
    const schedules = dataSource.getRepository(ParkingSchedule);
    const afternoon = { dayOfWeek: 3, startTime: '14:00' };
    await schedules.update(afternoon, { endTime: '18:15' });
    try {
      await expect(paymentsService.getStatus(paid.id)).resolves.toMatchObject({
        amount: paid.amount,
        session: paid.session,
      });
      await expect(paymentsService.confirmQrPayment(existing.body.id)).rejects.toMatchObject({ status: 409 });
      vi.setSystemTime(at('08:00'));
      const { body } = await getOptions().expect(200);
      expect(body).toHaveLength(17);
      expect(body.at(-1)).toEqual({
        durationMinutes: 510,
        amount: '21.25',
      });
      const extendedDay = await postPayment(qr).send(paymentInput('LONGDAY', 510)).expect(201);
      expect(extendedDay.body).toMatchObject({
        amount: '21.25',
        quotedExpiresAt: at('18:15').toISOString(),
      });
      await postPayment(qr).send(paymentInput('TOOLONG', 540)).expect(409);
      vi.setSystemTime(at('18:05'));
      await expect(createCash(paymentInput('NEWCLOSE', 30), controller.id)).resolves.toMatchObject({
        amount: '1.25',
        session: { expiresAt: at('18:15') },
      });
    } finally {
      await schedules.update(afternoon, { endTime: '18:00' });
    }
  });

  it('exige bloques válidos y rechaza el tipo anterior, importes y vencimientos del cliente', async () => {
    vi.setSystemTime(at('17:51'));
    const input = paymentInput('INVALID', 30);
    const legacyInput = { ...input, type: 'until_close' };
    for (const invalid of [
      { ...input, durationMinutes: undefined },
      { ...input, durationMinutes: 29 },
      { ...input, durationMinutes: 31 },
      { ...input, durationMinutes: 0 },
      { ...input, durationMinutes: 1.5 },
      legacyInput,
      { ...input, amount: '0.01' },
      { ...input, expiresAt: at('18:30') },
    ]) {
      await postPayment(qr).send(invalid).expect(400);
    }
    await expect(createCash(legacyInput, controller.id)).rejects.toMatchObject({ status: 400 });
  });

  it('confirma un QR con el mismo cierre cotizado y conserva la idempotencia', async () => {
    vi.setSystemTime(at('17:51'));
    const { body } = await postPayment(qr).send(paymentInput('QRCLOSE', 30)).expect(201);
    expect(body).toMatchObject({
      status: 'pending',
      amount: '1.25',
      quotedExpiresAt: at('18:00').toISOString(),
      session: null,
    });
    const pending = await http.get(`/api/payments/${body.id}`).expect(200);
    expect(pending.body.quotedExpiresAt).toBe(at('18:00').toISOString());
    await expect(
      dataSource.getRepository(ParkingPayment).findOneByOrFail({ paymentId: body.id }),
    ).resolves.toMatchObject({ durationMinutes: 30, intervalMinutes: 30, quotedExpiresAt: at('18:00') });
    vi.setSystemTime(at('17:59'));
    const confirmed = await paymentsService.confirmQrPayment(body.id);
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      amount: '1.25',
      session: { startsAt: at('17:59'), expiresAt: at('18:00') },
    });
    vi.setSystemTime(at('18:00'));
    await expect(paymentsService.confirmQrPayment(body.id)).resolves.toEqual(confirmed);
  });

  it('conserva el bloque cotizado para decidir si un QR al cierre aún puede activarse', async () => {
    vi.setSystemTime(at('17:15'));
    const first = await postPayment(qr).send(paymentInput('QRONTIME', 60)).expect(201);
    const second = await postPayment(qr).send(paymentInput('QRTOOLATE', 60)).expect(201);
    const rates = dataSource.getRepository(ParkingRate);
    await rates.update(1, { intervalMinutes: 60 });
    try {
      vi.setSystemTime(at('17:20'));
      await expect(paymentsService.confirmQrPayment(first.body.id)).resolves.toMatchObject({
        status: 'confirmed',
        amount: '2.50',
        session: { startsAt: at('17:20'), expiresAt: at('18:00') },
      });
      vi.setSystemTime(at('17:31'));
      await expect(paymentsService.confirmQrPayment(second.body.id)).rejects.toMatchObject({
        status: 409,
      });
    } finally {
      await rates.update(1, { intervalMinutes: 30 });
    }
  });

  it.each([
    ['17:15', 60, '17:31', '18', 'bloques distintos'],
    ['11:45', 270, '12:01', '18', 'pausa'],
    ['17:51', 30, '18:00', '18', 'cierre'],
    ['17:51', 30, '11:51', '21', 'otro día cobrable'],
  ])(
    'deja pendiente el QR de las %s por %i minutos al confirmar a las %s del día %s (%s)',
    async (start, durationMinutes, end, day) => {
      vi.setSystemTime(at(start));
      const { body } = await postPayment(qr).send(paymentInput('QRLATE', durationMinutes)).expect(201);
      vi.setSystemTime(at(end, day));
      await expect(paymentsService.confirmQrPayment(body.id)).rejects.toMatchObject({ status: 409 });
      await expect(paymentsService.getStatus(body.id)).resolves.toMatchObject({
        status: 'pending',
        amount: body.amount,
        session: null,
      });
    },
  );

  it('deja pendiente un QR cotizado por bloques completos si ahora requiere recorte', async () => {
    vi.setSystemTime(at('17:00'));
    const { body } = await postPayment(qr).send(paymentInput('BLOCKLATE', 60)).expect(201);
    vi.setSystemTime(at('17:15'));
    await expect(paymentsService.confirmQrPayment(body.id)).rejects.toMatchObject({
      status: 409,
    });
    await expect(paymentsService.getStatus(body.id)).resolves.toMatchObject({
      status: 'pending',
      session: null,
    });
  });

  it('rechaza el QR por bloques en otra fecha local aunque coincida la fecha UTC', async () => {
    const schedules = dataSource.getRepository(ParkingSchedule);
    const fridayNight = {
      dayOfWeek: 5,
      startTime: '22:00',
      endTime: '23:30',
    };
    await schedules.insert(fridayNight);
    try {
      vi.setSystemTime(at('22:00', '20'));
      const { body } = await postPayment(qr).send(paymentInput('BLOCKNEXTDAY', 30)).expect(201);
      vi.setSystemTime(at('08:00', '21'));
      await expect(paymentsService.confirmQrPayment(body.id)).rejects.toMatchObject({
        status: 409,
      });
      await expect(paymentsService.getStatus(body.id)).resolves.toMatchObject({
        status: 'pending',
        session: null,
      });
    } finally {
      await schedules.delete(fridayNight);
    }
  });

  it('aplica el importe y los minutos nuevos solo a las cotizaciones nuevas', async () => {
    vi.setSystemTime(at('11:00'));
    const { body } = await postPayment(qr).send(paymentInput('BLOCKPRICE')).expect(201);
    const rates = dataSource.getRepository(ParkingRate);
    await rates.update(1, { amount: '2.00', intervalMinutes: 45 });
    try {
      vi.setSystemTime(at('11:30'));
      const options = await getOptions().expect(200);
      expect(options.body[0]).toEqual({
        durationMinutes: 45,
        amount: '2.00',
      });
      await postPayment(qr).send(paymentInput('OLDMINUTES')).expect(400);
      await expect(paymentsService.confirmQrPayment(body.id)).resolves.toMatchObject({
        status: 'confirmed',
        amount: '5.00',
        session: { startsAt: at('11:30'), expiresAt: at('15:30') },
      });
      await expect(createCash(paymentInput('CASHPRICE', 135), controller.id)).resolves.toMatchObject({
        amount: '6.00',
        session: { startsAt: at('11:30'), expiresAt: at('15:45') },
      });
    } finally {
      await rates.update(1, { amount: '1.25', intervalMinutes: 30 });
    }
  });

  it('impide insertar una segunda tarifa general', async () => {
    const rates = dataSource.getRepository(ParkingRate);
    const values = { amount: '2.00', intervalMinutes: 45 };
    await expect(rates.insert(values)).rejects.toMatchObject({
      driverError: { code: '23505' },
    });
    await expect(rates.insert({ id: 2, ...values })).rejects.toMatchObject({
      driverError: { code: '23514' },
    });
  });

  it('ofrece todos los bloques hasta el cierre aunque su importe supere el de un bloque máximo', async () => {
    const rates = dataSource.getRepository(ParkingRate);
    await rates.update(1, { amount: '99999999.99' });
    try {
      vi.setSystemTime(at('17:15'));
      const { body } = await getOptions().expect(200);
      expect(body.at(-1)).toEqual({
        durationMinutes: 60,
        amount: '199999999.98',
      });
      const payment = await postPayment(qr).send(paymentInput('HIGHAMOUNT', 60)).expect(201);
      expect(payment.body.amount).toBe('199999999.98');
    } finally {
      await rates.update(1, { amount: '1.25' });
    }
  });

  it('acumula el efectivo y la confirmación de un QR de distintos tramos en una sola sesión', async () => {
    const input = paymentInput('MIXEDPAYMENT');
    const { body } = await postPayment(qr)
      .send({ ...input, parkingSegmentId: otherSegment.id })
      .expect(201);
    const [cashPayment, qrPayment] = await Promise.all([
      createCash(input, controller.id),
      paymentsService.confirmQrPayment(body.id),
    ]);
    expect(qrPayment.session?.id).toBe(cashPayment.session.id);
    const { body: verified } = await http.get(verification).query({ plate: input.plate }).expect(200);
    expect(verified.session).toMatchObject({ id: cashPayment.session.id, expiresAt: at('16:00').toISOString() });
    expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(1);
    expect(await dataSource.getRepository(ParkingPayment).countBy({ parkingSessionId: cashPayment.session.id })).toBe(
      2,
    );
  });

  it('confirma dos QR simultáneos de distintos tramos en la misma sesión si caben los minutos', async () => {
    const input = paymentInput('QRMULTIPLE');
    const [{ body: first }, { body: second }] = await Promise.all([
      postPayment(qr)
        .send({ ...input, parkingSegmentId: otherSegment.id })
        .expect(201),
      postPayment(qr).send(input).expect(201),
    ]);
    expect(first.id).not.toBe(second.id);
    expect(first.status).toBe('pending');
    expect(second.status).toBe('pending');

    const [one, two] = await Promise.all([
      paymentsService.confirmQrPayment(first.id),
      paymentsService.confirmQrPayment(second.id),
    ]);
    const session = await dataSource.getRepository(ParkingSession).findOneByOrFail({ plate: input.plate });
    expect(session.expiresAt).toEqual(at('16:00'));
    expect(one).toMatchObject({ status: 'confirmed', session: { id: session.id } });
    expect(two).toMatchObject({ status: 'confirmed', session: { id: session.id } });
    expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(1);
  });

  it('deja pendiente el segundo QR simultáneo si se agota el tiempo hasta el cierre', async () => {
    vi.setSystemTime(at('17:00'));
    const input = paymentInput('QRFULL', 60);
    const [{ body: first }, { body: second }] = await Promise.all([
      postPayment(qr)
        .send({ ...input, parkingSegmentId: otherSegment.id })
        .expect(201),
      postPayment(qr).send(input).expect(201),
    ]);
    const results = await Promise.allSettled([
      paymentsService.confirmQrPayment(first.id),
      paymentsService.confirmQrPayment(second.id),
    ]);
    expect(results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: 'fulfilled', value: expect.objectContaining({ status: 'confirmed' }) }),
        expect.objectContaining({ status: 'rejected', reason: expect.objectContaining({ status: 409 }) }),
      ]),
    );
    const payments = dataSource.getRepository(ParkingPayment);
    const scope = { plate: input.plate };
    expect(await payments.countBy({ ...scope, payment: { status: 'confirmed' } })).toBe(1);
    expect(await payments.countBy({ ...scope, payment: { status: 'pending' }, parkingSessionId: IsNull() })).toBe(1);
    expect(await dataSource.getRepository(ParkingSession).countBy(scope)).toBe(1);
  });

  it('mantiene la sesión durante la intención QR y amplía una sola vez al confirmar, saltando la pausa', async () => {
    vi.setSystemTime(at('11:30'));
    const input = paymentInput('QREXTEND', 30);
    const original = await createCash(input, controller.id);
    expect(original.session.expiresAt).toEqual(at('12:00'));

    vi.setSystemTime(at('11:45'));
    const { body } = await postPayment(qr)
      .send({ ...input, parkingSegmentId: otherSegment.id })
      .expect(201);
    expect(body).toMatchObject({ status: 'pending', quotedExpiresAt: null, session: null });
    await expect(paymentsService.getStatus(original.id)).resolves.toMatchObject({ session: original.session });

    vi.setSystemTime(at('11:50'));
    const [confirmed, retried] = await Promise.all([
      paymentsService.confirmQrPayment(body.id),
      paymentsService.confirmQrPayment(body.id),
    ]);
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      amount: '1.25',
      session: { id: original.session.id, startsAt: original.session.startsAt, expiresAt: at('14:30') },
    });
    expect(retried).toEqual(confirmed);
    await expect(paymentsService.getStatus(original.id)).resolves.toMatchObject({ session: confirmed.session });
    await expect(
      dataSource.getRepository(ParkingPayment).findOneOrFail({
        where: { paymentId: body.id },
        relations: { payment: true },
      }),
    ).resolves.toMatchObject({
      payment: { paidAt: at('11:50') },
      parkingSegmentId: otherSegment.id,
      parkingSessionId: original.session.id,
    });
    expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(1);
    expect(await dataSource.getRepository(ParkingPayment).countBy({ parkingSessionId: original.session.id })).toBe(2);
  });

  it('crea una sesión desde la confirmación QR si la anterior venció después de cotizar', async () => {
    const input = paymentInput('QREXPIRED', 30);
    const original = await createCash(input, controller.id);
    const { body } = await postPayment(qr)
      .send({ ...input, parkingSegmentId: otherSegment.id })
      .expect(201);
    vi.setSystemTime(at('10:35'));
    const confirmed = await paymentsService.confirmQrPayment(body.id);
    expect(confirmed.session).toEqual({ id: expect.any(Number), startsAt: at('10:35'), expiresAt: at('11:05') });
    expect(confirmed.session?.id).not.toBe(original.session.id);
    await expect(paymentsService.getStatus(original.id)).resolves.toMatchObject({ session: original.session });
    expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(2);
  });

  it('limita la consulta y confirmación de parqueo a pagos con propósito parking', async () => {
    const payment = await dataSource.getRepository(Payment).save({
      idempotencyKey: randomUUID(),
      purpose: 'infraction',
      amount: '5.00',
      method: 'qr',
      status: 'pending',
    });

    await http.get(`/api/payments/${payment.id}`).expect(404);
    await expect(paymentsService.confirmQrPayment(payment.id)).rejects.toMatchObject({ status: 404 });
  });

  it('deduplica la creación y la confirmación de un QR con solicitudes simultáneas', async () => {
    const key = randomUUID();
    const input = paymentInput('qr-test');
    const [{ body }, { body: repeat }] = await Promise.all([
      postPayment(qr, key).send(input).expect(201),
      postPayment(qr, key).send(input).expect(201),
    ]);
    expect(body).toEqual({
      id: expect.any(String),
      amount: '5.00',
      status: 'pending',
      quotedExpiresAt: null,
      session: null,
      qr: null,
    });
    expect(body.id).not.toBe(key);
    expect(repeat).toEqual(body);
    await http.get(`/api/payments/${body.id}`).expect(200, {
      id: body.id,
      amount: '5.00',
      status: 'pending',
      quotedExpiresAt: null,
      session: null,
    });
    await http.get('/api/payments/invalid').expect(400);
    expect(await dataSource.getRepository(ParkingSession).countBy({ plate: 'QRTEST' })).toBe(0);
    const [confirmed, retried] = await Promise.all([
      paymentsService.confirmQrPayment(body.id),
      paymentsService.confirmQrPayment(body.id),
    ]);
    const { body: replay } = await postPayment(qr, key).send(input).expect(201);
    const { body: status } = await http.get(`/api/payments/${body.id}`).expect(200);
    expect(replay).toEqual({ ...status, status: 'confirmed', qr: null });
    expect(await dataSource.getRepository(ParkingPayment).countBy({ plate: 'QRTEST' })).toBe(1);
    expect(confirmed).toMatchObject({
      status: 'confirmed',
      session: { expiresAt: at('12:00') },
    });
    expect(retried).toEqual(confirmed);
    const payment = await dataSource.getRepository(ParkingPayment).findOneOrFail({
      where: { paymentId: body.id },
      relations: { payment: true },
    });
    expect(payment).toMatchObject({
      plate: 'QRTEST',
      parkingSessionId: confirmed.session?.id,
      payment: { purpose: 'parking', method: 'qr', recordedByUserId: null },
    });
    expect(await dataSource.getRepository(ParkingSession).countBy({ plate: 'QRTEST' })).toBe(1);
  });

  it('revierte la sesión y la confirmación QR si falla la transacción', async () => {
    const input = paymentInput('QRROLLBACK');
    const { body } = await postPayment(qr).send(input).expect(201);
    const failure: EntitySubscriberInterface<ParkingPayment> = {
      listenTo: () => ParkingPayment,
      async afterUpdate({ entity, manager }) {
        if (!entity?.parkingSessionId) return;
        const parkingPayment = await manager.findOneByOrFail(ParkingPayment, { paymentId: body.id });
        const payment = await manager.findOneByOrFail(Payment, { id: body.id });
        expect(payment).toMatchObject({ status: 'confirmed', paidAt: expect.any(Date) });
        const session = await manager.findOneByOrFail(ParkingSession, { plate: input.plate });
        expect(session.id).toBe(parkingPayment.parkingSessionId);
        throw new Error('Fallo después de confirmar el QR');
      },
    };
    dataSource.subscribers.push(failure);
    try {
      await expect(paymentsService.confirmQrPayment(body.id)).rejects.toThrow('Fallo después de confirmar el QR');
      await expect(paymentsService.getStatus(body.id)).resolves.toMatchObject({ status: 'pending', session: null });
      expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(0);
    } finally {
      dataSource.subscribers.splice(dataSource.subscribers.indexOf(failure), 1);
    }
    await expect(paymentsService.confirmQrPayment(body.id)).resolves.toMatchObject({ status: 'confirmed' });
  });

  describe('Simulación de pagos QR', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    it.each([
      ['development', undefined],
      ['development', 'false'],
      ['production', 'true'],
      ['test', 'true'],
    ])('mantiene el QR pendiente con NODE_ENV=%s y SIMULATE_QR_PAYMENTS=%s', async (environment, flag) => {
      vi.stubEnv('NODE_ENV', environment);
      vi.stubEnv('SIMULATE_QR_PAYMENTS', flag);
      const confirm = vi.spyOn(paymentsService, 'confirmQrPayment');
      const { body } = await postPayment(qr).send(paymentInput('QRSIMOFF')).expect(201);

      await vi.advanceTimersByTimeAsync(3000);

      expect(confirm).not.toHaveBeenCalled();
      const status = await http.get(`/api/payments/${body.id}`).expect(200);
      expect(status.body).toMatchObject({ status: 'pending', session: null });
    });

    it('confirma el QR después de tres segundos y expone la sesión en la consulta', async () => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('SIMULATE_QR_PAYMENTS', 'true');
      const confirm = vi.spyOn(paymentsService, 'confirmQrPayment');
      const input = paymentInput('QRSIMON', 30);
      const { body } = await postPayment(qr).send(input).expect(201);
      expect(body).toMatchObject({ status: 'pending', session: null, qr: null });
      const statusUrl = `/api/payments/${body.id}`;

      await vi.advanceTimersByTimeAsync(2999);
      const pending = await http.get(statusUrl).expect('Cache-Control', 'no-store').expect(200);
      expect(pending.body).toMatchObject({ status: 'pending', session: null });
      expect(confirm).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(confirm).toHaveBeenCalledExactlyOnceWith(body.id);
      await expect(confirm.mock.results[0].value).resolves.toMatchObject({ status: 'confirmed' });
      const confirmed = await http.get(statusUrl).expect('Cache-Control', 'no-store').expect(200);
      expect(confirmed.body).toMatchObject({
        status: 'confirmed',
        session: { id: expect.any(Number), startsAt: new Date().toISOString() },
      });
      expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(1);
    });

    it('mantiene pendiente un QR cuando el intento automático llega después del cierre', async () => {
      vi.stubEnv('NODE_ENV', 'development');
      vi.stubEnv('SIMULATE_QR_PAYMENTS', 'true');
      vi.setSystemTime(at('18:00').getTime() - 2000);
      const confirm = vi.spyOn(paymentsService, 'confirmQrPayment');
      const input = paymentInput('QRSIMLATE', 30);
      const { body } = await postPayment(qr).send(input).expect(201);

      await vi.advanceTimersByTimeAsync(3000);

      expect(confirm).toHaveBeenCalledExactlyOnceWith(body.id);
      await expect(confirm.mock.results[0].value).rejects.toMatchObject({ status: 409 });
      const status = await http.get(`/api/payments/${body.id}`).expect(200);
      expect(status.body).toMatchObject({ status: 'pending', session: null });
      expect(await dataSource.getRepository(ParkingSession).countBy({ plate: input.plate })).toBe(0);
    });
  });

  it('documenta la verificación, las opciones por bloques y los pagos en Swagger', () => {
    const { paths, components } = SwaggerModule.createDocument(app, new DocumentBuilder().build());
    expect(paths[verification].get?.parameters).toEqual([
      expect.objectContaining({ name: 'plate', in: 'query', required: true }),
    ]);
    expect(components?.schemas?.ParkingVerificationDto).toHaveProperty('required', ['plate', 'session']);
    expect(components?.schemas?.ParkingVerificationSessionDto).not.toHaveProperty('properties.segment');
    expect(components?.schemas?.ParkingVerificationDto).toMatchObject({
      properties: {
        session: {
          oneOf: [{ $ref: '#/components/schemas/ParkingVerificationSessionDto' }, { nullable: true }],
        },
      },
    });
    expect(paths['/api/parking/segments/{id}/monitoring']).toBeUndefined();
    expect(paths['/api/parking/segments/by-code/{code}'].get?.parameters).toEqual([
      expect.objectContaining({ name: 'code', in: 'path', required: true, schema: { type: 'string' } }),
    ]);
    for (const path of [cash, qr]) {
      expect(paths[path].post?.parameters).toContainEqual(
        expect.objectContaining({ in: 'header', name: 'Idempotency-Key', required: true }),
      );
    }
    expect(paths[cash].post).toMatchObject({
      requestBody: {
        content: { 'application/json': { schema: { $ref: '#/components/schemas/CreateParkingPaymentDto' } } },
      },
      responses: {
        '201': { content: { 'application/json': { schema: { $ref: '#/components/schemas/CashPaymentDto' } } } },
      },
    });
    expect(components?.schemas?.CashPaymentDto).toMatchObject({
      properties: {
        method: { enum: ['cash'] },
        status: { enum: ['confirmed'] },
        session: { $ref: '#/components/schemas/PaymentSessionDto' },
      },
    });
    expect(components?.schemas?.CreateParkingPaymentDto).toMatchObject({
      required: ['plate', 'vehicleType', 'parkingSegmentId', 'durationMinutes'],
      properties: {
        durationMinutes: { minimum: 1 },
      },
    });
    expect(components?.schemas?.CreateParkingPaymentDto).not.toHaveProperty('properties.type');
    expect(components?.schemas?.CreateParkingPaymentDto).not.toHaveProperty('properties.durationMinutes.maximum');
    expect(components?.schemas?.ParkingPurchaseOptionDto).toHaveProperty('properties', {
      durationMinutes: expect.objectContaining({ type: 'integer' }),
      amount: expect.objectContaining({ type: 'string' }),
    });
    expect(components?.schemas?.PaymentStatusDto).toHaveProperty('properties.quotedExpiresAt.nullable', true);
    expect(paths[qr].post?.requestBody).toMatchObject({
      content: {
        'application/json': {
          schema: { $ref: '#/components/schemas/CreateParkingPaymentDto' },
        },
      },
    });
    const options = paths['/api/parking/segments/{id}/options'].get;
    expect(options?.parameters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'id', in: 'path', required: true }),
        expect.objectContaining({ name: 'plate', in: 'query', required: false }),
      ]),
    );
    expect(options?.responses?.['200']).toMatchObject({
      content: {
        'application/json': {
          schema: {
            type: 'array',
            items: { $ref: '#/components/schemas/ParkingPurchaseOptionDto' },
          },
        },
      },
    });
  });
});
