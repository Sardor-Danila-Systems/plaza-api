import {
  Controller,
  Get,
  HttpCode,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Role } from '../../generated/prisma/client.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import {
  UysotDatasetStatusDto,
  UysotImportResponseDto,
} from './dto/uysot.dto.js';
import { UysotService } from './uysot.service.js';

/** The four exports together are well under 2 MB; leave room for growth. */
const MAX_FILE_BYTES = 20 * 1024 * 1024;

@ApiTags('uysot')
@ApiBearerAuth('access-token')
@Roles(Role.OWNER, Role.DEVELOPER, Role.ACCOUNTANT)
@ApiForbiddenResponse({ type: ErrorResponseDto })
@Controller('uysot')
export class UysotController {
  constructor(private readonly uysot: UysotService) {}

  @Get('status')
  @ApiOperation({
    summary: 'Which Uysot exports are loaded and when',
  })
  @ApiOkResponse({ type: [UysotDatasetStatusDto] })
  status(): Promise<UysotDatasetStatusDto[]> {
    return this.uysot.status();
  }

  @Post('import')
  @HttpCode(200)
  @UseInterceptors(
    FilesInterceptor('files', 4, { limits: { fileSize: MAX_FILE_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload Uysot Boss Excel exports',
    description:
      'Up to 4 .xlsx files exported from Uysot in Russian: «Список квартир», «Договор», «Платежи», «Задолженность». The kind of each file is recognised from its header row; each replaces the previous copy of that kind.',
  })
  @ApiOkResponse({ type: UysotImportResponseDto })
  @ApiUnprocessableEntityResponse({ type: ErrorResponseDto })
  import(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() files: Express.Multer.File[] | undefined,
  ): Promise<UysotImportResponseDto> {
    return this.uysot.import(user, files ?? []);
  }
}
