'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LifeBuoy } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import {
  formatDateTime,
  formatMoney,
  formatStatusLabel,
  statusBadgeClass,
} from '@/lib/format';

interface ReturnRow {
  id: string;
  rma_number: string;
  order_number: string;
  sku: string;
  product_title: string;
  customer_name?: string;
  quantity: number;
  reason: string;
  status: string;
  refund_amount_cents: number;
  created_at: string;
}

export default function SupportConsolePage() {
  const { user, authLoading, notify } = useApp();
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);

  const allowed =
    user && (user.role === 'support_agent' || user.role === 'admin');

  const returnsQuery = useQuery({
    queryKey: ['support-returns'],
    enabled: Boolean(allowed),
    queryFn: () => apiFetch<{ returns: ReturnRow[] }>('/returns'),
  });

  const handleResolve = async (
    id: string,
    action: 'approve_refund' | 'reject'
  ) => {
    setBusyId(id);
    try {
      await apiFetch(`/returns/${id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          restock: action === 'approve_refund',
          resolutionNote:
            action === 'approve_refund'
              ? 'Approved by Support Agent; refunded & restocked'
              : 'Outside return eligibility policy',
        }),
      });
      notify(
        action === 'approve_refund' ? 'Idempotent refund issued' : 'Return rejected',
        'success'
      );
      void qc.invalidateQueries({ queryKey: ['support-returns'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Action failed', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (authLoading) {
    return <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-ink-muted">Loading...</div>;
  }

  if (!allowed) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="font-serif text-2xl text-ink">Support Agent Access Required</h1>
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
    <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div className="flex items-center gap-3 pb-5 border-b border-hairline">
        <div className="h-10 w-10 rounded-xl bg-stone flex items-center justify-center text-ink">
          <LifeBuoy className="h-5 w-5" />
        </div>
        <div>
          <h1 className="font-serif text-3xl font-medium text-ink">
            Support &amp; Returns Desk
          </h1>
          <p className="text-xs text-ink-muted">
            Review RMA requests, issue idempotent sandbox refunds, and trigger inventory restocks.
          </p>
        </div>
      </div>

      {returnsQuery.data?.returns.length === 0 ? (
        <div className="rounded-2xl border border-hairline bg-surface p-10 text-center text-sm text-ink-muted">
          No return requests in queue.
        </div>
      ) : (
        <div className="space-y-4">
          {returnsQuery.data?.returns.map((r) => (
            <div
              key={r.id}
              className="rounded-2xl border border-hairline bg-surface p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-sm font-semibold text-ink">
                    {r.rma_number}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusBadgeClass(
                      r.status
                    )}`}
                  >
                    {formatStatusLabel(r.status)}
                  </span>
                  <span className="font-mono text-xs text-ink-subtle">
                    Order {r.order_number}
                  </span>
                </div>
                <p className="font-medium text-sm text-ink">
                  {r.product_title} ({r.sku}) × {r.quantity}
                </p>
                <p className="text-xs text-ink-muted">Reason: {r.reason}</p>
                <p className="text-[11px] text-ink-subtle">
                  {r.customer_name ? `Customer: ${r.customer_name} · ` : ''}
                  {formatDateTime(r.created_at)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <span className="font-mono text-sm font-semibold text-ink">
                  {formatMoney(r.refund_amount_cents)}
                </span>
                {r.status === 'requested' && (
                  <>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void handleResolve(r.id, 'approve_refund')}
                      className="rounded-full bg-ink px-4 py-2 text-xs font-semibold text-canvas hover:bg-sage transition-colors"
                    >
                      Approve &amp; Refund
                    </button>
                    <button
                      type="button"
                      disabled={busyId === r.id}
                      onClick={() => void handleResolve(r.id, 'reject')}
                      className="rounded-full border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-800"
                    >
                      Reject
                    </button>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
