import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getDb } from './pool.js';
import { runMigrations } from './migrate.js';
import { hashPassword } from '../utils/password.js';

// Deterministic UUID helper for idempotent seeding
function id(seed: string): string {
  const hash = crypto.createHash('sha256').update(seed).digest('hex');
  return [
    hash.slice(0, 8),
    hash.slice(8, 12),
    '4' + hash.slice(13, 16),
    '8' + hash.slice(17, 20),
    hash.slice(20, 32),
  ].join('-');
}

export const SEED_CREDENTIALS = {
  customer: {
    email: 'maya.lin@marketsphere.io',
    password: 'Customer#Sphere2026!',
    role: 'customer',
    fullName: 'Maya Lin',
  },
  seller: {
    email: 'elena.vance@atelieraudiolabs.com',
    password: 'Seller#Sphere2026!',
    role: 'seller',
    fullName: 'Elena Vance',
  },
  sellerTwo: {
    email: 'henrik.holm@nordicform.studio',
    password: 'SellerTwo#Sphere2026!',
    role: 'seller',
    fullName: 'Henrik Holm',
  },
  warehouse: {
    email: 'marcus.cole@marketsphere.io',
    password: 'Warehouse#Sphere2026!',
    role: 'warehouse_operator',
    fullName: 'Marcus Cole',
  },
  support: {
    email: 'priya.nair@marketsphere.io',
    password: 'Support#Sphere2026!',
    role: 'support_agent',
    fullName: 'Priya Nair',
  },
  admin: {
    email: 'admin@marketsphere.io',
    password: 'Admin#Sphere2026!',
    role: 'admin',
    fullName: 'David Mercer',
  },
} as const;

export async function seedDatabase(): Promise<void> {
  await runMigrations();
  const db = await getDb();

  const existing = await db.query<{ count: string }>(
    'SELECT COUNT(*)::text AS count FROM users'
  );
  if (Number(existing.rows[0]?.count || '0') > 0) {
    // Ensure existing local database uses real photorealistic .jpg product imagery
    await db.query(
      `UPDATE products SET image_url = REPLACE(image_url, '.svg', '.jpg') WHERE image_url LIKE '/products/%.svg'`
    );
    await seedExtraProducts(db);
    return;
  }

  await db.withTransaction(async (tx) => {
    // 1. Users for all 5 roles + secondary seller + pending seller applicant
    const userEntries = [
      { key: 'customer', ...SEED_CREDENTIALS.customer },
      { key: 'seller', ...SEED_CREDENTIALS.seller },
      { key: 'sellerTwo', ...SEED_CREDENTIALS.sellerTwo },
      { key: 'warehouse', ...SEED_CREDENTIALS.warehouse },
      { key: 'support', ...SEED_CREDENTIALS.support },
      { key: 'admin', ...SEED_CREDENTIALS.admin },
      {
        key: 'sellerPending',
        email: 'kenji.sato@kurocraft.jp',
        password: 'PendingSeller#Sphere2026!',
        role: 'seller',
        fullName: 'Kenji Sato',
      },
    ];

    for (const u of userEntries) {
      await tx.query(
        `INSERT INTO users (id, email, password_hash, full_name, role)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (email) DO NOTHING`,
        [id(`user:${u.key}`), u.email, hashPassword(u.password), u.fullName, u.role]
      );
    }

    // 2. Sellers
    const sellers = [
      {
        key: 'atelier-audio',
        userKey: 'seller',
        storeName: 'Atelier Audio',
        slug: 'atelier-audio',
        businessEmail: 'ops@atelieraudiolabs.com',
        taxId: 'US-EIN-84-2291041',
        description:
          'Precision acoustic instruments, planar headphones, and studio desktop DACs engineered in Portland.',
        status: 'approved',
        commissionBps: 1100,
        last4: '8841',
      },
      {
        key: 'nordic-form',
        userKey: 'sellerTwo',
        storeName: 'Nordic Form Studio',
        slug: 'nordic-form',
        businessEmail: 'studio@nordicform.studio',
        taxId: 'US-EIN-92-4401928',
        description:
          'Architectural desk lighting, solid walnut workspace tools, and tactile home objects.',
        status: 'approved',
        commissionBps: 1200,
        last4: '3109',
      },
      {
        key: 'kuro-craft',
        userKey: 'sellerPending',
        storeName: 'Kuro Craftworks',
        slug: 'kuro-craftworks',
        businessEmail: 'hello@kurocraft.jp',
        taxId: 'JP-CORP-771029',
        description:
          'Hand-glazed stoneware and precision pour-over coffee hardware.',
        status: 'pending',
        commissionBps: 1300,
        last4: '5502',
      },
    ];

    for (const s of sellers) {
      await tx.query(
        `INSERT INTO sellers (id, user_id, store_name, slug, business_email, tax_id, description, status, commission_rate_bps, payout_account_last4, reviewed_by, reviewed_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id(`seller:${s.key}`),
          id(`user:${s.userKey}`),
          s.storeName,
          s.slug,
          s.businessEmail,
          s.taxId,
          s.description,
          s.status,
          s.commissionBps,
          s.last4,
          s.status === 'approved' ? id('user:admin') : null,
          s.status === 'approved' ? new Date().toISOString() : null,
        ]
      );
    }

    // 3. Warehouses
    const warehouses = [
      {
        key: 'east',
        code: 'WH-EAST-01',
        name: 'Newark Fulfillment Hub',
        city: 'Newark',
        region: 'NJ',
      },
      {
        key: 'west',
        code: 'WH-WEST-01',
        name: 'Oakland Distribution Center',
        city: 'Oakland',
        region: 'CA',
      },
    ];

    for (const w of warehouses) {
      await tx.query(
        `INSERT INTO warehouses (id, code, name, city, region, country)
         VALUES ($1, $2, $3, $4, $5, 'US')`,
        [id(`wh:${w.key}`), w.code, w.name, w.city, w.region]
      );
    }

    // 4. Categories
    const categories = [
      {
        key: 'audio',
        name: 'Audio & Acoustics',
        slug: 'audio',
        desc: 'Reference headphones, studio monitors, and desktop amplifiers.',
      },
      {
        key: 'workspace',
        name: 'Workspace',
        slug: 'workspace',
        desc: 'Architectural lamps, mechanical keyboards, and modular desk trays.',
      },
      {
        key: 'electronics',
        name: 'Electronics',
        slug: 'electronics',
        desc: 'Precision hubs, power delivery, and smart studio accessories.',
      },
      {
        key: 'home-living',
        name: 'Home & Living',
        slug: 'home-living',
        desc: 'Textiles, stoneware, and architectural home objects.',
      },
      {
        key: 'apparel',
        name: 'Carry & Apparel',
        slug: 'apparel',
        desc: 'Weatherproof technical outerwear and structured everyday carry.',
      },
    ];

    for (const c of categories) {
      await tx.query(
        `INSERT INTO categories (id, name, slug, description)
         VALUES ($1, $2, $3, $4)`,
        [id(`cat:${c.key}`), c.name, c.slug, c.desc]
      );
    }

    // 5. Products + Variants + Inventory + Initial Stock Ledger
    const catalogData = [
      {
        key: 'reference-headphones',
        seller: 'atelier-audio',
        category: 'audio',
        title: 'Monitor One Open-Back Headphones',
        slug: 'monitor-one-open-back-headphones',
        brand: 'Atelier Audio',
        image: '/products/headphones.jpg',
        desc: 'CNC-milled anodized aluminum earcups housing 50mm planar magnetic drivers. Tuned for neutral studio monitoring and effortless all-day clarity.',
        variants: [
          {
            sku: 'AA-MON1-SLATE',
            title: 'Anodized Slate / Coiled 3.5mm',
            attrs: { finish: 'Slate', cable: '3.5mm + 6.35mm' },
            price: 34900,
            compareAt: 39900,
            cost: 16500,
            weight: 420,
            stockEast: 12,
            stockWest: 6,
          },
          {
            sku: 'AA-MON1-BRONZE',
            title: 'Brushed Bronze / Balanced 4.4mm',
            attrs: { finish: 'Bronze', cable: 'Balanced 4.4mm' },
            price: 37900,
            compareAt: null,
            cost: 18000,
            weight: 435,
            stockEast: 5,
            stockWest: 3,
          },
        ],
      },
      {
        key: 'desktop-dac',
        seller: 'atelier-audio',
        category: 'audio',
        title: 'Kestrel R-2R Desktop DAC & Amp',
        slug: 'kestrel-r2r-desktop-dac-amp',
        brand: 'Atelier Audio',
        image: '/products/dac.jpg',
        desc: 'Discrete resistor-ladder digital-to-analog converter with stepped relay volume attenuator and low-noise Class A headphone stage.',
        variants: [
          {
            sku: 'AA-KES-BLK',
            title: 'Matte Obsidian (110V-240V)',
            attrs: { color: 'Obsidian', input: 'USB-C / Coax / Optical' },
            price: 26900,
            compareAt: 29900,
            cost: 13200,
            weight: 1150,
            stockEast: 8,
            stockWest: 7,
          },
        ],
      },
      {
        key: 'cantilever-lamp',
        seller: 'nordic-form',
        category: 'workspace',
        title: 'Solis Cantilever Task Lamp',
        slug: 'solis-cantilever-task-lamp',
        brand: 'Nordic Form',
        image: '/products/lamp.jpg',
        desc: 'Counterweighted solid brass and powder-coated steel task lamp with 97 CRI warm-to-daylight stepless dimming.',
        variants: [
          {
            sku: 'NF-SOL-CLAY',
            title: 'Terracotta Clay / Weighted Base',
            attrs: { finish: 'Terracotta Clay', mount: 'Weighted Base' },
            price: 21500,
            compareAt: null,
            cost: 9800,
            weight: 2100,
            stockEast: 10,
            stockWest: 4,
          },
          {
            sku: 'NF-SOL-PINE',
            title: 'Deep Forest / Desk Clamp',
            attrs: { finish: 'Deep Forest', mount: 'Desk Clamp' },
            price: 19500,
            compareAt: 22500,
            cost: 8900,
            weight: 1850,
            stockEast: 1,
            stockWest: 0, // Intentionally 1 unit total for concurrency/last-item capstone test!
          },
        ],
      },
      {
        key: 'tactile-keyboard',
        seller: 'nordic-form',
        category: 'workspace',
        title: 'Tactile 75% Gasket Mechanical Keyboard',
        slug: 'tactile-75-mechanical-keyboard',
        brand: 'Nordic Form',
        image: '/products/keyboard.jpg',
        desc: 'Gasket-mounted machined aluminum 75% wireless keyboard with PBT dye-sub keycaps, hot-swap PCB, and acoustic silicone dampening.',
        variants: [
          {
            sku: 'NF-KB75-CHALK',
            title: 'Warm Chalk / Tactile Brown',
            attrs: { colorway: 'Warm Chalk', switch: 'Tactile Brown' },
            price: 18900,
            compareAt: 21900,
            cost: 8500,
            weight: 1350,
            stockEast: 15,
            stockWest: 9,
          },
          {
            sku: 'NF-KB75-SLATE',
            title: 'Graphite Slate / Linear Silent',
            attrs: { colorway: 'Graphite Slate', switch: 'Linear Silent' },
            price: 18900,
            compareAt: null,
            cost: 8500,
            weight: 1350,
            stockEast: 7,
            stockWest: 5,
          },
        ],
      },
      {
        key: 'walnut-monitor-riser',
        seller: 'nordic-form',
        category: 'workspace',
        title: 'Solid Walnut Monitor Shelf',
        slug: 'solid-walnut-monitor-shelf',
        brand: 'Nordic Form',
        image: '/products/shelf.jpg',
        desc: 'Kiln-dried American black walnut desk shelf with recessed wool-lined tray and integrated steel cable channel.',
        variants: [
          {
            sku: 'NF-SHF-44',
            title: '44-inch Dual Display Edition',
            attrs: { width: '44 inch', wood: 'American Walnut' },
            price: 16500,
            compareAt: null,
            cost: 7200,
            weight: 3400,
            stockEast: 9,
            stockWest: 6,
          },
        ],
      },
      {
        key: 'thunderbolt-dock',
        seller: 'atelier-audio',
        category: 'electronics',
        title: 'Meridian 12-Port Thunderbolt 4 Hub',
        slug: 'meridian-thunderbolt-4-hub',
        brand: 'Atelier Audio',
        image: '/products/hub.jpg',
        desc: 'Single-cable 96W host charging, dual 4K 60Hz display output, UHS-II SD card reader, and 2.5Gb Ethernet in a finned aluminum chassis.',
        variants: [
          {
            sku: 'AA-TB4-SPACE',
            title: 'Bead-Blasted Silver (96W PD)',
            attrs: { ports: '12-in-1 TB4', power: '96W' },
            price: 22900,
            compareAt: 25900,
            cost: 11200,
            weight: 680,
            stockEast: 14,
            stockWest: 11,
          },
        ],
      },
      {
        key: 'gan-charger',
        seller: 'atelier-audio',
        category: 'electronics',
        title: 'Volt 140W GaN 4-Port Studio Charger',
        slug: 'volt-140w-gan-charger',
        brand: 'Atelier Audio',
        image: '/products/charger.jpg',
        desc: 'High-efficiency Gallium Nitride desktop power supply with dynamic USB-C PD 3.1 load balancing and braided 2m AC lead.',
        variants: [
          {
            sku: 'AA-GAN140-STN',
            title: 'Stone Matte / US & EU Plugs',
            attrs: { wattage: '140W', ports: '3x USB-C, 1x USB-A' },
            price: 8900,
            compareAt: 10900,
            cost: 3800,
            weight: 340,
            stockEast: 25,
            stockWest: 18,
          },
        ],
      },
      {
        key: 'stoneware-carafe',
        seller: 'nordic-form',
        category: 'home-living',
        title: 'Kiln-Fired Ceramic Pour-Over Set',
        slug: 'kiln-fired-ceramic-pour-over-set',
        brand: 'Nordic Form',
        image: '/products/carafe.jpg',
        desc: 'Speckled stoneware dripper and thermal carafe thrown in small batches with a satin mineral interior glaze.',
        variants: [
          {
            sku: 'NF-POUR-OAT',
            title: 'Raw Oat / 600ml Carafe',
            attrs: { glaze: 'Raw Oat', capacity: '600ml' },
            price: 7800,
            compareAt: null,
            cost: 3100,
            weight: 920,
            stockEast: 16,
            stockWest: 12,
          },
        ],
      },
      {
        key: 'merino-throw',
        seller: 'nordic-form',
        category: 'home-living',
        title: 'Woven Merino & Linen Studio Throw',
        slug: 'woven-merino-linen-throw',
        brand: 'Nordic Form',
        image: '/products/throw.jpg',
        desc: '60% superfine merino wool, 40% Belgian flax linen woven on heritage shuttle looms for breathable four-season warmth.',
        variants: [
          {
            sku: 'NF-THW-OCHRE',
            title: 'Warm Ochre / 140x200cm',
            attrs: { color: 'Warm Ochre', size: '140x200cm' },
            price: 13500,
            compareAt: 15500,
            cost: 5900,
            weight: 780,
            stockEast: 11,
            stockWest: 8,
          },
        ],
      },
      {
        key: 'waxed-commuter-pack',
        seller: 'atelier-audio',
        category: 'apparel',
        title: 'Halcyon 22L Waxed Canvas Field Pack',
        slug: 'halcyon-22l-waxed-canvas-pack',
        brand: 'Atelier Audio',
        image: '/products/pack.jpg',
        desc: 'Water-repellent 18oz dry-waxed canvas commuter backpack with suspended 16-inch laptop sleeve and machined steel G-hooks.',
        variants: [
          {
            sku: 'AA-PACK-MOSS',
            title: 'Field Moss / 22L',
            attrs: { color: 'Field Moss', volume: '22L' },
            price: 17500,
            compareAt: null,
            cost: 7900,
            weight: 1050,
            stockEast: 9,
            stockWest: 7,
          },
        ],
      },
      {
        key: 'nearfield-monitors',
        seller: 'atelier-audio',
        category: 'audio',
        title: 'Monitor Two Active Nearfield Speakers',
        slug: 'monitor-two-active-nearfield-speakers',
        brand: 'Atelier Audio',
        image: '/products/speakers.jpg',
        desc: 'Bi-amplified 90W reference desktop monitors with woven aramid woofers, isolation stands, and lossless USB-C DAC input.',
        variants: [
          {
            sku: 'AA-SPK2-CHALK',
            title: 'Satin Chalk Pair / Isolation Stands',
            attrs: { finish: 'Satin Chalk', amplification: '90W Class AB' },
            price: 48900,
            compareAt: 54900,
            cost: 24500,
            weight: 4200,
            stockEast: 6,
            stockWest: 5,
          },
        ],
      },
      {
        key: 'studio-desk-mat',
        seller: 'nordic-form',
        category: 'workspace',
        title: 'Atelier Merino & Leather Desk Mat',
        slug: 'atelier-merino-leather-desk-mat',
        brand: 'Nordic Form',
        image: '/products/deskmat.jpg',
        desc: 'Oversized 900×400mm acoustic desk pad combining dense charcoal wool felt with full-grain vegetable-tanned saddle leather trim.',
        variants: [
          {
            sku: 'NF-MAT-CHAR',
            title: 'Charcoal & Saddle Trim / 900x400mm',
            attrs: { material: 'Merino + Leather', size: '900x400mm' },
            price: 9500,
            compareAt: null,
            cost: 3900,
            weight: 720,
            stockEast: 14,
            stockWest: 11,
          },
        ],
      },
      {
        key: 'espresso-cup-set',
        seller: 'nordic-form',
        category: 'home-living',
        title: 'Barista Porcelain Espresso & Crema Set',
        slug: 'barista-porcelain-espresso-set',
        brand: 'Nordic Form',
        image: '/products/espresso.jpg',
        desc: 'Thick-walled vitrified porcelain cups engineered to preserve crema density and heat retention for morning espresso rituals.',
        variants: [
          {
            sku: 'NF-ESP-SET4',
            title: 'Studio White / Set of 4 (90ml)',
            attrs: { finish: 'Studio White', count: '4 Cups' },
            price: 6400,
            compareAt: 7800,
            cost: 2400,
            weight: 680,
            stockEast: 18,
            stockWest: 14,
          },
        ],
      },
      {
        key: 'nomad-power-block',
        seller: 'atelier-audio',
        category: 'electronics',
        title: 'Nomad 100W Stone-Finish Power Block',
        slug: 'nomad-100w-stone-power-block',
        brand: 'Atelier Audio',
        image: '/products/travel-dock.jpg',
        desc: 'Tactile matte travertine-textured 4-port USB-C desktop power station paired with a 2m woven textile-braided PD cable.',
        variants: [
          {
            sku: 'AA-NMD-100W',
            title: 'Warm Travertine / 100W 4-Port',
            attrs: { finish: 'Travertine', output: '100W PD' },
            price: 11900,
            compareAt: 13900,
            cost: 5100,
            weight: 410,
            stockEast: 15,
            stockWest: 9,
          },
        ],
      },
    ];

    for (const p of catalogData) {
      const productId = id(`prod:${p.key}`);
      await tx.query(
        `INSERT INTO products (id, seller_id, category_id, title, slug, brand, description, image_url, status, avg_rating, review_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', 4.80, 2)`,
        [
          productId,
          id(`seller:${p.seller}`),
          id(`cat:${p.category}`),
          p.title,
          p.slug,
          p.brand,
          p.desc,
          p.image,
        ]
      );

      for (const v of p.variants) {
        const variantId = id(`var:${v.sku}`);
        await tx.query(
          `INSERT INTO product_variants (id, product_id, sku, title, attributes, price_cents, compare_at_cents, cost_cents, weight_grams)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)`,
          [
            variantId,
            productId,
            v.sku,
            v.title,
            JSON.stringify(v.attrs),
            v.price,
            v.compareAt,
            v.cost,
            v.weight,
          ]
        );

        const eastBalanceId = id(`bal:${v.sku}:east`);
        const westBalanceId = id(`bal:${v.sku}:west`);
        await tx.query(
          `INSERT INTO inventory_balances (id, variant_id, warehouse_id, on_hand, reserved, reorder_point)
           VALUES ($1, $2, $3, $4, 0, 3), ($5, $2, $6, $7, 0, 3)`,
          [
            eastBalanceId,
            variantId,
            id('wh:east'),
            v.stockEast,
            westBalanceId,
            id('wh:west'),
            v.stockWest,
          ]
        );

        if (v.stockEast > 0) {
          await tx.query(
            `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
             VALUES ($1, $2, $3, 'initial_stock', $4, 0, 'seed', $5, $6, $7, 'Initial warehouse stock')`,
            [
              id(`ledger:${v.sku}:east`),
              variantId,
              id('wh:east'),
              v.stockEast,
              productId,
              `seed:${v.sku}:east`,
              id('user:admin'),
            ]
          );
        }
        if (v.stockWest > 0) {
          await tx.query(
            `INSERT INTO stock_ledger (id, variant_id, warehouse_id, movement_type, delta_on_hand, delta_reserved, reference_type, reference_id, idempotency_key, actor_user_id, note)
             VALUES ($1, $2, $3, 'initial_stock', $4, 0, 'seed', $5, $6, $7, 'Initial warehouse stock')`,
            [
              id(`ledger:${v.sku}:west`),
              variantId,
              id('wh:west'),
              v.stockWest,
              productId,
              `seed:${v.sku}:west`,
              id('user:admin'),
            ]
          );
        }
      }
    }

    // 6. Promotions
    const futureEnd = new Date(Date.now() + 90 * 24 * 3600 * 1000).toISOString();
    const promos = [
      {
        key: 'welcome15',
        code: 'WELCOME15',
        name: '15% Off Orders Over $100',
        type: 'percentage',
        value: 15,
        minSub: 10000,
        maxDisc: 6000,
        cat: null,
        maxUses: 500,
        perUser: 2,
      },
      {
        key: 'work25',
        code: 'WORK25',
        name: '$25 Off Workspace Collection',
        type: 'fixed_cents',
        value: 2500,
        minSub: 12000,
        maxDisc: 2500,
        cat: 'workspace',
        maxUses: 200,
        perUser: 1,
      },
      {
        key: 'audio10',
        code: 'AUDIO10',
        name: '10% Off Audio & Acoustics',
        type: 'percentage',
        value: 10,
        minSub: 5000,
        maxDisc: 5000,
        cat: 'audio',
        maxUses: 300,
        perUser: 2,
      },
    ];

    for (const pr of promos) {
      await tx.query(
        `INSERT INTO promotions (id, code, name, discount_type, discount_value, min_subtotal_cents, max_discount_cents, category_slug, max_uses, per_user_limit, ends_at, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE)`,
        [
          id(`promo:${pr.key}`),
          pr.code,
          pr.name,
          pr.type,
          pr.value,
          pr.minSub,
          pr.maxDisc,
          pr.cat,
          pr.maxUses,
          pr.perUser,
          futureEnd,
        ]
      );
    }

    // 7. Historical delivered order for Maya Lin so Reviews (verified purchase), Orders, Returns, and Settlements have real initial records
    const orderId = id('order:MS-2026-1001');
    await tx.query(
      `INSERT INTO orders (id, order_number, customer_id, status, currency, subtotal_cents, discount_cents, shipping_cents, tax_cents, total_cents, shipping_address, shipping_method, idempotency_key)
       VALUES ($1, 'MS-2026-1001', $2, 'delivered', 'USD', 34900, 0, 0, 2879, 37779, $3::jsonb, 'standard', 'seed-order-1001')`,
      [
        orderId,
        id('user:customer'),
        JSON.stringify({
          fullName: 'Maya Lin',
          line1: '420 Mercer Street, Apt 4B',
          city: 'Seattle',
          state: 'WA',
          postalCode: '98109',
          country: 'US',
        }),
      ]
    );

    const orderItemId = id('order_item:MS-2026-1001:1');
    await tx.query(
      `INSERT INTO order_items (id, order_id, seller_id, product_id, variant_id, warehouse_id, sku, product_title, variant_title, quantity, unit_price_cents, discount_share_cents, commission_cents, line_total_cents, fulfillment_status)
       VALUES ($1, $2, $3, $4, $5, $6, 'AA-MON1-SLATE', 'Monitor One Open-Back Headphones', 'Anodized Slate / Coiled 3.5mm', 1, 34900, 0, 3839, 34900, 'delivered')`,
      [
        orderItemId,
        orderId,
        id('seller:atelier-audio'),
        id('prod:reference-headphones'),
        id('var:AA-MON1-SLATE'),
        id('wh:east'),
      ]
    );

    await tx.query(
      `INSERT INTO payments (id, order_id, provider, provider_payment_id, status, amount_cents, refunded_cents, idempotency_key)
       VALUES ($1, $2, 'sandbox_pay', 'sp_pay_seed_1001', 'captured', 37779, 0, 'seed-pay-1001')`,
      [id('pay:1001'), orderId]
    );

    const shipmentId = id('ship:1001');
    await tx.query(
      `INSERT INTO shipments (id, order_id, seller_id, warehouse_id, carrier, tracking_number, label_url, status, shipped_at, delivered_at)
       VALUES ($1, $2, $3, $4, 'MarketShip Express', 'MSX991042810US', '/api/v1/shipping/labels/MSX991042810US', 'delivered', NOW() - INTERVAL '4 days', NOW() - INTERVAL '1 day')`,
      [shipmentId, orderId, id('seller:atelier-audio'), id('wh:east')]
    );

    await tx.query(
      `INSERT INTO shipment_items (id, shipment_id, order_item_id, quantity) VALUES ($1, $2, $3, 1)`,
      [id('ship_item:1001'), shipmentId, orderItemId]
    );

    // 8. Verified Reviews + synthetic browsing events for recommendation co-occurrence
    await tx.query(
      `INSERT INTO reviews (id, product_id, user_id, order_id, rating, title, body, verified_purchase)
       VALUES ($1, $2, $3, $4, 5, 'Clean, uncolored studio clarity', 'The planar drivers hold low-end detail without muddying vocals. Build tolerances feel genuinely solid.', TRUE)`,
      [id('rev:1'), id('prod:reference-headphones'), id('user:customer'), orderId]
    );

    const browsingPairs = [
      ['user:customer', 'prod:reference-headphones', 'purchase'],
      ['user:customer', 'prod:desktop-dac', 'view'],
      ['user:support', 'prod:reference-headphones', 'purchase'],
      ['user:support', 'prod:desktop-dac', 'purchase'],
      ['user:warehouse', 'prod:tactile-keyboard', 'purchase'],
      ['user:warehouse', 'prod:walnut-monitor-riser', 'purchase'],
      ['user:warehouse', 'prod:cantilever-lamp', 'add_to_cart'],
      ['user:admin', 'prod:thunderbolt-dock', 'purchase'],
      ['user:admin', 'prod:gan-charger', 'purchase'],
    ] as const;

    for (let i = 0; i < browsingPairs.length; i++) {
      const [uKey, pKey, evType] = browsingPairs[i];
      await tx.query(
        `INSERT INTO browsing_events (id, user_id, product_id, event_type) VALUES ($1, $2, $3, $4)`,
        [id(`browse:${i}`), id(uKey), id(pKey), evType]
      );
    }

    // 9. Initial seller settlement record
    await tx.query(
      `INSERT INTO seller_settlements (id, seller_id, period_start, period_end, gross_sales_cents, commission_cents, refunds_cents, net_payout_cents, status, payout_reference)
       VALUES ($1, $2, NOW() - INTERVAL '30 days', NOW(), 34900, 3839, 0, 31061, 'paid', 'STL-2026-001')`,
      [id('stl:1'), id('seller:atelier-audio')]
    );
  });
}

async function seedExtraProducts(db: Awaited<ReturnType<typeof getDb>>) {
  const extras = [
    {
      key: 'nearfield-monitors',
      seller: 'atelier-audio',
      category: 'audio',
      title: 'Monitor Two Active Nearfield Speakers',
      slug: 'monitor-two-active-nearfield-speakers',
      brand: 'Atelier Audio',
      image: '/products/speakers.jpg',
      desc: 'Bi-amplified 90W reference desktop monitors with woven aramid woofers, isolation stands, and lossless USB-C DAC input.',
      sku: 'AA-SPK2-CHALK',
      variantTitle: 'Satin Chalk Pair / Isolation Stands',
      attrs: { finish: 'Satin Chalk', amplification: '90W Class AB' },
      price: 48900,
      compareAt: 54900,
      cost: 24500,
      weight: 4200,
      stockEast: 6,
      stockWest: 5,
    },
    {
      key: 'studio-desk-mat',
      seller: 'nordic-form',
      category: 'workspace',
      title: 'Atelier Merino & Leather Desk Mat',
      slug: 'atelier-merino-leather-desk-mat',
      brand: 'Nordic Form',
      image: '/products/deskmat.jpg',
      desc: 'Oversized 900x400mm acoustic desk pad combining dense charcoal wool felt with full-grain vegetable-tanned saddle leather trim.',
      sku: 'NF-MAT-CHAR',
      variantTitle: 'Charcoal & Saddle Trim / 900x400mm',
      attrs: { material: 'Merino + Leather', size: '900x400mm' },
      price: 9500,
      compareAt: null,
      cost: 3900,
      weight: 720,
      stockEast: 14,
      stockWest: 11,
    },
    {
      key: 'espresso-cup-set',
      seller: 'nordic-form',
      category: 'home-living',
      title: 'Barista Porcelain Espresso & Crema Set',
      slug: 'barista-porcelain-espresso-set',
      brand: 'Nordic Form',
      image: '/products/espresso.jpg',
      desc: 'Thick-walled vitrified porcelain cups engineered to preserve crema density and heat retention for morning espresso rituals.',
      sku: 'NF-ESP-SET4',
      variantTitle: 'Studio White / Set of 4 (90ml)',
      attrs: { finish: 'Studio White', count: '4 Cups' },
      price: 6400,
      compareAt: 7800,
      cost: 2400,
      weight: 680,
      stockEast: 18,
      stockWest: 14,
    },
    {
      key: 'nomad-power-block',
      seller: 'atelier-audio',
      category: 'electronics',
      title: 'Nomad 100W Stone-Finish Power Block',
      slug: 'nomad-100w-stone-power-block',
      brand: 'Atelier Audio',
      image: '/products/travel-dock.jpg',
      desc: 'Tactile matte travertine-textured 4-port USB-C desktop power station paired with a 2m woven textile-braided PD cable.',
      sku: 'AA-NMD-100W',
      variantTitle: 'Warm Travertine / 100W 4-Port',
      attrs: { finish: 'Travertine', output: '100W PD' },
      price: 11900,
      compareAt: 13900,
      cost: 5100,
      weight: 410,
      stockEast: 15,
      stockWest: 9,
    },
  ];

  await db.withTransaction(async (tx) => {
    for (const p of extras) {
      const productId = id(`prod:${p.key}`);
      const variantId = id(`var:${p.sku}`);
      await tx.query(
        `INSERT INTO products (id, seller_id, category_id, title, slug, brand, description, image_url, status, avg_rating, review_count)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active', 4.85, 4)
         ON CONFLICT (slug) DO NOTHING`,
        [
          productId,
          id(`seller:${p.seller}`),
          id(`cat:${p.category}`),
          p.title,
          p.slug,
          p.brand,
          p.desc,
          p.image,
        ]
      );
      await tx.query(
        `INSERT INTO product_variants (id, product_id, sku, title, attributes, price_cents, compare_at_cents, cost_cents, weight_grams)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9)
         ON CONFLICT (sku) DO NOTHING`,
        [
          variantId,
          productId,
          p.sku,
          p.variantTitle,
          JSON.stringify(p.attrs),
          p.price,
          p.compareAt,
          p.cost,
          p.weight,
        ]
      );
      await tx.query(
        `INSERT INTO inventory_balances (id, variant_id, warehouse_id, on_hand, reserved, reorder_point)
         VALUES ($1, $2, $3, $4, 0, 3), ($5, $2, $6, $7, 0, 3)
         ON CONFLICT (variant_id, warehouse_id) DO NOTHING`,
        [
          id(`bal:${p.sku}:east`),
          variantId,
          id('wh:east'),
          p.stockEast,
          id(`bal:${p.sku}:west`),
          id('wh:west'),
          p.stockWest,
        ]
      );
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  seedDatabase()
    .then(() => {
      console.log('MarketSphere seed complete.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
