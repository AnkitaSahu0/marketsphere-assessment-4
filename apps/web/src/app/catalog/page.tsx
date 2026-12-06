'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { SlidersHorizontal } from 'lucide-react';
import { ProductCard, type ProductCardItem } from '@/components/ProductCard';
import { apiFetch } from '@/lib/api';

interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  product_count: number;
}

function CatalogContent() {
  const searchParams = useSearchParams();
  const router = useRouter();

  const [q, setQ] = useState(searchParams.get('q') || '');
  const [category, setCategory] = useState(searchParams.get('category') || '');
  const [sellerSlug, setSellerSlug] = useState(searchParams.get('sellerSlug') || '');
  const [inStock, setInStock] = useState(searchParams.get('inStock') === 'true');
  const [sort, setSort] = useState(searchParams.get('sort') || 'featured');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setQ(searchParams.get('q') || '');
    setCategory(searchParams.get('category') || '');
    setSellerSlug(searchParams.get('sellerSlug') || '');
  }, [searchParams]);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiFetch<{ categories: CategoryItem[] }>('/catalog/categories'),
  });

  const productsQuery = useQuery({
    queryKey: ['catalog-products', q, category, sellerSlug, inStock, sort, page],
    queryFn: () => {
      const sp = new URLSearchParams();
      if (q.trim()) sp.set('q', q.trim());
      if (category) sp.set('category', category);
      if (sellerSlug) sp.set('sellerSlug', sellerSlug);
      if (inStock) sp.set('inStock', 'true');
      sp.set('sort', sort);
      sp.set('page', String(page));
      sp.set('limit', '12');
      return apiFetch<{
        items: ProductCardItem[];
        pagination: { page: number; total: number; totalPages: number };
      }>(`/catalog/products?${sp.toString()}`);
    },
  });

  const clearFilters = () => {
    setQ('');
    setCategory('');
    setSellerSlug('');
    setInStock(false);
    setSort('featured');
    setPage(1);
    router.push('/catalog');
  };

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-6 border-b border-hairline">
        <div>
          <h1 className="font-serif text-3xl sm:text-4xl font-medium text-ink">
            Marketplace Catalog
          </h1>
          <p className="text-sm text-ink-muted mt-1">
            {sellerSlug
              ? `Filtered by seller: ${sellerSlug}`
              : 'Discover verified products across independent studios.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder="Filter by title or brand..."
            className="rounded-lg border border-hairline bg-surface px-3.5 py-2 text-sm w-full sm:w-56"
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Sort products"
            className="rounded-lg border border-hairline bg-surface px-3 py-2 text-sm"
          >
            <option value="featured">Sort: Featured</option>
            <option value="price_asc">Price: Low to High</option>
            <option value="price_desc">Price: High to Low</option>
            <option value="rating">Highest Rated</option>
          </select>
        </div>
      </div>

      {/* Filter bar */}
      <div className="py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted mr-1">
            <SlidersHorizontal className="h-3.5 w-3.5" /> Department:
          </span>
          <button
            type="button"
            onClick={() => {
              setCategory('');
              setPage(1);
            }}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
              category === ''
                ? 'bg-ink text-canvas border-ink'
                : 'bg-surface text-ink-muted border-hairline hover:border-ink'
            }`}
          >
            All
          </button>
          {categoriesQuery.data?.categories.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => {
                setCategory(cat.slug);
                setPage(1);
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium border transition-colors ${
                category === cat.slug
                  ? 'bg-ink text-canvas border-ink'
                  : 'bg-surface text-ink-muted border-hairline hover:border-ink'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={inStock}
              onChange={(e) => {
                setInStock(e.target.checked);
                setPage(1);
              }}
              className="rounded border-hairline accent-terracotta h-4 w-4"
            />
            In stock only
          </label>
          {(q || category || sellerSlug || inStock) && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-semibold text-terracotta hover:underline"
            >
              Reset filters
            </button>
          )}
        </div>
      </div>

      {productsQuery.isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mt-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="h-80 rounded-xl border border-hairline bg-stone/60 animate-pulse"
            />
          ))}
        </div>
      ) : productsQuery.data?.items.length === 0 ? (
        <div className="my-12 rounded-2xl border border-hairline bg-surface p-10 text-center space-y-3">
          <p className="font-serif text-xl text-ink">No matching products found</p>
          <p className="text-sm text-ink-muted">
            Try clearing your filters or searching for another studio item.
          </p>
          <button
            type="button"
            onClick={clearFilters}
            className="rounded-full bg-ink text-canvas px-5 py-2 text-sm font-medium"
          >
            Show all products
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 mt-2">
            {productsQuery.data?.items.map((item) => (
              <ProductCard key={item.id} item={item} />
            ))}
          </div>

          {productsQuery.data && productsQuery.data.pagination.totalPages > 1 && (
            <div className="mt-10 flex items-center justify-center gap-3">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}
                className="rounded-lg border border-hairline bg-surface px-4 py-2 text-sm font-medium disabled:opacity-40"
              >
                Previous
              </button>
              <span className="font-mono text-xs text-ink-muted">
                Page {productsQuery.data.pagination.page} of{' '}
                {productsQuery.data.pagination.totalPages}
              </span>
              <button
                type="button"
                disabled={page >= productsQuery.data.pagination.totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="rounded-lg border border-hairline bg-surface px-4 py-2 text-sm font-medium disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default function CatalogPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-muted">Loading catalog...</div>}>
      <CatalogContent />
    </Suspense>
  );
}
