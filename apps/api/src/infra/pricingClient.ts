import { env } from '../config/env.js';
import { logger } from './logger.js';

export interface PricingLineInput {
  variant_id: string;
  product_id: string;
  seller_id: string;
  category_slug: string;
  sku: string;
  quantity: number;
  unit_price_cents: number;
  weight_grams: number;
  seller_commission_bps: number;
}

export interface PromotionInput {
  code: string;
  discount_type: 'percentage' | 'fixed_cents';
  discount_value: number;
  min_subtotal_cents: number;
  max_discount_cents: number | null;
  category_slug: string | null;
}

export interface PricingEvaluateResponse {
  currency: string;
  subtotal_cents: number;
  discount_cents: number;
  shipping_cents: number;
  tax_cents: number;
  total_cents: number;
  total_commission_cents: number;
  promotion_applied: boolean;
  promotion_reason: string;
  lines: Array<{
    variant_id: string;
    sku: string;
    quantity: number;
    unit_price_cents: number;
    line_subtotal_cents: number;
    discount_share_cents: number;
    taxable_amount_cents: number;
    commission_bps: number;
    commission_cents: number;
    seller_net_cents: number;
  }>;
}

async function fetchWithRetry(
  path: string,
  body: unknown,
  requestId?: string
): Promise<Response | null> {
  const url = `${env.pricingServiceUrl}${path}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), env.pricingServiceTimeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(requestId ? { 'X-Request-Id': requestId } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (res.ok || res.status < 500) {
        return res;
      }
    } catch {
      clearTimeout(timer);
    }
  }
  return null;
}

const CATEGORY_COMMISSION_BPS: Record<string, number> = {
  electronics: 1000,
  'home-living': 1400,
  apparel: 1500,
  audio: 1100,
  workspace: 1200,
};

function localDeterministicPricing(input: {
  currency: string;
  items: PricingLineInput[];
  promotion?: PromotionInput | null;
  shipping_method: 'standard' | 'express';
  tax_rate_bps?: number;
}): PricingEvaluateResponse {
  const taxRate = input.tax_rate_bps ?? 825;
  const lineSubtotals = input.items.map((i) => i.unit_price_cents * i.quantity);
  const subtotal = lineSubtotals.reduce((a, b) => a + b, 0);

  let discount = 0;
  let promotionApplied = false;
  let promotionReason = 'no_promotion';
  let eligibleIndices: number[] = [];

  if (input.promotion) {
    const p = input.promotion;
    eligibleIndices = p.category_slug
      ? input.items
          .map((item, idx) => (item.category_slug === p.category_slug ? idx : -1))
          .filter((idx) => idx >= 0)
      : input.items.map((_, idx) => idx);

    const eligibleSubtotal = eligibleIndices.reduce(
      (sum, idx) => sum + lineSubtotals[idx],
      0
    );

    if (eligibleIndices.length === 0) {
      promotionReason = `no_items_in_category:${p.category_slug}`;
    } else if (subtotal < p.min_subtotal_cents) {
      promotionReason = `below_min_subtotal:${p.min_subtotal_cents}`;
    } else {
      if (p.discount_type === 'percentage') {
        const pct = Math.min(p.discount_value, 90);
        discount = Math.round((eligibleSubtotal * pct) / 100);
      } else {
        discount = Math.min(p.discount_value, eligibleSubtotal);
      }
      if (p.max_discount_cents !== null) {
        discount = Math.min(discount, p.max_discount_cents);
      }
      discount = Math.max(0, Math.min(discount, eligibleSubtotal));
      if (discount > 0) {
        promotionApplied = true;
        promotionReason = `applied:${p.code.toUpperCase()}`;
      }
    }
  }

  const lineDiscounts = new Array<number>(input.items.length).fill(0);
  if (discount > 0 && eligibleIndices.length > 0) {
    const eligibleSubtotal = eligibleIndices.reduce(
      (sum, idx) => sum + lineSubtotals[idx],
      0
    );
    let allocated = 0;
    eligibleIndices.forEach((idx, pos) => {
      const share =
        pos === eligibleIndices.length - 1
          ? discount - allocated
          : Math.floor((discount * lineSubtotals[idx]) / eligibleSubtotal);
      lineDiscounts[idx] = share;
      allocated += share;
    });
  }

  const discountedSubtotal = Math.max(0, subtotal - discount);
  const totalWeight = input.items.reduce(
    (s, i) => s + i.weight_grams * i.quantity,
    0
  );
  const shippingCents =
    input.shipping_method === 'express'
      ? 1800 + Math.max(0, Math.floor((totalWeight - 2000) / 1000)) * 250
      : discountedSubtotal >= 15000
      ? 0
      : 795 + Math.max(0, Math.floor((totalWeight - 3000) / 1000)) * 150;

  const taxCents = Math.round((discountedSubtotal * taxRate) / 10000);
  const totalCents = discountedSubtotal + shippingCents + taxCents;

  let totalCommission = 0;
  const lines = input.items.map((item, idx) => {
    const lineSub = lineSubtotals[idx];
    const discShare = lineDiscounts[idx];
    const taxable = Math.max(0, lineSub - discShare);
    const commBps =
      CATEGORY_COMMISSION_BPS[item.category_slug] ?? item.seller_commission_bps;
    const commCents = Math.round((taxable * commBps) / 10000);
    totalCommission += commCents;
    return {
      variant_id: item.variant_id,
      sku: item.sku,
      quantity: item.quantity,
      unit_price_cents: item.unit_price_cents,
      line_subtotal_cents: lineSub,
      discount_share_cents: discShare,
      taxable_amount_cents: taxable,
      commission_bps: commBps,
      commission_cents: commCents,
      seller_net_cents: Math.max(0, taxable - commCents),
    };
  });

  return {
    currency: input.currency.toUpperCase(),
    subtotal_cents: subtotal,
    discount_cents: discount,
    shipping_cents: shippingCents,
    tax_cents: taxCents,
    total_cents: totalCents,
    total_commission_cents: totalCommission,
    promotion_applied: promotionApplied,
    promotion_reason: promotionReason,
    lines,
  };
}

export async function evaluatePricingRemote(
  payload: {
    currency: string;
    items: PricingLineInput[];
    promotion?: PromotionInput | null;
    shipping_method: 'standard' | 'express';
    tax_rate_bps?: number;
  },
  requestId?: string
): Promise<{ result: PricingEvaluateResponse; engine: 'fastapi' | 'fallback' }> {
  const res = await fetchWithRetry('/v1/pricing/evaluate', payload, requestId);
  if (res && res.ok) {
    const json = (await res.json()) as PricingEvaluateResponse;
    return { result: json, engine: 'fastapi' };
  }
  logger.warn('Pricing FastAPI unreachable, using deterministic fallback', {
    requestId,
  });
  return { result: localDeterministicPricing(payload), engine: 'fallback' };
}

export async function normalizeFeedRemote(
  payload: {
    seller_id: string;
    default_currency?: string;
    rows: Array<{
      row_number: number;
      sku: string;
      title: string;
      category: string;
      price: string | number;
      cost?: string | number;
      stock: number;
      weight_grams?: number;
      brand?: string;
    }>;
  },
  requestId?: string
): Promise<{ status: number; data: unknown }> {
  const res = await fetchWithRetry('/v1/feeds/normalize', payload, requestId);
  if (res) {
    const data = await res.json();
    return { status: res.status, data };
  }
  return {
    status: 503,
    data: {
      error: {
        code: 'FEED_SERVICE_UNAVAILABLE',
        message: 'Python FastAPI feed normalization service is currently unavailable',
      },
    },
  };
}

export async function fetchRecommendationsRemote(
  payload: {
    user_id?: string | null;
    session_token?: string | null;
    anchor_product_id?: string | null;
    preferred_category_slug?: string | null;
    cart_product_ids?: string[];
    limit?: number;
    catalog: Array<{
      product_id: string;
      slug: string;
      title: string;
      category_slug: string;
      price_cents: number;
      avg_rating: number;
      review_count: number;
      in_stock: boolean;
    }>;
    events: Array<{
      user_id?: string | null;
      session_token?: string | null;
      product_id: string;
      event_type: 'view' | 'add_to_cart' | 'purchase';
    }>;
  },
  requestId?: string
): Promise<{
  strategy: string;
  personalized: boolean;
  recommendations: Array<{
    product_id: string;
    slug: string;
    title: string;
    category_slug: string;
    price_cents: number;
    score: number;
    reason_code: string;
    explanation: string;
  }>;
  engine: 'fastapi' | 'fallback';
}> {
  const res = await fetchWithRetry('/v1/recommendations', payload, requestId);
  if (res && res.ok) {
    const data = (await res.json()) as {
      strategy: string;
      personalized: boolean;
      recommendations: Array<{
        product_id: string;
        slug: string;
        title: string;
        category_slug: string;
        price_cents: number;
        score: number;
        reason_code: string;
        explanation: string;
      }>;
    };
    return { ...data, engine: 'fastapi' };
  }

  // Fallback sorting by rating & price if FastAPI offline
  const sorted = [...payload.catalog]
    .filter((p) => p.in_stock && p.product_id !== payload.anchor_product_id)
    .sort((a, b) => b.avg_rating - a.avg_rating || b.review_count - a.review_count)
    .slice(0, payload.limit ?? 6)
    .map((p) => ({
      product_id: p.product_id,
      slug: p.slug,
      title: p.title,
      category_slug: p.category_slug,
      price_cents: p.price_cents,
      score: Number((p.avg_rating / 5).toFixed(4)),
      reason_code: 'fallback_global_trending',
      explanation: 'Top-rated across MarketSphere',
    }));

  return {
    strategy: 'cold_start_trending_fallback',
    personalized: false,
    recommendations: sorted,
    engine: 'fallback',
  };
}
