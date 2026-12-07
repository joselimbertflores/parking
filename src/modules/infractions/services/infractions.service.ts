import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { DataSource, In, QueryFailedError } from 'typeorm';
import type { EntityManager } from 'typeorm';
import type { CreateInfractionTicketDto, InfractionLookupQueryDto } from '../dto/infractions.dto.js';
import { Immobilization } from '../entities/immobilizations.entity.js';
import { InfractionPhoto } from '../entities/infraction-photos.entity.js';
import { InfractionTicket } from '../entities/infraction-tickets.entity.js';
import { InfractionType } from '../entities/infraction-types.entity.js';
import { Infraction } from '../entities/infractions.entity.js';
import { cancelSettledImmobilizations } from './immobilization-settlement.js';
import { InfractionPhotosService } from './infraction-photos.service.js';

@Injectable()
export class InfractionsService {
  private readonly logger = new Logger(InfractionsService.name);

  constructor(
    private readonly dataSource: DataSource,
    private readonly photosService: InfractionPhotosService,
  ) {}

  async createTicket(dto: CreateInfractionTicketDto, files: { buffer: Buffer; mimetype: string }[]) {
    const fileNames: string[] = [];
    let readyToCommit = false;

    try {
      return await this.dataSource.transaction(async (manager) => {
        const types = await manager.find(InfractionType, {
          where: { id: In(dto.infractionTypeIds), active: true },
          order: { id: 'ASC' },
        });
        if (types.length !== dto.infractionTypeIds.length) {
          throw new NotFoundException('Uno o más tipos de infracción no existen o están inactivos.');
        }
        const issuedAt = new Date();
        const ticket = await manager.save(
          manager.create(InfractionTicket, {
            plate: dto.plate,
            vehicleType: dto.vehicleType,
            location: dto.location,
            observations: dto.observations ?? null,
            issuedByUserId: null,
            issuedAt,
          }),
        );
        const infractions = await manager.save(
          types.map((type) =>
            manager.create(Infraction, {
              ticketId: ticket.id,
              infractionTypeId: type.id,
              infractionType: type,
              amount: type.amount,
              status: 'pending',
            }),
          ),
        );
        const immobilization = dto.requestImmobilization
          ? await manager.save(
              manager.create(Immobilization, {
                ticketId: ticket.id,
                status: 'pending',
              }),
            )
          : null;

        await this.photosService.save(files, fileNames);
        const photos = await manager.save(
          fileNames.map((fileName) => manager.create(InfractionPhoto, { ticketId: ticket.id, fileName })),
        );
        const result = {
          ...this.toTicketSummary(ticket, infractions),
          issuedByUserId: ticket.issuedByUserId,
          immobilizationId: immobilization?.id ?? null,
          photoUrls: photos.map(({ id }) => this.photosService.imageUrl(id)),
        };
        readyToCommit = true;
        return result;
      });
    } catch (error) {
      const postgresError =
        error instanceof QueryFailedError && error.query === 'COMMIT'
          ? (error.driverError as { code?: string; severity?: string })
          : undefined;
      const code = postgresError?.code;
      // Si el resultado de COMMIT es incierto, se conservan las fotos de la boleta.
      const rejectedCommit = postgresError?.severity === 'ERROR' && code && code !== '40003' && !code.startsWith('08');
      if (!readyToCommit || rejectedCommit) {
        await this.photosService.remove(fileNames);
      } else {
        this.logger.error('No se pudo confirmar el resultado del registro de la boleta.', error);
      }
      throw error;
    }
  }

  async lookup({ plate, ticketId }: InfractionLookupQueryDto) {
    if (!plate && !ticketId) {
      throw new BadRequestException('Indica la placa o el número de boleta.');
    }
    const tickets = await this.dataSource.manager.find(InfractionTicket, {
      where: { ...(plate && { plate }), ...(ticketId && { id: ticketId }) },
      relations: { infractions: { infractionType: true } },
      order: { issuedAt: 'DESC', id: 'DESC', infractions: { id: 'ASC' } },
    });
    if (!tickets.length) return [];

    const photos = await this.dataSource.manager.find(InfractionPhoto, {
      where: { ticketId: In(tickets.map(({ id }) => id)) },
      select: { id: true, ticketId: true },
      order: { id: 'ASC' },
    });
    const photoUrlsByTicket = new Map<number, string[]>();
    for (const photo of photos) {
      const urls = photoUrlsByTicket.get(photo.ticketId) ?? [];
      urls.push(this.photosService.imageUrl(photo.id));
      photoUrlsByTicket.set(photo.ticketId, urls);
    }

    return tickets.map((ticket) => ({
      ...this.toTicketSummary(ticket, ticket.infractions),
      photoUrls: photoUrlsByTicket.get(ticket.id) ?? [],
    }));
  }

  listActiveTypes() {
    return this.dataSource.manager.find(InfractionType, {
      where: { active: true },
      select: { id: true, name: true, amount: true },
      order: { name: 'ASC', id: 'ASC' },
    });
  }

  cancel(id: number, reason: string) {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const infraction = await manager.findOne(Infraction, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!infraction) {
        throw new NotFoundException('No existe la infracción solicitada.');
      }
      if (infraction.status !== 'pending') {
        throw new ConflictException('Solo se pueden anular infracciones pendientes.');
      }
      const cancellation = {
        status: 'cancelled' as const,
        cancelledAt: new Date(),
        cancelledByUserId: null,
        cancellationReason: reason,
      };
      await manager.update(Infraction, id, cancellation);
      await cancelSettledImmobilizations(manager, [infraction.ticketId]);
      const { infractionTypeId, amount } = infraction;
      return { id, infractionTypeId, amount, ...cancellation };
    });
  }

  async listImmobilizations({ pendingReleaseOnly = false } = {}) {
    const query = this.dataSource.manager
      .createQueryBuilder(Immobilization, 'immobilization')
      .innerJoinAndSelect('immobilization.ticket', 'ticket')
      .where({ status: pendingReleaseOnly ? 'immobilized' : In(['pending', 'immobilized']) })
      .orderBy('immobilization.immobilizedAt', 'DESC', 'NULLS FIRST')
      .addOrderBy('immobilization.id', 'DESC');
    if (pendingReleaseOnly) {
      const pending = query
        .subQuery()
        .select('1')
        .from(Infraction, 'infraction')
        .where('infraction.ticketId = immobilization.ticketId')
        .andWhere('infraction.status = :pending', { pending: 'pending' });
      query.andWhere(`NOT EXISTS ${pending.getQuery()}`);
    }
    const immobilizations = await query.getMany();
    return immobilizations.map(({ id, ticketId, status, immobilizedAt, ticket }) => ({
      id,
      ticketId,
      status,
      immobilizedAt,
      plate: ticket.plate,
      vehicleType: ticket.vehicleType,
      location: ticket.location,
      observations: ticket.observations,
    }));
  }

  resolvePendingImmobilization(id: number, status: 'immobilized' | 'not_located') {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const { ticketId, status: currentStatus } = await this.lockImmobilization(manager, id);
      if (currentStatus !== 'pending') {
        throw new ConflictException('La inmovilización ya no está pendiente de engrampe.');
      }
      if (status === 'immobilized') {
        const { plate } = await manager.findOneByOrFail(InfractionTicket, { id: ticketId });
        // Serializa confirmaciones de distintas boletas para la misma placa.
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [`immobilization:${plate}`]);
        if (await manager.existsBy(Immobilization, { status: 'immobilized', ticket: { plate } })) {
          throw new ConflictException('Ya existe una inmovilización física activa para esta placa.');
        }
      }
      const outcome = {
        status,
        immobilizedAt: status === 'immobilized' ? new Date() : null,
        immobilizedByUserId: null,
      };
      await manager.update(Immobilization, id, outcome);
      return { id, ticketId, ...outcome };
    });
  }

  release(id: number) {
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const { ticketId, status } = await this.lockImmobilization(manager, id);
      if (status !== 'immobilized') {
        throw new ConflictException('El vehículo debe estar engrampado para registrar el retiro.');
      }
      if (await manager.existsBy(Infraction, { ticketId, status: 'pending' })) {
        throw new ConflictException('La boleta todavía tiene infracciones pendientes.');
      }
      const release = { status: 'released' as const, releasedAt: new Date(), releasedByUserId: null };
      await manager.update(Immobilization, id, release);
      return { id, ticketId, ...release };
    });
  }

  private async lockImmobilization(manager: EntityManager, id: number) {
    const immobilization = await manager.findOne(Immobilization, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!immobilization) {
      throw new NotFoundException('No existe la inmovilización solicitada.');
    }
    return immobilization;
  }

  private toTicketSummary(
    { id, plate, vehicleType, location, observations, issuedAt }: InfractionTicket,
    infractions: Infraction[],
  ) {
    return {
      id,
      plate,
      vehicleType,
      location,
      observations,
      issuedAt,
      infractions: infractions.map(({ id, infractionTypeId, infractionType, amount, status }) => ({
        id,
        infractionTypeId,
        typeName: infractionType.name,
        amount,
        status,
      })),
    };
  }
}
