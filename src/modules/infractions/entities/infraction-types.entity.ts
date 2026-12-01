import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('infraction_types')
@Check(`"amount" >= 0 AND "amount" <> 'NaN'`)
export class InfractionType {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ unique: true })
  code: string;

  @Column()
  name: string;

  @Column('numeric', { precision: 14, scale: 2 })
  amount: string;

  @Column()
  active: boolean;
}
