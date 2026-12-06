'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ShieldCheck, Star, Truck } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch, getGuestCartSession } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';

interface ProductDetailResponse {
  product: {
    id: string;
    title: string;
    slug: string;
    brand: string;
    description: string;
    image_url: string;
    avg_rating: number;
    review_count: number;
    category_name: string;
    category_slug: string;
    seller_name: string;
    seller_slug: string;
    seller_description: string;
  };
  variants: Array<{
    id: string;
    sku: string;
    title: string;
    attributes: Record<string, string>;
    price_cents: number;
    compare_at_cents: number | null;
    weight_grams: number;
    on_hand: number;
    reserved: number;
    available: number;
  }>;
  reviews: Array<{
    id: string;
    rating: number;
    title: string;
    body: string;
    verified_purchase: boolean;
    created_at: string;
    author_name: string;
  }>;
}

export default function ProductDetailPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug;
  const { user, addToCart, notify } = useApp();
  const qc = useQueryClient();

  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [qty, setQty] = useState(1);
  const [adding, setAdding] = useState(false);

  // Review state
  const [rating, setRating] = useState(5);
  const [revTitle, setRevTitle] = useState('');
  const [revBody, setRevBody] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['product', slug],
    queryFn: () => apiFetch<ProductDetailResponse>(`/catalog/products/${slug}`),
  });

  const product = detailQuery.data?.product;
  const variants = detailQuery.data?.variants || [];
  const activeVariant =
    variants.find((v) => v.id === selectedVariantId) || variants[0];

  useEffect(() => {
    if (variants.length > 0 && !selectedVariantId) {
      setSelectedVariantId(variants[0].id);
    }
  }, [variants, selectedVariantId]);

  useEffect(() => {
    if (product?.id) {
      apiFetch(`/catalog/products/${product.id}/events`, {
        method: 'POST',
        body: JSON.stringify({
          eventType: 'view',
          sessionToken: getGuestCartSession(),
        }),
      }).catch(() => undefined);
    }
  }, [product?.id]);

  const recQuery = useQuery({
    queryKey: ['product-recs', product?.id],
    enabled: Boolean(product?.id),
    queryFn: () =>
      apiFetch<{
        recommendations: Array<{
          product_id: string;
          slug: string;
          title: string;
          price_cents: number;
          explanation: string;
          image_url?: string;
        }>;
      }>(
        `/catalog/recommendations?productId=${product!.id}&category=${product!.category_slug}&limit=4`
      ),
  });

  const handleAdd = async () => {
    if (!activeVariant) return;
    setAdding(true);
    try {
      await addToCart(activeVariant.id, qty);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to add item', 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;
    setSubmittingReview(true);
    try {
      await apiFetch('/reviews', {
        method: 'POST',
        body: JSON.stringify({
          productId: product.id,
          rating,
          title: revTitle,
          body: revBody,
        }),
      });
      setRevTitle('');
      setRevBody('');
      notify('Review published', 'success');
      void qc.invalidateQueries({ queryKey: ['product', slug] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to post review', 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  if (detailQuery.isLoading) {
    return (
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-12">
        <div className="h-96 rounded-2xl bg-stone/60 animate-pulse" />
      </div>
    );
  }

  if (!product || !activeVariant) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 text-center space-y-3">
        <h1 className="font-serif text-2xl text-ink">Product not found</h1>
        <Link href="/catalog" className="text-sm font-semibold text-terracotta underline">
          Return to catalog
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-14">
      <nav aria-label="Breadcrumb" className="text-xs text-ink-subtle flex items-center gap-2">
        <Link href="/" className="hover:text-ink">
          Home
        </Link>
        <span>/</span>
        <Link href={`/catalog?category=${product.category_slug}`} className="hover:text-ink">
          {product.category_name}
        </Link>
        <span>/</span>
        <span className="text-ink font-medium truncate">{product.title}</span>
      </nav>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12">
        <div className="lg:col-span-6">
          <div className="aspect-square rounded-2xl border border-hairline bg-stone overflow-hidden">
            <img
              src={product.image_url}
              alt={product.title}
              className="h-full w-full object-cover"
            />
          </div>
        </div>

        <div className="lg:col-span-6 space-y-6">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Link
                href={`/catalog?sellerSlug=${product.seller_slug}`}
                className="text-xs font-semibold uppercase tracking-wider text-terracotta hover:underline"
              >
                {product.seller_name}
              </Link>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-ink">
                <Star className="h-4 w-4 fill-ochre text-ochre" />
                {Number(product.avg_rating || 0).toFixed(1)} ({product.review_count} reviews)
              </span>
            </div>

            <h1 className="font-serif text-3xl sm:text-4xl font-medium text-ink leading-tight">
              {product.title}
            </h1>

            <div className="flex items-baseline gap-3 pt-1 tabular-nums">
              <span className="font-mono text-2xl font-semibold text-ink">
                {formatMoney(activeVariant.price_cents)}
              </span>
              {activeVariant.compare_at_cents &&
                activeVariant.compare_at_cents > activeVariant.price_cents && (
                  <span className="font-mono text-sm text-ink-subtle line-through">
                    {formatMoney(activeVariant.compare_at_cents)}
                  </span>
                )}
            </div>
          </div>

          <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
            {product.description}
          </p>

          {/* SKU Variants */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold uppercase tracking-wider text-ink">
                Edition / Variant
              </span>
              <span className="font-mono text-ink-subtle">
                SKU: {activeVariant.sku}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {variants.map((v) => {
                const selected = v.id === activeVariant.id;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      setSelectedVariantId(v.id);
                      setQty(1);
                    }}
                    className={`rounded-xl border p-3 text-left transition-all ${
                      selected
                        ? 'border-ink bg-surface ring-1 ring-ink'
                        : 'border-hairline bg-surface/60 hover:border-ink/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-medium text-ink">
                        {v.title}
                      </span>
                      {selected && <Check className="h-4 w-4 text-terracotta shrink-0" />}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs text-ink-subtle font-mono">
                      <span>{formatMoney(v.price_cents)}</span>
                      <span
                        className={
                          v.available === 0
                            ? 'text-red-700'
                            : v.available <= 2
                            ? 'text-ochre font-semibold'
                            : 'text-sage'
                        }
                      >
                        {v.available > 0 ? `${v.available} available` : 'Out of stock'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Quantity + Add to Bag */}
          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <div className="inline-flex items-center justify-between rounded-full border border-hairline bg-surface px-3 h-12 sm:w-36">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                aria-label="Decrease quantity"
                className="h-8 w-8 rounded-full hover:bg-stone font-semibold"
              >
                -
              </button>
              <span className="font-mono text-sm font-semibold tabular-nums">
                {qty}
              </span>
              <button
                type="button"
                onClick={() =>
                  setQty((q) => Math.min(Math.max(1, activeVariant.available), q + 1))
                }
                aria-label="Increase quantity"
                className="h-8 w-8 rounded-full hover:bg-stone font-semibold"
              >
                +
              </button>
            </div>

            <button
              type="button"
              disabled={adding || activeVariant.available <= 0}
              onClick={() => void handleAdd()}
              className="flex-1 h-12 rounded-full bg-ink text-canvas font-semibold text-sm hover:bg-terracotta disabled:opacity-40 transition-colors"
            >
              {activeVariant.available <= 0
                ? 'Currently Out of Stock'
                : adding
                ? 'Adding to Bag...'
                : `Add to Bag — ${formatMoney(activeVariant.price_cents * qty)}`}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-hairline text-xs text-ink-muted">
            <div className="flex items-center gap-2">
              <Truck className="h-4 w-4 text-terracotta shrink-0" />
              <span>Dispatched from {product.seller_name} verified hubs</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-terracotta shrink-0" />
              <span>
                {activeVariant.reserved > 0
                  ? `${activeVariant.reserved} unit currently held in checkout`
                  : 'Real-time atomic stock reservation'}
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-hairline bg-stone/50 p-4 space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-ink">
              About the Maker — {product.seller_name}
            </p>
            <p className="text-xs text-ink-muted leading-relaxed">
              {product.seller_description}
            </p>
          </div>
        </div>
      </div>

      {/* Recommendations */}
      {recQuery.data && recQuery.data.recommendations.length > 0 && (
        <section className="pt-6 border-t border-hairline">
          <h2 className="font-serif text-2xl font-medium text-ink mb-5">
            Pairs Well With
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {recQuery.data.recommendations.map((rec) => (
              <Link
                key={rec.product_id}
                href={`/products/${rec.slug}`}
                className="rounded-xl border border-hairline bg-surface p-3.5 hover:border-ink/40 transition-all space-y-2"
              >
                <div className="aspect-[4/3] rounded-lg bg-stone overflow-hidden">
                  <img
                    src={rec.image_url || '/products/hub.jpg'}
                    alt={rec.title}
                    className="h-full w-full object-cover"
                  />
                </div>
                <p className="font-medium text-sm text-ink truncate">{rec.title}</p>
                <p className="text-xs text-ink-muted line-clamp-1">{rec.explanation}</p>
                <p className="font-mono text-sm font-semibold text-ink">
                  {formatMoney(rec.price_cents)}
                </p>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Customer Reviews */}
      <section className="pt-8 border-t border-hairline grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-4">
          <h2 className="font-serif text-2xl font-medium text-ink">
            Customer Reviews ({detailQuery.data?.reviews.length || 0})
          </h2>
          {detailQuery.data?.reviews.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No reviews yet. Be the first verified customer to share feedback.
            </p>
          ) : (
            <div className="space-y-4">
              {detailQuery.data?.reviews.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-hairline bg-surface p-4 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm text-ink">
                        {r.author_name}
                      </span>
                      {r.verified_purchase && (
                        <span className="rounded-full bg-sage-soft text-sage px-2 py-0.5 text-[11px] font-semibold">
                          Verified Purchase
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-ink-subtle">
                      {formatDate(r.created_at)}
                    </span>
                  </div>
                  <p className="font-medium text-sm text-ink">
                    {'★'.repeat(r.rating)}{'☆'.repeat(5 - r.rating)} · {r.title}
                  </p>
                  <p className="text-sm text-ink-muted">{r.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-5">
          <div className="rounded-xl border border-hairline bg-surface p-5 space-y-4">
            <h3 className="font-serif text-xl font-medium text-ink">
              Write a Review
            </h3>
            {user ? (
              <form onSubmit={(e) => void handleReviewSubmit(e)} className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">
                    Rating
                  </label>
                  <select
                    value={rating}
                    onChange={(e) => setRating(Number(e.target.value))}
                    className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-sm"
                  >
                    <option value={5}>5 — Exceptional</option>
                    <option value={4}>4 — Very Good</option>
                    <option value={3}>3 — Solid</option>
                    <option value={2}>2 — Fair</option>
                    <option value={1}>1 — Poor</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">
                    Headline
                  </label>
                  <input
                    required
                    minLength={3}
                    value={revTitle}
                    onChange={(e) => setRevTitle(e.target.value)}
                    placeholder="Summary of your experience"
                    className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink mb-1">
                    Review
                  </label>
                  <textarea
                    required
                    minLength={10}
                    rows={3}
                    value={revBody}
                    onChange={(e) => setRevBody(e.target.value)}
                    placeholder="Share build quality, acoustic/ergonomic impressions..."
                    className="w-full rounded-lg border border-hairline bg-canvas px-3 py-2 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submittingReview}
                  className="w-full rounded-full bg-ink text-canvas py-2.5 text-sm font-semibold hover:bg-terracotta transition-colors"
                >
                  {submittingReview ? 'Submitting...' : 'Submit Review'}
                </button>
              </form>
            ) : (
              <p className="text-sm text-ink-muted">
                <Link href="/login" className="text-terracotta font-semibold underline">
                  Sign in
                </Link>{' '}
                to submit a product review.
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
