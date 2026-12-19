import ExcelJS from 'exceljs';
import { describe, expect, it } from '@jest/globals';
import {
  parseUysotRows,
  paymentCurrency,
  readUysotWorkbook,
  UysotFileError,
} from './uysot-parser.js';
import type {
  UysotContract,
  UysotDebt,
  UysotFlat,
  UysotPayment,
} from './uysot.types.js';

const FLAT_HEADER = [
  'Название места жительства',
  'Блок',
  'Номер квартиры',
  'Этаж',
  'Количество комнат',
  'Площадь',
  '1 мкв без ремонта',
  '1 мкв с ремонтом',
  'Итого цена без ремонта',
  'Итоговая цена с ремонтом',
  'Состояние ремонта',
  'Состояние',
];

describe('parseUysotRows', () => {
  it('reads flats, stops at the summary and tells the currency from the price', () => {
    const { dataset, rows } = parseUysotRows([
      FLAT_HEADER,
      [
        'Avenue Plaza',
        '1-Blok',
        '45',
        '8',
        '2',
        75.7,
        16e6,
        16e6,
        1211.2e6,
        1211.2e6,
        'Неотремонтированный',
        'В продаже',
      ],
      [
        "Marg'ilon Plaza",
        'A',
        '117',
        '1',
        '1',
        22.98,
        2000,
        2000,
        45960,
        45960,
        'Отремонтированный',
        'Занятый',
      ],
      [null, null],
      ['Количество свободных квартир:', '356'],
    ]);
    expect(dataset).toBe('FLATS');
    const flats = rows as UysotFlat[];
    expect(flats).toHaveLength(2);
    expect(flats[0]).toMatchObject({
      complex: 'Avenue Plaza',
      block: '1-Blok',
      floor: 8,
      rooms: 2,
      status: 'AVAILABLE',
      currency: 'UZS',
      repaired: false,
    });
    expect(flats[1]).toMatchObject({
      status: 'BOOKED',
      currency: 'USD',
      repaired: true,
    });
  });

  it('reads contracts without passport data and splits complex and block', () => {
    const { dataset, rows } = parseUysotRows([
      [
        'Контракт номер',
        'Номер платежа по договору',
        'Клиент',
        'Номер телефона',
        'Паспортные данные клиента',
        'ПИНФЛ',
        'Дата',
        'Название комплекса',
        'Номер дома',
        'Статус',
        'Согласованная сумма',
      ],
      [
        'AVE-13',
        '261930292',
        'NIZAMOVA',
        '+998883907023',
        'AD2731645',
        '431038',
        '16.12.2026 15:55',
        'Avenue Plaza(4-Blok)',
        '13',
        'Активный',
        743850000,
      ],
      [
        'MP-1',
        '261930001',
        'B',
        '',
        'X',
        'Y',
        '01.02.2026',
        "Marg'ilon Plaza(A)",
        '1',
        'Отменено',
        64080,
      ],
      ['Erkinbayev Parviz', 334, 33212.3],
    ]);
    expect(dataset).toBe('CONTRACTS');
    const contracts = rows as UysotContract[];
    expect(contracts).toHaveLength(2);
    expect(contracts[0]).toMatchObject({
      complex: 'Avenue Plaza',
      block: '4-Blok',
      date: '2026-12-16',
      status: 'ACTIVE',
      currency: 'UZS',
    });
    expect(contracts[1]).toMatchObject({
      status: 'CANCELLED',
      currency: 'USD',
    });
    expect(JSON.stringify(contracts)).not.toContain('AD2731645');
  });

  it('reads payments and flags client-balance transfers', () => {
    const { dataset, rows } = parseUysotRows([
      [
        'Номер платежа',
        'Контракт номер',
        'Клиент',
        'Дата',
        'Название ЖК',
        'Способ оплаты',
        'Количество',
        'Сумма обмена',
        'Обменный курс',
        'Трансакция',
        'Статус оплаты',
      ],
      [
        '4386',
        'AVE-49',
        'A',
        '19.12.2026 15:05',
        'Avenue Plaza',
        'Наличными',
        20e6,
        1650.35,
        12118.67,
        'Доход',
        'Активный',
      ],
      [
        '3297',
        'MP-215',
        'B',
        '07.09.2026',
        "Marg'ilon Plaza",
        'Наличными',
        15000,
        176925000,
        11795,
        'Доход',
        'Активный',
      ],
      [
        '3',
        '',
        'C',
        '26.12.2024',
        '',
        'Баланс клиента',
        275040000,
        0,
        0,
        'Доход',
        'Активный',
      ],
      [null],
      [null, null, 'Предоплата'],
    ]);
    expect(dataset).toBe('PAYMENTS');
    const payments = rows as UysotPayment[];
    expect(payments).toHaveLength(3);
    expect(payments[0]).toMatchObject({ currency: 'UZS', amountUsd: 1650.35 });
    expect(payments[1]).toMatchObject({
      currency: 'USD',
      amountUzs: 176925000,
    });
    expect(payments[2]).toMatchObject({
      currency: 'UZS',
      fromClientBalance: true,
      amountUsd: null,
    });
  });

  it('reads debts and cleans the trailing commas', () => {
    const { dataset, rows } = parseUysotRows([
      [
        'Контракт номер',
        'Номер платежа по контракту',
        'Жилой комплекс',
        'Название здания',
        'Номер квартиры',
        'Клиент',
        'Задерживать',
        'Дата',
        'Сумма долга',
      ],
      [
        'AVE-62',
        '261930104',
        'Avenue Plaza, ',
        '10-Blok, ',
        '62, ',
        'SHAKIROV',
        '235',
        '28.04.2026',
        1292000000,
      ],
    ]);
    expect(dataset).toBe('DEBTS');
    expect((rows as UysotDebt[])[0]).toMatchObject({
      complex: 'Avenue Plaza',
      block: '10-Blok',
      flatNumber: '62',
      overdueDays: 235,
      dueDate: '2026-04-28',
      debt: 1292000000,
    });
  });

  it('rejects a file that is not a Uysot export', () => {
    expect(() => parseUysotRows([['Имя', 'Сумма']])).toThrow(UysotFileError);
  });
});

describe('paymentCurrency', () => {
  it('needs a rate', () => {
    expect(paymentCurrency(100, null, null)).toBeNull();
    expect(paymentCurrency(20000, 1.66, 12017.7)).toBe('UZS');
    expect(paymentCurrency(15000, 176925000, 11795)).toBe('USD');
  });
});

describe('readUysotWorkbook', () => {
  it('reads the first sheet of a real .xlsx', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('RU');
    ws.addRow(FLAT_HEADER);
    ws.addRow([
      'Avenue Plaza',
      '3-Blok',
      '14',
      '4',
      '3',
      130.6,
      12e6,
      12e6,
      1567.2e6,
      1567.2e6,
      'Неотремонтированный',
      'Распроданный',
    ]);
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const parsed = await readUysotWorkbook(buffer);
    expect(parsed.dataset).toBe('FLATS');
    expect(parsed.rows[0]).toMatchObject({ block: '3-Blok', status: 'SOLD' });
  });

  it('refuses something that is not Excel', async () => {
    await expect(readUysotWorkbook(Buffer.from('hello'))).rejects.toThrow(
      UysotFileError,
    );
  });
});
