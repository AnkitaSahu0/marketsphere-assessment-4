import type { Metadata } from 'next';
import './globals.css';
import { Providers } from '@/components/Providers';
import { SiteFooter } from '@/components/SiteFooter';
import { SiteHeader } from '@/components/SiteHeader';

export const metadata: Metadata = {
  title: 'MarketSphere — Curated Multi-Vendor Commerce & Fulfillment',
  description:
    'Discover studio hardware, tactile workspace objects, and independent makers with real-time warehouse inventory and verified fulfillment.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;500;600&family=Newsreader:ital,opsz,wght@0,6..72,500;0,6..72,600;1,6..72,500&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body
        style={
          {
            '--font-sans': "'Plus Jakarta Sans', 'Segoe UI', system-ui, sans-serif",
            '--font-serif': "'Newsreader', Georgia, serif",
            '--font-mono': "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
          } as React.CSSProperties
        }
        className="font-sans min-h-screen flex flex-col bg-canvas text-ink"
      >
        <Providers>
          <SiteHeader />
          <main className="flex-1">{children}</main>
          <SiteFooter />
        </Providers>
      </body>
    </html>
  );
}
