import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  Req,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiForbiddenResponse,
  ApiProduces,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Role } from '../../generated/prisma/client.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { CurrentUser } from '../auth/decorators/current-user.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import { AssistantVoiceService } from './assistant-voice.service.js';
import { AssistantService } from './assistant.service.js';
import {
  ChatRequestDto,
  ChatResponseDto,
  ConfirmActionDto,
  SpeechRequestDto,
  TranscriptionResponseDto,
} from './dto/chat.dto.js';

/** A spoken question: a couple of minutes of compressed audio at most. */
const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

@ApiTags('assistant')
@ApiBearerAuth('access-token')
@Roles(Role.OWNER, Role.DEVELOPER, Role.ACCOUNTANT)
@Controller('assistant')
export class AssistantController {
  constructor(
    private readonly assistant: AssistantService,
    private readonly voice: AssistantVoiceService,
  ) {}

  @Post('chat')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Ask the owner assistant a question',
    description:
      'OWNER/DEVELOPER/ACCOUNTANT. Reads data as the caller. Writes are only proposed (pendingActions) and need /assistant/actions/confirm.',
  })
  @ApiOkResponse({ type: ChatResponseDto })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  chat(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChatRequestDto,
  ): Promise<ChatResponseDto> {
    return this.assistant.chat(user, dto);
  }

  @Post('actions/confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Execute a write the assistant proposed',
    description:
      'Re-checks permissions as the caller. Idempotent: confirming the same proposal twice returns the same record.',
  })
  @ApiForbiddenResponse({ type: ErrorResponseDto })
  confirm(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ConfirmActionDto,
    @Req() req: Request,
  ): Promise<unknown> {
    return this.assistant.confirm(user, dto.token, req.id);
  }

  @Post('transcribe')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_AUDIO_BYTES } }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({
    summary: 'Turn a spoken question into text (ElevenLabs Scribe)',
    description:
      'Audio from the browser recorder (webm/ogg/mp4/wav), up to 10 MB. Language is detected automatically.',
  })
  @ApiOkResponse({ type: TranscriptionResponseDto })
  transcribe(
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<TranscriptionResponseDto> {
    if (!file?.size) {
      throw new BadRequestException({
        code: 'VALIDATION_ERROR',
        message: 'An audio file is required',
      });
    }
    return this.voice.transcribe(
      file.buffer,
      file.mimetype || 'application/octet-stream',
    );
  }

  @Post('speech')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Read a reply aloud (ElevenLabs TTS)',
    description:
      'Returns MP3. Markdown is flattened to speech; the language (ru/tg/uz) is taken from the text.',
  })
  @ApiProduces('audio/mpeg')
  async speech(@Body() dto: SpeechRequestDto): Promise<StreamableFile> {
    const audio = await this.voice.speak(dto.text);
    return new StreamableFile(audio, {
      type: 'audio/mpeg',
      length: audio.length,
    });
  }
}
