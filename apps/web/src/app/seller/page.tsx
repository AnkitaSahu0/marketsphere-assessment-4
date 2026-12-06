'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackagePlus, Truck, Upload } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import {
  formatDate,
  formatMoney,
  formatStatusLabel,
  statusBadgeClass,
} from '@/lib/format';

interface SellerMeResponse {
  seller: {
    id: string;
    store_name: string;
    slug: string;
    status: string;
    commission_rate_bps: number;
    business_email: string;
    tax_id: string;
  };
  metrics: {
    orders_count: number;
    gross_sales_cents: number;
    commission_cents: number;
  };
  settlements: Array<{
    id: string;
    payout_reference: string;
    gross_sales_cents: number;
    commission_cents: number;
    refunds_cents: number;
    net_payout_cents: number;
    status: string;
    created_at: string;
  }>;
}

interface SellerProductRow {
  id: string;
  title: string;
  slug: string;
  category_name: string;
  variant_id: string;
  sku: string;
  price_cents: number;
  on_hand: number;
  reserved: number;
}

interface SellerOrderRow {
  id: string;
  order_number: string;
  status: string;
  created_at: string;
  items: Array<{
    id: string;
    sku: string;
    product_title: string;
    quantity: number;
    line_total_cents: number;
    fulfillment_status: string;
  }>;
}

export default function SellerPortalPage() {
  const { user, authLoading, notify } = useApp();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'catalog' | 'feed' | 'orders' | 'settlements'>(
    'catalog'
  );

  // Create product state
  const [title, setTitle] = useState('');
  const [sku, setSku] = useState('');
  const [categorySlug, setCategorySlug] = useState('audio');
  const [priceDollars, setPriceDollars] = useState('149.00');
  const [stock, setStock] = useState(10);
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState('/products/dac.jpg');
  const [creating, setCreating] = useState(false);

  // Feed import state
  const [feedJson, setFeedJson] = useState(
    JSON.stringify(
      [
        {
          row_number: 1,
          sku: 'AA-STUDIO-MIC-01',
          title: 'Condenser Vocal Mic',
          category: 'Audio',
          price: '179.00',
          cost: '82.00',
          stock: 12,
          weight_grams: 650,
          brand: 'Atelier Audio',
        },
      ],
      null,
      2
    )
  );
  const [feedResult, setFeedResult] = useState<{
    valid_count: number;
    error_count: number;
    committed?: boolean;
    committedCount?: number;
    errors: Array<{ row_number: number; sku: string; error: string }>;
  } | null>(null);

  const sellerQuery = useQuery({
    queryKey: ['seller-me', user?.id],
    enabled: Boolean(user && user.role === 'seller'),
    queryFn: () => apiFetch<SellerMeResponse>('/sellers/me'),
  });

  const productsQuery = useQuery({
    queryKey: ['seller-products', user?.id],
    enabled: Boolean(user && (user.role === 'seller' || user.role === 'admin')),
    queryFn: () =>
      apiFetch<{ products: SellerProductRow[] }>('/catalog/seller/products'),
  });

  const ordersQuery = useQuery({
    queryKey: ['seller-orders', user?.id],
    enabled: Boolean(user && (user.role === 'seller' || user.role === 'admin')),
    queryFn: () => apiFetch<{ orders: SellerOrderRow[] }>('/orders'),
  });

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const form = new FormData();
    form.append('file', file);
    try {
      const res = await apiFetch<{ publicUrl: string }>('/catalog/uploads/image', {
        method: 'POST',
        body: form,
      });
      setImageUrl(res.publicUrl);
      notify('Image validated & uploaded', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Upload rejected', 'error');
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const priceCents = Math.round(Number(priceDollars) * 100);
      await apiFetch('/catalog/products', {
        method: 'POST',
        body: JSON.stringify({
          title,
          sku,
          categorySlug,
          priceCents,
          initialStock: stock,
          description,
          imageUrl,
        }),
      });
      setTitle('');
      setSku('');
      setDescription('');
      notify('Product & SKU published to catalog', 'success');
      void qc.invalidateQueries({ queryKey: ['seller-products'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not publish product', 'error');
    } finally {
      setCreating(false);
    }
  };

  const handleFeedRun = async (commit: boolean) => {
    try {
      const rows = JSON.parse(feedJson);
      const res = await apiFetch<{
        valid_count: number;
        error_count: number;
        committed?: boolean;
        committedCount?: number;
        errors: Array<{ row_number: number; sku: string; error: string }>;
      }>('/catalog/feeds/import', {
        method: 'POST',
        body: JSON.stringify({ commit, rows }),
      });
      setFeedResult(res);
      if (commit) {
        notify(`Imported ${res.committedCount || 0} normalized SKU(s)`, 'success');
        void qc.invalidateQueries({ queryKey: ['seller-products'] });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Feed validation failed', 'error');
    }
  };

  const handleShipItem = async (orderId: string, orderItemId: string) => {
    try {
      const res = await apiFetch<{ shipment: { trackingNumber: string } }>(
        `/orders/${orderId}/shipments`,
        {
          method: 'POST',
          body: JSON.stringify({ orderItemIds: [orderItemId] }),
        }
      );
      notify(`Dispatched · Tracking ${res.shipment.trackingNumber}`, 'success');
      void qc.invalidateQueries({ queryKey: ['seller-orders'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Shipment failed', 'error');
    }
  };

  if (authLoading) {
    return <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-ink-muted">Loading...</div>;
  }

  if (!user || (user.role !== 'seller' && user.role !== 'admin')) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="font-serif text-2xl text-ink">Seller Access Required</h1>
        <p className="text-sm text-ink-muted">
          Sign in with an approved seller account to manage products and settlements.
        </p>
        <Link
          href="/login"
          className="inline-block rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-canvas"
        >
          Sign in
        </Link>
      </div>
    );
  }

  const seller = sellerQuery.data?.seller;
  const metrics = sellerQuery.data?.metrics;

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-hairline">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-terracotta">
            Seller Workspace
          </p>
          <h1 className="font-serif text-3xl font-medium text-ink">
            {seller?.store_name || 'Seller Portal'}
          </h1>
        </div>
        {seller && (
          <div className="flex items-center gap-3">
            <span
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${statusBadgeClass(
                seller.status
              )}`}
            >
              Onboarding: {formatStatusLabel(seller.status)}
            </span>
            <span className="font-mono text-xs text-ink-muted">
              Fee: {(seller.commission_rate_bps / 100).toFixed(1)}%
            </span>
          </div>
        )}
      </div>

      {metrics && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-hairline bg-surface p-5">
            <p className="text-xs text-ink-subtle">Gross Sales</p>
            <p className="font-mono text-2xl font-semibold text-ink mt-1">
              {formatMoney(metrics.gross_sales_cents)}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface p-5">
            <p className="text-xs text-ink-subtle">Platform Commission</p>
            <p className="font-mono text-2xl font-semibold text-ink mt-1">
              {formatMoney(metrics.commission_cents)}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface p-5">
            <p className="text-xs text-ink-subtle">Orders Fulfilled / Active</p>
            <p className="font-mono text-2xl font-semibold text-ink mt-1">
              {metrics.orders_count}
            </p>
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-hairline pb-3">
        {(
          [
            ['catalog', 'Catalog & New SKU'],
            ['feed', 'Bulk Feed Engine (FastAPI)'],
            ['orders', 'Orders & Fulfillment'],
            ['settlements', 'Settlements'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-full px-4 py-2 text-xs font-semibold transition-colors ${
              tab === id
                ? 'bg-ink text-canvas'
                : 'bg-surface border border-hairline text-ink-muted hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'catalog' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <form
            onSubmit={(e) => void handleCreateProduct(e)}
            className="lg:col-span-5 rounded-2xl border border-hairline bg-surface p-5 space-y-4"
          >
            <h2 className="font-serif text-xl font-medium text-ink flex items-center gap-2">
              <PackagePlus className="h-5 w-5 text-terracotta" /> Publish Product &amp; SKU
            </h2>
            <div className="space-y-3 text-sm">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Product title"
                className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2"
              />
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  value={sku}
                  onChange={(e) => setSku(e.target.value)}
                  placeholder="SKU (e.g. AA-MIC-01)"
                  className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 font-mono uppercase"
                />
                <select
                  value={categorySlug}
                  onChange={(e) => setCategorySlug(e.target.value)}
                  className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2"
                >
                  <option value="audio">Audio</option>
                  <option value="workspace">Workspace</option>
                  <option value="electronics">Electronics</option>
                  <option value="home-living">Home &amp; Living</option>
                  <option value="apparel">Carry &amp; Apparel</option>
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input
                  required
                  type="number"
                  step="0.01"
                  min="1"
                  value={priceDollars}
                  onChange={(e) => setPriceDollars(e.target.value)}
                  placeholder="Price (USD)"
                  className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 font-mono"
                />
                <input
                  required
                  type="number"
                  min="0"
                  value={stock}
                  onChange={(e) => setStock(Number(e.target.value))}
                  placeholder="Initial Stock"
                  className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 font-mono"
                />
              </div>
              <textarea
                required
                minLength={10}
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Product specifications and build notes..."
                className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2"
              />
              <label className="flex items-center gap-2 rounded-lg border border-dashed border-hairline bg-canvas px-3 py-2 text-xs text-ink-muted cursor-pointer hover:border-ink">
                <Upload className="h-4 w-4 text-terracotta" />
                <span>Upload PNG/JPEG/WEBP (validated via magic bytes)</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => void handleUploadImage(e)}
                  className="sr-only"
                />
              </label>
              <button
                type="submit"
                disabled={creating || seller?.status !== 'approved'}
                className="w-full rounded-full bg-ink py-2.5 text-sm font-semibold text-canvas hover:bg-terracotta disabled:opacity-40"
              >
                {seller?.status !== 'approved'
                  ? 'Awaiting Admin Approval'
                  : creating
                  ? 'Publishing...'
                  : 'Publish Product'}
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 rounded-2xl border border-hairline bg-surface p-5 overflow-x-auto">
            <h2 className="font-serif text-xl font-medium text-ink mb-4">
              Active SKUs ({productsQuery.data?.products.length || 0})
            </h2>
            <table className="w-full text-left text-xs sm:text-sm min-w-[540px]">
              <thead>
                <tr className="border-b border-hairline text-ink-subtle">
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Price</th>
                  <th className="py-2 pr-3">On Hand</th>
                  <th className="py-2">Reserved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {productsQuery.data?.products.map((p) => (
                  <tr key={p.variant_id}>
                    <td className="py-2.5 pr-3 font-mono text-xs">{p.sku}</td>
                    <td className="py-2.5 pr-3 font-medium text-ink">
                      <Link href={`/products/${p.slug}`} className="hover:underline">
                        {p.title}
                      </Link>
                    </td>
                    <td className="py-2.5 pr-3 font-mono">
                      {formatMoney(p.price_cents)}
                    </td>
                    <td className="py-2.5 pr-3 font-mono">{p.on_hand}</td>
                    <td className="py-2.5 font-mono text-ochre">{p.reserved}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'feed' && (
        <div className="rounded-2xl border border-hairline bg-surface p-6 space-y-4">
          <div>
            <h2 className="font-serif text-xl font-medium text-ink">
              Bulk Feed Normalization &amp; Price Import
            </h2>
            <p className="text-xs text-ink-muted mt-1">
              Validates SKUs, categories, monetary precision, and margins via the Python FastAPI Feed Engine before committing to PostgreSQL.
            </p>
          </div>
          <textarea
            rows={10}
            value={feedJson}
            onChange={(e) => setFeedJson(e.target.value)}
            className="w-full rounded-xl border border-hairline bg-canvas p-4 font-mono text-xs"
          />
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleFeedRun(false)}
              className="rounded-full border border-ink px-5 py-2 text-xs font-semibold text-ink hover:bg-stone"
            >
              Dry-Run Validate
            </button>
            <button
              type="button"
              onClick={() => void handleFeedRun(true)}
              className="rounded-full bg-ink px-5 py-2 text-xs font-semibold text-canvas hover:bg-terracotta"
            >
              Validate &amp; Commit to Catalog
            </button>
          </div>
          {feedResult && (
            <div className="rounded-xl bg-stone/70 p-4 text-xs space-y-2">
              <p className="font-semibold">
                Valid: {feedResult.valid_count} · Errors: {feedResult.error_count}
                {feedResult.committed ? ` · Committed: ${feedResult.committedCount}` : ''}
              </p>
              {feedResult.errors.map((err) => (
                <p key={err.row_number} className="text-red-700 font-mono">
                  Row {err.row_number} ({err.sku}): {err.error}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'orders' && (
        <div className="space-y-4">
          {ordersQuery.data?.orders.map((o) => (
            <div
              key={o.id}
              className="rounded-2xl border border-hairline bg-surface p-5 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-semibold">{o.order_number}</span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(
                      o.status
                    )}`}
                  >
                    {formatStatusLabel(o.status)}
                  </span>
                </div>
                <span className="text-xs text-ink-subtle">
                  {formatDate(o.created_at)}
                </span>
              </div>
              <div className="divide-y divide-hairline">
                {o.items?.map((item) => (
                  <div
                    key={item.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                  >
                    <div>
                      <span className="font-mono text-xs text-ink-subtle mr-2">
                        {item.sku}
                      </span>
                      <span className="font-medium">{item.product_title}</span> ×{' '}
                      {item.quantity}
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                          item.fulfillment_status
                        )}`}
                      >
                        {formatStatusLabel(item.fulfillment_status)}
                      </span>
                      {['pending', 'picking', 'packed'].includes(item.fulfillment_status) &&
                        ['paid', 'processing', 'partially_shipped'].includes(o.status) && (
                          <button
                            type="button"
                            onClick={() => void handleShipItem(o.id, item.id)}
                            className="inline-flex items-center gap-1 rounded-full bg-ink text-canvas px-3 py-1 text-xs font-semibold hover:bg-terracotta"
                          >
                            <Truck className="h-3 w-3" /> Dispatch
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'settlements' && (
        <div className="rounded-2xl border border-hairline bg-surface p-5 overflow-x-auto">
          <h2 className="font-serif text-xl font-medium text-ink mb-4">
            Commission &amp; Payout Settlements
          </h2>
          <table className="w-full text-left text-xs sm:text-sm min-w-[540px]">
            <thead>
              <tr className="border-b border-hairline text-ink-subtle">
                <th className="py-2 pr-3">Reference</th>
                <th className="py-2 pr-3">Gross Sales</th>
                <th className="py-2 pr-3">Commission</th>
                <th className="py-2 pr-3">Refunds</th>
                <th className="py-2 pr-3">Net Payout</th>
                <th className="py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {sellerQuery.data?.settlements.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 pr-3 font-mono">{s.payout_reference}</td>
                  <td className="py-2.5 pr-3 font-mono">
                    {formatMoney(s.gross_sales_cents)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-ink-muted">
                    -{formatMoney(s.commission_cents)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-red-700">
                    -{formatMoney(s.refunds_cents)}
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-semibold">
                    {formatMoney(s.net_payout_cents)}
                  </td>
                  <td className="py-2.5">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                        s.status
                      )}`}
                    >
                      {formatStatusLabel(s.status)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
