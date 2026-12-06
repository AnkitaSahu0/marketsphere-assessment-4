'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ShieldAlert, UserCheck } from 'lucide-react';
import { useApp } from '@/components/Providers';
import { apiFetch, clearStoredTokens } from '@/lib/api';
import { formatStatusLabel } from '@/lib/format';

export default function AccountPage() {
  const { user, authLoading, logout, notify } = useApp();
  const router = useRouter();
  const [revoking, setRevoking] = useState(false);

  const handleRevokeAll = async () => {
    setRevoking(true);
    try {
      await apiFetch('/auth/logout-all', { method: 'POST' });
      clearStoredTokens();
      notify('All refresh tokens revoked across devices', 'success');
      router.push('/login');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to revoke sessions', 'error');
    } finally {
      setRevoking(false);
    }
  };

  if (authLoading) {
    return <div className="mx-auto max-w-3xl px-4 py-12 text-sm text-ink-muted">Loading account...</div>;
  }

  if (!user) {
    return (
      <div className="mx-auto max-w-md px-4 py-16 text-center space-y-4">
        <h1 className="font-serif text-2xl text-ink">Sign in required</h1>
        <Link
          href="/login"
          className="inline-block rounded-full bg-ink px-6 py-2.5 text-sm font-semibold text-canvas"
        >
          Go to Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 sm:px-6 py-10 space-y-6">
      <h1 className="font-serif text-3xl font-medium text-ink">Account &amp; Security</h1>

      <div className="rounded-2xl border border-hairline bg-surface p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-full bg-stone flex items-center justify-center text-ink">
              <UserCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="font-semibold text-base text-ink">{user.fullName}</h2>
              <p className="text-sm text-ink-muted">{user.email}</p>
            </div>
          </div>
          <span className="rounded-full bg-stone px-3 py-1 font-mono text-xs font-semibold text-ink">
            {formatStatusLabel(user.role)}
          </span>
        </div>

        <div className="pt-4 border-t border-hairline flex flex-wrap gap-3">
          <Link
            href="/orders"
            className="rounded-full border border-hairline px-4 py-2 text-xs font-semibold text-ink hover:border-ink"
          >
            View My Orders
          </Link>
          {user.role === 'seller' && (
            <Link
              href="/seller"
              className="rounded-full bg-ink text-canvas px-4 py-2 text-xs font-semibold"
            >
              Open Seller Portal
            </Link>
          )}
          {user.role === 'warehouse_operator' && (
            <Link
              href="/warehouse"
              className="rounded-full bg-ink text-canvas px-4 py-2 text-xs font-semibold"
            >
              Open Warehouse Console
            </Link>
          )}
          {user.role === 'support_agent' && (
            <Link
              href="/support"
              className="rounded-full bg-ink text-canvas px-4 py-2 text-xs font-semibold"
            >
              Open Support Desk
            </Link>
          )}
          {user.role === 'admin' && (
            <Link
              href="/admin"
              className="rounded-full bg-ink text-canvas px-4 py-2 text-xs font-semibold"
            >
              Open Admin Console
            </Link>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-hairline bg-surface p-6 space-y-4">
        <div className="flex items-center gap-2 text-ink">
          <ShieldAlert className="h-5 w-5 text-terracotta" />
          <h2 className="font-semibold text-base">Session &amp; Token Control</h2>
        </div>
        <p className="text-sm text-ink-muted">
          MarketSphere uses short-lived JWT access tokens paired with rotating database-backed refresh tokens. Revoke all active refresh sessions if you suspect unauthorized access.
        </p>
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void handleRevokeAll()}
            disabled={revoking}
            className="rounded-full border border-red-300 bg-red-50 px-4 py-2 text-xs font-semibold text-red-800 hover:bg-red-100"
          >
            {revoking ? 'Revoking...' : 'Revoke All Active Sessions'}
          </button>
          <button
            type="button"
            onClick={() => void logout()}
            className="rounded-full border border-hairline px-4 py-2 text-xs font-semibold text-ink hover:border-ink"
          >
            Sign out of this browser
          </button>
        </div>
      </div>
    </div>
  );
}
