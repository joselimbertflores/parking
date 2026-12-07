import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Repository } from 'typeorm';
import { defaultInfractionPhotosDir } from '../../../config/env.validation.js';
import type { EnvironmentVariables } from '../../../config/env.validation.js';
import { InfractionPhoto } from '../entities/infraction-photos.entity.js';
import { InfractionTicket } from '../entities/infraction-tickets.entity.js';

@Injectable()
export class InfractionPhotosService {
  private readonly logger = new Logger(InfractionPhotosService.name);
  private readonly directory: string;

  constructor(
    private readonly config: ConfigService<EnvironmentVariables>,
    @InjectRepository(InfractionPhoto) private readonly photos: Repository<InfractionPhoto>,
    @InjectRepository(InfractionTicket) private readonly tickets: Repository<InfractionTicket>,
  ) {
    this.directory = resolve(
      process.cwd(),
      config.get('INFRACTION_PHOTOS_DIR', { infer: true }) ?? defaultInfractionPhotosDir,
    );
  }

  imageUrl(id: string) {
    const baseUrl = new URL(this.config.getOrThrow('HOST', { infer: true }));
    const basePath = baseUrl.pathname.replace(/\/+$/, '');
    return `${baseUrl.origin}${basePath}/api/infractions/photos/${id}`;
  }

  async save(files: { buffer: Buffer; mimetype: string }[], fileNames: string[]) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    for (const { buffer, mimetype } of files) {
      const fileName = `${randomUUID()}.${mimetype.slice('image/'.length)}`;
      const file = await open(join(this.directory, fileName), 'wx', 0o600);
      // El archivo ya existe aunque la escritura falle a mitad.
      fileNames.push(fileName);
      try {
        await file.writeFile(buffer);
      } finally {
        await file.close();
      }
    }
  }

  async remove(fileNames: string[]) {
    for (const fileName of fileNames) {
      try {
        await rm(join(this.directory, fileName), { force: true });
      } catch (error) {
        this.logger.error(`No se pudo limpiar la fotografía ${fileName}.`, error);
      }
    }
  }

  async list(ticketId: number) {
    const [ticket] = await this.tickets.find({
      where: { id: ticketId },
      relations: { photos: true },
      select: { id: true, photos: { id: true } },
      order: { photos: { id: 'ASC' } },
    });
    if (!ticket) {
      throw new NotFoundException('No existe la boleta solicitada.');
    }
    return { photoUrls: ticket.photos.map(({ id }) => this.imageUrl(id)) };
  }

  async read(id: string) {
    const photo = await this.photos.findOne({
      where: { id },
      select: { fileName: true },
    });
    const extension = photo?.fileName.match(/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\.(jpeg|png|webp)$/)?.[1];
    if (!photo || !extension) {
      throw new NotFoundException('No existe la fotografía solicitada.');
    }
    try {
      const data = await readFile(join(this.directory, photo.fileName));
      return { data, type: `image/${extension}` };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        throw new NotFoundException('No existe la fotografía solicitada.');
      }
      throw error;
    }
  }
}
