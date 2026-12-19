import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UysotDataset } from '../../../generated/prisma/client.js';

export class UysotDatasetStatusDto {
  @ApiProperty({ enum: UysotDataset })
  dataset!: UysotDataset;

  @ApiProperty({ description: 'Название выгрузки в Uysot' })
  label!: string;

  @ApiPropertyOptional({ description: 'Имя загруженного файла' })
  fileName?: string;

  @ApiPropertyOptional()
  rowCount?: number;

  @ApiPropertyOptional({ description: 'Когда загружен, ISO 8601' })
  importedAt?: string;

  @ApiPropertyOptional({ description: 'Кто загрузил' })
  importedBy?: string;
}

export class UysotImportedFileDto {
  @ApiProperty()
  fileName!: string;

  @ApiProperty({ enum: UysotDataset })
  dataset!: UysotDataset;

  @ApiProperty()
  label!: string;

  @ApiProperty()
  rowCount!: number;
}

export class UysotImportResponseDto {
  @ApiProperty({ type: [UysotImportedFileDto] })
  imported!: UysotImportedFileDto[];

  @ApiProperty({ type: [UysotDatasetStatusDto] })
  status!: UysotDatasetStatusDto[];
}
