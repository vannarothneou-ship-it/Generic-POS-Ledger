import type { RetailState } from '../types/retail';

export const RETAIL_STORAGE_KEY = 'generic_retail_pos_v1';

export function createInitialState(): RetailState {
  return {
    products: [
      { id: 'prd-001', sku: 'DRK-001', name: 'Still Water 500ml', nameKm: 'ទឹកសុទ្ធ ៥០០មល', category: 'Beverages', unit: 'bottle', priceKHR: 2000, costKHR: 1100, stock: 120 },
      { id: 'prd-002', sku: 'DRK-002', name: 'Sparkling Water', nameKm: 'ទឹកមានហ្គាស', category: 'Beverages', unit: 'bottle', priceKHR: 4000, costKHR: 2300, stock: 64 },
      { id: 'prd-003', sku: 'FOD-001', name: 'Iced Coffee', nameKm: 'កាហ្វេទឹកកក', category: 'Beverages', unit: 'cup', priceKHR: 7000, costKHR: 3200, stock: 38 },
      { id: 'prd-004', sku: 'FOD-002', name: 'Butter Croissant', nameKm: 'នំក្រូសង់', category: 'Bakery', unit: 'piece', priceKHR: 8000, costKHR: 4100, stock: 26 },
      { id: 'prd-005', sku: 'FOD-003', name: 'Chicken Sandwich', nameKm: 'នំសាំងវិចមាន់', category: 'Food', unit: 'piece', priceKHR: 14000, costKHR: 7600, stock: 18 },
      { id: 'prd-006', sku: 'ACC-001', name: 'Reusable Tote Bag', nameKm: 'ថង់ក្រណាត់ប្រើឡើងវិញ', category: 'Accessories', unit: 'piece', priceKHR: 12000, costKHR: 5000, stock: 42 },
      { id: 'prd-007', sku: 'ACC-002', name: 'Ceramic Cup', nameKm: 'ពែងសេរ៉ាមិច', category: 'Accessories', unit: 'piece', priceKHR: 18000, costKHR: 9000, stock: 15 },
      { id: 'prd-008', sku: 'FOD-004', name: 'Chocolate Muffin', nameKm: 'នំម៉ាហ្វិនសូកូឡា', category: 'Bakery', unit: 'piece', priceKHR: 6500, costKHR: 3000, stock: 31 },
    ],
    customers: [
      { id: 'cus-walkin', name: 'Walk-in Customer', phone: '' },
      { id: 'cus-001', name: 'Sokha Trading', phone: '012 345 678' },
      { id: 'cus-002', name: 'Dara Chan', phone: '098 765 432' },
      { id: 'cus-003', name: 'Mekong Office', phone: '010 222 333' },
    ],
    invoices: [],
    ledger: [],
  };
}

function isRetailState(value: unknown): value is RetailState {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<RetailState>;
  return Array.isArray(candidate.products)
    && Array.isArray(candidate.customers)
    && Array.isArray(candidate.invoices)
    && Array.isArray(candidate.ledger);
}

export function loadRetailState(): RetailState {
  const raw = window.localStorage.getItem(RETAIL_STORAGE_KEY);
  if (raw === null) return createInitialState();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Saved retail workspace data is not valid JSON. The original data was left unchanged.');
  }
  if (!isRetailState(parsed)) {
    throw new Error('Saved retail workspace data has an unsupported structure. The original data was left unchanged.');
  }
  return parsed;
}

export function saveRetailState(state: RetailState): void {
  window.localStorage.setItem(RETAIL_STORAGE_KEY, JSON.stringify(state));
}
