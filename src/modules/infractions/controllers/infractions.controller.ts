import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseFilePipeBuilder,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConsumes, ApiOkResponse, ApiOperation, ApiParam, ApiProduces, ApiTags } from '@nestjs/swagger';
import {
  CancelInfractionDto,
  CreateInfractionTicketDto,
  CreateInfractionTicketFormDto,
  InfractionLookupQueryDto,
  InfractionPhotoUrlsDto,
  maxInfractionPhotos,
  OperationalImmobilizationDto,
} from '../dto/infractions.dto.js';
import { InfractionPhotosService } from '../services/infraction-photos.service.js';
import { InfractionsService } from '../services/infractions.service.js';

@ApiTags('Infractions')
@Controller('infractions')
export class InfractionsController {
  constructor(
    private readonly infractionsService: InfractionsService,
    private readonly photosService: InfractionPhotosService,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Consultar boletas por placa o número', description: 'Cada boleta incluye `photoUrls`.' })
  lookup(@Query() query: InfractionLookupQueryDto) {
    return this.infractionsService.lookup(query);
  }

  @Get('types')
  @ApiOperation({ summary: 'Listar tipos de infracción activos' })
  listActiveTypes() {
    return this.infractionsService.listActiveTypes();
  }

  @Post('tickets')
  @UseInterceptors(FilesInterceptor('photos', maxInfractionPhotos, { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Emitir boleta', description: 'Devuelve el número de boleta en `id` y sus `photoUrls`.' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: CreateInfractionTicketFormDto })
  createTicket(
    @Body() dto: CreateInfractionTicketDto,
    @UploadedFiles(
      new ParseFilePipeBuilder()
        .addFileTypeValidator({
          fileType: /^image\/(jpeg|png|webp)$/,
          overrideMimeType: true,
          errorMessage: 'Las fotografías deben tener contenido JPEG, PNG o WebP.',
        })
        .build(),
    )
    files: { buffer: Buffer; mimetype: string }[],
  ) {
    return this.infractionsService.createTicket(dto, files);
  }

  @Get('tickets/:id/photos')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Listar fotos de una boleta' })
  @ApiOkResponse({ type: InfractionPhotoUrlsDto })
  listPhotos(@Param('id', ParseIntPipe) id: number) {
    return this.photosService.list(id);
  }

  @Get('photos/:id')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  @ApiOperation({ summary: 'Descargar foto de infracción' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  @ApiProduces('image/jpeg', 'image/png', 'image/webp')
  @ApiOkResponse({ schema: { type: 'string', format: 'binary' } })
  async readPhoto(@Param('id', ParseUUIDPipe) id: string) {
    const { data, type } = await this.photosService.read(id);
    return new StreamableFile(data, { type });
  }

  @Patch(':id/cancel')
  @ApiOperation({ summary: 'Anular infracción' })
  cancel(@Param('id', ParseIntPipe) id: number, @Body() { reason }: CancelInfractionDto) {
    return this.infractionsService.cancel(id, reason);
  }

  @Get('immobilizations')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Listar engrampes pendientes y activos' })
  @ApiOkResponse({ type: [OperationalImmobilizationDto] })
  listImmobilizations() {
    return this.infractionsService.listImmobilizations();
  }

  @Get('immobilizations/pending-release')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({ summary: 'Listar desengrampes pendientes' })
  @ApiOkResponse({ type: [OperationalImmobilizationDto] })
  listPendingReleases() {
    return this.infractionsService.listImmobilizations({ pendingReleaseOnly: true });
  }

  @Post('immobilizations/:id/confirm')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirmar engrampe' })
  confirmImmobilization(@Param('id', ParseIntPipe) id: number) {
    return this.infractionsService.resolvePendingImmobilization(id, 'immobilized');
  }

  @Post('immobilizations/:id/not-located')
  @HttpCode(200)
  @ApiOperation({ summary: 'Marcar vehículo no localizado' })
  markNotLocated(@Param('id', ParseIntPipe) id: number) {
    return this.infractionsService.resolvePendingImmobilization(id, 'not_located');
  }

  @Post('immobilizations/:id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Confirmar desengrampe' })
  release(@Param('id', ParseIntPipe) id: number) {
    return this.infractionsService.release(id);
  }
}
