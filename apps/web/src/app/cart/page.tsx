'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Trash2 } from 'lucide-react';
import { useApp, type CartResponse } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import { formatMoney } from '@/lib/format';

export default function CartPage() {
  const { cart, setCartData, notify, user } = useApp();
  const [promoCode, setPromoCode] = useState(cart?.promoCode || '');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [applyingPromo, setApplyingPromo] = useState(false);

  const updateQty = async (variantId: string, quantity: number) => {
    setBusyId(variantId);
    try {
      const updated = await apiFetch<CartResponse>(`/cart/items/${variantId}`, {
        method: 'PATCH',
        body: JSON.stringify({ quantity }),
      });
      setCartData(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update quantity', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const applyPromo = async (e: React.FormEvent) => {
    e.preventDefault();
    setApplyingPromo(true);
    try {
      const updated = await apiFetch<CartResponse>('/cart/promo', {
        method: 'POST',
        body: JSON.stringify({ code: promoCode.trim() || null }),
      });
      setCartData(updated);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to apply code', 'error');
    } finally {
      setApplyingPromo(false);
    }
  };

  const items = cart?.items || [];
  const pricing = cart?.pricing;

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <h1 className="font-serif text-3xl sm:text-4xl font-medium text-ink mb-6">
        Shopping Bag
      </h1>

      {items.length === 0 ? (
        <div className="rounded-2xl border border-hairline bg-surface p-10 text-center space-y-4">
          <p className="font-serif text-xl text-ink">Your shopping bag is empty</p>
          <p className="text-sm text-ink-muted">
            Explore studio hardware, lighting, and home objects from verified makers.
          </p>
          <Link
            href="/catalog"
            className="inline-block rounded-full bg-ink text-canvas px-6 py-2.5 text-sm font-semibold hover:bg-terracotta transition-colors"
          >
            Browse Catalog
          </Link>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-8 space-y-3">
            {items.map((item) => (
              <div
                key={item.cart_item_id}
                className="rounded-xl border border-hairline bg-surface p-4 flex flex-col sm:flex-row sm:items-center gap-4"
              >
                <img
                  src={item.image_url}
                  alt={item.product_title}
                  className="h-24 w-24 rounded-lg bg-stone object-cover shrink-0"
                />
                <div className="flex-1 min-w-0 space-y-1">
                  <p className="text-xs text-ink-subtle font-medium">
                    {item.seller_name} · <span className="font-mono">{item.sku}</span>
                  </p>
                  <Link
                    href={`/products/${item.product_slug}`}
                    className="font-medium text-ink hover:text-terracotta block truncate"
                  >
                    {item.product_title}
                  </Link>
                  <p className="text-xs text-ink-muted">{item.variant_title}</p>
                  <p className="font-mono text-xs text-sage">
                    {item.available_stock} in stock
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-4">
                  <div className="inline-flex items-center rounded-full border border-hairline bg-canvas px-2 h-9">
                    <button
                      type="button"
                      disabled={busyId === item.variant_id}
                      onClick={() => void updateQty(item.variant_id, item.quantity - 1)}
                      className="h-7 w-7 rounded-full hover:bg-stone font-semibold"
                    >
                      -
                    </button>
                    <span className="w-8 text-center font-mono text-sm tabular-nums">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      disabled={
                        busyId === item.variant_id ||
                        item.quantity >= item.available_stock
                      }
                      onClick={() => void updateQty(item.variant_id, item.quantity + 1)}
                      className="h-7 w-7 rounded-full hover:bg-stone font-semibold disabled:opacity-30"
                    >
                      +
                    </button>
                  </div>

                  <p className="font-mono text-sm font-semibold text-ink w-20 text-right tabular-nums">
                    {formatMoney(item.price_cents * item.quantity)}
                  </p>

                  <button
                    type="button"
                    aria-label={`Remove ${item.product_title}`}
                    onClick={() => void updateQty(item.variant_id, 0)}
                    className="p-2 text-ink-subtle hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <aside className="lg:col-span-4 rounded-2xl border border-hairline bg-surface p-6 space-y-5">
            <h2 className="font-serif text-xl font-medium text-ink">Order Summary</h2>

            <form onSubmit={(e) => void applyPromo(e)} className="flex gap-2">
              <input
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value)}
                placeholder="Promo code (e.g. WELCOME15)"
                className="flex-1 rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs font-mono uppercase"
              />
              <button
                type="submit"
                disabled={applyingPromo}
                className="rounded-lg border border-ink px-3.5 py-2 text-xs font-semibold text-ink hover:bg-ink hover:text-canvas transition-colors"
              >
                Apply
              </button>
            </form>

            {pricing?.promotion_reason && pricing.promotion_reason !== 'no_promotion' && (
              <p
                className={`text-xs font-medium ${
                  pricing.promotion_applied ? 'text-sage' : 'text-ochre'
                }`}
              >
                Promo status: {pricing.promotion_reason.replace(/_/g, ' ')}
              </p>
            )}

            {pricing && (
              <dl className="space-y-2.5 text-sm border-t border-hairline pt-4 tabular-nums">
                <div className="flex justify-between text-ink-muted">
                  <dt>Subtotal</dt>
                  <dd className="font-mono">{formatMoney(pricing.subtotal_cents)}</dd>
                </div>
                {pricing.discount_cents > 0 && (
                  <div className="flex justify-between text-sage font-medium">
                    <dt>Discount</dt>
                    <dd className="font-mono">-{formatMoney(pricing.discount_cents)}</dd>
                  </div>
                )}
                <div className="flex justify-between text-ink-muted">
                  <dt>Estimated Shipping</dt>
                  <dd className="font-mono">
                    {pricing.shipping_cents === 0
                      ? 'Free'
                      : formatMoney(pricing.shipping_cents)}
                  </dd>
                </div>
                <div className="flex justify-between text-ink-muted">
                  <dt>Estimated Tax</dt>
                  <dd className="font-mono">{formatMoney(pricing.tax_cents)}</dd>
                </div>
                <div className="flex justify-between border-t border-hairline pt-3 text-base font-semibold text-ink">
                  <dt>Total</dt>
                  <dd className="font-mono">{formatMoney(pricing.total_cents)}</dd>
                </div>
              </dl>
            )}

            {user ? (
              <Link
                href="/checkout"
                className="block w-full text-center rounded-full bg-ink py-3 text-sm font-semibold text-canvas hover:bg-terracotta transition-colors"
              >
                Proceed to Checkout
              </Link>
            ) : (
              <div className="space-y-2">
                <Link
                  href="/login"
                  className="block w-full text-center rounded-full bg-ink py-3 text-sm font-semibold text-canvas hover:bg-terracotta transition-colors"
                >
                  Sign in to Checkout
                </Link>
                <p className="text-xs text-center text-ink-subtle">
                  Your bag is saved and merges automatically on sign-in.
                </p>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}
