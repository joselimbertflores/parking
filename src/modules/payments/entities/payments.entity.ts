import { Check, Column, CreateDateColumn, Entity, Index, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import type { Relation } from 'typeorm';
import { User } from '../../users/entities/users.entity.js';

@Entity('payments')
@Check('"amount" >= 0')
// TODO: Volver a exigir recordedByUserId para los pagos en efectivo al integrar SIAU.
@Check(`"method" <> 'cash' OR "status" = 'confirmed'`)
export class Payment {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid', { unique: true })
  idempotencyKey: string;

  @Column('enum', { enum: ['parking', 'infraction'] })
  purpose: 'parking' | 'infraction';

  // Admite una jornada entera con bloques de un minuto al importe máximo de la tarifa.
  @Column('numeric', { precision: 14, scale: 2 })
  amount: string;

  @Column('enum', { enum: ['cash', 'qr'] })
  method: 'cash' | 'qr';

  @Column('enum', { enum: ['pending', 'confirmed', 'failed'] })
  status: 'pending' | 'confirmed' | 'failed';

  @Index()
  @Column('integer', { nullable: true })
  recordedByUserId: number | null;

  @CreateDateColumn({ type: 'timestamptz' })
  createdAt: Date;

  @Column('timestamptz', { nullable: true })
  paidAt: Date | null;

  @ManyToOne(() => User)
  recordedByUser: Relation<User> | null;
}
