'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { z } from 'zod';
import { useApp } from '@/components/Providers';

const registerSchema = z.object({
  fullName: z.string().min(2, 'Full name is required'),
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  accountType: z.enum(['customer', 'seller']),
  storeName: z.string().optional(),
  taxId: z.string().optional(),
});

function RegisterContent() {
  const searchParams = useSearchParams();
  const initialType = searchParams.get('type') === 'seller' ? 'seller' : 'customer';
  const { register, notify } = useApp();
  const router = useRouter();

  const [accountType, setAccountType] = useState<'customer' | 'seller'>(initialType);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [storeName, setStoreName] = useState('');
  const [taxId, setTaxId] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const parsed = registerSchema.safeParse({
      fullName,
      email,
      password,
      accountType,
      storeName: accountType === 'seller' ? storeName : undefined,
      taxId: accountType === 'seller' ? taxId : undefined,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message || 'Check your inputs');
      return;
    }
    if (accountType === 'seller' && storeName.trim().length < 2) {
      setError('Store name is required for seller onboarding');
      return;
    }

    setSubmitting(true);
    try {
      const user = await register(parsed.data);
      notify('Account created successfully', 'success');
      router.push(user.role === 'seller' ? '/seller' : '/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 sm:px-6 py-12">
      <div className="rounded-2xl border border-hairline bg-surface p-6 sm:p-8 shadow-sm space-y-6">
        <div>
          <h1 className="font-serif text-2xl sm:text-3xl font-medium text-ink">
            Create an account
          </h1>
          <p className="text-sm text-ink-muted mt-1">
            Join MarketSphere as a shopper or apply as an independent studio seller.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl bg-stone p-1">
          <button
            type="button"
            onClick={() => setAccountType('customer')}
            className={`rounded-lg py-2 text-xs font-semibold transition-all ${
              accountType === 'customer'
                ? 'bg-surface text-ink shadow-sm'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Customer
          </button>
          <button
            type="button"
            onClick={() => setAccountType('seller')}
            className={`rounded-lg py-2 text-xs font-semibold transition-all ${
              accountType === 'seller'
                ? 'bg-surface text-ink shadow-sm'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Independent Seller
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800"
          >
            {error}
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
              Full name
            </label>
            <input
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Alex Rivera"
              className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
              Email address
            </label>
            <input
              required
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="alex@studio.com"
              className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
              Password (min. 8 characters)
            </label>
            <input
              required
              minLength={8}
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Create a strong password"
              className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
            />
          </div>

          {accountType === 'seller' && (
            <div className="space-y-3 pt-2 border-t border-hairline">
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
                  Studio / Store Name
                </label>
                <input
                  required
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder="Solstice Hardware Co."
                  className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-ink mb-1">
                  Business Tax ID / EIN
                </label>
                <input
                  value={taxId}
                  onChange={(e) => setTaxId(e.target.value)}
                  placeholder="US-EIN-00-0000000"
                  className="w-full rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-sm"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-full bg-ink py-3 text-sm font-semibold text-canvas hover:bg-terracotta disabled:opacity-50 transition-colors"
          >
            {submitting
              ? 'Creating account...'
              : accountType === 'seller'
              ? 'Submit Seller Application'
              : 'Create Customer Account'}
          </button>
        </form>

        <div className="pt-4 border-t border-hairline text-center text-sm text-ink-muted">
          Already have an account?{' '}
          <Link href="/login" className="font-semibold text-terracotta hover:underline">
            Sign in
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-ink-muted">Loading...</div>}>
      <RegisterContent />
    </Suspense>
  );
}
