import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { InfractionsController } from './controllers/infractions.controller.js';
import { Immobilization } from './entities/immobilizations.entity.js';
import { InfractionPhoto } from './entities/infraction-photos.entity.js';
import { InfractionTicket } from './entities/infraction-tickets.entity.js';
import { InfractionType } from './entities/infraction-types.entity.js';
import { Infraction } from './entities/infractions.entity.js';
import { InfractionPhotosService } from './services/infraction-photos.service.js';
import { InfractionsService } from './services/infractions.service.js';

@Module({
  imports: [
    ConfigModule,
    TypeOrmModule.forFeature([InfractionType, InfractionTicket, Infraction, InfractionPhoto, Immobilization]),
  ],
  controllers: [InfractionsController],
  providers: [InfractionsService, InfractionPhotosService],
})
export class InfractionsModule {}
