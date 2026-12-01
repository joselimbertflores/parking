import { Column, CreateDateColumn, Entity, Index, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { InfractionTicket } from './infraction-tickets.entity.js';

@Entity('infraction_photos')
export class InfractionPhoto {
  @PrimaryGeneratedColumn()
  id: number;

  @Index()
  @Column('integer')
  ticketId: number;

  @Column()
  path: string;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => InfractionTicket, (ticket) => ticket.photos, { nullable: false })
  ticket: Relation<InfractionTicket>;
}
