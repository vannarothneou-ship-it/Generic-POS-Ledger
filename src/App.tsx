import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft, ArrowUpRight, BarChart3, Check, ChevronDown,
  ClipboardList, CreditCard, LayoutDashboard, Package, Plus, ReceiptText, Search,
  ShoppingBag, ShoppingCart, Users, Wallet, X,
} from 'lucide-react';
import type { CartLine, Invoice, PaymentMethod, RetailState } from './types/retail';
import { createInitialState, loadRetailState, saveRetailState } from './services/retailRepository';
import { calculateDiscountKHR, formatKHR, formatUSDFromKHR } from './utils/money';
import { buildSaleJournal, customerOutstanding, invoiceSubtotal } from './utils/retailAccounting';

type View = 'sales' | 'inventory' | 'customers' | 'ledger' | 'reports';

const navigation = [
  { id: 'sales' as const, label: 'Sales terminal', khmer: 'ផ្ទាំងលក់', icon: ShoppingCart },
  { id: 'inventory' as const, label: 'Inventory', khmer: 'សារពើភ័ណ្ឌ', icon: Package },
  { id: 'customers' as const, label: 'Customers', khmer: 'អតិថិជន', icon: Users },
  { id: 'ledger' as const, label: 'General ledger', khmer: 'សៀវភៅគណនេយ្យ', icon: ClipboardList },
  { id: 'reports' as const, label: 'Reports', khmer: 'របាយការណ៍', icon: BarChart3 },
];

const categories = ['All items', 'Beverages', 'Food', 'Bakery', 'Accessories'];

function Metric({ label, value, note, icon: Icon }: {
  label: string; value: string; note: string; icon: typeof Wallet;
}) {
  return (
    <section className="metric-card">
      <div className="flex items-center justify-between gap-3">
        <span className="eyebrow">{label}</span>
        <Icon size={17} className="text-[#C9A86A]" aria-hidden="true" />
      </div>
      <div className="mt-3 text-[25px] font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="mt-1 text-xs text-[#7F8793]">{note}</div>
    </section>
  );
}

function App() {
  const [boot] = useState(() => {
    try {
      return { state: loadRetailState(), error: null as string | null };
    } catch (error) {
      return {
        state: createInitialState(),
        error: error instanceof Error ? error.message : 'Unable to read saved workspace data.',
      };
    }
  });
  const [state, setState] = useState<RetailState>(boot.state);
  const [storageError, setStorageError] = useState<string | null>(boot.error);
  const [activeView, setActiveView] = useState<View>('sales');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All items');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState('cus-walkin');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH');
  const [discountPercent, setDiscountPercent] = useState(0);
  const [lastInvoice, setLastInvoice] = useState<Invoice | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (storageError) return;
    try {
      saveRetailState(state);
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Unable to save workspace data.');
    }
  }, [state, storageError]);

  const selectedCustomer = state.customers.find((customer) => customer.id === customerId) ?? state.customers[0];
  const subtotalKHR = useMemo(() => invoiceSubtotal(cart), [cart]);
  const discountKHR = useMemo(() => calculateDiscountKHR(subtotalKHR, discountPercent), [subtotalKHR, discountPercent]);
  const totalKHR = subtotalKHR - discountKHR;
  const cartQuantity = cart.reduce((sum, line) => sum + line.quantity, 0);
  const todaySalesKHR = state.invoices
    .filter((invoice) => new Date(invoice.createdAt).toDateString() === new Date().toDateString())
    .reduce((sum, invoice) => sum + invoice.totalKHR, 0);
  const outstandingKHR = state.invoices
    .filter((invoice) => invoice.paymentMethod === 'CREDIT')
    .reduce((sum, invoice) => sum + invoice.totalKHR - invoice.paidKHR, 0);

  const filteredProducts = state.products.filter((product) => {
    const matchesCategory = category === 'All items' || product.category === category;
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || [product.name, product.nameKm, product.sku].some((value) => value.toLowerCase().includes(query));
    return matchesCategory && matchesSearch;
  });

  function addProduct(productId: string) {
    const product = state.products.find((item) => item.id === productId);
    if (!product || product.stock <= 0) return;
    setCart((current) => {
      const existing = current.find((line) => line.productId === productId);
      if (existing) {
        if (existing.quantity >= product.stock) return current;
        return current.map((line) => line.productId === productId ? { ...line, quantity: line.quantity + 1 } : line);
      }
      return [...current, {
        productId: product.id, sku: product.sku, name: product.name,
        quantity: 1, unitPriceKHR: product.priceKHR, unitCostKHR: product.costKHR,
      }];
    });
    setLastInvoice(null);
  }

  function updateQuantity(productId: string, nextQuantity: number) {
    const product = state.products.find((item) => item.id === productId);
    if (nextQuantity <= 0) {
      setCart((current) => current.filter((line) => line.productId !== productId));
      return;
    }
    if (!product || nextQuantity > product.stock) return;
    setCart((current) => current.map((line) => line.productId === productId ? { ...line, quantity: nextQuantity } : line));
  }

  function completeSale() {
    if (cart.length === 0 || totalKHR <= 0 || !selectedCustomer) return;
    if (paymentMethod === 'CREDIT' && selectedCustomer.id === 'cus-walkin') return;
    const now = new Date().toISOString();
    const invoice: Invoice = {
      id: `INV-${String(state.invoices.length + 1).padStart(5, '0')}`,
      createdAt: now,
      customerId: selectedCustomer.id,
      customerName: selectedCustomer.name,
      lines: cart.map((line) => ({ ...line })),
      subtotalKHR,
      discountKHR,
      totalKHR,
      paymentMethod,
      paidKHR: paymentMethod === 'CASH' ? totalKHR : 0,
    };
    const journal = buildSaleJournal(invoice);
    setState((current) => ({
      ...current,
      products: current.products.map((product) => {
        const sold = cart.find((line) => line.productId === product.id);
        return sold ? { ...product, stock: product.stock - sold.quantity } : product;
      }),
      invoices: [invoice, ...current.invoices],
      ledger: [...journal, ...current.ledger],
    }));
    setLastInvoice(invoice);
    setCart([]);
    setDiscountPercent(0);
    setPaymentMethod('CASH');
    setActiveView('sales');
  }

  if (storageError) {
    return (
      <main className="min-h-screen bg-[#0B0D10] p-6 text-[#F2F0EB] grid place-items-center">
        <section className="max-w-lg rounded-xl border border-[#303640] bg-[#12151A] p-7">
          <div className="text-xs font-semibold uppercase tracking-[0.16em] text-[#C9A86A]">Workspace data</div>
          <h1 className="mt-3 text-xl font-semibold">Saved data needs attention</h1>
          <p className="mt-3 text-sm leading-6 text-[#A8AFBA]">{storageError}</p>
          <p className="mt-3 text-xs leading-5 text-[#7F8793]">Your existing saved data has not been overwritten. Continuing creates a new retail workspace in a separate storage area.</p>
          <button className="gold-button mt-6" onClick={() => setStorageError(null)}>Start a new retail workspace</button>
        </section>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0D10] text-[#F2F0EB]">
      <div className="mx-auto flex min-h-screen max-w-[1600px]">
        <aside className={`app-sidebar ${mobileMenuOpen ? 'mobile-open' : ''}`}>
          <div className="border-b border-[#222730] px-5 py-6">
            <div className="flex items-center gap-3">
              <div className="brand-mark">G</div>
              <div>
                <div className="text-sm font-semibold tracking-wide">GENERIC POS</div>
                <div className="mt-0.5 text-[10px] uppercase tracking-[0.18em] text-[#7F8793]">Retail · Ledger</div>
              </div>
            </div>
          </div>
          <div className="px-4 pt-7">
            <div className="eyebrow px-3 pb-3">Workspace</div>
            <nav className="space-y-1" aria-label="Main navigation">
              {navigation.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button key={item.id} onClick={() => { setActiveView(item.id); setMobileMenuOpen(false); }}
                    className={`nav-item ${active ? 'nav-item-active' : ''}`} aria-current={active ? 'page' : undefined}>
                    <Icon size={17} />
                    <span className="min-w-0 flex-1 text-left">
                      <span className="block text-[13px] font-medium">{item.label}</span>
                      <span className="km-label mt-0.5 block text-[10px] text-[#737C88]">{item.khmer}</span>
                    </span>
                    {active && <span className="nav-indicator" />}
                  </button>
                );
              })}
            </nav>
          </div>
          <div className="mt-auto border-t border-[#222730] px-5 py-5">
            <div className="eyebrow">Exchange rate</div>
            <div className="mt-2 text-sm font-medium tabular-nums">1 USD <span className="text-[#C9A86A]">=</span> 4,000 KHR</div>
            <div className="mt-1 text-[11px] text-[#737C88]">Workspace currency reference</div>
          </div>
        </aside>

        <main className="min-w-0 flex-1">
          <header className="topbar">
            <div className="flex items-center gap-3">
              <button className="mobile-menu-button" onClick={() => setMobileMenuOpen((open) => !open)} aria-label="Toggle navigation">
                {mobileMenuOpen ? <X size={19} /> : <LayoutDashboard size={19} />}
              </button>
              <div>
                <div className="text-[15px] font-semibold">{navigation.find((item) => item.id === activeView)?.label}</div>
                <div className="mt-0.5 text-[11px] text-[#7F8793]">Commercial operations / <span className="km-label">ប្រតិបត្តិការពាណិជ្ជកម្ម</span></div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="hidden text-right sm:block">
                <div className="text-xs font-medium">Main Store</div>
                <div className="mt-0.5 text-[10px] text-[#7F8793]">Local workspace</div>
              </div>
              <div className="avatar">MS</div>
            </div>
          </header>

          <div className="page-content">
            <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Metric label="Sales today" value={formatKHR(todaySalesKHR)} note={formatUSDFromKHR(todaySalesKHR) + ' · Gross sales'} icon={Wallet} />
              <Metric label="Outstanding receivables" value={formatKHR(outstandingKHR)} note={formatUSDFromKHR(outstandingKHR) + ' · Customer credit'} icon={CreditCard} />
              <Metric label="Invoices recorded" value={String(state.invoices.length)} note={`${state.products.length} products in catalogue`} icon={ReceiptText} />
            </div>

            {activeView === 'sales' && (
              <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_390px]">
                <section className="min-w-0">
                  <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <div className="eyebrow">Point of sale</div>
                      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Sales terminal</h1>
                      <p className="mt-1 text-xs text-[#7F8793]">Select products to build an invoice. <span className="km-label">ជ្រើសរើសទំនិញដើម្បីបង្កើតវិក្កយបត្រ</span></p>
                    </div>
                    <div className="search-field w-full sm:w-64">
                      <Search size={16} className="text-[#7F8793]" />
                      <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search name or SKU..." aria-label="Search products" />
                    </div>
                  </div>
                  <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
                    {categories.map((item) => (
                      <button key={item} onClick={() => setCategory(item)} className={`category-chip ${category === item ? 'category-chip-active' : ''}`}>{item}</button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:grid-cols-3">
                    {filteredProducts.map((product) => (
                      <button key={product.id} onClick={() => addProduct(product.id)} disabled={product.stock <= 0} className="product-card text-left disabled:cursor-not-allowed disabled:opacity-40">
                        <div className="flex items-start justify-between gap-3">
                          <div className="product-icon"><ShoppingBag size={19} /></div>
                          <span className={`stock-pill ${product.stock <= 10 ? 'stock-low' : ''}`}>{product.stock} in stock</span>
                        </div>
                        <div className="mt-4 text-sm font-semibold">{product.name}</div>
                        <div className="km-label mt-1 text-xs text-[#7F8793]">{product.nameKm}</div>
                        <div className="mt-4 flex items-end justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold tabular-nums text-[#D7BD8D]">{formatKHR(product.priceKHR)}</div>
                            <div className="mt-0.5 text-[10px] text-[#7F8793]">{formatUSDFromKHR(product.priceKHR)} · {product.sku}</div>
                          </div>
                          <span className="add-product"><Plus size={16} /></span>
                        </div>
                      </button>
                    ))}
                    {filteredProducts.length === 0 && <div className="empty-state sm:col-span-2">No products match this search.</div>}
                  </div>
                </section>

                <aside className="cart-panel">
                  <div className="flex items-center justify-between border-b border-[#222730] px-5 py-4">
                    <div>
                      <div className="text-sm font-semibold">Current order</div>
                      <div className="mt-1 text-[11px] text-[#7F8793]">{cartQuantity} items · {cart.length} lines</div>
                    </div>
                    <span className="cart-count">{cartQuantity}</span>
                  </div>
                  <div className="space-y-3 border-b border-[#222730] p-4">
                    <label className="field-label" htmlFor="customer-select">Customer</label>
                    <div className="select-wrap">
                      <select id="customer-select" value={customerId} onChange={(event) => setCustomerId(event.target.value)}>
                        {state.customers.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
                      </select>
                      <ChevronDown size={15} />
                    </div>
                  </div>
                  <div className="cart-lines">
                    {cart.length === 0 ? (
                      <div className="empty-cart">
                        <div className="empty-cart-icon"><ShoppingCart size={22} /></div>
                        <div className="mt-3 text-sm font-medium">Your order is empty</div>
                        <div className="mt-1 text-xs text-[#737C88]">Choose a product to get started.</div>
                      </div>
                    ) : cart.map((line) => (
                      <div key={line.productId} className="cart-line">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium">{line.name}</div>
                          <div className="mt-1 text-[10px] text-[#7F8793]">{line.sku} · {formatKHR(line.unitPriceKHR)}</div>
                          <div className="mt-2 flex items-center gap-2">
                            <button className="quantity-button" onClick={() => updateQuantity(line.productId, line.quantity - 1)} aria-label={`Decrease ${line.name} quantity`}>−</button>
                            <span className="min-w-5 text-center text-xs tabular-nums">{line.quantity}</span>
                            <button className="quantity-button" onClick={() => updateQuantity(line.productId, line.quantity + 1)} aria-label={`Increase ${line.name} quantity`}>+</button>
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-semibold tabular-nums">{formatKHR(line.quantity * line.unitPriceKHR)}</div>
                          <button className="remove-line mt-2" onClick={() => updateQuantity(line.productId, 0)}>Remove</button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-3 border-t border-[#222730] p-4">
                    <div className="flex items-center justify-between">
                      <label className="field-label" htmlFor="discount-input">Discount</label>
                      <div className="discount-input"><input id="discount-input" type="number" min="0" max="100" value={discountPercent} onChange={(event) => setDiscountPercent(Math.min(100, Math.max(0, Number(event.target.value))))} /><span>%</span></div>
                    </div>
                    <div className="flex justify-between text-xs text-[#9BA3AE]"><span>Subtotal</span><span className="tabular-nums">{formatKHR(subtotalKHR)}</span></div>
                    <div className="flex justify-between text-xs text-[#9BA3AE]"><span>Discount</span><span className="tabular-nums">− {formatKHR(discountKHR)}</span></div>
                    <div className="flex items-end justify-between border-t border-[#303640] pt-3">
                      <div><div className="field-label">Net payable</div><div className="mt-1 text-[10px] text-[#7F8793]">{formatUSDFromKHR(totalKHR)}</div></div>
                      <div className="text-xl font-semibold tracking-tight tabular-nums text-[#E3C995]">{formatKHR(totalKHR)}</div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 rounded-lg bg-[#0B0D10] p-1">
                      <button className={`payment-option ${paymentMethod === 'CASH' ? 'payment-option-active' : ''}`} onClick={() => setPaymentMethod('CASH')}><Wallet size={14} /> Cash</button>
                      <button className={`payment-option ${paymentMethod === 'CREDIT' ? 'payment-option-active' : ''}`} onClick={() => setPaymentMethod('CREDIT')} disabled={customerId === 'cus-walkin'}><CreditCard size={14} /> Credit</button>
                    </div>
                    {paymentMethod === 'CREDIT' && customerId === 'cus-walkin' && <p className="text-[10px] text-[#D7A76C]">Select a registered customer to record a credit invoice.</p>}
                    <button className="gold-button w-full" disabled={cart.length === 0 || totalKHR <= 0 || (paymentMethod === 'CREDIT' && customerId === 'cus-walkin')} onClick={completeSale}>
                      <Check size={16} /> Complete sale
                    </button>
                    {lastInvoice && <div className="success-note"><Check size={14} /> {lastInvoice.id} · Invoice recorded</div>}
                  </div>
                </aside>
              </div>
            )}

            {activeView === 'inventory' && (
              <section className="surface-card">
                <div className="section-heading"><div><div className="eyebrow">Catalogue management</div><h1 className="mt-1 text-xl font-semibold">Inventory</h1></div><span className="muted-count">{state.products.length} products</span></div>
                <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Product</th><th>SKU</th><th>Category</th><th className="text-right">Unit price</th><th className="text-right">Stock</th><th>Status</th></tr></thead><tbody>
                  {state.products.map((product) => <tr key={product.id}><td><div className="font-medium">{product.name}</div><div className="km-label mt-1 text-[10px] text-[#737C88]">{product.nameKm}</div></td><td className="tabular-nums">{product.sku}</td><td>{product.category}</td><td className="text-right tabular-nums">{formatKHR(product.priceKHR)}<div className="text-[10px] text-[#737C88]">{formatUSDFromKHR(product.priceKHR)}</div></td><td className="text-right tabular-nums">{product.stock} {product.unit}</td><td><span className={`status-pill ${product.stock <= 10 ? 'status-warning' : 'status-good'}`}>{product.stock <= 10 ? 'Low stock' : 'In stock'}</span></td></tr>)}
                </tbody></table></div>
              </section>
            )}

            {activeView === 'customers' && (
              <section className="surface-card">
                <div className="section-heading"><div><div className="eyebrow">Customer accounts</div><h1 className="mt-1 text-xl font-semibold">Customers</h1></div><span className="muted-count">{state.customers.length} records</span></div>
                <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Customer</th><th>Phone</th><th className="text-right">Outstanding</th><th>Account</th></tr></thead><tbody>
                  {state.customers.map((customer) => { const balance = customerOutstanding(state.invoices, customer.id); return <tr key={customer.id}><td className="font-medium">{customer.name}</td><td>{customer.phone || '—'}</td><td className="text-right tabular-nums">{formatKHR(balance)}<div className="text-[10px] text-[#737C88]">{formatUSDFromKHR(balance)}</div></td><td><span className={`status-pill ${balance > 0 ? 'status-warning' : 'status-good'}`}>{balance > 0 ? 'Credit balance' : 'Current'}</span></td></tr>; })}
                </tbody></table></div>
              </section>
            )}

            {activeView === 'ledger' && (
              <section className="surface-card">
                <div className="section-heading"><div><div className="eyebrow">Double-entry accounting</div><h1 className="mt-1 text-xl font-semibold">General ledger</h1></div><span className="muted-count">{state.ledger.length} entries</span></div>
                <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Date</th><th>Reference</th><th>Account</th><th>Description</th><th className="text-right">Debit (KHR)</th><th className="text-right">Credit (KHR)</th></tr></thead><tbody>
                  {state.ledger.map((entry) => <tr key={entry.id}><td className="whitespace-nowrap">{new Date(entry.createdAt).toLocaleDateString()}</td><td className="tabular-nums">{entry.invoiceId}</td><td className="font-medium">{entry.account}</td><td className="text-[#929AA5]">{entry.description}</td><td className="text-right tabular-nums">{entry.debitKHR ? entry.debitKHR.toLocaleString() : '—'}</td><td className="text-right tabular-nums">{entry.creditKHR ? entry.creditKHR.toLocaleString() : '—'}</td></tr>)}
                  {state.ledger.length === 0 && <tr><td colSpan={6} className="py-12 text-center text-[#737C88]">Ledger entries will appear after the first completed sale.</td></tr>}
                </tbody></table></div>
              </section>
            )}

            {activeView === 'reports' && (
              <section className="space-y-5">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Metric label="Recorded sales" value={formatKHR(state.invoices.reduce((sum, invoice) => sum + invoice.totalKHR, 0))} note="All recorded invoices" icon={ArrowUpRight} />
                  <Metric label="Customer receivables" value={formatKHR(outstandingKHR)} note="Unpaid credit invoices" icon={ArrowDownLeft} />
                </div>
                <div className="surface-card">
                  <div className="section-heading"><div><div className="eyebrow">Recent activity</div><h2 className="mt-1 text-lg font-semibold">Sales invoices</h2></div></div>
                  <div className="overflow-x-auto"><table className="data-table"><thead><tr><th>Invoice</th><th>Date</th><th>Customer</th><th>Method</th><th className="text-right">Net payable</th></tr></thead><tbody>
                    {state.invoices.map((invoice) => <tr key={invoice.id}><td className="font-medium tabular-nums">{invoice.id}</td><td>{new Date(invoice.createdAt).toLocaleString()}</td><td>{invoice.customerName}</td><td><span className="status-pill">{invoice.paymentMethod}</span></td><td className="text-right font-medium tabular-nums">{formatKHR(invoice.totalKHR)}</td></tr>)}
                    {state.invoices.length === 0 && <tr><td colSpan={5} className="py-12 text-center text-[#737C88]">No invoices recorded yet.</td></tr>}
                  </tbody></table></div>
                </div>
              </section>
            )}
          </div>
          <footer className="page-footer"><span>GENERIC POS RETAIL LEDGER</span><span>Local workspace · 1 USD = 4,000 KHR</span></footer>
        </main>
      </div>
    </div>
  );
}

export default App;
