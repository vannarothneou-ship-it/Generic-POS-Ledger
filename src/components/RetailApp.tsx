import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Archive, Boxes, CircleAlert, PackagePlus, Plus, Search, SlidersHorizontal } from 'lucide-react';
import {
  createRetailProduct,
  adjustRetailStock,
  setRetailProductStatus,
  updateRetailProduct,
  type ProductDraft,
} from '../retail/catalogue';
import {
  createEmptyRetailState,
  RetailLocalStorageRepository,
  type RetailPersistenceState,
} from '../retail/persistence';
import type { RetailProduct } from '../retail/types';
import { RetailValidationError } from '../retail/validation';

const LOCATION_ID = 'main';

function makeId(prefix: string): string {
  return `${prefix}_${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}_${Math.random().toString(36).slice(2)}`}`;
}

function formatPrice(product: RetailProduct): string {
  return product.currency === 'KHR'
    ? `៛${new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(product.unitPriceMinor)}`
    : `$${(product.unitPriceMinor / 100).toFixed(2)}`;
}

function priceToMinor(value: string, currency: RetailProduct['currency']): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) {
    throw new RetailValidationError('Enter a valid non-negative price.');
  }
  const parsed = Number(value);
  const minor = currency === 'KHR' ? parsed : Math.round(parsed * 100);
  if (!Number.isSafeInteger(minor) || minor < 0) {
    throw new RetailValidationError('Price is outside the supported range.');
  }
  if (currency === 'KHR' && !Number.isInteger(parsed)) {
    throw new RetailValidationError('KHR prices must be whole riel amounts.');
  }
  return minor;
}

const emptyDraft = (): ProductDraft => ({
  sku: '',
  name: '',
  barcode: '',
  categoryId: '',
  unit: 'pcs',
  currency: 'KHR',
  unitPriceMinor: 0,
});

export const RetailApp: React.FC = () => {
  const repositoryRef = useRef<RetailLocalStorageRepository | null>(null);
  if (!repositoryRef.current) repositoryRef.current = new RetailLocalStorageRepository();
  const repository = repositoryRef.current;

  const [initial] = useState(() => {
    try {
      return { state: repository.loadState(), error: '' };
    } catch (error) {
      return {
        state: createEmptyRetailState(),
        error: error instanceof Error ? error.message : 'Unable to load retail data.',
      };
    }
  });
  const [state, setState] = useState<RetailPersistenceState>(initial.state);
  const [storageError, setStorageError] = useState(initial.error);
  const [saveError, setSaveError] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ProductDraft>(emptyDraft);
  const [priceInput, setPriceInput] = useState('0');
  const [formError, setFormError] = useState('');
  const [stockProductId, setStockProductId] = useState('');
  const [stockDelta, setStockDelta] = useState('1');
  const [stockNote, setStockNote] = useState('');
  const [stockError, setStockError] = useState('');
  const [showStock, setShowStock] = useState(false);

  useEffect(() => {
    if (storageError) return;
    try {
      repository.saveState(state);
      setSaveError('');
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Unable to save retail changes.');
    }
  }, [repository, state, storageError]);

  const filteredProducts = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase('en');
    return state.products
      .filter((product) => statusFilter === 'ALL' || product.status === statusFilter)
      .filter((product) => !needle || [
        product.name, product.sku, product.barcode ?? '', product.categoryId ?? '',
      ].some((value) => value.toLocaleLowerCase('en').includes(needle)))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [state.products, query, statusFilter]);

  const activeCount = state.products.filter((product) => product.status === 'ACTIVE').length;
  const lowStockCount = state.inventory.filter((balance) => {
    const product = state.products.find((item) => item.id === balance.productId);
    return product?.status === 'ACTIVE' && balance.reorderLevel > 0 && balance.quantityOnHand <= balance.reorderLevel;
  }).length;
  const stockProduct = state.products.find((product) => product.id === stockProductId);

  const openCreate = () => {
    setEditingId(null);
    setDraft(emptyDraft());
    setPriceInput('0');
    setFormError('');
    setEditorOpen(true);
  };

  const openEdit = (product: RetailProduct) => {
    setEditingId(product.id);
    setDraft({
      sku: product.sku,
      name: product.name,
      barcode: product.barcode ?? '',
      categoryId: product.categoryId ?? '',
      unit: product.unit,
      currency: product.currency,
      unitPriceMinor: product.unitPriceMinor,
    });
    setPriceInput(product.currency === 'KHR'
      ? String(product.unitPriceMinor)
      : (product.unitPriceMinor / 100).toFixed(2));
    setFormError('');
    setEditorOpen(true);
  };

  const saveProduct = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const productDraft = { ...draft, unitPriceMinor: priceToMinor(priceInput, draft.currency) };
      const next = editingId
        ? updateRetailProduct(state, editingId, productDraft)
        : createRetailProduct(state, productDraft, makeId('product'));
      setState(next);
      setEditorOpen(false);
      setFormError('');
    } catch (error) {
      setFormError(error instanceof Error ? error.message : 'Product could not be saved.');
    }
  };

  const submitStock = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const quantityDelta = Number(stockDelta);
      const next = adjustRetailStock(state, {
        productId: stockProductId,
        locationId: LOCATION_ID,
        quantityDelta,
        note: stockNote,
      }, makeId('stock'));
      setState(next);
      setStockDelta('1');
      setStockNote('');
      setStockError('');
    } catch (error) {
      setStockError(error instanceof Error ? error.message : 'Stock could not be adjusted.');
    }
  };

  const inventoryByProduct = useMemo(
    () => new Map(state.inventory.map((balance) => [balance.productId, balance])),
    [state.inventory]
  );

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 px-4 py-3 backdrop-blur sm:px-6">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[var(--text-muted)]">Generic POS Ledger</div>
            <h1 className="apple-display text-xl font-semibold">Products & inventory</h1>
          </div>
          <button type="button" onClick={openCreate} className="apple-btn-primary inline-flex min-h-11 items-center gap-2 px-4 text-sm font-semibold">
            <Plus size={16} /> Add product
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-5 sm:px-6">
        {storageError && (
          <div role="alert" className="rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-sm text-[var(--status-danger-fg)]">
            Saved retail data could not be loaded. Nothing has been overwritten. {storageError}
          </div>
        )}
        {saveError && (
          <div role="alert" className="rounded-md border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-sm text-[var(--status-danger-fg)]">
            Changes are not confirmed as saved. {saveError}
          </div>
        )}

        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="ledger-card rounded-md border p-4">
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]"><Boxes size={15} /> Active products</div>
            <div className="mt-2 font-mono-digits text-2xl font-semibold">{activeCount}</div>
          </div>
          <div className="ledger-card rounded-md border p-4">
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]"><PackagePlus size={15} /> Tracked stock lines</div>
            <div className="mt-2 font-mono-digits text-2xl font-semibold">{state.inventory.length}</div>
          </div>
          <div className="ledger-card rounded-md border p-4">
            <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]"><CircleAlert size={15} /> At or below reorder level</div>
            <div className="mt-2 font-mono-digits text-2xl font-semibold">{lowStockCount}</div>
          </div>
        </section>

        <section className="ledger-card rounded-md border">
          <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold">Product catalogue</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">Manage SKUs, barcodes, prices and on-hand quantities.</p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="relative block">
                <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                <input aria-label="Search products" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, SKU or barcode" className="min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] pl-9 pr-3 text-sm sm:w-64" />
              </label>
              <label className="flex min-h-11 items-center gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm">
                <SlidersHorizontal size={15} className="text-[var(--text-muted)]" />
                <select aria-label="Filter product status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as typeof statusFilter)} className="bg-transparent">
                  <option value="ACTIVE">Active</option>
                  <option value="ARCHIVED">Archived</option>
                  <option value="ALL">All products</option>
                </select>
              </label>
            </div>
          </div>

          {filteredProducts.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <Boxes size={28} className="mx-auto text-[var(--text-muted)]" />
              <h3 className="mt-3 text-sm font-semibold">{state.products.length === 0 ? 'No products yet' : 'No matching products'}</h3>
              <p className="mt-1 text-xs text-[var(--text-muted)]">{state.products.length === 0 ? 'Add your first product to start building the catalogue.' : 'Try a different search or status filter.'}</p>
              {state.products.length === 0 && <button type="button" onClick={openCreate} className="apple-btn-primary mt-4 min-h-10 px-4 text-sm font-semibold">Add first product</button>}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="bg-[var(--bg-subtle)] text-[11px] uppercase tracking-wide text-[var(--text-muted)]">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Product</th>
                    <th className="px-4 py-3 font-semibold">SKU / Barcode</th>
                    <th className="px-4 py-3 text-right font-semibold">Unit price</th>
                    <th className="px-4 py-3 text-right font-semibold">On hand</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProducts.map((product) => {
                    const balance = inventoryByProduct.get(product.id);
                    return (
                      <tr key={product.id} className="border-t border-[var(--border-hairline)]">
                        <td className="px-4 py-3">
                          <div className="font-medium">{product.name}</div>
                          <div className="mt-0.5 text-xs text-[var(--text-muted)]">{product.categoryId || 'Uncategorised'} · {product.unit}</div>
                        </td>
                        <td className="px-4 py-3 font-mono-digits text-xs">
                          <div>{product.sku}</div>
                          <div className="mt-0.5 text-[var(--text-muted)]">{product.barcode || '—'}</div>
                        </td>
                        <td className="px-4 py-3 text-right font-mono-digits">{formatPrice(product)}</td>
                        <td className="px-4 py-3 text-right font-mono-digits">{balance?.quantityOnHand ?? 0}</td>
                        <td className="px-4 py-3"><span className="status-badge">{product.status === 'ACTIVE' ? 'Active' : 'Archived'}</span></td>
                        <td className="px-4 py-3">
                          <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => openEdit(product)} className="apple-btn-secondary-pill min-h-9 px-3 text-xs font-semibold">Edit</button>
                            <button type="button" onClick={() => { setStockProductId(product.id); setStockError(''); setShowStock(true); }} disabled={product.status !== 'ACTIVE'} className="apple-btn-secondary-pill min-h-9 px-3 text-xs font-semibold disabled:opacity-40">Adjust stock</button>
                            <button type="button" onClick={() => setState((current) => setRetailProductStatus(current, product.id, product.status === 'ACTIVE' ? 'ARCHIVED' : 'ACTIVE'))} aria-label={product.status === 'ACTIVE' ? `Archive ${product.name}` : `Restore ${product.name}`} className="min-h-9 min-w-9 rounded-md border border-[var(--border-strong)] px-2 text-[var(--text-secondary)]" title={product.status === 'ACTIVE' ? 'Archive product' : 'Restore product'}><Archive size={14} /></button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {editorOpen && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditorOpen(false); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="product-editor-title" className="ledger-card max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-md border p-5 shadow-xl">
              <div className="mb-4 flex items-start justify-between gap-3">
                <div><h2 id="product-editor-title" className="text-base font-semibold">{editingId ? 'Edit product' : 'Add product'}</h2><p className="mt-1 text-xs text-[var(--text-muted)]">SKU and barcode must be unique.</p></div>
                <button type="button" onClick={() => setEditorOpen(false)} className="min-h-9 rounded-md border border-[var(--border-strong)] px-3 text-xs">Close</button>
              </div>
              <form onSubmit={saveProduct} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="text-xs font-medium">Product name<input required maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm" /></label>
                <label className="text-xs font-medium">SKU<input required maxLength={48} value={draft.sku} onChange={(e) => setDraft({ ...draft, sku: e.target.value })} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-sm" /></label>
                <label className="text-xs font-medium">Barcode<input maxLength={80} value={draft.barcode ?? ''} onChange={(e) => setDraft({ ...draft, barcode: e.target.value })} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-sm" /></label>
                <label className="text-xs font-medium">Category<input maxLength={80} value={draft.categoryId ?? ''} onChange={(e) => setDraft({ ...draft, categoryId: e.target.value })} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm" /></label>
                <label className="text-xs font-medium">Unit<input required maxLength={16} value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm" /></label>
                <label className="text-xs font-medium">Currency<select value={draft.currency} onChange={(e) => { const currency = e.target.value as RetailProduct['currency']; setDraft({ ...draft, currency }); setPriceInput(currency === 'KHR' ? '0' : '0.00'); }} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm"><option value="KHR">KHR · Riel</option><option value="USD">USD · Dollar</option></select></label>
                <label className="text-xs font-medium sm:col-span-2">Unit price ({draft.currency})<input required inputMode="decimal" value={priceInput} onChange={(e) => setPriceInput(e.target.value)} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-sm" /></label>
                {formError && <p role="alert" className="sm:col-span-2 text-xs text-[var(--status-danger-fg)]">{formError}</p>}
                <div className="mt-2 flex justify-end gap-2 sm:col-span-2"><button type="button" onClick={() => setEditorOpen(false)} className="min-h-10 rounded-md border border-[var(--border-strong)] px-4 text-sm">Cancel</button><button type="submit" className="apple-btn-primary min-h-10 px-4 text-sm font-semibold">Save product</button></div>
              </form>
            </section>
          </div>
        )}

        {showStock && (
          <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-3" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowStock(false); }}>
            <section role="dialog" aria-modal="true" aria-labelledby="stock-editor-title" className="ledger-card w-full max-w-md rounded-md border p-5 shadow-xl">
              <h2 id="stock-editor-title" className="text-base font-semibold">Adjust inventory</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">{stockProduct?.name ?? 'Selected product'} · {inventoryByProduct.get(stockProductId)?.quantityOnHand ?? 0} on hand</p>
              <form onSubmit={submitStock} className="mt-4 space-y-3">
                <label className="block text-xs font-medium">Quantity change (+ receive / − remove)<input required type="number" step="1" value={stockDelta} onChange={(e) => setStockDelta(e.target.value)} className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-mono text-sm" /></label>
                <label className="block text-xs font-medium">Reason / note<input maxLength={160} value={stockNote} onChange={(e) => setStockNote(e.target.value)} placeholder="e.g. Opening count" className="mt-1 min-h-11 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-sm" /></label>
                {stockError && <p role="alert" className="text-xs text-[var(--status-danger-fg)]">{stockError}</p>}
                <div className="flex justify-end gap-2"><button type="button" onClick={() => setShowStock(false)} className="min-h-10 rounded-md border border-[var(--border-strong)] px-4 text-sm">Cancel</button><button type="submit" className="apple-btn-primary min-h-10 px-4 text-sm font-semibold">Save adjustment</button></div>
              </form>
            </section>
          </div>
        )}
      </main>
    </div>
  );
};
