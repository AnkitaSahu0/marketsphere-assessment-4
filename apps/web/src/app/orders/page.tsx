'use client';

import React from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { Package } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import {
  formatDate,
  formatMoney,
  formatStatusLabel,
  statusBadgeClass,
} from '@/lib/format';

interface OrderSummary {
  id: string;
  order_number: string;
  status: string;
  total_cents: number;
  created_at: string;
  items: Array<{
    id: string;
    product_title: string;
    quantity: number;
  }>;
}

export default function OrdersPage() {
  const { user, authLoading } = useApp();

  const ordersQuery = useQuery({
    queryKey: ['orders', user?.id],
    enabled: Boolean(user),
    queryFn: () => apiFetch<{ orders: OrderSummary[] }>('/orders'),
  });

  if (authLoading) {
    return <div className="mx-auto max-w-5xl px-4 py-12 text-sm text-ink-muted">Loading...</div>;
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="font-serif text-2xl text-ink">Sign in to view orders</h1>
        <Link
          href="/login"
          className="inline-block rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-canvas"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8 sm:py-12 space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-serif text-3xl font-medium text-ink">Orders</h1>
          <p className="text-sm text-ink-muted mt-1">
            Track multi-vendor shipments, payment status, and return requests.
          </p>
        </div>
        <Link
          href="/catalog"
          className="rounded-full border border-hairline bg-surface px-4 py-2 text-xs font-semibold hover:border-ink"
        >
          Continue Shopping
        </Link>
      </div>

      {ordersQuery.isLoading ? (
        <div className="h-48 rounded-2xl bg-stone/60 animate-pulse" />
      ) : ordersQuery.data?.orders.length === 0 ? (
        <div className="rounded-2xl border border-hairline bg-surface p-10 text-center space-y-3">
          <Package className="h-8 w-8 mx-auto text-ink-subtle" />
          <p className="font-serif text-xl text-ink">No orders placed yet</p>
          <Link href="/catalog" className="text-sm font-semibold text-terracotta underline">
            Discover products
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {ordersQuery.data?.orders.map((order) => (
            <Link
              key={order.id}
              href={`/orders/${order.id}`}
              className="block rounded-2xl border border-hairline bg-surface p-5 hover:border-ink/40 transition-all"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-hairline">
                <div className="flex items-center gap-3">
                  <span className="font-mono text-sm font-semibold text-ink">
                    {order.order_number}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(
                      order.status
                    )}`}
                  >
                    {formatStatusLabel(order.status)}
                  </span>
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <span className="text-ink-subtle text-xs">
                    {formatDate(order.created_at)}
                  </span>
                  {order.total_cents !== undefined && (
                    <span className="font-mono font-semibold text-ink">
                      {formatMoney(order.total_cents)}
                    </span>
                  )}
                </div>
              </div>

              <div className="pt-3 flex flex-wrap gap-2 text-xs text-ink-muted">
                {order.items?.map((i) => (
                  <span key={i.id} className="rounded-md bg-stone px-2.5 py-1">
                    {i.product_title} × {i.quantity}
                  </span>
                ))}
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
