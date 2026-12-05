export type PaymentMethod = 'CASH' | 'CREDIT';

export interface Product {
  id: string;
  sku: string;
  name: string;
  nameKm: string;
  category: string;
  unit: string;
  priceKHR: number;
  costKHR: number;
  stock: number;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
}

export interface CartLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceKHR: number;
  unitCostKHR: number;
}

export interface Invoice {
  id: string;
  createdAt: string;
  customerId: string;
  customerName: string;
  lines: CartLine[];
  subtotalKHR: number;
  discountKHR: number;
  totalKHR: number;
  paymentMethod: PaymentMethod;
  paidKHR: number;
}

export interface LedgerEntry {
  id: string;
  invoiceId: string;
  createdAt: string;
  account: string;
  debitKHR: number;
  creditKHR: number;
  description: string;
}

export interface RetailState {
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  ledger: LedgerEntry[];
}
