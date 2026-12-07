import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, QueryFailedError, Repository } from 'typeorm';
import type { CreateParkingSegmentDto, UpdateParkingSegmentDto } from '../dto/parking-segment.dto.js';
import { ParkingSegment } from '../entities/parking-segments.entity.js';

@Injectable()
export class ParkingSegmentsService {
  constructor(
    @InjectRepository(ParkingSegment)
    private readonly segments: Repository<ParkingSegment>,
  ) {}

  findAll() {
    return this.segments.find({ order: { id: 'ASC' } });
  }

  searchActive(search?: string) {
    if (!search) {
      return this.segments.find({
        where: { active: true },
        order: { streetName: 'ASC' },
      });
    }

    const escapedTerm = search.replace(/[\\%_]/g, '\\$&');
    const pattern = ILike(`%${escapedTerm}%`);

    return this.segments.find({
      where: [
        { active: true, code: pattern },
        { active: true, streetName: pattern },
      ],
      order: { streetName: 'ASC' },
      take: 20,
    });
  }

  async findActiveByCode(code: string) {
    const segment = await this.segments.findOneBy({
      code: code.toUpperCase(),
      active: true,
    });
    if (!segment) {
      throw new NotFoundException('Tramo inexistente o inactivo.');
    }
    return segment;
  }

  async requireActive(id: number, manager = this.segments.manager, lock?: { mode: 'pessimistic_read' }) {
    const segment = await manager.findOne(ParkingSegment, {
      select: { id: true },
      where: { id, active: true },
      lock,
    });
    if (!segment) {
      throw new NotFoundException(`No existe el tramo activo ${id}.`);
    }
  }

  create(dto: CreateParkingSegmentDto) {
    return this.saveSegment(this.segments.create(dto));
  }

  async update(id: number, dto: UpdateParkingSegmentDto) {
    const segment = await this.segments.findOneBy({ id });
    if (!segment) throw new NotFoundException(`No existe el tramo ${id}.`);
    return this.saveSegment(this.segments.merge(segment, dto));
  }

  async remove(id: number) {
    try {
      const result = await this.segments.delete(id);
      if (!result.affected) {
        throw new NotFoundException(`No existe el tramo ${id}.`);
      }
    } catch (error) {
      if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23503') {
        throw new ConflictException('No se puede eliminar un tramo con registros asociados.');
      }
      throw error;
    }
  }

  private async saveSegment(segment: ParkingSegment) {
    try {
      return await this.segments.save(segment);
    } catch (error) {
      if (error instanceof QueryFailedError && (error.driverError as { code?: string }).code === '23505') {
        throw new ConflictException('Ya existe un tramo con ese código.');
      }
      throw error;
    }
  }
}
