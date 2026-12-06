'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { Plus, Star } from 'lucide-react';
import { formatMoney } from '@/lib/format';
import { useApp } from './Providers';

export interface ProductCardItem {
  id: string;
  title: string;
  slug: string;
  brand: string;
  image_url: string;
  avg_rating: number;
  review_count: number;
  category_name?: string;
  category_slug?: string;
  seller_name: string;
  seller_slug?: string;
  min_price_cents: number;
  max_compare_at_cents?: number | null;
  default_variant_id?: string;
  available_stock: number;
}

export function ProductCard({ item }: { item: ProductCardItem }) {
  const { addToCart, notify } = useApp();
  const [adding, setAdding] = useState(false);

  const handleQuickAdd = async (e: React.MouseEvent) => {
    e.preventDefault();
    if (!item.default_variant_id || item.available_stock <= 0) return;
    setAdding(true);
    try {
      await addToCart(item.default_variant_id, 1);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to add item', 'error');
    } finally {
      setAdding(false);
    }
  };

  return (
    <article className="group flex flex-col rounded-2xl border border-hairline bg-surface overflow-hidden shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:border-obsidian hover:shadow-md">
      <Link
        href={`/products/${item.slug}`}
        className="block relative aspect-[4/3] bg-stone overflow-hidden"
      >
        <img
          src={item.image_url}
          alt={item.title}
          className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
        />
        {item.available_stock === 1 && (
          <span className="absolute top-3 left-3 rounded-full bg-terracotta text-white px-2.5 py-0.5 text-[11px] font-bold shadow">
            Last 1 left
          </span>
        )}
        {item.available_stock === 0 && (
          <span className="absolute top-3 left-3 rounded-full bg-obsidian/90 text-white px-2.5 py-0.5 text-[11px] font-bold">
            Sold out
          </span>
        )}
      </Link>

      <div className="flex flex-1 flex-col p-4 gap-2">
        <div className="flex items-center justify-between text-xs text-ink-subtle">
          <span className="truncate font-semibold uppercase tracking-wider text-[11px] text-ink-muted">
            {item.seller_name}
          </span>
          <span className="inline-flex items-center gap-1 shrink-0 tabular-nums font-medium text-ink">
            <Star className="h-3.5 w-3.5 fill-gold text-gold" />
            {Number(item.avg_rating || 0).toFixed(1)}
          </span>
        </div>

        <Link
          href={`/products/${item.slug}`}
          className="font-semibold text-base text-ink leading-snug hover:text-terracotta transition-colors line-clamp-2"
        >
          {item.title}
        </Link>

        <div className="mt-auto pt-3 border-t border-hairline/70 flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 tabular-nums">
            <span className="font-mono text-base font-bold text-ink">
              {formatMoney(item.min_price_cents)}
            </span>
            {item.max_compare_at_cents &&
              item.max_compare_at_cents > item.min_price_cents && (
                <span className="font-mono text-xs text-ink-subtle line-through">
                  {formatMoney(item.max_compare_at_cents)}
                </span>
              )}
          </div>

          {item.default_variant_id && (
            <button
              type="button"
              disabled={adding || item.available_stock <= 0}
              onClick={(e) => void handleQuickAdd(e)}
              aria-label={`Add ${item.title} to bag`}
              className="inline-flex items-center gap-1 rounded-full bg-obsidian px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-terracotta disabled:opacity-40 transition-colors"
            >
              <Plus className="h-3.5 w-3.5" />
              {adding ? 'Adding' : 'Add'}
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
