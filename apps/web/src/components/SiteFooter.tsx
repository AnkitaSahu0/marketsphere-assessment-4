import Link from 'next/link';

export function SiteFooter() {
  return (
    <footer className="border-t border-white/10 bg-obsidian text-white/80 mt-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 py-14">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-terracotta text-white font-serif font-bold">
                M
              </span>
              <span className="font-serif text-xl font-semibold text-white">
                MarketSphere
              </span>
            </div>
            <p className="text-sm text-white/60 leading-relaxed">
              Multi-vendor commerce platform connecting independent hardware studios and tactile makers with verified multi-warehouse fulfillment.
            </p>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gold mb-3">
              Storefront
            </h3>
            <ul className="space-y-2 text-sm text-white/70">
              <li>
                <Link href="/catalog" className="hover:text-white">
                  All Products
                </Link>
              </li>
              <li>
                <Link href="/catalog?category=audio" className="hover:text-white">
                  Audio &amp; Acoustics
                </Link>
              </li>
              <li>
                <Link href="/catalog?category=workspace" className="hover:text-white">
                  Workspace Objects
                </Link>
              </li>
              <li>
                <Link href="/catalog?category=home-living" className="hover:text-white">
                  Home &amp; Living
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gold mb-3">
              Operations &amp; Sellers
            </h3>
            <ul className="space-y-2 text-sm text-white/70">
              <li>
                <Link href="/register?type=seller" className="hover:text-white">
                  Apply as a Seller
                </Link>
              </li>
              <li>
                <Link href="/seller" className="hover:text-white">
                  Seller Portal
                </Link>
              </li>
              <li>
                <Link href="/warehouse" className="hover:text-white">
                  Warehouse Console
                </Link>
              </li>
              <li>
                <Link href="/support" className="hover:text-white">
                  Returns &amp; Support
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gold mb-3">
              Platform Standards
            </h3>
            <ul className="space-y-2 text-sm text-white/70">
              <li>Atomic Stock Reservations</li>
              <li>Deterministic Pricing Engine</li>
              <li>Signed Sandbox Webhooks</li>
              <li>
                <a
                  href="/api/docs"
                  target="_blank"
                  rel="noreferrer"
                  className="hover:text-white underline underline-offset-4"
                >
                  OpenAPI Documentation
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 pt-6 border-t border-white/10 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-white/50">
          <p>© {new Date().getFullYear()} MarketSphere. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
