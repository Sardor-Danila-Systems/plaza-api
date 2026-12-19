import { describe, expect, it } from '@jest/globals';
import {
  contracts,
  debts,
  flats,
  matchesBlock,
  matchesComplex,
  overview,
  payments,
  type UysotData,
} from './uysot-queries.js';
import type {
  UysotContract,
  UysotDebt,
  UysotFlat,
  UysotPayment,
} from './uysot.types.js';

const flat = (over: Partial<UysotFlat>): UysotFlat => ({
  complex: 'Avenue Plaza',
  block: '1-Blok',
  number: '1',
  floor: 1,
  rooms: 2,
  area: 70,
  pricePerM2: 12e6,
  pricePerM2Repaired: 12e6,
  totalPrice: 840e6,
  totalPriceRepaired: 840e6,
  repaired: false,
  status: 'AVAILABLE',
  statusLabel: 'В продаже',
  terraceArea: null,
  currency: 'UZS',
  ...over,
});

const contract = (over: Partial<UysotContract>): UysotContract => ({
  contractNumber: 'AVE-1',
  uysotId: '1',
  client: 'CLIENT',
  phone: '',
  date: '2026-12-10',
  complex: 'Avenue Plaza',
  block: '1-Blok',
  flatNumber: '1',
  area: 70,
  floor: 1,
  rooms: 2,
  employee: 'Erkinbayev Parviz',
  status: 'ACTIVE',
  statusLabel: 'Активный',
  priceBeforeDiscount: 900e6,
  agreedPrice: 800e6,
  discountPercent: 11,
  discount: 100e6,
  initialPayment: 200e6,
  repaired: false,
  lastPayment: 0,
  cancelReason: '',
  note: '',
  currency: 'UZS',
  ...over,
});

const payment = (over: Partial<UysotPayment>): UysotPayment => ({
  paymentNumber: '1',
  contractNumber: 'AVE-1',
  contractUysotId: '1',
  client: 'CLIENT',
  date: '2026-12-15',
  employee: 'Salimov Davlat',
  complex: 'Avenue Plaza',
  method: 'Наличными',
  fromClientBalance: false,
  purpose: 'Договор',
  prepayment: 0,
  monthly: 10e6,
  amount: 10e6,
  currency: 'UZS',
  amountUzs: 10e6,
  amountUsd: 825,
  exchangeRate: 12120,
  direction: 'IN',
  cancelled: false,
  comment: '',
  ...over,
});

const debt = (over: Partial<UysotDebt>): UysotDebt => ({
  contractNumber: 'AVE-1',
  contractUysotId: '1',
  complex: 'Avenue Plaza',
  block: '1-Blok',
  flatNumber: '1',
  client: 'CLIENT',
  phone: '',
  overdueDays: 10,
  totalOverdueDays: 10,
  dueDate: '2026-12-09',
  initialDebt: 0,
  monthlyDebt: 5e6,
  debt: 5e6,
  penalty: 0,
  contractStatus: 'Активный',
  note: '',
  employee: 'Erkinbayev Parviz',
  ...over,
});

const data: UysotData = {
  flats: [
    flat({ number: '1', block: '5-Blok' }),
    flat({ number: '2', block: '5-Blok', status: 'SOLD' }),
    flat({ number: '3', block: '12-Blok', status: 'BOOKED' }),
    flat({
      complex: "Marg'ilon Plaza",
      block: 'A',
      number: '117',
      pricePerM2: 2000,
      totalPrice: 46000,
      currency: 'USD',
    }),
  ],
  contracts: [
    contract({}),
    contract({ uysotId: '2', contractNumber: 'AVE-2', status: 'CANCELLED' }),
    contract({ uysotId: '3', contractNumber: 'AVE-3', date: '2026-11-03' }),
    contract({
      uysotId: '4',
      contractNumber: 'MP-1',
      complex: "Marg'ilon Plaza",
      block: 'A',
      agreedPrice: 64080,
      priceBeforeDiscount: 125490,
      discount: 61410,
      initialPayment: 3200,
      currency: 'USD',
    }),
  ],
  payments: [
    payment({}),
    payment({
      paymentNumber: '2',
      date: '2026-11-20',
      amount: 5e6,
      amountUzs: 5e6,
    }),
    payment({
      paymentNumber: '3',
      method: 'Баланс клиента',
      fromClientBalance: true,
      amount: 99e6,
    }),
    payment({ paymentNumber: '4', direction: 'OUT', amount: 1e6 }),
    payment({
      paymentNumber: '5',
      complex: "Marg'ilon Plaza",
      contractNumber: 'MP-1',
      amount: 15000,
      currency: 'USD',
      amountUzs: 176925000,
      amountUsd: 15000,
    }),
  ],
  debts: [
    debt({}),
    debt({
      contractNumber: 'MP-1',
      contractUysotId: '4',
      complex: "Marg'ilon Plaza",
      debt: 1000,
      monthlyDebt: 1000,
      overdueDays: 40,
    }),
    debt({
      contractNumber: 'AVE-3',
      contractUysotId: '3',
      debt: 900e6,
      overdueDays: 120,
    }),
  ],
};

describe('matching', () => {
  it('is lenient about complex names and block numbers', () => {
    expect(matchesComplex("Marg'ilon Plaza", 'margilon')).toBe(true);
    expect(matchesComplex('Avenue Plaza', 'margilon')).toBe(false);
    expect(matchesBlock('5-Blok', '5')).toBe(true);
    expect(matchesBlock('5-Blok', 'блок 5')).toBe(true);
    expect(matchesBlock('15-Blok', '5')).toBe(false);
    expect(matchesBlock('A', 'a')).toBe(true);
  });
});

describe('overview', () => {
  it('counts per complex and keeps currencies apart', () => {
    const out = overview(data, '2026-12-19');
    const avenue = out.complexes.find((c) => c.complex === 'Avenue Plaza')!;
    expect(avenue.currency).toBe('UZS');
    expect(avenue.flats).toMatchObject({
      total: 3,
      available: 1,
      sold: 1,
      booked: 1,
    });
    expect(avenue.sales.allTime.count).toBe(2);
    expect(avenue.sales.thisMonth).toEqual({
      count: 1,
      agreedSum: { UZS: 800e6, USD: 0 },
    });
    expect(avenue.sales.lastMonth.count).toBe(1);
    expect(avenue.sales.cancelledContracts).toBe(1);
    // Client-balance transfers and refunds are not income.
    expect(avenue.paymentsReceived.thisMonth).toEqual({ UZS: 10e6, USD: 0 });
    expect(avenue.paymentsReceived.allTime).toEqual({ UZS: 15e6, USD: 0 });
    expect(avenue.clientDebts.total).toEqual({ UZS: 905e6, USD: 0 });
    expect(avenue.clientDebts.overdueOver90Days).toBe(1);

    const mp = out.complexes.find((c) => c.complex === "Marg'ilon Plaza")!;
    expect(mp.currency).toBe('USD');
    expect(mp.clientDebts.total).toEqual({ UZS: 0, USD: 1000 });
    expect(mp.paymentsReceived.allTime).toEqual({ UZS: 0, USD: 15000 });
  });

  it('can be narrowed to one complex', () => {
    expect(overview(data, '2026-12-19', 'avenue').complexes).toHaveLength(1);
  });
});

describe('flats', () => {
  it('filters by block and status and counts per block', () => {
    const out = flats(data, { block: '5', status: 'AVAILABLE' });
    expect(out.matched).toBe(1);
    expect(out.flats[0].number).toBe('1');
    const all = flats(data, { complex: 'avenue' });
    expect(all.byBlock.map((b) => b.block)).toEqual(['5-Blok', '12-Blok']);
    expect(all.listPrice).toEqual({ UZS: 2520e6, USD: 0 });
  });
});

describe('contracts', () => {
  it('leaves cancelled contracts out unless asked', () => {
    expect(contracts(data, {}).matched).toBe(3);
    expect(contracts(data, { status: 'ALL' }).matched).toBe(4);
    expect(contracts(data, { status: 'CANCELLED' }).matched).toBe(1);
    const dec = contracts(data, {
      dateFrom: '2026-12-01',
      dateTo: '2027-01-01',
    });
    expect(dec.agreedSum).toEqual({ UZS: 800e6, USD: 64080 });
    expect(dec.contracts[0].contractNumber).toBe('AVE-1');
  });
});

describe('payments', () => {
  it('totals income by currency and groups by month', () => {
    const out = payments(data, { groupBy: 'month' });
    expect(out.received).toEqual({ UZS: 15e6, USD: 15000 });
    expect(out.refunded).toEqual({ UZS: 1e6, USD: 0 });
    expect(out.groups?.map((g) => g.key)).toEqual(['2026-11', '2026-12']);
    const withBalance = payments(data, { includeClientBalance: true });
    expect(withBalance.received.UZS).toBe(114e6);
  });
});

describe('payments by day', () => {
  it('keeps the latest 100 days when there are more', () => {
    const many: UysotPayment[] = Array.from({ length: 150 }, (_, i) =>
      payment({
        paymentNumber: String(i),
        date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      }),
    );
    const out = payments({ ...data, payments: many }, { groupBy: 'day' });
    expect(out.groups).toHaveLength(100);
    expect(out.groups?.[99].key).toBe('2026-05-30');
    expect(out.groupsTruncated).toBe(true);
  });
});

describe('debts', () => {
  it('ranks the largest debt first across currencies', () => {
    const out = debts(data, {});
    expect(out.total).toEqual({ UZS: 905e6, USD: 1000 });
    expect(out.debts.map((d) => d.contractNumber)).toEqual([
      'AVE-3',
      'MP-1',
      'AVE-1',
    ]);
    expect(debts(data, { minOverdueDays: 30 }).matched).toBe(2);
    expect(debts(data, { search: 'mp-1' }).debts[0].currency).toBe('USD');
  });
});
