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
 * Pure filters and totals over Uysot snapshot rows, kept apart from the
 * service so they can be tested on plain arrays. Every money total is split
 * by currency: Avenue Plaza sells in sums, Marg'ilon Plaza in dollars, and
 * the two are never added together.
 */

export type Money = Record<UysotCurrency, number>;

export interface UysotData {
  flats: UysotFlat[];
  contracts: UysotContract[];
  payments: UysotPayment[];
  debts: UysotDebt[];
}

const zero = (): Money => ({ UZS: 0, USD: 0 });

function add(total: Money, currency: UysotCurrency, value: number | null) {
  if (value) total[currency] += value;
}

function rounded(m: Money): Money {
  return { UZS: round(m.UZS), USD: round(m.USD) };
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Lowercase letters and digits only: «Marg'ilon Plaza» ≈ «margilon». */
function key(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

export function matchesComplex(complex: string, query?: string): boolean {
  if (!query) return true;
  const a = key(complex);
  const b = key(query);
  return b.length > 0 && (a.includes(b) || b.includes(a));
}

/** «5», «5-Blok», «блок 5» all match «5-Blok»; «A» matches «A». */
export function matchesBlock(block: string, query?: string): boolean {
  if (!query) return true;
  const n = /\d+/.exec(query)?.[0];
  const m = /\d+/.exec(block)?.[0];
  if (n !== undefined && m !== undefined) return Number(n) === Number(m);
  return key(block) === key(query);
}

function matchesText(query: string | undefined, ...fields: string[]): boolean {
  if (!query) return true;
  const q = key(query);
  return q.length > 0 && fields.some((f) => key(f).includes(q));
}

/** dateTo is exclusive, like every other assistant tool. */
function inPeriod(date: string | null, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  if (!date) return false;
  return (!from || date >= from) && (!to || date < to);
}

function blockOrder(a: string, b: string): number {
  const na = Number(/\d+/.exec(a)?.[0] ?? NaN);
  const nb = Number(/\d+/.exec(b)?.[0] ?? NaN);
  if (!Number.isNaN(na) && !Number.isNaN(nb) && na !== nb) return na - nb;
  return a.localeCompare(b);
}

function clamp(limit: number | undefined, fallback: number, max: number) {
  if (!limit || limit < 1) return fallback;
  return Math.min(Math.trunc(limit), max);
}

function monthOf(date: string | null): string {
  return date ? date.slice(0, 7) : 'unknown';
}

function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Currency each complex sells in, taken from its flats, else its contracts. */
export function complexCurrencies(
  data: Pick<UysotData, 'flats' | 'contracts'>,
): Map<string, UysotCurrency> {
  const votes = new Map<string, Money>();
  const vote = (complex: string, currency: UysotCurrency) => {
    const v = votes.get(complex) ?? zero();
    v[currency] += 1;
    votes.set(complex, v);
  };
  for (const f of data.flats) vote(key(f.complex), f.currency);
  if (data.flats.length === 0) {
    for (const c of data.contracts) vote(key(c.complex), c.currency);
  }
  return new Map(
    [...votes].map(([k, v]) => [k, v.USD > v.UZS ? 'USD' : 'UZS'] as const),
  );
}

/** A debt is in the currency of its contract. */
export function debtCurrency(
  debt: UysotDebt,
  contractsById: Map<string, UysotContract>,
  byComplex: Map<string, UysotCurrency>,
): UysotCurrency {
  return (
    contractsById.get(debt.contractUysotId)?.currency ??
    byComplex.get(key(debt.complex)) ??
    'UZS'
  );
}

/** Rows that are real income: not refunds, not cancelled, not a reshuffle of the client's balance. */
function isIncome(p: UysotPayment): boolean {
  return p.direction === 'IN' && !p.cancelled && !p.fromClientBalance;
}

// ---------------------------------------------------------------- overview

export function overview(
  data: UysotData,
  today: string,
  complexQuery?: string,
) {
  const thisMonth = today.slice(0, 7);
  const lastMonth = shiftMonth(thisMonth, -1);
  const weekAgo = addDays(today, -6);
  const contractsById = new Map(data.contracts.map((c) => [c.uysotId, c]));
  const currencyOf = complexCurrencies(data);

  const names = new Map<string, string>();
  for (const rows of [data.flats, data.contracts, data.payments, data.debts]) {
    for (const r of rows) {
      if (r.complex && matchesComplex(r.complex, complexQuery))
        names.set(key(r.complex), r.complex);
    }
  }

  const complexes = [...names].map(([k, name]) => {
    const flats = data.flats.filter((f) => key(f.complex) === k);
    const contracts = data.contracts.filter((c) => key(c.complex) === k);
    const payments = data.payments.filter(
      (p) => key(p.complex) === k && isIncome(p),
    );
    const debts = data.debts.filter((d) => key(d.complex) === k);

    const count = (s: FlatStatus) => flats.filter((f) => f.status === s).length;
    const available = flats.filter((f) => f.status === 'AVAILABLE');
    const availableValue = zero();
    for (const f of available) add(availableValue, f.currency, f.totalPrice);

    const signed = contracts.filter((c) => c.status !== 'CANCELLED');
    const sales = (month?: string) => {
      const rows = month
        ? signed.filter((c) => monthOf(c.date) === month)
        : signed;
      const sum = zero();
      for (const c of rows) add(sum, c.currency, c.agreedPrice);
      return { count: rows.length, agreedSum: rounded(sum) };
    };
    const received = (filter: (p: UysotPayment) => boolean) => {
      const sum = zero();
      for (const p of payments.filter(filter)) add(sum, p.currency, p.amount);
      return rounded(sum);
    };
    const debtTotal = zero();
    for (const d of debts)
      add(debtTotal, debtCurrency(d, contractsById, currencyOf), d.debt);

    return {
      complex: name,
      currency: currencyOf.get(k) ?? 'UZS',
      flats: {
        total: flats.length,
        available: count('AVAILABLE'),
        booked: count('BOOKED'),
        sold: count('SOLD'),
        reserved: count('RESERVED'),
        availableArea: round(available.reduce((s, f) => s + (f.area ?? 0), 0)),
        availableListPrice: rounded(availableValue),
      },
      sales: {
        allTime: sales(),
        thisMonth: sales(thisMonth),
        lastMonth: sales(lastMonth),
        cancelledContracts: contracts.length - signed.length,
      },
      paymentsReceived: {
        allTime: received(() => true),
        thisMonth: received((p) => monthOf(p.date) === thisMonth),
        lastMonth: received((p) => monthOf(p.date) === lastMonth),
        last7Days: received((p) => p.date !== null && p.date >= weekAgo),
      },
      clientDebts: {
        contracts: debts.length,
        total: rounded(debtTotal),
        overdueOver30Days: debts.filter((d) => (d.overdueDays ?? 0) > 30)
          .length,
        overdueOver90Days: debts.filter((d) => (d.overdueDays ?? 0) > 90)
          .length,
      },
    };
  });

  return { today, thisMonth, lastMonth, complexes };
}

// ------------------------------------------------------------------ flats

export interface FlatsQuery {
  complex?: string;
  block?: string;
  status?: FlatStatus;
  rooms?: number;
  floor?: number;
  minArea?: number;
  maxArea?: number;
  maxPrice?: number;
  limit?: number;
}

export function flats(data: UysotData, q: FlatsQuery) {
  const matched = data.flats.filter(
    (f) =>
      matchesComplex(f.complex, q.complex) &&
      matchesBlock(f.block, q.block) &&
      (!q.status || f.status === q.status) &&
      (q.rooms === undefined || f.rooms === q.rooms) &&
      (q.floor === undefined || f.floor === q.floor) &&
      (q.minArea === undefined || (f.area ?? 0) >= q.minArea) &&
      (q.maxArea === undefined || (f.area ?? 0) <= q.maxArea) &&
      (q.maxPrice === undefined ||
        (f.totalPrice !== null && f.totalPrice <= q.maxPrice)),
  );

  const blocks = new Map<
    string,
    { complex: string; block: string; [status: string]: string | number }
  >();
  for (const f of matched) {
    const k = `${f.complex}\u0000${f.block}`;
    const b = blocks.get(k) ?? {
      complex: f.complex,
      block: f.block,
      total: 0,
      AVAILABLE: 0,
      BOOKED: 0,
      SOLD: 0,
    };
    b.total = Number(b.total) + 1;
    b[f.status] = Number(b[f.status] ?? 0) + 1;
    blocks.set(k, b);
  }
  const value = zero();
  for (const f of matched) add(value, f.currency, f.totalPrice);

  const sorted = [...matched].sort(
    (a, b) =>
      a.complex.localeCompare(b.complex) ||
      blockOrder(a.block, b.block) ||
      (a.floor ?? 0) - (b.floor ?? 0) ||
      a.number.localeCompare(b.number, undefined, { numeric: true }),
  );
  const limit = clamp(q.limit, 50, 150);

  return {
    matched: matched.length,
    area: round(matched.reduce((s, f) => s + (f.area ?? 0), 0)),
    listPrice: rounded(value),
    byBlock: [...blocks.values()].sort(
      (a, b) =>
        a.complex.localeCompare(b.complex) || blockOrder(a.block, b.block),
    ),
    flats: sorted.slice(0, limit).map((f) => ({
      complex: f.complex,
      block: f.block,
      number: f.number,
      floor: f.floor,
      rooms: f.rooms,
      area: f.area,
      pricePerM2: f.pricePerM2,
      totalPrice: f.totalPrice,
      currency: f.currency,
      status: f.status,
      repaired: f.repaired,
    })),
    truncated: sorted.length > limit,
  };
}

// -------------------------------------------------------------- contracts

export interface ContractsQuery {
  complex?: string;
  dateFrom?: string;
  dateTo?: string;
  status?: ContractStatus | 'ALL';
  employee?: string;
  search?: string;
  limit?: number;
}

export function contracts(data: UysotData, q: ContractsQuery) {
  const matched = data.contracts.filter(
    (c) =>
      matchesComplex(c.complex, q.complex) &&
      inPeriod(c.date, q.dateFrom, q.dateTo) &&
      (q.status === 'ALL'
        ? true
        : q.status
          ? c.status === q.status
          : c.status !== 'CANCELLED') &&
      matchesText(q.employee, c.employee) &&
      matchesText(
        q.search,
        c.client,
        c.contractNumber,
        c.phone,
        c.flatNumber,
        c.note,
      ),
  );

  const agreed = zero();
  const before = zero();
  const discount = zero();
  const initial = zero();
  for (const c of matched) {
    add(agreed, c.currency, c.agreedPrice);
    add(before, c.currency, c.priceBeforeDiscount);
    add(discount, c.currency, c.discount);
    add(initial, c.currency, c.initialPayment);
  }

  const group = (keyOf: (c: UysotContract) => string) => {
    const groups = new Map<string, { count: number; agreedSum: Money }>();
    for (const c of matched) {
      const g = groups.get(keyOf(c)) ?? { count: 0, agreedSum: zero() };
      g.count += 1;
      add(g.agreedSum, c.currency, c.agreedPrice);
      groups.set(keyOf(c), g);
    }
    return [...groups].map(([k, g]) => ({
      key: k,
      count: g.count,
      agreedSum: rounded(g.agreedSum),
    }));
  };

  const sorted = [...matched].sort((a, b) =>
    (b.date ?? '').localeCompare(a.date ?? ''),
  );
  const limit = clamp(q.limit, 30, 80);

  return {
    matched: matched.length,
    area: round(matched.reduce((s, c) => s + (c.area ?? 0), 0)),
    agreedSum: rounded(agreed),
    priceBeforeDiscount: rounded(before),
    discount: rounded(discount),
    initialPayments: rounded(initial),
    byEmployee: group((c) => c.employee || '—').sort(
      (a, b) => b.count - a.count,
    ),
    byMonth: group((c) => monthOf(c.date)).sort((a, b) =>
      a.key.localeCompare(b.key),
    ),
    contracts: sorted.slice(0, limit).map((c) => ({
      contractNumber: c.contractNumber,
      date: c.date,
      client: c.client,
      phone: c.phone,
      complex: c.complex,
      block: c.block,
      flatNumber: c.flatNumber,
      area: c.area,
      rooms: c.rooms,
      floor: c.floor,
      agreedPrice: c.agreedPrice,
      discountPercent: c.discountPercent,
      initialPayment: c.initialPayment,
      currency: c.currency,
      status: c.status,
      employee: c.employee,
      note: c.note || undefined,
      cancelReason: c.cancelReason || undefined,
    })),
    truncated: sorted.length > limit,
  };
}

// --------------------------------------------------------------- payments

export type PaymentsGroupBy =
  'day' | 'month' | 'employee' | 'method' | 'complex' | 'client';

export interface PaymentsQuery {
  complex?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  employee?: string;
  method?: string;
  includeClientBalance?: boolean;
  groupBy?: PaymentsGroupBy;
  limit?: number;
}

export function payments(data: UysotData, q: PaymentsQuery) {
  const matched = data.payments.filter(
    (p) =>
      !p.cancelled &&
      (q.includeClientBalance || !p.fromClientBalance) &&
      matchesComplex(p.complex, q.complex) &&
      inPeriod(p.date, q.dateFrom, q.dateTo) &&
      matchesText(q.search, p.client, p.contractNumber) &&
      matchesText(q.employee, p.employee) &&
      matchesText(q.method, p.method),
  );
  const incoming = matched.filter((p) => p.direction === 'IN');
  const refunds = matched.filter((p) => p.direction === 'OUT');

  const received = zero();
  let uzsEquivalent = 0;
  let usdEquivalent = 0;
  for (const p of incoming) {
    add(received, p.currency, p.amount);
    uzsEquivalent += p.amountUzs ?? 0;
    usdEquivalent += p.amountUsd ?? 0;
  }
  const refunded = zero();
  for (const p of refunds) add(refunded, p.currency, p.amount);

  let groups: { key: string; count: number; received: Money }[] | undefined;
  let groupsTruncated = false;
  if (q.groupBy) {
    const keyOf: Record<PaymentsGroupBy, (p: UysotPayment) => string> = {
      day: (p) => p.date ?? 'unknown',
      month: (p) => monthOf(p.date),
      employee: (p) => p.employee || '—',
      method: (p) => p.method || '—',
      complex: (p) => p.complex || '—',
      client: (p) => p.client || '—',
    };
    const map = new Map<string, { count: number; received: Money }>();
    for (const p of incoming) {
      const k = keyOf[q.groupBy](p);
      const g = map.get(k) ?? { count: 0, received: zero() };
      g.count += 1;
      add(g.received, p.currency, p.amount);
      map.set(k, g);
    }
    const byTime = q.groupBy === 'day' || q.groupBy === 'month';
    const all = [...map].map(([k, g]) => ({
      key: k,
      count: g.count,
      received: rounded(g.received),
    }));
    // Time series keep the latest 100 periods, oldest first; the rest the 100 largest.
    groups = byTime
      ? all.sort((a, b) => a.key.localeCompare(b.key)).slice(-100)
      : all
          .sort(
            (a, b) =>
              b.received.UZS - a.received.UZS ||
              b.received.USD - a.received.USD,
          )
          .slice(0, 100);
    groupsTruncated = map.size > 100;
  }

  const sorted = [...matched].sort(
    (a, b) =>
      (b.date ?? '').localeCompare(a.date ?? '') ||
      Number(b.paymentNumber) - Number(a.paymentNumber),
  );
  const limit = clamp(q.limit, 30, 100);

  return {
    matched: matched.length,
    received: rounded(received),
    refunded: rounded(refunded),
    /** Everything received, converted at each payment's own rate where Uysot had one. */
    receivedUzsEquivalent: round(uzsEquivalent),
    receivedUsdEquivalent: round(usdEquivalent),
    groups,
    groupsTruncated: groupsTruncated || undefined,
    payments: sorted.slice(0, limit).map((p) => ({
      paymentNumber: p.paymentNumber,
      date: p.date,
      client: p.client,
      contractNumber: p.contractNumber,
      complex: p.complex,
      amount: p.amount,
      currency: p.currency,
      amountUsd: p.amountUsd,
      method: p.method,
      purpose: p.purpose,
      direction: p.direction,
      employee: p.employee,
      comment: p.comment || undefined,
    })),
    truncated: sorted.length > limit,
  };
}

// ------------------------------------------------------------------ debts

export interface DebtsQuery {
  complex?: string;
  minOverdueDays?: number;
  search?: string;
  employee?: string;
  limit?: number;
}

export function debts(data: UysotData, q: DebtsQuery) {
  const contractsById = new Map(data.contracts.map((c) => [c.uysotId, c]));
  const currencyOf = complexCurrencies(data);
  // Dollar debts are ranked against sum debts at the latest rate Uysot used.
  const rate =
    [...data.payments]
      .filter((p) => p.exchangeRate && p.date)
      .sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))[0]
      ?.exchangeRate ?? 12_000;

  const matched = data.debts
    .filter(
      (d) =>
        matchesComplex(d.complex, q.complex) &&
        (q.minOverdueDays === undefined ||
          (d.overdueDays ?? 0) >= q.minOverdueDays) &&
        matchesText(
          q.search,
          d.client,
          d.contractNumber,
          d.phone,
          d.flatNumber,
          d.note,
        ) &&
        matchesText(q.employee, d.employee),
    )
    .map((d) => ({
      ...d,
      currency: debtCurrency(d, contractsById, currencyOf),
    }));

  const total = zero();
  const initial = zero();
  const monthly = zero();
  const penalty = zero();
  for (const d of matched) {
    add(total, d.currency, d.debt);
    add(initial, d.currency, d.initialDebt);
    add(monthly, d.currency, d.monthlyDebt);
    add(penalty, d.currency, d.penalty);
  }

  const byComplex = new Map<string, { contracts: number; total: Money }>();
  for (const d of matched) {
    const g = byComplex.get(d.complex) ?? { contracts: 0, total: zero() };
    g.contracts += 1;
    add(g.total, d.currency, d.debt);
    byComplex.set(d.complex, g);
  }

  const inUzs = (d: { debt: number; currency: UysotCurrency }) =>
    d.currency === 'USD' ? d.debt * rate : d.debt;
  const sorted = [...matched].sort((a, b) => inUzs(b) - inUzs(a));
  const limit = clamp(q.limit, 30, 100);

  return {
    matched: matched.length,
    total: rounded(total),
    initialPaymentDebt: rounded(initial),
    monthlyPaymentDebt: rounded(monthly),
    penalty: rounded(penalty),
    byComplex: [...byComplex].map(([complex, g]) => ({
      complex,
      contracts: g.contracts,
      total: rounded(g.total),
    })),
    debts: sorted.slice(0, limit).map((d) => ({
      contractNumber: d.contractNumber,
      client: d.client,
      phone: d.phone,
      complex: d.complex,
      block: d.block,
      flatNumber: d.flatNumber,
      debt: d.debt,
      initialPaymentDebt: d.initialDebt,
      monthlyPaymentDebt: d.monthlyDebt,
      penalty: d.penalty,
      currency: d.currency,
      overdueDays: d.overdueDays,
      dueDate: d.dueDate,
      employee: d.employee,
      contractStatus: d.contractStatus,
      note: d.note || undefined,
    })),
    truncated: sorted.length > limit,
  };
}
