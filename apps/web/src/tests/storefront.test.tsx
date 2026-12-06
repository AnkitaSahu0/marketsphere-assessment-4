import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { Providers } from '@/components/Providers';
import { ProductCard } from '@/components/ProductCard';
import LoginPage from '@/app/login/page';

// Stub global fetch cleanly for Providers initial cart/auth probes
global.fetch = vi.fn().mockResolvedValue({
  ok: true,
  headers: new Headers({ 'content-type': 'application/json' }),
  json: async () => ({
    items: [],
    pricing: {
      currency: 'USD',
      subtotal_cents: 0,
      discount_cents: 0,
      shipping_cents: 0,
      tax_cents: 0,
      total_cents: 0,
      promotion_applied: false,
      promotion_reason: 'empty_cart',
    },
  }),
}) as unknown as typeof fetch;

describe('MarketSphere UI Components', () => {
  it('renders ProductCard with formatted price and low-stock badge', () => {
    render(
      <Providers>
        <ProductCard
          item={{
            id: 'p1',
            title: 'Solis Cantilever Task Lamp',
            slug: 'solis-cantilever-task-lamp',
            brand: 'Nordic Form',
            image_url: '/products/lamp.jpg',
            avg_rating: 4.8,
            review_count: 12,
            seller_name: 'Nordic Form Studio',
            min_price_cents: 19500,
            default_variant_id: 'v1',
            available_stock: 1,
          }}
        />
      </Providers>
    );

    expect(screen.getByText('Solis Cantilever Task Lamp')).toBeInTheDocument();
    expect(screen.getByText('$195.00')).toBeInTheDocument();
    expect(screen.getByText('Last 1 left')).toBeInTheDocument();
  });

  it('renders clean LoginPage without demo account buttons and validates email', async () => {
    render(
      <Providers>
        <LoginPage />
      </Providers>
    );

    expect(screen.getByText('Sign in to MarketSphere')).toBeInTheDocument();
    expect(screen.queryByText(/demo/i)).not.toBeInTheDocument();

    const emailInput = screen.getByLabelText('Email address');
    const pwdInput = screen.getByLabelText('Password');
    fireEvent.change(emailInput, { target: { value: 'invalid-email' } });
    fireEvent.change(pwdInput, { target: { value: '12345678' } });
    fireEvent.submit(emailInput.closest('form')!);

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter a valid email address'
    );
  });
});
