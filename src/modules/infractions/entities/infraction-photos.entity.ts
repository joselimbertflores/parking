import { Column, Entity, Index, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { InfractionTicket } from './infraction-tickets.entity.js';

@Entity('infraction_photos')
export class InfractionPhoto {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column('integer')
  ticketId: number;

  @Column({ unique: true })
  fileName: string;

  @ManyToOne(() => InfractionTicket, (ticket) => ticket.photos, { nullable: false })
  ticket: Relation<InfractionTicket>;
}
