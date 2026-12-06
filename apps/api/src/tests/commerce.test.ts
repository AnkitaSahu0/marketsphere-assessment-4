import crypto from 'node:crypto';
import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { env } from '../config/env.js';
import { getDb } from '../db/pool.js';
import { SEED_CREDENTIALS, seedDatabase } from '../db/seed.js';
import { signWebhookPayload } from '../infra/integrations.js';
import { expireStaleReservations } from '../infra/jobs.js';

const app = createApp();

async function loginAs(email: string, password: string) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });
  expect(res.status).toBe(200);
  return res.body as {
    accessToken: string;
    refreshToken: string;
    user: { id: string; role: string; sellerId?: string };
  };
}

describe('MarketSphere Commerce Backend & Concurrency Suite', () => {
  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    await seedDatabase();
  });

  it('enforces health and readiness probes', async () => {
    const h = await request(app).get('/health');
    expect(h.status).toBe(200);
    expect(h.body.status).toBe('ok');

    const r = await request(app).get('/ready');
    expect(r.status).toBe(200);
    expect(r.body.status).toBe('ready');
  });

  it('prevents overselling when two customers simultaneously buy the last 1 unit', async () => {
    const cust1 = await loginAs(
      SEED_CREDENTIALS.customer.email,
      SEED_CREDENTIALS.customer.password
    );
    // Register a second customer for realistic two-customer race
    const reg2 = await request(app).post('/api/v1/auth/register').send({
      email: 'race.buyer@marketsphere.io',
      password: 'RaceBuyer#2026!',
      fullName: 'Race Buyer',
      accountType: 'customer',
    });
    expect(reg2.status).toBe(201);
    const token2 = reg2.body.accessToken as string;

    // Look up NF-SOL-PINE which was seeded with total stock = 1
    const prodRes = await request(app).get(
      '/api/v1/catalog/products/solis-cantilever-task-lamp'
    );
    expect(prodRes.status).toBe(200);
    const lastItemVariant = prodRes.body.variants.find(
      (v: { sku: string }) => v.sku === 'NF-SOL-PINE'
    );
    expect(lastItemVariant.available).toBe(1);

    const addr = {
      fullName: 'Concurrent Shopper',
      line1: '100 Market St',
      city: 'San Francisco',
      state: 'CA',
      postalCode: '94105',
      country: 'US',
    };

    const [c1, c2] = await Promise.all([
      request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${cust1.accessToken}`)
        .set('Idempotency-Key', `race-1-${crypto.randomUUID()}`)
        .send({
          shippingAddress: addr,
          items: [{ variantId: lastItemVariant.id, quantity: 1 }],
        }),
      request(app)
        .post('/api/v1/checkout')
        .set('Authorization', `Bearer ${token2}`)
        .set('Idempotency-Key', `race-2-${crypto.randomUUID()}`)
        .send({
          shippingAddress: addr,
          items: [{ variantId: lastItemVariant.id, quantity: 1 }],
        }),
    ]);

    const statuses = [c1.status, c2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const loser = c1.status === 409 ? c1 : c2;
    expect(loser.body.error.code).toBe('INSUFFICIENT_STOCK');
  });

  it('handles idempotent checkout retries and duplicate payment webhooks safely', async () => {
    const cust = await loginAs(
      SEED_CREDENTIALS.customer.email,
      SEED_CREDENTIALS.customer.password
    );
    const prod = await request(app).get(
      '/api/v1/catalog/products/volt-140w-gan-charger'
    );
    const variantId = prod.body.variants[0].id as string;
    const idemKey = `idem-${crypto.randomUUID()}`;

    const payload = {
      shippingAddress: {
        fullName: 'Maya Lin',
        line1: '420 Mercer St',
        city: 'Seattle',
        state: 'WA',
        postalCode: '98109',
        country: 'US',
      },
      items: [{ variantId, quantity: 1 }],
    };

    const first = await request(app)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${cust.accessToken}`)
      .set('Idempotency-Key', idemKey)
      .send(payload);
    expect(first.status).toBe(201);

    const retry = await request(app)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${cust.accessToken}`)
      .set('Idempotency-Key', idemKey)
      .send(payload);
    expect(retry.status).toBe(201);
    expect(retry.body.order.id).toBe(first.body.order.id);

    // Webhook with invalid signature must be rejected
    const whBody = JSON.stringify({
      eventId: `evt_${crypto.randomUUID()}`,
      eventType: 'payment.captured',
      orderId: first.body.order.id,
      providerPaymentId: first.body.payment.providerPaymentId,
    });

    const badSig = await request(app)
      .post('/api/v1/payments/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-MarketSphere-Signature', 'deadbeef')
      .send(whBody);
    expect(badSig.status).toBe(401);

    // Valid signature processes once, duplicate event is deduplicated
    const validSig = signWebhookPayload(whBody, env.paymentWebhookSecret);
    const wh1 = await request(app)
      .post('/api/v1/payments/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-MarketSphere-Signature', validSig)
      .send(whBody);
    expect(wh1.status).toBe(200);
    expect(wh1.body.duplicate).toBe(false);
    expect(wh1.body.orderStatus).toBe('processing');

    const wh2 = await request(app)
      .post('/api/v1/payments/webhooks/payments')
      .set('Content-Type', 'application/json')
      .set('X-MarketSphere-Signature', validSig)
      .send(whBody);
    expect(wh2.status).toBe(200);
    expect(wh2.body.duplicate).toBe(true);
  });

  it('prevents discount abuse beyond per_user_limit', async () => {
    const cust = await loginAs(
      SEED_CREDENTIALS.customer.email,
      SEED_CREDENTIALS.customer.password
    );
    const prod = await request(app).get(
      '/api/v1/catalog/products/tactile-75-mechanical-keyboard'
    );
    const variantId = prod.body.variants[0].id as string;

    const addr = {
      fullName: 'Maya Lin',
      line1: '420 Mercer St',
      city: 'Seattle',
      state: 'WA',
      postalCode: '98109',
      country: 'US',
    };

    // WORK25 has per_user_limit = 1
    const first = await request(app)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${cust.accessToken}`)
      .set('Idempotency-Key', `promo-1-${crypto.randomUUID()}`)
      .send({
        shippingAddress: addr,
        promoCode: 'WORK25',
        items: [{ variantId, quantity: 1 }],
      });
    expect(first.status).toBe(201);
    expect(first.body.order.discountCents).toBe(2500);

    const second = await request(app)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${cust.accessToken}`)
      .set('Idempotency-Key', `promo-2-${crypto.randomUUID()}`)
      .send({
        shippingAddress: addr,
        promoCode: 'WORK25',
        items: [{ variantId, quantity: 1 }],
      });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PROMO_USER_LIMIT');
  });

  it('releases expired stock reservations back to available inventory', async () => {
    const cust = await loginAs(
      SEED_CREDENTIALS.customer.email,
      SEED_CREDENTIALS.customer.password
    );
    const prod = await request(app).get(
      '/api/v1/catalog/products/kiln-fired-ceramic-pour-over-set'
    );
    const variantId = prod.body.variants[0].id as string;
    const beforeAvail = prod.body.variants[0].available as number;

    const orderRes = await request(app)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${cust.accessToken}`)
      .set('Idempotency-Key', `exp-${crypto.randomUUID()}`)
      .send({
        shippingAddress: {
          fullName: 'Maya Lin',
          line1: '420 Mercer St',
          city: 'Seattle',
          state: 'WA',
          postalCode: '98109',
          country: 'US',
        },
        items: [{ variantId, quantity: 2 }],
      });
    expect(orderRes.status).toBe(201);

    const db = await getDb();
    await db.query(
      `UPDATE stock_reservations SET expires_at = NOW() - INTERVAL '5 minutes' WHERE order_id = $1`,
      [orderRes.body.order.id]
    );

    const released = await expireStaleReservations();
    expect(released).toBeGreaterThanOrEqual(1);

    const afterProd = await request(app).get(
      '/api/v1/catalog/products/kiln-fired-ceramic-pour-over-set'
    );
    expect(afterProd.body.variants[0].available).toBe(beforeAvail);
  });

  it('enforces seller ownership, customer order privacy, and safe image upload checks', async () => {
    const sellerOne = await loginAs(
      SEED_CREDENTIALS.seller.email,
      SEED_CREDENTIALS.seller.password
    );
    const cust = await loginAs(
      SEED_CREDENTIALS.customer.email,
      SEED_CREDENTIALS.customer.password
    );

    // Seller One tries to edit Nordic Form (Seller Two) product
    const nordicProd = await request(app).get(
      '/api/v1/catalog/products/tactile-75-mechanical-keyboard'
    );
    const patchRes = await request(app)
      .patch(`/api/v1/catalog/products/${nordicProd.body.product.id}`)
      .set('Authorization', `Bearer ${sellerOne.accessToken}`)
      .send({ title: 'Hijacked Title' });
    expect(patchRes.status).toBe(403);
    expect(patchRes.body.error.code).toBe('FORBIDDEN_OWNERSHIP');

    // Customer cannot access admin overview
    const adminRes = await request(app)
      .get('/api/v1/admin/overview')
      .set('Authorization', `Bearer ${cust.accessToken}`);
    expect(adminRes.status).toBe(403);

    // Reject disguised SVG XSS payload in image upload
    const badUpload = await request(app)
      .post('/api/v1/catalog/uploads/image')
      .set('Authorization', `Bearer ${sellerOne.accessToken}`)
      .attach('file', Buffer.from('<svg onload="alert(1)"></svg>'), 'evil.png');
    expect(badUpload.status).toBe(400);
    expect(badUpload.body.error.code).toBe('INVALID_UPLOAD');
  });

  it('handles partial fulfillment, returns, and prevents duplicate refunds', async () => {
    const cust = await loginAs(
      SEED_CREDENTIALS.customer.email,
      SEED_CREDENTIALS.customer.password
    );
    const sellerOne = await loginAs(
      SEED_CREDENTIALS.seller.email,
      SEED_CREDENTIALS.seller.password
    );
    const support = await loginAs(
      SEED_CREDENTIALS.support.email,
      SEED_CREDENTIALS.support.password
    );

    const p1 = await request(app).get(
      '/api/v1/catalog/products/volt-140w-gan-charger'
    );
    const p2 = await request(app).get(
      '/api/v1/catalog/products/solid-walnut-monitor-shelf'
    );

    // Multi-seller checkout with immediate sandbox capture
    const co = await request(app)
      .post('/api/v1/checkout')
      .set('Authorization', `Bearer ${cust.accessToken}`)
      .set('Idempotency-Key', `multi-${crypto.randomUUID()}`)
      .send({
        shippingAddress: {
          fullName: 'Maya Lin',
          line1: '420 Mercer St',
          city: 'Seattle',
          state: 'WA',
          postalCode: '98109',
          country: 'US',
        },
        items: [
          { variantId: p1.body.variants[0].id, quantity: 1 },
          { variantId: p2.body.variants[0].id, quantity: 1 },
        ],
        autoCaptureSandbox: true,
      });
    expect(co.status).toBe(201);
    const orderId = co.body.order.id as string;

    const detail = await request(app)
      .get(`/api/v1/orders/${orderId}`)
      .set('Authorization', `Bearer ${cust.accessToken}`);
    expect(detail.status).toBe(200);
    const atelierItem = detail.body.items.find(
      (i: { sku: string }) => i.sku === 'AA-GAN140-STN'
    );

    // Seller One lists their orders (verifies no JSON DISTINCT error)
    const sellerOrders = await request(app)
      .get('/api/v1/orders')
      .set('Authorization', `Bearer ${sellerOne.accessToken}`);
    expect(sellerOrders.status).toBe(200);
    expect(sellerOrders.body.orders.length).toBeGreaterThanOrEqual(1);

    // Seller One ships only their item -> partially_shipped
    const shipRes = await request(app)
      .post(`/api/v1/orders/${orderId}/shipments`)
      .set('Authorization', `Bearer ${sellerOne.accessToken}`)
      .send({ orderItemIds: [atelierItem.id] });
    expect(shipRes.status).toBe(201);
    expect(shipRes.body.shipment.orderStatus).toBe('partially_shipped');

    // Customer requests return on item
    const retRes = await request(app)
      .post('/api/v1/returns')
      .set('Authorization', `Bearer ${cust.accessToken}`)
      .send({
        orderId,
        orderItemId: atelierItem.id,
        quantity: 1,
        reason: 'Switched to higher wattage model',
      });
    expect(retRes.status).toBe(201);
    const returnId = retRes.body.returnRequest.id as string;

    // Support resolves return once -> refunds
    const res1 = await request(app)
      .post(`/api/v1/returns/${returnId}/resolve`)
      .set('Authorization', `Bearer ${support.accessToken}`)
      .send({
        action: 'approve_refund',
        restock: true,
        resolutionNote: 'Approved within 30-day window',
      });
    expect(res1.status).toBe(200);
    expect(res1.body.alreadyResolved).toBe(false);

    // Duplicate refund call must be idempotent and NOT double-refund
    const res2 = await request(app)
      .post(`/api/v1/returns/${returnId}/resolve`)
      .set('Authorization', `Bearer ${support.accessToken}`)
      .send({
        action: 'approve_refund',
        restock: true,
        resolutionNote: 'Duplicate click',
      });
    expect(res2.status).toBe(200);
    expect(res2.body.alreadyResolved).toBe(true);
  });

  it('detects refresh token reuse and revokes token family', async () => {
    const auth = await loginAs(
      SEED_CREDENTIALS.customer.email,
      SEED_CREDENTIALS.customer.password
    );
    const r1 = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: auth.refreshToken });
    expect(r1.status).toBe(200);

    // Replaying the already-rotated old refresh token triggers reuse detection
    const replay = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: auth.refreshToken });
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_REUSE_DETECTED');
  });
});
