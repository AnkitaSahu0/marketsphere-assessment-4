'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Layers,
  MapPin,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Truck,
} from 'lucide-react';
import { ProductCard, type ProductCardItem } from '@/components/ProductCard';
import { useApp } from '@/components/Providers';
import { apiFetch, getGuestCartSession } from '@/lib/api';
import { formatMoney } from '@/lib/format';

interface CategoryItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  product_count: number;
}

interface SellerSummary {
  id: string;
  store_name: string;
  slug: string;
  description: string;
  active_products: number;
}

interface RecResponse {
  strategy: string;
  personalized: boolean;
  engine: string;
  recommendations: Array<{
    product_id: string;
    slug: string;
    title: string;
    category_slug: string;
    price_cents: number;
    score: number;
    reason_code: string;
    explanation: string;
    image_url?: string;
    seller_name?: string;
    avg_rating?: number;
  }>;
}

const CATEGORY_THUMBS: Record<string, string> = {
  audio: '/products/headphones.jpg',
  workspace: '/products/keyboard.jpg',
  electronics: '/products/hub.jpg',
  'home-living': '/products/carafe.jpg',
  apparel: '/products/pack.jpg',
};

const LANDING_FAQS = [
  {
    q: 'How does the 15-minute checkout stock hold prevent overselling?',
    a: 'When you proceed to checkout, MarketSphere acquires a PostgreSQL row-level lock on the exact warehouse inventory balance and reserves your units for 15 minutes. Simultaneous buyers competing for the final item are serialized safely.',
  },
  {
    q: 'What happens when I order items from multiple independent sellers?',
    a: 'Each maker ships directly from their nearest regional fulfillment hub (Newark WH-EAST-01 or Oakland WH-WEST-01). Your order tracks each parcel independently with partial-shipment status updates.',
  },
  {
    q: 'How are promo codes and marketplace commissions calculated?',
    a: 'All subtotal, promo cap, tax, shipping, and seller commission calculations run server-side through our deterministic Python Decimal pricing service so totals never drift.',
  },
  {
    q: 'How do 30-day RMA returns and refunds work?',
    a: 'You can submit a return request directly from any order detail page. Once reviewed by Support, refunds are executed idempotently and restocked into the originating warehouse ledger.',
  },
];

export default function HomePage() {
  const { user, notify } = useApp();
  const [activeTab, setActiveTab] = useState<string>('all');
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  const categoriesQuery = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiFetch<{ categories: CategoryItem[] }>('/catalog/categories'),
  });

  const showcaseQuery = useQuery({
    queryKey: ['landing-showcase', activeTab],
    queryFn: () => {
      const sp = new URLSearchParams({ limit: '8', sort: 'featured' });
      if (activeTab === 'under150') {
        sp.set('maxPrice', '15000');
      } else if (activeTab !== 'all') {
        sp.set('category', activeTab);
      }
      return apiFetch<{ items: ProductCardItem[] }>(
        `/catalog/products?${sp.toString()}`
      );
    },
  });

  const sellersQuery = useQuery({
    queryKey: ['public-sellers'],
    queryFn: () => apiFetch<{ sellers: SellerSummary[] }>('/sellers'),
  });

  const recQuery = useQuery({
    queryKey: ['home-recommendations', user?.id ?? 'guest'],
    queryFn: () => {
      const tok = getGuestCartSession();
      return apiFetch<RecResponse>(
        `/catalog/recommendations?limit=4&sessionToken=${encodeURIComponent(tok)}`
      );
    },
  });

  const handleCopyCode = (code: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => undefined);
    }
    setCopiedCode(code);
    notify(`Copied promo code ${code}`, 'success');
    setTimeout(() => setCopiedCode(null), 2000);
  };

  return (
    <div className="w-full overflow-x-hidden">
      {/* 1. Bold Obsidian Editorial Hero */}
      <section className="bg-obsidian text-white border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 sm:py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
            <div className="lg:col-span-6 space-y-6 min-w-0">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3.5 py-1 text-xs font-medium text-white/90">
                <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
                <span className="truncate">
                  Live multi-warehouse stock · Newark &amp; Oakland Hubs
                </span>
              </div>

              <h1 className="font-serif text-3xl sm:text-5xl lg:text-[3.75rem] font-medium tracking-tight text-white leading-[1.08]">
                Precision tools &amp; objects from{' '}
                <span className="text-gold italic">independent</span> studios.
              </h1>

              <p className="text-sm sm:text-lg text-white/75 leading-relaxed max-w-xl">
                MarketSphere brings together boutique acoustic engineers, lighting makers, and tactile workspace designers under one transparent, multi-warehouse fulfillment ledger.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Link
                  href="/catalog"
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-terracotta px-6 sm:px-7 py-3 sm:py-3.5 text-sm font-semibold text-white hover:bg-terracotta-hover transition-colors shadow-lg shadow-terracotta/25"
                >
                  Explore Catalog
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/register?type=seller"
                  className="inline-flex items-center justify-center gap-2 rounded-full border border-white/25 bg-white/5 px-5 sm:px-6 py-3 sm:py-3.5 text-sm font-semibold text-white hover:bg-white/15 transition-colors"
                >
                  Become a Seller
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-3 sm:gap-4 pt-5 border-t border-white/15 max-w-lg">
                <div className="min-w-0">
                  <p className="font-mono text-base sm:text-xl font-bold text-gold tabular-nums">
                    14 SKUs
                  </p>
                  <p className="text-[11px] sm:text-xs text-white/60">
                    Curated hardware
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="font-mono text-base sm:text-xl font-bold text-white tabular-nums">
                    15 min
                  </p>
                  <p className="text-[11px] sm:text-xs text-white/60">
                    Atomic checkout hold
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="font-mono text-base sm:text-xl font-bold text-white tabular-nums">
                    30 Day
                  </p>
                  <p className="text-[11px] sm:text-xs text-white/60">
                    Structured returns
                  </p>
                </div>
              </div>
            </div>

            {/* Hero Studio Photograph & Spotlight Cards */}
            <div className="lg:col-span-6 space-y-4 min-w-0">
              <div className="relative rounded-2xl overflow-hidden border border-white/15 bg-[#161C1A] shadow-2xl">
                <img
                  src="/products/hero-studio.jpg"
                  alt="Architectural workspace collection with studio headphones, brass lamp, and mechanical keyboard"
                  className="w-full aspect-[16/10] object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 via-black/45 to-transparent p-4 sm:p-5 flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-widest text-gold">
                      Winter Studio Collection
                    </p>
                    <p className="font-serif text-base sm:text-xl text-white">
                      Acoustic &amp; Desk Architecture
                    </p>
                  </div>
                  <Link
                    href="/catalog?category=workspace"
                    className="shrink-0 rounded-full bg-white text-obsidian px-4 py-2 text-xs font-bold hover:bg-terracotta hover:text-white transition-colors"
                  >
                    Shop Setup →
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Link
                  href="/products/monitor-two-active-nearfield-speakers"
                  className="group rounded-xl border border-white/15 bg-white/5 p-3.5 hover:bg-white/10 transition-all flex items-center gap-3.5 min-w-0"
                >
                  <img
                    src="/products/speakers.jpg"
                    alt="Monitor Two Active Nearfield Speakers"
                    className="h-16 w-16 rounded-lg object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-gold font-semibold">
                      New Release
                    </p>
                    <p className="font-medium text-sm text-white truncate">
                      Monitor Two Speakers
                    </p>
                    <p className="font-mono text-xs font-bold text-white/80 mt-0.5">
                      $489.00
                    </p>
                  </div>
                </Link>

                <button
                  type="button"
                  onClick={() => handleCopyCode('WELCOME15')}
                  className="rounded-xl border border-terracotta/40 bg-terracotta/15 p-3.5 flex items-center justify-between gap-3 text-left hover:bg-terracotta/25 transition-colors min-w-0"
                >
                  <div className="min-w-0">
                    <p className="text-[11px] uppercase tracking-wider text-terracotta font-bold">
                      Tap to Copy Offer
                    </p>
                    <p className="font-mono text-sm font-bold text-white">
                      WELCOME15
                    </p>
                    <p className="text-xs text-white/75 truncate">
                      15% off orders $100+
                    </p>
                  </div>
                  <span className="rounded-full bg-terracotta px-3 py-2 text-xs font-semibold text-white shrink-0 inline-flex items-center gap-1">
                    {copiedCode === 'WELCOME15' ? (
                      <>
                        <Check className="h-3.5 w-3.5" /> Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" /> Copy
                      </>
                    )}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 2. Visual Department Lookbook */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10 sm:py-12">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-terracotta">
              Departments
            </p>
            <h2 className="font-serif text-2xl sm:text-3xl font-medium text-ink mt-1">
              Browse by Craft &amp; Category
            </h2>
          </div>
          <Link
            href="/catalog"
            className="text-sm font-semibold text-ink hover:text-terracotta transition-colors shrink-0"
          >
            View all →
          </Link>
        </div>

        <div className="grid grid-cols-1 xs:grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5 sm:gap-4">
          {categoriesQuery.data?.categories.map((cat) => (
            <Link
              key={cat.id}
              href={`/catalog?category=${cat.slug}`}
              className="group rounded-2xl border border-hairline bg-surface overflow-hidden shadow-sm hover:border-obsidian hover:shadow-md transition-all flex flex-col"
            >
              <div className="aspect-[16/10] bg-stone overflow-hidden">
                <img
                  src={CATEGORY_THUMBS[cat.slug] || '/products/hub.jpg'}
                  alt={cat.name}
                  className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                />
              </div>
              <div className="p-3.5 flex-1 flex flex-col">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sm text-ink group-hover:text-terracotta transition-colors truncate">
                    {cat.name}
                  </span>
                  <span className="rounded-full bg-stone px-2 py-0.5 font-mono text-xs font-semibold text-ink shrink-0">
                    {cat.product_count}
                  </span>
                </div>
                <p className="text-xs text-ink-muted mt-1.5 line-clamp-2">
                  {cat.description}
                </p>
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* 3. Interactive Tabbed Marketplace Showcase */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-6">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-terracotta">
              Curated Marketplace Drops
            </p>
            <h2 className="font-serif text-2xl sm:text-3xl font-medium text-ink mt-1">
              Featured Studio Releases
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', 'All Releases'],
                ['audio', 'Audio'],
                ['workspace', 'Workspace'],
                ['electronics', 'Electronics'],
                ['home-living', 'Home & Living'],
                ['under150', 'Under $150'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === key
                    ? 'bg-obsidian text-white'
                    : 'border border-hairline bg-surface text-ink-muted hover:border-obsidian hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {showcaseQuery.isLoading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-80 rounded-2xl border border-hairline bg-stone/60 animate-pulse"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {showcaseQuery.data?.items.map((item) => (
              <ProductCard key={item.id} item={item} />
            ))}
          </div>
        )}

        <div className="mt-8 text-center">
          <Link
            href="/catalog"
            className="inline-flex items-center gap-2 rounded-full border border-obsidian bg-surface px-7 py-3 text-sm font-semibold text-obsidian hover:bg-obsidian hover:text-white transition-colors"
          >
            Browse Complete Catalog <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </section>

      {/* 4. Craft & Regional Hub Feature Split */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-10">
        <div className="rounded-3xl border border-hairline bg-surface overflow-hidden shadow-sm grid grid-cols-1 lg:grid-cols-12">
          <div className="lg:col-span-6 relative min-h-[260px] sm:min-h-[340px]">
            <img
              src="/products/craft-banner.jpg"
              alt="Handcrafted stoneware and walnut objects ready for fulfillment"
              className="absolute inset-0 h-full w-full object-cover"
            />
          </div>
          <div className="lg:col-span-6 p-6 sm:p-10 lg:p-12 flex flex-col justify-center space-y-5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-terracotta">
              <MapPin className="h-3.5 w-3.5" /> Multi-Hub Fulfillment
            </span>
            <h2 className="font-serif text-2xl sm:text-3xl font-medium text-ink leading-snug">
              Dispatched directly from verified East &amp; West Coast hubs.
            </h2>
            <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
              Every listing shows real-time available balance minus active checkout holds. Combine electronics, acoustic gear, and ceramics in one bag with deterministic promo rules.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              {[
                { code: 'WELCOME15', desc: '15% off $100+' },
                { code: 'WORK25', desc: '$25 off Workspace' },
                { code: 'AUDIO10', desc: '10% off Audio' },
              ].map((pr) => (
                <button
                  key={pr.code}
                  type="button"
                  onClick={() => handleCopyCode(pr.code)}
                  className="rounded-xl border border-hairline bg-canvas p-3 text-left hover:border-terracotta transition-colors"
                >
                  <p className="font-mono text-xs font-bold text-ink flex items-center justify-between">
                    {pr.code}
                    <Copy className="h-3 w-3 text-ink-subtle" />
                  </p>
                  <p className="text-[11px] text-ink-muted mt-0.5">{pr.desc}</p>
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* 5. Bold Contrast Dark Recommendation Section (FastAPI Service) */}
      {recQuery.data && recQuery.data.recommendations.length > 0 && (
        <section className="bg-[#121716] text-white my-10 py-12 sm:py-16 border-y border-white/10">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-8">
              <div>
                <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-widest text-gold">
                  <Sparkles className="h-3.5 w-3.5" />
                  {recQuery.data.personalized
                    ? 'Personalized Discovery'
                    : 'Explainable Discovery'}
                </div>
                <h2 className="font-serif text-2xl sm:text-3xl font-medium text-white mt-1">
                  Recommended for Your Setup
                </h2>
              </div>
              <span className="self-start sm:self-auto rounded-full border border-white/15 bg-white/10 px-3.5 py-1 font-mono text-xs text-white/80">
                Strategy: {recQuery.data.strategy}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {recQuery.data.recommendations.map((rec) => (
                <Link
                  key={rec.product_id}
                  href={`/products/${rec.slug}`}
                  className="group rounded-2xl border border-white/10 bg-surface text-ink overflow-hidden hover:border-terracotta transition-all flex flex-col shadow-lg"
                >
                  <div className="aspect-[4/3] bg-stone overflow-hidden">
                    <img
                      src={rec.image_url || '/products/hub.jpg'}
                      alt={rec.title}
                      className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />
                  </div>
                  <div className="p-4 flex-1 flex flex-col gap-2">
                    <p className="font-semibold text-sm text-ink line-clamp-1">
                      {rec.title}
                    </p>
                    <p className="text-xs text-ink-muted line-clamp-2">
                      {rec.explanation}
                    </p>
                    <div className="mt-auto pt-2 flex items-center justify-between border-t border-hairline">
                      <span className="font-mono text-sm font-bold text-ink">
                        {formatMoney(rec.price_cents)}
                      </span>
                      <span className="rounded-full bg-stone px-2 py-0.5 font-mono text-[11px] font-semibold text-ink-muted">
                        score {rec.score.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* 6. Verified Independent Sellers & Customer Social Proof */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-12">
        <div>
          <p className="text-xs font-bold uppercase tracking-widest text-terracotta">
            Independent Studios
          </p>
          <h2 className="font-serif text-2xl sm:text-3xl font-medium text-ink mt-1 mb-6">
            Verified Marketplace Sellers
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {sellersQuery.data?.sellers.map((s) => (
              <div
                key={s.id}
                className="rounded-2xl border border-hairline bg-surface p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-obsidian transition-colors"
              >
                <div className="space-y-1.5 min-w-0">
                  <div className="inline-flex items-center gap-2 flex-wrap">
                    <h3 className="font-serif text-xl font-medium text-ink">
                      {s.store_name}
                    </h3>
                    <span className="rounded-full bg-sage-soft text-sage px-2.5 py-0.5 text-[11px] font-bold">
                      Verified
                    </span>
                  </div>
                  <p className="text-sm text-ink-muted max-w-md">{s.description}</p>
                  <p className="font-mono text-xs text-ink-subtle">
                    {s.active_products} active catalog listings
                  </p>
                </div>
                <Link
                  href={`/catalog?sellerSlug=${s.slug}`}
                  className="shrink-0 inline-flex items-center justify-center rounded-full bg-obsidian px-5 py-2.5 text-xs font-semibold text-white hover:bg-terracotta transition-colors"
                >
                  Visit Storefront
                </Link>
              </div>
            ))}
          </div>
        </div>

        {/* Verified Buyer Notes */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[
            {
              quote:
                'The planar drivers hold low-end detail without muddying vocals. Packaging from the Newark hub arrived in two days.',
              author: 'Maya Lin',
              product: 'Monitor One Planar',
            },
            {
              quote:
                'Counterweighted brass arm holds zero wobble on a 34-inch desk setup. Warm dimming curve feels easy on the eyes late at night.',
              author: 'David Mercer',
              product: 'Solis Cantilever Lamp',
            },
            {
              quote:
                'Combined a keyboard from Nordic Form and a Thunderbolt hub from Atelier Audio in one checkout—both shipments tracked cleanly.',
              author: 'Priya Nair',
              product: 'Tactile 75% Gasket',
            },
          ].map((rev) => (
            <blockquote
              key={rev.author}
              className="rounded-2xl border border-hairline bg-surface p-6 shadow-sm flex flex-col justify-between gap-4"
            >
              <div className="space-y-2">
                <div className="flex gap-0.5 text-gold">
                  {Array.from({ length: 5 }).map((_, idx) => (
                    <Star key={idx} className="h-3.5 w-3.5 fill-gold" />
                  ))}
                </div>
                <p className="text-sm text-ink leading-relaxed">
                  &ldquo;{rev.quote}&rdquo;
                </p>
              </div>
              <footer className="pt-3 border-t border-hairline flex items-center justify-between text-xs">
                <span className="font-semibold text-ink">{rev.author}</span>
                <span className="font-mono text-ink-subtle">{rev.product}</span>
              </footer>
            </blockquote>
          ))}
        </div>
      </section>

      {/* 7. Interactive FAQ & Seller Launchpad */}
      <section className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 space-y-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 rounded-2xl bg-obsidian text-white p-6 sm:p-8 space-y-4">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-terracotta text-white">
              <Store className="h-5 w-5" />
            </div>
            <h2 className="font-serif text-2xl sm:text-3xl font-medium">
              Sell on MarketSphere
            </h2>
            <p className="text-sm text-white/75 leading-relaxed">
              Apply for a merchant storefront, import bulk SKU feeds validated by our FastAPI normalization engine, manage regional warehouse stock, and settle payouts cleanly.
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                href="/register?type=seller"
                className="rounded-full bg-terracotta px-5 py-2.5 text-xs font-semibold text-white hover:bg-terracotta-hover transition-colors"
              >
                Apply as a Seller
              </Link>
              <Link
                href="/seller"
                className="rounded-full border border-white/25 px-5 py-2.5 text-xs font-semibold text-white hover:bg-white/10 transition-colors"
              >
                Seller Portal
              </Link>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-3">
            <h2 className="font-serif text-2xl font-medium text-ink mb-2">
              Platform &amp; Fulfillment FAQ
            </h2>
            {LANDING_FAQS.map((faq, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div
                  key={faq.q}
                  className="rounded-xl border border-hairline bg-surface overflow-hidden"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaq(isOpen ? null : idx)}
                    className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left text-sm font-semibold text-ink hover:bg-stone/40 transition-colors"
                  >
                    <span>{faq.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 text-ink-subtle transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-5 pb-4 text-sm text-ink-muted leading-relaxed border-t border-hairline/60 pt-3">
                      {faq.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* 4-Pillar Trust Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-2 shadow-sm">
            <ShieldCheck className="h-5 w-5 text-terracotta" />
            <h3 className="font-semibold text-sm text-ink">
              Zero-Oversell Locking
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              PostgreSQL row-level locks ensure simultaneous buyers never oversell the final unit.
            </p>
          </div>
          <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-2 shadow-sm">
            <Layers className="h-5 w-5 text-terracotta" />
            <h3 className="font-semibold text-sm text-ink">
              Deterministic Pricing
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              Server-side Python Decimal calculations enforce caps, tax, and transparent commissions.
            </p>
          </div>
          <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-2 shadow-sm">
            <Truck className="h-5 w-5 text-terracotta" />
            <h3 className="font-semibold text-sm text-ink">
              Multi-Seller Partial Ship
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              Each independent studio dispatches from regional hubs with live tracking callbacks.
            </p>
          </div>
          <div className="rounded-2xl border border-hairline bg-surface p-5 space-y-2 shadow-sm">
            <CheckCircle2 className="h-5 w-5 text-terracotta" />
            <h3 className="font-semibold text-sm text-ink">
              Idempotent Refunds
            </h3>
            <p className="text-xs text-ink-muted leading-relaxed">
              Structured RMA approvals restock inventory cleanly and guard against duplicate payouts.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
