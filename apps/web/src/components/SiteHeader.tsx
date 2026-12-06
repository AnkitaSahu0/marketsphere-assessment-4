'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Menu,
  Package,
  Search,
  ShoppingBag,
  User,
  X,
  LogOut,
  Shield,
  Warehouse,
  LifeBuoy,
  Store,
} from 'lucide-react';
import { useApp } from './Providers';

export function SiteHeader() {
  const { user, cartCount, logout } = useApp();
  const router = useRouter();
  const [searchTerm, setSearchTerm] = useState('');
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setMobileOpen(false);
    const q = searchTerm.trim();
    router.push(q ? `/catalog?q=${encodeURIComponent(q)}` : '/catalog');
  };

  const roleLink = (() => {
    if (!user) return null;
    if (user.role === 'seller')
      return { href: '/seller', label: 'Seller Portal', Icon: Store };
    if (user.role === 'warehouse_operator')
      return { href: '/warehouse', label: 'Warehouse', Icon: Warehouse };
    if (user.role === 'support_agent')
      return { href: '/support', label: 'Support Desk', Icon: LifeBuoy };
    if (user.role === 'admin')
      return { href: '/admin', label: 'Admin Console', Icon: Shield };
    return null;
  })();

  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-obsidian text-canvas">
      <div className="bg-terracotta text-white text-[11px] sm:text-xs font-medium py-1.5 px-4 text-center tracking-wide">
        Complimentary standard shipping over $150 · Verified independent makers · Atomic inventory protection
      </div>

      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-3 sm:gap-6 min-w-0">
            <Link
              href="/"
              className="flex items-center gap-2 text-white hover:opacity-90 transition-opacity shrink-0"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-terracotta text-white font-serif text-lg font-bold shadow-sm">
                M
              </span>
              <span className="font-serif text-lg sm:text-xl font-semibold tracking-tight">
                MarketSphere
              </span>
            </Link>

            <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-white/75">
              <Link href="/catalog" className="hover:text-white transition-colors">
                Catalog
              </Link>
              <Link
                href="/catalog?category=audio"
                className="hover:text-white transition-colors"
              >
                Audio
              </Link>
              <Link
                href="/catalog?category=workspace"
                className="hover:text-white transition-colors"
              >
                Workspace
              </Link>
              <Link
                href="/catalog?category=home-living"
                className="hover:text-white transition-colors"
              >
                Home &amp; Living
              </Link>
              {user && (
                <Link href="/orders" className="hover:text-white transition-colors">
                  Orders
                </Link>
              )}
              {roleLink && (
                <Link
                  href={roleLink.href}
                  className="inline-flex items-center gap-1.5 rounded-full bg-terracotta px-3 py-1 text-xs font-semibold text-white hover:bg-terracotta-hover transition-colors"
                >
                  <roleLink.Icon className="h-3.5 w-3.5" />
                  {roleLink.label}
                </Link>
              )}
              {user?.role === 'admin' && (
                <div className="hidden xl:flex items-center gap-3 text-xs text-white/70">
                  <Link href="/warehouse" className="hover:text-white">
                    Warehouse
                  </Link>
                  <Link href="/support" className="hover:text-white">
                    Support
                  </Link>
                </div>
              )}
            </nav>
          </div>

          <form
            onSubmit={handleSearch}
            className="hidden md:flex flex-1 max-w-sm items-center relative"
          >
            <Search className="h-4 w-4 text-white/50 absolute left-3.5 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search hardware, lighting, makers..."
              aria-label="Search marketplace products"
              className="w-full rounded-full border border-white/15 bg-white/10 pl-10 pr-4 py-2 text-sm text-white placeholder:text-white/50 focus:border-terracotta focus:bg-white/15 focus:outline-none"
            />
          </form>

          <div className="flex items-center gap-2 sm:gap-3">
            {user ? (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  href="/account"
                  className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3 py-1.5 text-sm font-medium text-white hover:border-white/40 transition-colors"
                >
                  <User className="h-4 w-4 text-gold" />
                  <span className="max-w-[110px] truncate">{user.fullName}</span>
                </Link>
                <button
                  type="button"
                  onClick={() => void logout()}
                  aria-label="Sign out"
                  title="Sign out"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/20 bg-white/10 text-white/80 hover:text-white hover:border-white/40 transition-colors"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-2">
                <Link
                  href="/login"
                  className="rounded-full px-3.5 py-2 text-sm font-medium text-white/85 hover:text-white transition-colors"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  className="rounded-full bg-white text-obsidian px-4 py-2 text-sm font-semibold hover:bg-stone transition-colors"
                >
                  Join
                </Link>
              </div>
            )}

            <Link
              href="/cart"
              aria-label={`Shopping bag with ${cartCount} items`}
              className="relative inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-3.5 py-2 text-sm font-medium text-white hover:border-terracotta transition-colors"
            >
              <ShoppingBag className="h-4 w-4" />
              <span className="hidden sm:inline">Bag</span>
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-terracotta px-1.5 text-xs font-bold text-white tabular-nums">
                {cartCount}
              </span>
            </Link>

            <button
              type="button"
              onClick={() => setMobileOpen((o) => !o)}
              aria-label="Toggle navigation menu"
              className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-lg border border-white/20 bg-white/10 text-white"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Mobile slide-down drawer */}
      {mobileOpen && (
        <div className="lg:hidden border-t border-white/10 bg-[#141918] px-4 py-4 space-y-4 text-white">
          <form onSubmit={handleSearch} className="relative">
            <Search className="h-4 w-4 text-white/50 absolute left-3 top-3 pointer-events-none" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search products..."
              className="w-full rounded-lg border border-white/15 bg-white/10 pl-9 pr-4 py-2.5 text-sm text-white placeholder:text-white/50"
            />
          </form>

          <div className="grid grid-cols-2 gap-2 text-sm font-medium">
            <Link
              href="/catalog"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 hover:bg-white/10"
            >
              All Catalog
            </Link>
            <Link
              href="/catalog?category=audio"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 hover:bg-white/10"
            >
              Audio
            </Link>
            <Link
              href="/catalog?category=workspace"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 hover:bg-white/10"
            >
              Workspace
            </Link>
            <Link
              href="/catalog?category=home-living"
              onClick={() => setMobileOpen(false)}
              className="rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 hover:bg-white/10"
            >
              Home &amp; Living
            </Link>
            {user && (
              <Link
                href="/orders"
                onClick={() => setMobileOpen(false)}
                className="rounded-lg border border-white/15 bg-white/5 px-3 py-2.5 hover:bg-white/10 inline-flex items-center gap-1.5"
              >
                <Package className="h-4 w-4" /> My Orders
              </Link>
            )}
            {roleLink && (
              <Link
                href={roleLink.href}
                onClick={() => setMobileOpen(false)}
                className="rounded-lg bg-terracotta text-white px-3 py-2.5 font-semibold inline-flex items-center gap-1.5"
              >
                <roleLink.Icon className="h-4 w-4" /> {roleLink.label}
              </Link>
            )}
          </div>

          <div className="pt-2 border-t border-white/10 flex items-center justify-between">
            {user ? (
              <>
                <Link
                  href="/account"
                  onClick={() => setMobileOpen(false)}
                  className="text-sm font-medium text-white"
                >
                  Account ({user.fullName})
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    void logout();
                  }}
                  className="text-sm font-semibold text-terracotta"
                >
                  Sign out
                </button>
              </>
            ) : (
              <div className="flex gap-2 w-full">
                <Link
                  href="/login"
                  onClick={() => setMobileOpen(false)}
                  className="flex-1 text-center rounded-lg border border-white/20 py-2.5 text-sm font-medium text-white"
                >
                  Sign in
                </Link>
                <Link
                  href="/register"
                  onClick={() => setMobileOpen(false)}
                  className="flex-1 text-center rounded-lg bg-terracotta text-white py-2.5 text-sm font-semibold"
                >
                  Create account
                </Link>
              </div>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
