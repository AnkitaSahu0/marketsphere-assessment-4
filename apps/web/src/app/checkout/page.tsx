'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CreditCard, Lock, ShieldCheck } from 'lucide-react';
import { z } from 'zod';
import { useApp } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import { formatMoney } from '@/lib/format';

const addressSchema = z.object({
  fullName: z.string().min(2, 'Recipient name is required'),
  line1: z.string().min(4, 'Street address is required'),
  city: z.string().min(2, 'City is required'),
  state: z.string().min(2, 'State / Province is required'),
  postalCode: z.string().min(3, 'Postal code is required'),
  country: z.string().min(2).default('US'),
});

export default function CheckoutPage() {
  const { user, cart, clearCartBackup, refreshCart, notify } = useApp();
  const router = useRouter();

  const [fullName, setFullName] = useState(user?.fullName || '');
  const [line1, setLine1] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [shippingMethod, setShippingMethod] = useState<'standard' | 'express'>('standard');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Stable idempotency key per checkout attempt to prevent double orders on retry
  const idempotencyKey = useMemo(() => {
    if (typeof crypto !== 'undefined' && crypto.randomUUID) {
      return `co_${crypto.randomUUID()}`;
    }
    return `co_${Date.now()}`;
  }, []);

  const [pendingOrder, setPendingOrder] = useState<{
    id: string;
    orderNumber: string;
    totalCents: number;
    providerPaymentId: string;
  } | null>(null);

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="font-serif text-2xl text-ink">Sign in to complete checkout</h1>
        <Link
          href="/login"
          className="inline-block rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-canvas"
        >
          Sign in
        </Link>
      </div>
    );
  }

  const handleReserveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const parsed = addressSchema.safeParse({
      fullName,
      line1,
      city,
      state,
      postalCode,
      country: 'US',
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check shipping fields');
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        order: { id: string; orderNumber: string; totalCents: number };
        payment: { providerPaymentId: string };
      }>('/checkout', {
        method: 'POST',
        headers: {
          'Idempotency-Key': idempotencyKey,
        },
        body: JSON.stringify({
          shippingAddress: parsed.data,
          shippingMethod,
          promoCode: cart?.promoCode || null,
          items: cart?.items.map((i) => ({
            variantId: i.variant_id,
            quantity: i.quantity,
          })),
          autoCaptureSandbox: false,
        }),
      });
      clearCartBackup();
      refreshCart();
      setPendingOrder({
        id: res.order.id,
        orderNumber: res.order.orderNumber,
        totalCents: res.order.totalCents,
        providerPaymentId: res.payment.providerPaymentId,
      });
      notify('Stock reserved for 15 minutes. Complete sandbox payment below.', 'info');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmSandboxPayment = async () => {
    if (!pendingOrder) return;
    setSubmitting(true);
    setError('');
    try {
      await apiFetch('/payments/sandbox-confirm', {
        method: 'POST',
        body: JSON.stringify({ orderId: pendingOrder.id }),
      });
      notify(`Payment captured for ${pendingOrder.orderNumber}`, 'success');
      router.push(`/orders/${pendingOrder.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment confirmation failed');
    } finally {
      setSubmitting(false);
    }
  };

  if (pendingOrder) {
    return (
      <div className="mx-auto max-w-lg px-4 py-12">
        <div className="rounded-2xl border border-hairline bg-surface p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-xl bg-ochre-soft text-ochre flex items-center justify-center">
              <CreditCard className="h-5 w-5" />
            </div>
            <div>
              <p className="font-mono text-xs text-ink-subtle">
                Order {pendingOrder.orderNumber}
              </p>
              <h1 className="font-serif text-2xl font-medium text-ink">
                SandboxPay Authorization
              </h1>
            </div>
          </div>

          <div className="rounded-xl bg-stone/70 p-4 space-y-1.5 text-sm">
            <div className="flex justify-between">
              <span className="text-ink-muted">Payment Intent ID</span>
              <span className="font-mono text-xs text-ink">
                {pendingOrder.providerPaymentId}
              </span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Amount Due</span>
              <span className="font-mono text-base">
                {formatMoney(pendingOrder.totalCents)}
              </span>
            </div>
          </div>

          <p className="text-xs text-ink-muted leading-relaxed">
            Your inventory is atomically reserved for 15 minutes. Confirming sandbox payment commits the stock balance and notifies the independent seller(s) for fulfillment.
          </p>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleConfirmSandboxPayment()}
              className="flex-1 rounded-full bg-ink py-3 text-sm font-semibold text-canvas hover:bg-terracotta transition-colors"
            >
              {submitting ? 'Capturing...' : 'Confirm Sandbox Payment'}
            </button>
            <Link
              href={`/orders/${pendingOrder.id}`}
              className="rounded-full border border-hairline px-5 py-3 text-center text-sm font-medium text-ink hover:border-ink"
            >
              Pay Later
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const items = cart?.items || [];
  const pricing = cart?.pricing;

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <div className="flex items-center justify-between mb-6">
        <h1 className="font-serif text-3xl font-medium text-ink">Secure Checkout</h1>
        <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted font-mono">
          <Lock className="h-3.5 w-3.5 text-sage" /> Idempotent Lock
        </span>
      </div>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-hairline bg-surface p-10 text-center space-y-3">
          <p className="text-ink-muted">Your bag is empty.</p>
          <Link href="/catalog" className="text-sm font-semibold text-terracotta underline">
            Return to catalog
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <form
            onSubmit={(e) => void handleReserveOrder(e)}
            className="lg:col-span-7 rounded-2xl border border-hairline bg-surface p-6 space-y-5"
          >
            <h2 className="font-serif text-xl font-medium text-ink">
              Shipping Destination
            </h2>

            {error && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
                  Full Name
                </label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
                  Street Address
                </label>
                <input
                  required
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="420 Mercer Street, Apt 4B"
                  className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
                  City
                </label>
                <input
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Seattle"
                  className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
                    State
                  </label>
                  <input
                    required
                    value={state}
                    onChange={(e) => setState(e.target.value)}
                    placeholder="WA"
                    className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
                    ZIP
                  </label>
                  <input
                    required
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                    placeholder="98109"
                    className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>
            </div>

            <div className="pt-2 space-y-2.5">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink">
                Shipping Tier
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setShippingMethod('standard')}
                  className={`rounded-xl border p-3.5 text-left ${
                    shippingMethod === 'standard'
                      ? 'border-ink bg-stone/50 ring-1 ring-ink'
                      : 'border-hairline'
                  }`}
                >
                  <p className="text-sm font-semibold text-ink">Standard Ground</p>
                  <p className="text-xs text-ink-muted">3–5 business days (Free $150+)</p>
                </button>
                <button
                  type="button"
                  onClick={() => setShippingMethod('express')}
                  className={`rounded-xl border p-3.5 text-left ${
                    shippingMethod === 'express'
                      ? 'border-ink bg-stone/50 ring-1 ring-ink'
                      : 'border-hairline'
                  }`}
                >
                  <p className="text-sm font-semibold text-ink">Express Air</p>
                  <p className="text-xs text-ink-muted">1–2 business days (+$18.00)</p>
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-full bg-ink py-3.5 text-sm font-semibold text-canvas hover:bg-terracotta disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Reserving Stock...' : 'Reserve Stock & Continue to Payment'}
            </button>
          </form>

          <aside className="lg:col-span-5 rounded-2xl border border-hairline bg-surface p-6 space-y-4">
            <h2 className="font-serif text-xl font-medium text-ink">
              Items ({items.length})
            </h2>
            <ul className="divide-y divide-hairline">
              {items.map((item) => (
                <li key={item.cart_item_id} className="py-3 flex justify-between gap-3 text-sm">
                  <div className="min-w-0">
                    <p className="font-medium text-ink truncate">{item.product_title}</p>
                    <p className="text-xs text-ink-subtle">
                      {item.variant_title} × {item.quantity}
                    </p>
                  </div>
                  <span className="font-mono font-semibold text-ink shrink-0">
                    {formatMoney(item.price_cents * item.quantity)}
                  </span>
                </li>
              ))}
            </ul>

            {pricing && (
              <dl className="space-y-2 border-t border-hairline pt-4 text-sm tabular-nums">
                <div className="flex justify-between text-ink-muted">
                  <dt>Subtotal</dt>
                  <dd className="font-mono">{formatMoney(pricing.subtotal_cents)}</dd>
                </div>
                {pricing.discount_cents > 0 && (
                  <div className="flex justify-between text-sage">
                    <dt>Discount</dt>
                    <dd className="font-mono">-{formatMoney(pricing.discount_cents)}</dd>
                  </div>
                )}
                <div className="flex justify-between text-ink-muted">
                  <dt>Shipping ({shippingMethod})</dt>
                  <dd className="font-mono">
                    {shippingMethod === 'express'
                      ? '$18.00+'
                      : pricing.shipping_cents === 0
                      ? 'Free'
                      : formatMoney(pricing.shipping_cents)}
                  </dd>
                </div>
                <div className="flex justify-between text-ink-muted">
                  <dt>Tax</dt>
                  <dd className="font-mono">{formatMoney(pricing.tax_cents)}</dd>
                </div>
                <div className="flex justify-between border-t border-hairline pt-3 font-semibold text-base text-ink">
                  <dt>Estimated Total</dt>
                  <dd className="font-mono">{formatMoney(pricing.total_cents)}</dd>
                </div>
              </dl>
            )}

            <div className="rounded-lg bg-stone/60 p-3 flex items-start gap-2.5 text-xs text-ink-muted">
              <ShieldCheck className="h-4 w-4 text-terracotta shrink-0 mt-0.5" />
              <span>
                Idempotency key <span className="font-mono">{idempotencyKey.slice(0, 14)}…</span> prevents duplicate orders if your connection retries.
              </span>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}
