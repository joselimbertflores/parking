import { Check, Column, Entity, Index, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../../users/entities/users.entity.js';
import { InfractionTicket } from './infraction-tickets.entity.js';
import { InfractionType } from './infraction-types.entity.js';

@Entity('infractions')
@Check(`"amount" >= 0 AND "amount" <> 'NaN'`)
export class Infraction {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column('integer')
  ticketId: number;

  @Index()
  @Column('integer')
  infractionTypeId: number;

  @Column('numeric', { precision: 14, scale: 2 })
  amount: string;

  @Column('enum', { enum: ['pending', 'paid', 'cancelled'] })
  status: 'pending' | 'paid' | 'cancelled';

  @Column('timestamptz', { nullable: true })
  cancelledAt: Date | null;

  // TODO: Exigir el funcionario al anular la infracción con SIAU.
  @Index()
  @Column('integer', { nullable: true })
  cancelledByUserId: number | null;

  @Column('text', { nullable: true })
  cancellationReason: string | null;

  @ManyToOne(() => InfractionTicket, (ticket) => ticket.infractions, { nullable: false })
  ticket: Relation<InfractionTicket>;

  @ManyToOne(() => InfractionType, { nullable: false })
  infractionType: Relation<InfractionType>;

  @ManyToOne(() => User)
  cancelledByUser: Relation<User> | null;
}
