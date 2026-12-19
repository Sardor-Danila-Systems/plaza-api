/** Rows as stored in UysotSnapshot.rows, one shape per dataset. */

export type UysotCurrency = 'UZS' | 'USD';

export type FlatStatus = 'AVAILABLE' | 'BOOKED' | 'SOLD' | 'RESERVED' | 'OTHER';

export interface UysotFlat {
  complex: string;
  block: string;
  number: string;
  floor: number | null;
  rooms: number | null;
  area: number | null;
  pricePerM2: number | null;
  pricePerM2Repaired: number | null;
  totalPrice: number | null;
  totalPriceRepaired: number | null;
  repaired: boolean;
  status: FlatStatus;
  /** Uysot's own wording, e.g. «В продаже». */
  statusLabel: string;
  terraceArea: number | null;
  currency: UysotCurrency;
}

export type ContractStatus =
  'ACTIVE' | 'INITIAL' | 'COMPLETED' | 'CANCELLED' | 'OTHER';

export interface UysotContract {
  contractNumber: string;
  /** Uysot's internal contract id («Номер платежа по договору»); contract numbers can repeat after a cancellation, this cannot. */
  uysotId: string;
  client: string;
  phone: string;
  /** YYYY-MM-DD */
  date: string | null;
  complex: string;
  block: string;
  flatNumber: string;
  area: number | null;
  floor: number | null;
  rooms: number | null;
  employee: string;
  status: ContractStatus;
  statusLabel: string;
  priceBeforeDiscount: number | null;
  agreedPrice: number | null;
  discountPercent: number | null;
  discount: number | null;
  initialPayment: number | null;
  repaired: boolean;
  lastPayment: number | null;
  cancelReason: string;
  note: string;
  currency: UysotCurrency;
}

export interface UysotPayment {
  paymentNumber: string;
  contractNumber: string;
  contractUysotId: string;
  client: string;
  /** YYYY-MM-DD */
  date: string | null;
  employee: string;
  complex: string;
  method: string;
  /** Paid out of money the client already had on balance in Uysot: not new money, so Uysot leaves it out of income. */
  fromClientBalance: boolean;
  purpose: string;
  prepayment: number | null;
  monthly: number | null;
  /** In `currency`. */
  amount: number;
  /** UZS when Uysot gave no exchange rate (the early rows). */
  currency: UysotCurrency;
  amountUzs: number | null;
  amountUsd: number | null;
  exchangeRate: number | null;
  /** «Доход» is money in, «Затрат» money out (refunds). */
  direction: 'IN' | 'OUT';
  cancelled: boolean;
  comment: string;
}

export interface UysotDebt {
  contractNumber: string;
  contractUysotId: string;
  complex: string;
  block: string;
  flatNumber: string;
  client: string;
  phone: string;
  /** Days the oldest unpaid instalment is late. */
  overdueDays: number | null;
  totalOverdueDays: number | null;
  /** Due date of the unpaid instalment, YYYY-MM-DD. */
  dueDate: string | null;
  initialDebt: number;
  monthlyDebt: number;
  debt: number;
  penalty: number;
  contractStatus: string;
  note: string;
  employee: string;
}

export interface UysotRowsByDataset {
  FLATS: UysotFlat;
  CONTRACTS: UysotContract;
  PAYMENTS: UysotPayment;
  DEBTS: UysotDebt;
}
