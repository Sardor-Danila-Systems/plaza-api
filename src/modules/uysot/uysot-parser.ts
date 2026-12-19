import ExcelJS from 'exceljs';
import type { UysotDataset } from '../../generated/prisma/client.js';
import type {
  ContractStatus,
  FlatStatus,
  UysotContract,
  UysotCurrency,
  UysotDebt,
  UysotFlat,
  UysotPayment,
} from './uysot.types.js';

/**
 * Reads the Excel exports of Uysot Boss (Russian interface). Columns are
 * found by their header text, so a reordered export still parses; the
 * summary blocks Uysot appends under the table end at the first blank row.
 *
 * Passport numbers, ПИНФЛ, addresses and ИНН in the contracts export are
 * never read: the assistant does not need them.
 */

export class UysotFileError extends Error {}

export interface ParsedUysotFile {
  dataset: UysotDataset;
  rows: (UysotFlat | UysotContract | UysotPayment | UysotDebt)[];
}

type Cell = unknown;
type Row = Cell[];

/** Below this a price per m² is in dollars (UZS prices run in millions). */
const USD_PRICE_PER_M2_LIMIT = 100_000;
/** Below this a whole flat price is in dollars. */
const USD_FLAT_PRICE_LIMIT = 5_000_000;

const FLATS = {
  complex: 'Название места жительства',
  block: 'Блок',
  number: 'Номер квартиры',
  floor: 'Этаж',
  rooms: 'Количество комнат',
  area: 'Площадь',
  pricePerM2: '1 мкв без ремонта',
  pricePerM2Repaired: '1 мкв с ремонтом',
  totalPrice: 'Итого цена без ремонта',
  totalPriceRepaired: 'Итоговая цена с ремонтом',
  repair: 'Состояние ремонта',
  status: 'Состояние',
  terraceArea: 'Площадь террасы',
} as const;

const CONTRACTS = {
  contractNumber: 'Контракт номер',
  uysotId: 'Номер платежа по договору',
  client: 'Клиент',
  phone: 'Номер телефона',
  date: 'Дата',
  complex: 'Название комплекса',
  flatNumber: 'Номер дома',
  area: 'Площадь',
  floor: 'Этаж',
  rooms: 'Количество комнат',
  employee: 'Ответственный',
  status: 'Статус',
  priceBeforeDiscount: 'Сумма контракта до скидки',
  agreedPrice: 'Согласованная сумма',
  discountPercent: 'Скидка от начальной цены (%)',
  discount: 'Скидка от начальной цены',
  initialPayment: 'Первоначальный платеж',
  repair: 'Состояние ремонта',
  lastPayment: 'Последний платеж',
  cancelReason: 'Пояснение при расторжении договора',
  note: 'Описание договора',
} as const;

const PAYMENTS = {
  paymentNumber: 'Номер платежа',
  contractNumber: 'Контракт номер',
  contractUysotId: 'Номер платежа по контракту',
  client: 'Клиент',
  date: 'Дата',
  employee: 'Ответственный',
  complex: 'Название ЖК',
  method: 'Способ оплаты',
  purpose: 'Назначение платежа',
  prepayment: 'Предоплата',
  monthly: 'Ежемесячный платеж',
  amount: 'Количество',
  exchangeAmount: 'Сумма обмена',
  exchangeRate: 'Обменный курс',
  transaction: 'Трансакция',
  comment: 'Комментарий к платежу',
  status: 'Статус оплаты',
} as const;

const DEBTS = {
  contractNumber: 'Контракт номер',
  contractUysotId: 'Номер платежа по контракту',
  complex: 'Жилой комплекс',
  block: 'Название здания',
  flatNumber: 'Номер квартиры',
  client: 'Клиент',
  phone: 'Номер телефона',
  overdueDays: 'Задерживать',
  totalOverdueDays: 'Общая задержка',
  dueDate: 'Дата',
  initialDebt: 'Задолженность по первоначальному платежу',
  monthlyDebt: 'Задолженность по ежемесячным платежам',
  debt: 'Сумма долга',
  penalty: 'Пения',
  contractStatus: 'Состояние контракта',
  note: 'Описание договора',
  employee: 'Ответственный сотрудник',
} as const;

/** Columns a file must have to count as that export (the rest are optional). */
const REQUIRED: Record<UysotDataset, string[]> = {
  DEBTS: [DEBTS.contractNumber, DEBTS.debt, DEBTS.client, DEBTS.complex],
  CONTRACTS: [
    CONTRACTS.contractNumber,
    CONTRACTS.uysotId,
    CONTRACTS.agreedPrice,
    CONTRACTS.complex,
    CONTRACTS.status,
  ],
  PAYMENTS: [
    PAYMENTS.paymentNumber,
    PAYMENTS.method,
    PAYMENTS.amount,
    PAYMENTS.date,
  ],
  FLATS: [
    FLATS.complex,
    FLATS.block,
    FLATS.number,
    FLATS.status,
    FLATS.totalPrice,
  ],
};

const DATASET_LABELS: Record<UysotDataset, string> = {
  FLATS: 'Список квартир',
  CONTRACTS: 'Договоры',
  PAYMENTS: 'Платежи',
  DEBTS: 'Задолженность',
};

export async function readUysotWorkbook(
  buffer: Buffer,
): Promise<ParsedUysotFile> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new UysotFileError('Это не файл Excel (.xlsx)');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new UysotFileError('В файле нет листов');
  const rows: Row[] = [];
  for (let r = 1; r <= sheet.rowCount; r++) {
    const values = sheet.getRow(r).values;
    const cells = Array.isArray(values) ? values.slice(1) : [];
    rows.push(cells.map(cellValue));
  }
  return parseUysotRows(rows);
}

/** Parses the cell grid of an export; exported for tests. */
export function parseUysotRows(rows: Row[]): ParsedUysotFile {
  const header = (rows[0] ?? []).map((c) => text(c));
  const dataset = detectDataset(header);
  // Exact header match; the first occurrence wins.
  const col: Columns = (name) => header.indexOf(name);
  const body: Row[] = [];
  for (const row of rows.slice(1)) {
    if (row.every((c) => text(c) === '')) break;
    body.push(row);
  }
  switch (dataset) {
    case 'FLATS':
      return {
        dataset,
        rows: body.map((r) => toFlat(r, col)).filter(isPresent),
      };
    case 'CONTRACTS':
      return {
        dataset,
        rows: body.map((r) => toContract(r, col)).filter(isPresent),
      };
    case 'PAYMENTS':
      return {
        dataset,
        rows: body.map((r) => toPayment(r, col)).filter(isPresent),
      };
    case 'DEBTS':
      return {
        dataset,
        rows: body.map((r) => toDebt(r, col)).filter(isPresent),
      };
  }
}

function detectDataset(header: string[]): UysotDataset {
  const has = (name: string) => header.includes(name);
  // Debts first: that export also has «Номер квартиры» and «Контракт номер».
  const order: UysotDataset[] = ['DEBTS', 'CONTRACTS', 'PAYMENTS', 'FLATS'];
  for (const dataset of order) {
    if (REQUIRED[dataset].every(has)) return dataset;
  }
  throw new UysotFileError(
    `Не похоже на выгрузку Uysot. Нужны: ${Object.values(DATASET_LABELS).join(', ')} — выгруженные на русском языке, первая строка с заголовками.`,
  );
}

type Columns = (name: string) => number;

function get(row: Row, col: Columns, name: string): Cell {
  const i = col(name);
  return i < 0 ? undefined : row[i];
}

function toFlat(row: Row, col: Columns): UysotFlat | null {
  const complex = clean(get(row, col, FLATS.complex));
  const number = clean(get(row, col, FLATS.number));
  if (!complex || !number) return null;
  const pricePerM2 = num(get(row, col, FLATS.pricePerM2));
  const totalPrice = num(get(row, col, FLATS.totalPrice));
  const statusLabel = clean(get(row, col, FLATS.status));
  return {
    complex,
    block: clean(get(row, col, FLATS.block)),
    number,
    floor: int(get(row, col, FLATS.floor)),
    rooms: int(get(row, col, FLATS.rooms)),
    area: num(get(row, col, FLATS.area)),
    pricePerM2,
    pricePerM2Repaired: num(get(row, col, FLATS.pricePerM2Repaired)),
    totalPrice,
    totalPriceRepaired: num(get(row, col, FLATS.totalPriceRepaired)),
    repaired: isRepaired(get(row, col, FLATS.repair)),
    status: flatStatus(statusLabel),
    statusLabel,
    terraceArea: num(get(row, col, FLATS.terraceArea)),
    currency:
      pricePerM2 && pricePerM2 > 0
        ? pricePerM2 < USD_PRICE_PER_M2_LIMIT
          ? 'USD'
          : 'UZS'
        : flatPriceCurrency(totalPrice),
  };
}

function toContract(row: Row, col: Columns): UysotContract | null {
  const contractNumber = clean(get(row, col, CONTRACTS.contractNumber));
  const uysotId = clean(get(row, col, CONTRACTS.uysotId));
  const date = dateOf(get(row, col, CONTRACTS.date));
  // The per-employee summary under the table also starts with a name and a number.
  if (!contractNumber || !/^\d+$/.test(uysotId) || !date) return null;
  // «Avenue Plaza(4-Blok)» → complex «Avenue Plaza», block «4-Blok».
  const place = clean(get(row, col, CONTRACTS.complex));
  const match = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(place);
  const statusLabel = clean(get(row, col, CONTRACTS.status));
  const agreedPrice = num(get(row, col, CONTRACTS.agreedPrice));
  const priceBeforeDiscount = num(get(row, col, CONTRACTS.priceBeforeDiscount));
  return {
    contractNumber,
    uysotId,
    client: clean(get(row, col, CONTRACTS.client)),
    phone: clean(get(row, col, CONTRACTS.phone)),
    date,
    complex: match ? match[1] : place,
    block: match ? match[2] : '',
    flatNumber: clean(get(row, col, CONTRACTS.flatNumber)),
    area: num(get(row, col, CONTRACTS.area)),
    floor: int(get(row, col, CONTRACTS.floor)),
    rooms: int(get(row, col, CONTRACTS.rooms)),
    employee: clean(get(row, col, CONTRACTS.employee)),
    status: contractStatus(statusLabel),
    statusLabel,
    priceBeforeDiscount,
    agreedPrice,
    discountPercent: num(get(row, col, CONTRACTS.discountPercent)),
    discount: num(get(row, col, CONTRACTS.discount)),
    initialPayment: num(get(row, col, CONTRACTS.initialPayment)),
    repaired: isRepaired(get(row, col, CONTRACTS.repair)),
    lastPayment: num(get(row, col, CONTRACTS.lastPayment)),
    cancelReason: clean(get(row, col, CONTRACTS.cancelReason)),
    note: clean(get(row, col, CONTRACTS.note)),
    currency: flatPriceCurrency(agreedPrice ?? priceBeforeDiscount),
  };
}

function toPayment(row: Row, col: Columns): UysotPayment | null {
  const paymentNumber = clean(get(row, col, PAYMENTS.paymentNumber));
  if (!/^\d+$/.test(paymentNumber)) return null;
  const amount = num(get(row, col, PAYMENTS.amount)) ?? 0;
  const exchangeAmount = num(get(row, col, PAYMENTS.exchangeAmount));
  const exchangeRate = num(get(row, col, PAYMENTS.exchangeRate));
  const known = paymentCurrency(amount, exchangeAmount, exchangeRate);
  // No rate: the early 2024 rows, all paid in sums.
  const currency = known ?? 'UZS';
  const status = clean(get(row, col, PAYMENTS.status)).toLowerCase();
  const method = clean(get(row, col, PAYMENTS.method));
  return {
    paymentNumber,
    contractNumber: clean(get(row, col, PAYMENTS.contractNumber)),
    contractUysotId: clean(get(row, col, PAYMENTS.contractUysotId)),
    client: clean(get(row, col, PAYMENTS.client)),
    date: dateOf(get(row, col, PAYMENTS.date)),
    employee: clean(get(row, col, PAYMENTS.employee)),
    complex: clean(get(row, col, PAYMENTS.complex)),
    method,
    fromClientBalance: method.toLowerCase().startsWith('баланс клиента'),
    purpose: clean(get(row, col, PAYMENTS.purpose)),
    prepayment: num(get(row, col, PAYMENTS.prepayment)),
    monthly: num(get(row, col, PAYMENTS.monthly)),
    amount,
    currency,
    amountUzs: currency === 'UZS' ? amount : known ? exchangeAmount : null,
    amountUsd: currency === 'USD' ? amount : known ? exchangeAmount : null,
    exchangeRate: exchangeRate && exchangeRate > 0 ? exchangeRate : null,
    direction: clean(get(row, col, PAYMENTS.transaction))
      .toLowerCase()
      .startsWith('затрат')
      ? 'OUT'
      : 'IN',
    cancelled: status.startsWith('отмен'),
    comment: clean(get(row, col, PAYMENTS.comment)),
  };
}

function toDebt(row: Row, col: Columns): UysotDebt | null {
  const contractNumber = clean(get(row, col, DEBTS.contractNumber));
  if (!contractNumber) return null;
  return {
    contractNumber,
    contractUysotId: clean(get(row, col, DEBTS.contractUysotId)),
    complex: clean(get(row, col, DEBTS.complex)),
    block: clean(get(row, col, DEBTS.block)),
    flatNumber: clean(get(row, col, DEBTS.flatNumber)),
    client: clean(get(row, col, DEBTS.client)),
    phone: clean(get(row, col, DEBTS.phone)),
    overdueDays: int(get(row, col, DEBTS.overdueDays)),
    totalOverdueDays: int(get(row, col, DEBTS.totalOverdueDays)),
    dueDate: dateOf(get(row, col, DEBTS.dueDate)),
    initialDebt: num(get(row, col, DEBTS.initialDebt)) ?? 0,
    monthlyDebt: num(get(row, col, DEBTS.monthlyDebt)) ?? 0,
    debt: num(get(row, col, DEBTS.debt)) ?? 0,
    penalty: num(get(row, col, DEBTS.penalty)) ?? 0,
    contractStatus: clean(get(row, col, DEBTS.contractStatus)),
    note: clean(get(row, col, DEBTS.note)),
    employee: clean(get(row, col, DEBTS.employee)),
  };
}

/**
 * «Количество» is in the currency the client paid; «Сумма обмена» is the
 * same money in the other currency at «Обменный курс». Whichever direction
 * of the conversion reproduces «Сумма обмена» tells which currency was paid.
 * Without a rate (early 2024 rows) the currency is unknown here.
 */
export function paymentCurrency(
  amount: number,
  exchangeAmount: number | null,
  rate: number | null,
): UysotCurrency | null {
  if (!rate || rate <= 1 || !exchangeAmount || amount === 0) return null;
  const asUzs = Math.abs(exchangeAmount - amount / rate);
  const asUsd = Math.abs(exchangeAmount - amount * rate);
  return asUsd < asUzs ? 'USD' : 'UZS';
}

function flatPriceCurrency(price: number | null): UysotCurrency {
  return price !== null && price > 0 && price < USD_FLAT_PRICE_LIMIT
    ? 'USD'
    : 'UZS';
}

function flatStatus(label: string): FlatStatus {
  const l = label.toLowerCase();
  if (l.startsWith('в продаже') || l.startsWith('свобод')) return 'AVAILABLE';
  if (l.startsWith('распродан') || l.startsWith('продан')) return 'SOLD';
  if (l.startsWith('занят') || l.startsWith('брон') || l.startsWith('заказ'))
    return 'BOOKED';
  if (l.startsWith('резерв')) return 'RESERVED';
  return 'OTHER';
}

function contractStatus(label: string): ContractStatus {
  const l = label.toLowerCase();
  if (l.startsWith('актив')) return 'ACTIVE';
  if (l.startsWith('начал')) return 'INITIAL';
  if (l.startsWith('заверш')) return 'COMPLETED';
  if (l.startsWith('отмен') || l.startsWith('растор')) return 'CANCELLED';
  return 'OTHER';
}

function isRepaired(value: Cell): boolean {
  return clean(value).toLowerCase().startsWith('отремонт');
}

function cellValue(value: unknown): unknown {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value;
  if (typeof value === 'object') {
    const v = value as {
      richText?: { text: string }[];
      result?: unknown;
      text?: unknown;
    };
    if (Array.isArray(v.richText))
      return v.richText.map((t) => t.text).join('');
    if ('result' in v) return cellValue(v.result);
    if ('text' in v) return cellValue(v.text);
    return '';
  }
  return value;
}

function text(value: Cell): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  return '';
}

/** Trimmed, single-spaced, without the «, » Uysot leaves after names. */
function clean(value: Cell): string {
  return text(value)
    .replace(/\s+/g, ' ')
    .replace(/[\s,]+$/, '')
    .trim();
}

function num(value: Cell): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const s = text(value)
    .replace(/[\s\u00a0]/g, '')
    .replace(',', '.');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function int(value: Cell): number | null {
  const n = num(value);
  return n === null ? null : Math.trunc(n);
}

/** «18.12.2026 17:06» or «28.04.2026» → «2026-12-18». */
function dateOf(value: Cell): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(text(value));
  if (!m) return null;
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function isPresent<T>(value: T | null): value is T {
  return value !== null;
}

export const UYSOT_DATASET_LABELS = DATASET_LABELS;
