# Meridian Retail POS & Ledger

A compact retail point-of-sale and double-entry accounting workspace for product sales, inventory, customer accounts, invoices, and financial reporting.

## Core workflows

- Search the product catalogue and build an order with quantity controls.
- Apply a percentage discount and review subtotal, discount, and net payable.
- Issue a cash or customer-credit invoice.
- Reduce stock quantities when a sale is completed.
- Create balanced journal entries for cash or receivables, sales discounts, revenue, cost of goods sold, and inventory.
- Review product stock, customer balances, invoice history, and the general ledger.

## Currency

The workspace stores monetary values as whole KHR amounts and displays USD equivalents using the fixed reference rate:

`1 USD = 4,000 KHR`

All invoice and journal calculations use integer KHR values. USD display values are derived from KHR and rounded to two decimal places.

## Technology

- React 19
- TypeScript
- Vite
- Tailwind CSS 4
- Lucide icons
- Browser local storage for this starter workspace

## Development

```bash
npm install
npm run dev
```

## Verification

```bash
npm run lint
npm test
npm run build
```

## Data handling

The retail workspace uses a new storage key, `generic_retail_pos_v1`. Existing browser storage under previous application keys is not imported or overwritten. Export, server-side persistence, authentication, and multi-user access are not included in this starter conversion and should be designed before production deployment.
