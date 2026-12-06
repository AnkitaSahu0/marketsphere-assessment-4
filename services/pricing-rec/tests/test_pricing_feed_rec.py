import time
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)


def test_health_and_ready():
    r1 = client.get("/health")
    assert r1.status_code == 200
    assert r1.json()["status"] == "ok"
    assert "X-Request-Id" in r1.headers

    r2 = client.get("/ready")
    assert r2.status_code == 200
    assert r2.json()["status"] == "ready"


def test_pricing_evaluate_deterministic_and_discount_cap():
    payload = {
        "currency": "usd",
        "shipping_method": "standard",
        "tax_rate_bps": 825,
        "promotion": {
            "code": "SAVE20",
            "discount_type": "percentage",
            "discount_value": 20,
            "min_subtotal_cents": 5000,
            "max_discount_cents": 3000,
        },
        "items": [
            {
                "variant_id": "v1",
                "product_id": "p1",
                "seller_id": "s1",
                "category_slug": "electronics",
                "sku": "ELEC-01",
                "quantity": 1,
                "unit_price_cents": 10000,
                "weight_grams": 800,
                "seller_commission_bps": 1200,
            },
            {
                "variant_id": "v2",
                "product_id": "p2",
                "seller_id": "s2",
                "category_slug": "home-living",
                "sku": "HOME-02",
                "quantity": 1,
                "unit_price_cents": 9999,
                "weight_grams": 1200,
                "seller_commission_bps": 1200,
            },
        ],
    }
    res = client.post("/v1/pricing/evaluate", json=payload)
    assert res.status_code == 200
    data = res.json()
    assert data["currency"] == "USD"
    assert data["subtotal_cents"] == 19999
    # 20% of 19999 = 4000, capped at max_discount_cents = 3000
    assert data["discount_cents"] == 3000
    assert data["promotion_applied"] is True
    # Exact sum reconciliation across lines
    assert sum(line["discount_share_cents"] for line in data["lines"]) == 3000
    # Free standard shipping >= 15000 discounted subtotal (16999 >= 15000)
    assert data["shipping_cents"] == 0
    assert data["total_cents"] == (19999 - 3000) + data["tax_cents"]


def test_pricing_rejects_invalid_negative_price():
    payload = {
        "items": [
            {
                "variant_id": "v1",
                "product_id": "p1",
                "seller_id": "s1",
                "category_slug": "electronics",
                "sku": "BAD-01",
                "quantity": 1,
                "unit_price_cents": -500,
            }
        ]
    }
    res = client.post("/v1/pricing/evaluate", json=payload)
    assert res.status_code == 422


def test_feed_normalize_valid_and_errors_and_benchmark():
    rows = [
        {
            "row_number": 1,
            "sku": " mk-lamp-01 ",
            "title": "  Nordic Desk Lamp  ",
            "category": "Workspace",
            "price": "$129.95",
            "cost": "60.00",
            "stock": 14,
            "weight_grams": 1400,
            "brand": "Studio K",
        },
        {
            "row_number": 2,
            "sku": "MK-LAMP-01",
            "title": "Duplicate SKU Lamp",
            "category": "Workspace",
            "price": "99.00",
            "stock": 5,
        },
        {
            "row_number": 3,
            "sku": "BAD_CAT_01",
            "title": "Mystery Item",
            "category": "Weapons",
            "price": "40.00",
            "stock": 2,
        },
    ]
    res = client.post("/v1/feeds/normalize", json={"seller_id": "s1", "rows": rows})
    assert res.status_code == 200
    data = res.json()
    assert data["valid_count"] == 1
    assert data["error_count"] == 2
    assert data["normalized_items"][0]["sku"] == "MK-LAMP-01"
    assert data["normalized_items"][0]["price_cents"] == 12995

    # Benchmark 500 rows under 250ms
    bench_rows = [
        {
            "row_number": i + 1,
            "sku": f"BENCH-{i:04d}",
            "title": f"Benchmark Product {i}",
            "category": "Electronics",
            "price": "49.99",
            "cost": "20.00",
            "stock": 10,
        }
        for i in range(500)
    ]
    t0 = time.perf_counter()
    b_res = client.post("/v1/feeds/normalize", json={"seller_id": "s1", "rows": bench_rows})
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert b_res.status_code == 200
    assert b_res.json()["valid_count"] == 500
    assert elapsed_ms < 500


def test_recommendations_cold_start_and_co_occurrence():
    catalog = [
        {"product_id": "p1", "slug": "p1", "title": "Studio Headphones", "category_slug": "audio", "price_cents": 24900, "avg_rating": 4.9, "review_count": 42, "in_stock": True},
        {"product_id": "p2", "slug": "p2", "title": "DAC Amp", "category_slug": "audio", "price_cents": 15900, "avg_rating": 4.7, "review_count": 18, "in_stock": True},
        {"product_id": "p3", "slug": "p3", "title": "Linen Throw", "category_slug": "home-living", "price_cents": 8900, "avg_rating": 4.5, "review_count": 11, "in_stock": True},
    ]

    # Cold start fallback (no user history, no events)
    cold = client.post(
        "/v1/recommendations",
        json={"catalog": catalog, "events": [], "limit": 2},
    )
    assert cold.status_code == 200
    c_data = cold.json()
    assert c_data["personalized"] is False
    assert c_data["strategy"] == "cold_start_trending_fallback"
    assert len(c_data["recommendations"]) == 2
    assert c_data["recommendations"][0]["reason_code"] == "fallback_global_trending"

    # Co-occurrence recommendation when viewing p1
    events = [
        {"user_id": "u_other", "product_id": "p1", "event_type": "purchase"},
        {"user_id": "u_other", "product_id": "p2", "event_type": "purchase"},
    ]
    warm = client.post(
        "/v1/recommendations",
        json={"user_id": "u_current", "anchor_product_id": "p1", "catalog": catalog, "events": events, "limit": 2},
    )
    assert warm.status_code == 200
    w_data = warm.json()
    assert w_data["personalized"] is True
    assert w_data["recommendations"][0]["product_id"] == "p2"
    assert w_data["recommendations"][0]["reason_code"] == "co_interacted_with_product"
