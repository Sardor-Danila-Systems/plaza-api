import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { todayInTimezone } from '../../common/date/business-date.util.js';
import { PrismaService } from '../../database/prisma.service.js';
import { Prisma, UysotDataset } from '../../generated/prisma/client.js';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.js';
import {
  UysotDatasetStatusDto,
  UysotImportResponseDto,
} from './dto/uysot.dto.js';
import {
  readUysotWorkbook,
  UYSOT_DATASET_LABELS,
  UysotFileError,
  type ParsedUysotFile,
} from './uysot-parser.js';
import type { UysotData } from './uysot-queries.js';

/** Uysot Boss works in Uzbekistan time; "this month" is counted there. */
export const UYSOT_TIMEZONE = 'Asia/Tashkent';

const ORDER: UysotDataset[] = [
  UysotDataset.FLATS,
  UysotDataset.CONTRACTS,
  UysotDataset.PAYMENTS,
  UysotDataset.DEBTS,
];

export interface UploadedSheet {
  originalname: string;
  buffer: Buffer;
}

export interface UysotLoaded {
  data: UysotData;
  /** When each export was uploaded (ISO), or null if it never was. */
  asOf: Record<UysotDataset, string | null>;
  today: string;
}

/**
 * Keeps the latest copy of each Uysot export and serves it to the
 * assistant. Rows are cached in memory per snapshot id, so a question costs
 * one small query unless someone uploaded a newer file.
 */
@Injectable()
export class UysotService {
  private readonly cache = new Map<
    UysotDataset,
    { id: string; rows: unknown[] }
  >();

  constructor(private readonly prisma: PrismaService) {}

  async status(): Promise<UysotDatasetStatusDto[]> {
    const snapshots = await this.prisma.client.uysotSnapshot.findMany({
      select: {
        dataset: true,
        fileName: true,
        rowCount: true,
        importedAt: true,
        importedBy: { select: { displayName: true } },
      },
    });
    return ORDER.map((dataset) => {
      const s = snapshots.find((x) => x.dataset === dataset);
      return {
        dataset,
        label: UYSOT_DATASET_LABELS[dataset],
        fileName: s?.fileName,
        rowCount: s?.rowCount,
        importedAt: s?.importedAt.toISOString(),
        importedBy: s?.importedBy.displayName,
      };
    });
  }

  async import(
    user: AuthenticatedUser,
    files: UploadedSheet[],
  ): Promise<UysotImportResponseDto> {
    if (files.length === 0) {
      throw new UnprocessableEntityException({
        code: 'UYSOT_NO_FILES',
        message: 'Прикрепите хотя бы один файл выгрузки Uysot',
      });
    }
    const parsed: (ParsedUysotFile & { fileName: string })[] = [];
    for (const file of files) {
      const fileName = fileNameOf(file.originalname);
      let result: ParsedUysotFile;
      try {
        result = await readUysotWorkbook(file.buffer);
      } catch (error) {
        if (error instanceof UysotFileError) {
          throw new UnprocessableEntityException({
            code: 'UYSOT_FILE_UNRECOGNIZED',
            message: `${fileName}: ${error.message}`,
          });
        }
        throw error;
      }
      if (result.rows.length === 0) {
        throw new UnprocessableEntityException({
          code: 'UYSOT_FILE_EMPTY',
          message: `${fileName}: в выгрузке нет строк`,
        });
      }
      const twin = parsed.find((p) => p.dataset === result.dataset);
      if (twin) {
        throw new UnprocessableEntityException({
          code: 'UYSOT_DUPLICATE_DATASET',
          message: `${twin.fileName} и ${fileName} — обе выгрузки «${UYSOT_DATASET_LABELS[result.dataset]}». Оставьте одну.`,
        });
      }
      parsed.push({ ...result, fileName });
    }

    await this.prisma.client.$transaction(async (tx) => {
      for (const p of parsed) {
        const data = {
          fileName: p.fileName,
          rowCount: p.rows.length,
          rows: p.rows as unknown as Prisma.InputJsonArray,
          importedAt: new Date(),
          importedById: user.id,
        };
        await tx.uysotSnapshot.upsert({
          where: { dataset: p.dataset },
          create: { dataset: p.dataset, ...data },
          update: data,
        });
      }
    });
    for (const p of parsed) this.cache.delete(p.dataset);

    return {
      imported: parsed.map((p) => ({
        fileName: p.fileName,
        dataset: p.dataset,
        label: UYSOT_DATASET_LABELS[p.dataset],
        rowCount: p.rows.length,
      })),
      status: await this.status(),
    };
  }

  /** Everything the assistant's Uysot tools read. */
  async load(now: Date = new Date()): Promise<UysotLoaded> {
    const heads = await this.prisma.client.uysotSnapshot.findMany({
      select: { id: true, dataset: true, importedAt: true },
    });
    const rows = async (dataset: UysotDataset): Promise<unknown[]> => {
      const head = heads.find((h) => h.dataset === dataset);
      if (!head) return [];
      const cached = this.cache.get(dataset);
      if (cached?.id === head.id) return cached.rows;
      const snapshot = await this.prisma.client.uysotSnapshot.findUnique({
        where: { id: head.id },
        select: { rows: true },
      });
      const list = Array.isArray(snapshot?.rows) ? snapshot.rows : [];
      this.cache.set(dataset, { id: head.id, rows: list });
      return list;
    };
    const [flats, contracts, payments, debts] = await Promise.all(
      ORDER.map(rows),
    );
    const asOf = Object.fromEntries(
      ORDER.map((d) => [
        d,
        heads.find((h) => h.dataset === d)?.importedAt.toISOString() ?? null,
      ]),
    ) as Record<UysotDataset, string | null>;
    return {
      data: { flats, contracts, payments, debts } as unknown as UysotData,
      asOf,
      today: todayInTimezone(UYSOT_TIMEZONE, now),
    };
  }
}

/**
 * Multer hands over a UTF-8 file name decoded as Latin-1, which turns
 * «Долг-19.12.2026.xlsx» into mojibake; undo that when it is what happened.
 */
export function fileNameOf(name: string): string {
  const codes = [...name].map((ch) => ch.codePointAt(0) ?? 0);
  // Real UTF-8 survives as is; only pure Latin-1 with high bytes is suspect.
  if (!codes.some((c) => c >= 0x80) || codes.some((c) => c > 0xff)) return name;
  const decoded = Buffer.from(name, 'latin1').toString('utf8');
  return decoded.includes('\ufffd') ? name : decoded;
}
