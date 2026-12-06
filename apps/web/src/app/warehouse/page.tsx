'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Warehouse } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch } from '@/lib/api';
import { formatDateTime, formatStatusLabel, statusBadgeClass } from '@/lib/format';

interface InventoryRow {
  id: string;
  variant_id: string;
  warehouse_id: string;
  sku: string;
  product_title: string;
  warehouse_code: string;
  on_hand: number;
  reserved: number;
  available: number;
}

interface ReservationRow {
  id: string;
  sku: string;
  product_title: string;
  warehouse_code: string;
  order_number: string | null;
  quantity: number;
  status: string;
  expires_at: string;
}

interface LedgerRow {
  id: string;
  sku: string;
  warehouse_code: string;
  movement_type: string;
  delta_on_hand: number;
  delta_reserved: number;
  note: string;
  created_at: string;
}

export default function WarehousePage() {
  const { user, authLoading, notify } = useApp();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'balances' | 'reservations' | 'ledger'>('balances');
  const [busy, setBusy] = useState(false);

  const allowed =
    user && (user.role === 'warehouse_operator' || user.role === 'admin');

  const invQuery = useQuery({
    queryKey: ['wh-inventory'],
    enabled: Boolean(allowed),
    queryFn: () => apiFetch<{ inventory: InventoryRow[] }>('/inventory'),
  });

  const resQuery = useQuery({
    queryKey: ['wh-reservations'],
    enabled: Boolean(allowed),
    queryFn: () =>
      apiFetch<{ reservations: ReservationRow[] }>('/inventory/reservations'),
  });

  const ledgerQuery = useQuery({
    queryKey: ['wh-ledger'],
    enabled: Boolean(allowed),
    queryFn: () => apiFetch<{ ledger: LedgerRow[] }>('/inventory/ledger'),
  });

  const handleAdjust = async (row: InventoryRow, delta: number) => {
    setBusy(true);
    try {
      await apiFetch('/inventory/adjust', {
        method: 'POST',
        body: JSON.stringify({
          variantId: row.variant_id,
          warehouseId: row.warehouse_id,
          deltaOnHand: delta,
          note: delta > 0 ? 'Warehouse cycle count restock' : 'Damaged unit write-off',
        }),
      });
      notify(`Updated ${row.sku} (${row.warehouse_code}) by ${delta > 0 ? '+' : ''}${delta}`, 'success');
      void qc.invalidateQueries({ queryKey: ['wh-inventory'] });
      void qc.invalidateQueries({ queryKey: ['wh-ledger'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Stock adjustment failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleExpireReservations = async () => {
    setBusy(true);
    try {
      const res = await apiFetch<{ releasedCount: number }>(
        '/inventory/reservations/expire',
        { method: 'POST' }
      );
      notify(`Released ${res.releasedCount} expired reservation(s)`, 'info');
      void qc.invalidateQueries({ queryKey: ['wh-inventory'] });
      void qc.invalidateQueries({ queryKey: ['wh-reservations'] });
      void qc.invalidateQueries({ queryKey: ['wh-ledger'] });
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Expiry sweep failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (authLoading) {
    return <div className="mx-auto max-w-6xl px-4 py-12 text-sm text-ink-muted">Loading...</div>;
  }

  if (!allowed) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="font-serif text-2xl text-ink">Warehouse Operator Access Required</h1>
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
    <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-8 sm:py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-hairline">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-stone flex items-center justify-center text-ink">
            <Warehouse className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-serif text-3xl font-medium text-ink">
              Warehouse &amp; Reservation Ledger
            </h1>
            <p className="text-xs text-ink-muted">
              Atomic balances across Newark (WH-EAST-01) and Oakland (WH-WEST-01)
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void handleExpireReservations()}
          className="inline-flex items-center gap-2 rounded-full border border-ink px-4 py-2 text-xs font-semibold text-ink hover:bg-ink hover:text-canvas transition-colors"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Expire Stale Reservations
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {(
          [
            ['balances', 'Warehouse Stock Balances'],
            ['reservations', 'Reservations'],
            ['ledger', 'Immutable Stock Ledger'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-full px-4 py-2 text-xs font-semibold ${
              tab === id
                ? 'bg-ink text-canvas'
                : 'bg-surface border border-hairline text-ink-muted'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'balances' && (
        <div className="rounded-2xl border border-hairline bg-surface p-5 overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm min-w-[640px]">
            <thead>
              <tr className="border-b border-hairline text-ink-subtle">
                <th className="py-2 pr-3">Hub</th>
                <th className="py-2 pr-3">SKU</th>
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3">On Hand</th>
                <th className="py-2 pr-3">Reserved</th>
                <th className="py-2 pr-3">Available</th>
                <th className="py-2">Adjust</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {invQuery.data?.inventory.map((row) => (
                <tr key={row.id}>
                  <td className="py-2.5 pr-3 font-mono text-xs">{row.warehouse_code}</td>
                  <td className="py-2.5 pr-3 font-mono text-xs">{row.sku}</td>
                  <td className="py-2.5 pr-3 font-medium text-ink">{row.product_title}</td>
                  <td className="py-2.5 pr-3 font-mono">{row.on_hand}</td>
                  <td className="py-2.5 pr-3 font-mono text-ochre">{row.reserved}</td>
                  <td className="py-2.5 pr-3 font-mono font-semibold text-sage">
                    {row.available}
                  </td>
                  <td className="py-2.5 flex gap-1.5">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAdjust(row, 5)}
                      className="rounded border border-hairline px-2 py-1 text-xs font-mono hover:border-ink"
                    >
                      +5
                    </button>
                    <button
                      type="button"
                      disabled={busy || row.available <= 0}
                      onClick={() => void handleAdjust(row, -1)}
                      className="rounded border border-hairline px-2 py-1 text-xs font-mono hover:border-ink disabled:opacity-40"
                    >
                      -1
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'reservations' && (
        <div className="rounded-2xl border border-hairline bg-surface p-5 overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm min-w-[600px]">
            <thead>
              <tr className="border-b border-hairline text-ink-subtle">
                <th className="py-2 pr-3">Order</th>
                <th className="py-2 pr-3">SKU</th>
                <th className="py-2 pr-3">Hub</th>
                <th className="py-2 pr-3">Qty</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Expires</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {resQuery.data?.reservations.map((r) => (
                <tr key={r.id}>
                  <td className="py-2.5 pr-3 font-mono">{r.order_number || 'Cart'}</td>
                  <td className="py-2.5 pr-3 font-mono">{r.sku}</td>
                  <td className="py-2.5 pr-3 font-mono">{r.warehouse_code}</td>
                  <td className="py-2.5 pr-3 font-mono">{r.quantity}</td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                        r.status
                      )}`}
                    >
                      {formatStatusLabel(r.status)}
                    </span>
                  </td>
                  <td className="py-2.5 text-xs text-ink-muted">
                    {formatDateTime(r.expires_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'ledger' && (
        <div className="rounded-2xl border border-hairline bg-surface p-5 overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm min-w-[640px]">
            <thead>
              <tr className="border-b border-hairline text-ink-subtle">
                <th className="py-2 pr-3">Timestamp</th>
                <th className="py-2 pr-3">SKU</th>
                <th className="py-2 pr-3">Movement</th>
                <th className="py-2 pr-3">Δ On Hand</th>
                <th className="py-2 pr-3">Δ Reserved</th>
                <th className="py-2">Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {ledgerQuery.data?.ledger.map((l) => (
                <tr key={l.id}>
                  <td className="py-2 pr-3 text-xs text-ink-muted">
                    {formatDateTime(l.created_at)}
                  </td>
                  <td className="py-2 pr-3 font-mono text-xs">{l.sku}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{l.movement_type}</td>
                  <td className="py-2 pr-3 font-mono">{l.delta_on_hand}</td>
                  <td className="py-2 pr-3 font-mono">{l.delta_reserved}</td>
                  <td className="py-2 text-xs text-ink-muted">{l.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
