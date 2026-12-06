'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Shield } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import {
  formatDateTime,
  formatMoney,
  formatStatusLabel,
  statusBadgeClass,
} from '@/lib/format';

interface AdminOverview {
  metrics: {
    total_users: number;
    approved_sellers: number;
    pending_sellers: number;
    total_orders: number;
    gmv_cents: number;
    open_returns: number;
  };
  webhookEvents: Array<{
    id: string;
    provider: string;
    provider_event_id: string;
    event_type: string;
    status: string;
    created_at: string;
  }>;
  backgroundJobs: Array<{
    id: string;
    job_type: string;
    status: string;
    attempts: number;
    last_error: string | null;
  }>;
}

interface AdminSeller {
  id: string;
  store_name: string;
  owner_name: string;
  owner_email: string;
  tax_id: string;
  status: string;
  commission_rate_bps: number;
}

interface PromotionRow {
  id: string;
  code: string;
  name: string;
  discount_type: string;
  discount_value: number;
  uses_count: number;
  max_uses: number | null;
  is_active: boolean;
}

export default function AdminConsolePage() {
  const { user, authLoading, notify } = useApp();
  const qc = useQueryClient();

  const [promoCode, setPromoCode] = useState('');
  const [promoName, setPromoName] = useState('');
  const [promoValue, setPromoValue] = useState(10);

  const isAdmin = user?.role === 'admin';

  const overviewQuery = useQuery({
    queryKey: ['admin-overview'],
    enabled: Boolean(isAdmin),
    queryFn: () => apiFetch<AdminOverview>('/admin/overview'),
  });

  const sellersQuery = useQuery({
    queryKey: ['admin-sellers'],
    enabled: Boolean(isAdmin),
    queryFn: () => apiFetch<{ sellers: AdminSeller[] }>('/sellers/admin/list'),
  });

  const promosQuery = useQuery({
    queryKey: ['admin-promos'],
    enabled: Boolean(isAdmin),
    queryFn: () => apiFetch<{ promotions: PromotionRow[] }>('/admin/promotions'),
  });

  const handleSellerStatus = async (id: string, status: string) => {
    try {
      await apiFetch(`/sellers/admin/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify(`Seller status updated to ${status}`, 'success');
      void qc.invalidateQueries({ queryKey: ['admin-sellers'] });
      void qc.invalidateQueries({ queryKey: ['admin-overview'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleGenerateSettlements = async () => {
    try {
      const res = await apiFetch<{ settlementsCreated: unknown[] }>(
        '/sellers/settlements/generate',
        { method: 'POST' }
      );
      notify(`Generated ${res.settlementsCreated.length} settlement(s)`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Settlement run failed', 'error');
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/admin/promotions', {
        method: 'POST',
        body: JSON.stringify({
          code: promoCode,
          name: promoName,
          discountType: 'percentage',
          discountValue: promoValue,
          minSubtotalCents: 5000,
          maxDiscountCents: 5000,
        }),
      });
      setPromoCode('');
      setPromoName('');
      notify('Promotion rule created', 'success');
      void qc.invalidateQueries({ queryKey: ['admin-promos'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to create promo', 'error');
    }
  };

  if (authLoading) {
    return <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-ink-muted">Loading...</div>;
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="font-serif text-2xl text-ink">Administrator Access Required</h1>
        <Link
          href="/login"
          className="inline-block rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-canvas"
        >
          Sign in
        </Link>
      </div>
    );
  }

  const m = overviewQuery.data?.metrics;

  return (
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-hairline">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-ink text-canvas flex items-center justify-center">
            <Shield className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-serif text-3xl font-medium text-ink">
              Marketplace Administration
            </h1>
            <p className="text-xs text-ink-muted">
              Seller governance, commission settlements, promotion rules, and webhook observability
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleGenerateSettlements()}
          className="rounded-full bg-ink px-5 py-2.5 text-xs font-semibold text-canvas hover:bg-terracotta transition-colors"
        >
          Run Settlement Batch
        </button>
      </div>

      {m && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <p className="text-xs text-ink-subtle">Marketplace GMV</p>
            <p className="font-mono text-2xl font-semibold text-ink mt-1">
              {formatMoney(m.gmv_cents)}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <p className="text-xs text-ink-subtle">Total Orders</p>
            <p className="font-mono text-2xl font-semibold text-ink mt-1">
              {m.total_orders}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <p className="text-xs text-ink-subtle">Sellers (Approved / Pending)</p>
            <p className="font-mono text-2xl font-semibold text-ink mt-1">
              {m.approved_sellers} / {m.pending_sellers}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-surface p-4">
            <p className="text-xs text-ink-subtle">Open Returns</p>
            <p className="font-mono text-2xl font-semibold text-ochre mt-1">
              {m.open_returns}
            </p>
          </div>
        </div>
      )}

      {/* Seller Onboarding & Governance */}
      <div className="rounded-2xl border border-hairline bg-surface p-5 overflow-x-auto">
        <h2 className="font-serif text-xl font-medium text-ink mb-4">
          Seller Onboarding &amp; Governance
        </h2>
        <table className="w-full text-left text-xs sm:text-sm min-w-[640px]">
          <thead>
            <tr className="border-b border-hairline text-ink-subtle">
              <th className="py-2 pr-3">Store</th>
              <th className="py-2 pr-3">Owner</th>
              <th className="py-2 pr-3">Tax ID</th>
              <th className="py-2 pr-3">Fee</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {sellersQuery.data?.sellers.map((s) => (
              <tr key={s.id}>
                <td className="py-2.5 pr-3 font-medium text-ink">{s.store_name}</td>
                <td className="py-2.5 pr-3 text-ink-muted">
                  {s.owner_name} ({s.owner_email})
                </td>
                <td className="py-2.5 pr-3 font-mono text-xs">{s.tax_id}</td>
                <td className="py-2.5 pr-3 font-mono">
                  {(s.commission_rate_bps / 100).toFixed(1)}%
                </td>
                <td className="py-2.5 pr-3">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                      s.status
                    )}`}
                  >
                    {formatStatusLabel(s.status)}
                  </span>
                </td>
                <td className="py-2.5 flex gap-2">
                  {s.status !== 'approved' && (
                    <button
                      type="button"
                      onClick={() => void handleSellerStatus(s.id, 'approved')}
                      className="rounded-full bg-sage text-white px-3 py-1 text-xs font-semibold"
                    >
                      Approve
                    </button>
                  )}
                  {s.status === 'approved' && (
                    <button
                      type="button"
                      onClick={() => void handleSellerStatus(s.id, 'suspended')}
                      className="rounded-full border border-red-300 text-red-700 px-3 py-1 text-xs font-semibold"
                    >
                      Suspend
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Promotions */}
        <div className="lg:col-span-6 rounded-2xl border border-hairline bg-surface p-5 space-y-4">
          <h2 className="font-serif text-xl font-medium text-ink">
            Active Promotions
          </h2>
          <form onSubmit={(e) => void handleCreatePromo(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              required
              value={promoCode}
              onChange={(e) => setPromoCode(e.target.value)}
              placeholder="CODE20"
              className="rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs font-mono uppercase"
            />
            <input
              required
              value={promoName}
              onChange={(e) => setPromoName(e.target.value)}
              placeholder="Description"
              className="rounded-lg border border-hairline bg-canvas px-3 py-2 text-xs"
            />
            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                max={80}
                value={promoValue}
                onChange={(e) => setPromoValue(Number(e.target.value))}
                className="w-16 rounded-lg border border-hairline bg-canvas px-2 py-2 text-xs font-mono"
              />
              <button
                type="submit"
                className="flex-1 rounded-lg bg-ink text-canvas px-3 py-2 text-xs font-semibold"
              >
                Add %
              </button>
            </div>
          </form>

          <div className="divide-y divide-hairline text-xs">
            {promosQuery.data?.promotions.map((pr) => (
              <div key={pr.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <span className="font-mono font-semibold text-ink mr-2">
                    {pr.code}
                  </span>
                  <span className="text-ink-muted">{pr.name}</span>
                </div>
                <span className="font-mono text-ink-subtle">
                  {pr.uses_count}/{pr.max_uses ?? '∞'} used
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* Webhook Event Deduplication Log */}
        <div className="lg:col-span-6 rounded-2xl border border-hairline bg-surface p-5 space-y-3">
          <h2 className="font-serif text-xl font-medium text-ink">
            Webhook Events &amp; Deduplication
          </h2>
          {overviewQuery.data?.webhookEvents.length === 0 ? (
            <p className="text-xs text-ink-muted">
              No external webhooks recorded yet.
            </p>
          ) : (
            <div className="divide-y divide-hairline text-xs">
              {overviewQuery.data?.webhookEvents.map((w) => (
                <div key={w.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-mono font-semibold text-ink">
                      {w.provider} · {w.event_type}
                    </p>
                    <p className="text-ink-subtle font-mono">{w.provider_event_id}</p>
                  </div>
                  <div className="text-right">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass(
                        w.status
                      )}`}
                    >
                      {w.status}
                    </span>
                    <p className="text-[10px] text-ink-subtle mt-1">
                      {formatDateTime(w.created_at)}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
