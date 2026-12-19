import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AppConfigService } from '../../config/app-config.service.js';
import {
  detectVoiceLanguage,
  spokenUnits,
  toSpeechText,
} from './assistant-voice.js';

const ELEVENLABS = 'https://api.elevenlabs.io';

/** ElevenLabs speech-to-text and text-to-speech for the assistant's voice
 * mode. The key never leaves the server; the browser only sends audio and
 * receives audio. */
@Injectable()
export class AssistantVoiceService {
  private readonly logger = new Logger(AssistantVoiceService.name);

  constructor(private readonly config: AppConfigService) {}

  private apiKey(): string {
    const key = this.config.elevenLabsApiKey;
    if (!key) {
      throw new ServiceUnavailableException({
        code: 'ASSISTANT_VOICE_DISABLED',
        message: 'ELEVENLABS_API_KEY is not configured',
      });
    }
    return key;
  }

  async transcribe(
    audio: Buffer,
    mimeType: string,
  ): Promise<{ text: string; language: string | null }> {
    const form = new FormData();
    form.append('model_id', this.config.elevenLabsSttModel);
    form.append(
      'file',
      new Blob([new Uint8Array(audio)], { type: mimeType }),
      'question',
    );
    const res = await this.call('speech-to-text', '/v1/speech-to-text', {
      method: 'POST',
      headers: { 'xi-api-key': this.apiKey() },
      body: form,
    });
    if (!res.ok) throw await this.upstreamError('speech-to-text', res);
    const body = (await res.json()) as {
      text?: string;
      language_code?: string;
    };
    const text = (body.text ?? '').trim();
    if (!text) {
      throw new UnprocessableEntityException({
        code: 'NO_SPEECH',
        message: 'Не удалось разобрать речь',
      });
    }
    return { text, language: body.language_code ?? null };
  }

  /** The reply spoken as MP3. */
  async speak(reply: string): Promise<Buffer> {
    const flat = toSpeechText(reply);
    const language = detectVoiceLanguage(flat);
    const text = spokenUnits(flat, language);
    if (!text) {
      throw new UnprocessableEntityException({
        code: 'VALIDATION_ERROR',
        message: 'Nothing to say',
      });
    }
    const res = await this.call(
      'text-to-speech',
      `/v1/text-to-speech/${encodeURIComponent(this.config.elevenLabsVoiceId)}?output_format=mp3_44100_64`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': this.apiKey(),
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          text,
          model_id: this.config.elevenLabsTtsModel,
          language_code: language,
        }),
      },
    );
    if (!res.ok) throw await this.upstreamError('text-to-speech', res);
    return Buffer.from(await res.arrayBuffer());
  }

  /** A request to ElevenLabs; a network failure or timeout is a 502 like
   * an error answer, never a 500. */
  private async call(
    what: string,
    path: string,
    init: RequestInit,
  ): Promise<Response> {
    try {
      return await fetch(`${ELEVENLABS}${path}`, {
        ...init,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      this.logger.error(`ElevenLabs ${what} unreachable: ${String(error)}`);
      throw new BadGatewayException({
        code: 'ASSISTANT_VOICE_FAILED',
        message: 'Голосовой сервис не ответил, попробуйте ещё раз',
      });
    }
  }

  private async upstreamError(
    what: string,
    res: Response,
  ): Promise<BadGatewayException> {
    const detail = (await res.text().catch(() => '')).slice(0, 500);
    this.logger.error(`ElevenLabs ${what} failed: ${res.status} ${detail}`);
    return new BadGatewayException({
      code: 'ASSISTANT_VOICE_FAILED',
      message: 'Голосовой сервис не ответил, попробуйте ещё раз',
    });
  }
}
