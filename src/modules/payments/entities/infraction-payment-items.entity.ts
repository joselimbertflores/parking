import { Check, Column, Entity, Index, ManyToOne, PrimaryColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { Infraction } from '../../infractions/entities/infractions.entity.js';
import { Payment } from './payments.entity.js';

@Entity('infraction_payment_items')
@Check(`"amount" >= 0 AND "amount" <> 'NaN'`)
export class InfractionPaymentItem {
  @PrimaryColumn('uuid')
  paymentId: string;

  @Index()
  @PrimaryColumn('integer')
  infractionId: number;

  @Column('numeric', { precision: 14, scale: 2 })
  amount: string;

  @ManyToOne(() => Payment, { nullable: false })
  payment: Relation<Payment>;

  @ManyToOne(() => Infraction, { nullable: false })
  infraction: Relation<Infraction>;
}
