import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Immobilization } from './entities/immobilizations.entity.js';
import { InfractionPhoto } from './entities/infraction-photos.entity.js';
import { InfractionTicket } from './entities/infraction-tickets.entity.js';
import { InfractionType } from './entities/infraction-types.entity.js';
import { Infraction } from './entities/infractions.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([InfractionType, InfractionTicket, Infraction, InfractionPhoto, Immobilization])],
})
export class InfractionsModule {}
