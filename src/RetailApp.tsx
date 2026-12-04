import React, { useEffect, useMemo, useState } from 'react';
import { Activity, ClipboardList, Package, ReceiptText, ShoppingCart } from 'lucide-react';
import { applySale, calculateSale, loadRetailState, STORAGE_KEY, type CartLine, type Currency, type RetailState } from './retail/model';

const money = (value: number, currency: Currency) =>
  currency === 'USD' ? `$${(value / 100).toFixed(2)}` : `${value.toLocaleString()} ៛`;

export default function RetailApp() {
  const [initial] = useState(() => loadRetailState({ getItem: (key) => window.localStorage.getItem(key) }));
  const [state, setState] = useState<RetailState>(initial.state);
  const [warning, setWarning] = useState<string | null>(initial.warning);
  const [storageBlocked, setStorageBlocked] = useState(initial.warning !== null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [currency, setCurrency] = useState<Currency>('KHR');
  const [paid, setPaid] = useState('');
  const [discount, setDiscount] = useState('0');
  const [tab, setTab] = useState<'checkout' | 'products' | 'sales' | 'ledger'>('checkout');
  const [productName, setProductName] = useState('');
  const [productSku, setProductSku] = useState('');
  const [productPrice, setProductPrice] = useState('');
  const [productStock, setProductStock] = useState('');

  useEffect(() => {
    if (storageBlocked) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      setStorageBlocked(true);
      setWarning('Could not save changes to this browser. Your changes are not being saved. Retry storage before continuing.');
    }
  }, [state, storageBlocked]);

  function retryStorage() {
    const result = loadRetailState({ getItem: (key) => window.localStorage.getItem(key) });
    setState(result.state);
    setWarning(result.warning);
    setStorageBlocked(result.warning !== null);
  }

  const cartItems = useMemo(() => cart.map((line) => ({
    ...line,
    product: state.products.find((product) => product.id === line.productId)!,
  })).filter((line) => line.product), [cart, state.products]);

  const subtotal = cartItems.reduce((sum, line) => sum + line.product.priceMinor * line.quantity, 0);
  const discountValue = Number(discount);
  const total = subtotal - (Number.isSafeInteger(discountValue) && discountValue >= 0 && discountValue <= subtotal ? discountValue : 0);

  function addToCart(productId: string) {
    const product = state.products.find((item) => item.id === productId);
    if (!product || !product.active || product.currency !== currency) return;
    setCart((current) => {
      const existing = current.find((line) => line.productId === productId);
      if (existing) return current.map((line) => line.productId === productId && line.quantity < product.stock ? { ...line, quantity: line.quantity + 1 } : line);
      return product.stock > 0 ? [...current, { productId, quantity: 1 }] : current;
    });
  }

  function checkout() {
    if (storageBlocked) return;
    try {
      const sale = calculateSale(state, cart, currency, Number(paid), Number(discount), `S-${crypto.randomUUID()}`);
      setState((current) => applySale(current, sale));
      setCart([]);
      setPaid('');
      setDiscount('0');
      setWarning(null);
    } catch (error) {
      setWarning(error instanceof Error ? error.message : 'Unable to complete this sale.');
    }
  }

  function addProduct(event: React.FormEvent) {
    event.preventDefault();
    if (storageBlocked) return;
    const price = Number(productPrice);
    const stock = Number(productStock);
    if (!productName.trim() || !productSku.trim() || !Number.isSafeInteger(price) || price <= 0 || !Number.isSafeInteger(stock) || stock < 0) {
      setWarning('Enter a product name, SKU, valid whole-unit price, and non-negative stock.');
      return;
    }
    if (state.products.some((product) => product.sku.toLowerCase() === productSku.trim().toLowerCase())) {
      setWarning('That SKU already exists.');
      return;
    }
    setState((current) => ({ ...current, products: [...current.products, { id: `p-${crypto.randomUUID()}`, sku: productSku.trim(), name: productName.trim(), priceMinor: price, currency, stock, active: true }] }));
    setProductName(''); setProductSku(''); setProductPrice(''); setProductStock(''); setWarning(null);
  }

  const tabs = [
    { id: 'checkout', label: 'Checkout', icon: ShoppingCart },
    { id: 'products', label: 'Products', icon: Package },
    { id: 'sales', label: 'Sales', icon: ReceiptText },
    { id: 'ledger', label: 'Ledger', icon: ClipboardList },
  ] as const;

  return <div className="min-h-screen bg-slate-100 text-slate-900">
    <header className="border-b border-slate-200 bg-white px-4 py-4 sm:px-8">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-[.18em] text-slate-500">Retail operations</p><h1 className="text-xl font-bold tracking-tight">Retail POS &amp; Ledger</h1></div>
        <div className="flex items-center gap-2 rounded-xl bg-slate-100 p-1 text-sm">
          <button onClick={() => setCurrency('KHR')} className={`rounded-lg px-3 py-2 ${currency === 'KHR' ? 'bg-white shadow-sm font-semibold' : ''}`}>KHR</button>
          <button onClick={() => setCurrency('USD')} className={`rounded-lg px-3 py-2 ${currency === 'USD' ? 'bg-white shadow-sm font-semibold' : ''}`}>USD</button>
        </div>
      </div>
    </header>
    <main className="mx-auto max-w-7xl p-4 sm:p-8">
      {warning && <div role="alert" className="mb-5 flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950"><span>{warning}</span><div className="flex shrink-0 gap-3">{storageBlocked && <button onClick={retryStorage} className="font-semibold underline">Retry load</button>}{!storageBlocked && <button onClick={() => setWarning(null)} className="font-semibold underline">Dismiss</button>}</div></div>}
      <nav className="mb-6 flex flex-wrap gap-2">{tabs.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => setTab(id)} className={`inline-flex min-h-11 items-center gap-2 rounded-xl px-4 text-sm font-semibold ${tab === id ? 'bg-slate-900 text-white' : 'border border-slate-200 bg-white text-slate-700'}`}><Icon size={16}/>{label}</button>)}</nav>
      {tab === 'checkout' && <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <section><div className="mb-3 flex items-center justify-between"><h2 className="text-lg font-bold">Product catalog</h2><span className="text-sm text-slate-500">{state.products.filter(p => p.active && p.currency === currency).length} items</span></div><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{state.products.filter(p => p.active && p.currency === currency).map(product => <button key={product.id} onClick={() => addToCart(product.id)} disabled={product.stock < 1} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-slate-400 disabled:opacity-50"><div className="flex items-start justify-between"><Package className="text-slate-500" size={20}/><span className="text-xs text-slate-500">{product.stock} in stock</span></div><h3 className="mt-5 font-semibold">{product.name}</h3><p className="mt-1 text-xs text-slate-500">{product.sku}</p><p className="mt-3 text-lg font-bold">{money(product.priceMinor, currency)}</p></button>)}</div></section>
        <aside className="h-fit rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">Current sale</h2><span className="text-sm text-slate-500">{cart.length} lines</span></div><div className="space-y-3">{cartItems.length === 0 && <p className="py-8 text-center text-sm text-slate-500">Select products to begin.</p>}{cartItems.map(line => <div key={line.productId} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3"><div className="min-w-0"><p className="truncate text-sm font-semibold">{line.product.name}</p><p className="text-xs text-slate-500">{money(line.product.priceMinor, currency)} each</p></div><div className="flex items-center gap-2"><button onClick={() => setCart(current => current.map(item => item.productId === line.productId ? {...item, quantity: Math.max(0, item.quantity - 1)} : item).filter(item => item.quantity > 0))} className="h-8 w-8 rounded-lg bg-slate-100">−</button><span className="w-5 text-center text-sm font-semibold">{line.quantity}</span><button onClick={() => addToCart(line.productId)} className="h-8 w-8 rounded-lg bg-slate-100">+</button></div></div>)}</div>
          <div className="mt-4 space-y-3 border-t border-slate-200 pt-4"><div className="flex justify-between text-sm"><span>Subtotal</span><strong>{money(subtotal, currency)}</strong></div><label className="block text-sm">Discount ({currency} minor units)<input type="number" min="0" step="1" value={discount} onChange={e => setDiscount(e.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3"/></label><div className="flex justify-between text-base font-bold"><span>Total</span><span>{money(total, currency)}</span></div><label className="block text-sm">Amount received<input type="number" min="0" step="1" value={paid} onChange={e => setPaid(e.target.value)} className="mt-1 min-h-10 w-full rounded-lg border border-slate-300 px-3"/></label><button onClick={checkout} disabled={!cart.length || storageBlocked} className="min-h-12 w-full rounded-xl bg-slate-900 font-semibold text-white disabled:opacity-40">Complete sale</button></div>
        </aside>
      </div>}
      {tab === 'products' && <div className="grid gap-6 lg:grid-cols-[1fr_340px]"><section className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><div className="border-b border-slate-100 p-5"><h2 className="font-bold">Inventory</h2></div><div className="divide-y divide-slate-100">{state.products.map(p => <div key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"><div><p className="font-semibold">{p.name}</p><p className="text-xs text-slate-500">{p.sku} · {p.currency}</p></div><div className="text-right"><p className="font-semibold">{money(p.priceMinor,p.currency)}</p><p className="text-xs text-slate-500">{p.stock} in stock</p></div></div>)}</div></section><form onSubmit={addProduct} className="h-fit space-y-3 rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-bold">Add product</h2><input required placeholder="Product name" value={productName} onChange={e=>setProductName(e.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 px-3"/><input required placeholder="SKU" value={productSku} onChange={e=>setProductSku(e.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 px-3"/><input required type="number" min="1" step="1" placeholder={`Price in ${currency} minor units`} value={productPrice} onChange={e=>setProductPrice(e.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 px-3"/><input required type="number" min="0" step="1" placeholder="Opening stock" value={productStock} onChange={e=>setProductStock(e.target.value)} className="min-h-11 w-full rounded-lg border border-slate-300 px-3"/><button disabled={storageBlocked} className="min-h-11 w-full rounded-xl bg-slate-900 font-semibold text-white disabled:opacity-40">Save product</button><p className="text-xs text-slate-500">Prices are entered in whole KHR or cents for USD.</p></form></div>}
      {tab === 'sales' && <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white"><div className="border-b border-slate-100 p-5"><h2 className="font-bold">Sales history</h2></div>{state.sales.length === 0 ? <p className="p-8 text-center text-sm text-slate-500">No sales recorded yet.</p> : <div className="divide-y divide-slate-100">{state.sales.map(sale => <div key={sale.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"><div><p className="font-semibold">{sale.id}</p><p className="text-xs text-slate-500">{new Date(sale.createdAt).toLocaleString()} · {sale.lines.length} lines</p></div><p className="font-bold">{money(sale.totalMinor,sale.currency)}</p></div>)}</div>}</section>}
      {tab === 'ledger' && <div className="grid gap-4 sm:grid-cols-3"><div className="rounded-2xl border border-slate-200 bg-white p-5"><Activity className="mb-3 text-slate-500"/><p className="text-sm text-slate-500">Recorded sales</p><p className="mt-1 text-2xl font-bold">{state.sales.length}</p></div><div className="rounded-2xl border border-slate-200 bg-white p-5"><ReceiptText className="mb-3 text-slate-500"/><p className="text-sm text-slate-500">KHR sales total</p><p className="mt-1 text-2xl font-bold">{money(state.sales.filter(s=>s.currency==='KHR').reduce((sum,s)=>sum+s.totalMinor,0),'KHR')}</p></div><div className="rounded-2xl border border-slate-200 bg-white p-5"><ClipboardList className="mb-3 text-slate-500"/><p className="text-sm text-slate-500">USD sales total</p><p className="mt-1 text-2xl font-bold">{money(state.sales.filter(s=>s.currency==='USD').reduce((sum,s)=>sum+s.totalMinor,0),'USD')}</p></div></div>}
      <footer className="mt-8 text-xs text-slate-500">Local browser storage only · Export, backup, multi-user access, and server-side controls are not yet implemented.</footer>
    </main>
  </div>;
}
