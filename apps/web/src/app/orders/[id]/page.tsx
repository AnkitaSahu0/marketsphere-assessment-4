'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw, Truck } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import {
  formatDateTime,
  formatMoney,
  formatStatusLabel,
  statusBadgeClass,
} from '@/lib/format';

interface OrderDetailData {
  order: {
    id: string;
    order_number: string;
    status: string;
    subtotal_cents: number;
    discount_cents: number;
    shipping_cents: number;
    tax_cents: number;
    total_cents: number;
    promo_code: string | null;
    shipping_method: string;
    shipping_address: {
      fullName: string;
      line1: string;
      city: string;
      state: string;
      postalCode: string;
    };
    created_at: string;
  };
  items: Array<{
    id: string;
    sku: string;
    product_title: string;
    variant_title: string;
    seller_name: string;
    quantity: number;
    line_total_cents: number;
    fulfillment_status: string;
  }>;
  payments: Array<{
    id: string;
    provider_payment_id: string;
    status: string;
    amount_cents: number;
    refunded_cents: number;
  }>;
  shipments: Array<{
    id: string;
    carrier: string;
    tracking_number: string;
    status: string;
    shipped_at: string | null;
  }>;
  returns: Array<{
    id: string;
    rma_number: string;
    status: string;
    reason: string;
    refund_amount_cents: number;
  }>;
}

export default function OrderDetailPage() {
  const params = useParams<{ id: string }>();
  const { notify } = useApp();
  const qc = useQueryClient();

  const [returnItemId, setReturnItemId] = useState<string | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [busy, setBusy] = useState(false);

  const query = useQuery({
    queryKey: ['order', params.id],
    queryFn: () => apiFetch<OrderDetailData>(`/orders/${params.id}`),
  });

  const handlePayNow = async () => {
    setBusy(true);
    try {
      await apiFetch('/payments/sandbox-confirm', {
        method: 'POST',
        body: JSON.stringify({ orderId: params.id }),
      });
      notify('Sandbox payment confirmed', 'success');
      void qc.invalidateQueries({ queryKey: ['order', params.id] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Payment failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    setBusy(true);
    try {
      await apiFetch(`/orders/${params.id}/cancel`, { method: 'POST' });
      notify('Order cancelled and stock released', 'info');
      void qc.invalidateQueries({ queryKey: ['order', params.id] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to cancel', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnItemId) return;
    setBusy(true);
    try {
      await apiFetch('/returns', {
        method: 'POST',
        body: JSON.stringify({
          orderId: params.id,
          orderItemId: returnItemId,
          quantity: 1,
          reason: returnReason,
        }),
      });
      setReturnItemId(null);
      setReturnReason('');
      notify('Return request (RMA) submitted', 'success');
      void qc.invalidateQueries({ queryKey: ['order', params.id] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Return request failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (query.isLoading) {
    return <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-ink-muted">Loading order...</div>;
  }

  const data = query.data;
  if (!data) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 text-center space-y-3">
        <p className="text-ink-muted">Order could not be loaded.</p>
        <Link href="/orders" className="text-terracotta font-semibold underline">
          Back to orders
        </Link>
      </div>
    );
  }

  const { order, items, payments, shipments, returns } = data;

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-hairline">
        <div>
          <Link href="/orders" className="text-xs font-semibold text-terracotta hover:underline">
            ← All Orders
          </Link>
          <div className="flex flex-wrap items-center gap-3 mt-1">
            <h1 className="font-mono text-2xl sm:text-3xl font-semibold text-ink">
              {order.order_number}
            </h1>
            <span
              className={`rounded-full border px-3 py-0.5 text-xs font-semibold ${statusBadgeClass(
                order.status
              )}`}
            >
              {formatStatusLabel(order.status)}
            </span>
          </div>
          <p className="text-xs text-ink-subtle mt-1">
            Placed {formatDateTime(order.created_at)}
          </p>
        </div>

        {order.status === 'awaiting_payment' && (
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePayNow()}
              className="rounded-full bg-ink px-5 py-2.5 text-xs font-semibold text-canvas hover:bg-terracotta"
            >
              Complete Sandbox Payment
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCancel()}
              className="rounded-full border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-800"
            >
              Cancel Order
            </button>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-6">
          <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-4">
            <h2 className="font-serif text-xl font-medium text-ink">Line Items</h2>
            <div className="divide-y divide-hairline">
              {items.map((item) => (
                <div
                  key={item.id}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs text-ink-subtle">
                      {item.seller_name} · <span className="font-mono">{item.sku}</span>
                    </p>
                    <p className="font-medium text-sm text-ink">{item.product_title}</p>
                    <p className="text-xs text-ink-muted">
                      {item.variant_title} × {item.quantity}
                    </p>
                  </div>

                  <div className="flex items-center gap-3">
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                        item.fulfillment_status
                      )}`}
                    >
                      {formatStatusLabel(item.fulfillment_status)}
                    </span>
                    <span className="font-mono text-sm font-semibold text-ink">
                      {formatMoney(item.line_total_cents)}
                    </span>
                    {['shipped', 'delivered', 'pending'].includes(item.fulfillment_status) &&
                      ['processing', 'partially_shipped', 'shipped', 'delivered'].includes(
                        order.status
                      ) && (
                        <button
                          type="button"
                          onClick={() => setReturnItemId(item.id)}
                          className="inline-flex items-center gap-1 rounded-full border border-hairline px-2.5 py-1 text-xs font-medium text-ink hover:border-ink"
                        >
                          <RotateCcw className="h-3 w-3" /> Return
                        </button>
                      )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {returnItemId && (
            <form
              onSubmit={(e) => void handleRequestReturn(e)}
              className="rounded-2xl border border-terracotta/40 bg-terracotta-soft/40 p-5 space-y-3"
            >
              <h3 className="font-semibold text-sm text-ink">
                Request Return (RMA)
              </h3>
              <textarea
                required
                minLength={5}
                rows={2}
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                placeholder="Describe reason for return..."
                className="w-full rounded-lg border border-hairline bg-surface p-3 text-sm"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-canvas"
                >
                  Submit Return Request
                </button>
                <button
                  type="button"
                  onClick={() => setReturnItemId(null)}
                  className="rounded-full border border-hairline bg-surface px-4 py-2 text-xs font-medium"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {shipments.length > 0 && (
            <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-3">
              <h2 className="font-serif text-xl font-medium text-ink flex items-center gap-2">
                <Truck className="h-5 w-5 text-terracotta" /> Shipments
              </h2>
              {shipments.map((s) => (
                <div
                  key={s.id}
                  className="rounded-xl border border-hairline bg-canvas p-3.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <div>
                    <p className="font-semibold text-ink">{s.carrier}</p>
                    <p className="font-mono text-xs text-ink-muted">
                      Tracking: {s.tracking_number}
                    </p>
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(
                      s.status
                    )}`}
                  >
                    {formatStatusLabel(s.status)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {returns.length > 0 && (
            <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-3">
              <h2 className="font-serif text-xl font-medium text-ink">
                Return Requests (RMA)
              </h2>
              {returns.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-hairline bg-canvas p-3.5 flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <div>
                    <p className="font-mono text-xs font-semibold text-ink">
                      {r.rma_number}
                    </p>
                    <p className="text-xs text-ink-muted">{r.reason}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs font-semibold">
                      {formatMoney(r.refund_amount_cents)}
                    </span>
                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(
                        r.status
                      )}`}
                    >
                      {formatStatusLabel(r.status)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <aside className="lg:col-span-4 space-y-4">
          <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-3">
            <h2 className="font-serif text-lg font-medium text-ink">Totals</h2>
            <dl className="space-y-2 text-sm tabular-nums">
              <div className="flex justify-between text-ink-muted">
                <dt>Subtotal</dt>
                <dd className="font-mono">{formatMoney(order.subtotal_cents)}</dd>
              </div>
              {order.discount_cents > 0 && (
                <div className="flex justify-between text-sage">
                  <dt>Discount {order.promo_code ? `(${order.promo_code})` : ''}</dt>
                  <dd className="font-mono">-{formatMoney(order.discount_cents)}</dd>
                </div>
              )}
              <div className="flex justify-between text-ink-muted">
                <dt>Shipping ({order.shipping_method})</dt>
                <dd className="font-mono">{formatMoney(order.shipping_cents)}</dd>
              </div>
              <div className="flex justify-between text-ink-muted">
                <dt>Tax</dt>
                <dd className="font-mono">{formatMoney(order.tax_cents)}</dd>
              </div>
              <div className="flex justify-between border-t border-hairline pt-2 font-semibold text-ink">
                <dt>Total</dt>
                <dd className="font-mono">{formatMoney(order.total_cents)}</dd>
              </div>
            </dl>
          </div>

          <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-2 text-sm">
            <h2 className="font-serif text-lg font-medium text-ink">Shipping Address</h2>
            <p className="text-ink">{order.shipping_address?.fullName}</p>
            <p className="text-ink-muted">{order.shipping_address?.line1}</p>
            <p className="text-ink-muted">
              {order.shipping_address?.city}, {order.shipping_address?.state}{' '}
              {order.shipping_address?.postalCode}
            </p>
          </div>

          {payments.length > 0 && (
            <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-2 text-xs">
              <h2 className="font-serif text-lg font-medium text-ink">Payment</h2>
              {payments.map((p) => (
                <div key={p.id} className="space-y-1">
                  <p className="font-mono text-ink-muted">{p.provider_payment_id}</p>
                  <p className="font-semibold text-ink">
                    Status: {formatStatusLabel(p.status)} ({formatMoney(p.amount_cents)})
                  </p>
                  {p.refunded_cents > 0 && (
                    <p className="text-red-700 font-mono">
                      Refunded: {formatMoney(p.refunded_cents)}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
