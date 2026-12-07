import { In } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { Immobilization } from '../entities/immobilizations.entity.js';
import { Infraction } from '../entities/infractions.entity.js';

export async function cancelSettledImmobilizations(manager: EntityManager, ticketIds: number[]) {
  // Tras esperar el bloqueo, la consulta siguiente ve las liquidaciones ya confirmadas.
  const immobilizations = await manager.find(Immobilization, {
    select: { id: true },
    where: { ticketId: In(ticketIds), status: 'pending' },
    order: { ticketId: 'ASC' },
    lock: { mode: 'pessimistic_write' },
  });
  if (!immobilizations.length) return;

  const pending = manager
    .createQueryBuilder(Infraction, 'infraction')
    .select('1')
    .where('infraction.ticketId = immobilizations."ticketId"')
    .andWhere('infraction.status = :pending', { pending: 'pending' });
  await manager
    .createQueryBuilder()
    .update(Immobilization)
    .set({ status: 'cancelled' })
    .where({ id: In(immobilizations.map(({ id }) => id)) })
    .andWhere(`NOT EXISTS (${pending.getQuery()})`, pending.getParameters())
    .execute();
}
