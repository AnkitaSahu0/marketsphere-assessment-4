import re
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from .schemas import (
    FeedNormalizeRequest,
    FeedNormalizeResponse,
    FeedRowError,
    NormalizedFeedItem,
)

ALLOWED_CATEGORIES = {
    "electronics": "electronics",
    "audio": "audio",
    "workspace": "workspace",
    "home living": "home-living",
    "home-living": "home-living",
    "home & living": "home-living",
    "apparel": "apparel",
    "accessories": "accessories",
}

SKU_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9\-_]{2,31}$")


def _parse_money_to_cents(raw: str | float | int) -> int:
    cleaned = str(raw).strip().replace("$", "").replace(",", "")
    try:
        dec = Decimal(cleaned)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid monetary value: {raw}") from exc
    if dec < 0:
        raise ValueError("Monetary value cannot be negative")
    return int((dec * Decimal("100")).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def normalize_feed(req: FeedNormalizeRequest) -> FeedNormalizeResponse:
    """
    Deterministic catalog normalization and bulk price import validator.
    Checks SKU uniqueness, category mapping, non-negative stock, and price-vs-cost margins.
    """
    seen_skus: set[str] = set()
    normalized_items: list[NormalizedFeedItem] = []
    errors: list[FeedRowError] = []

    for row in req.rows:
        sku = re.sub(r"\s+", "-", row.sku.strip().upper())
        title = re.sub(r"\s+", " ", row.title.strip())
        raw_cat = row.category.strip().lower()
        cat_slug = ALLOWED_CATEGORIES.get(raw_cat)

        if not SKU_PATTERN.match(sku):
            errors.append(
                FeedRowError(
                    row_number=row.row_number,
                    sku=sku or "(empty)",
                    error="SKU must be 3-32 uppercase alphanumeric characters, dashes, or underscores",
                )
            )
            continue

        if sku in seen_skus:
            errors.append(
                FeedRowError(
                    row_number=row.row_number,
                    sku=sku,
                    error=f"Duplicate SKU '{sku}' in feed batch",
                )
            )
            continue

        if len(title) < 3:
            errors.append(
                FeedRowError(
                    row_number=row.row_number,
                    sku=sku,
                    error="Product title must be at least 3 characters",
                )
            )
            continue

        if not cat_slug:
            errors.append(
                FeedRowError(
                    row_number=row.row_number,
                    sku=sku,
                    error=f"Unsupported category '{row.category}'. Allowed: {', '.join(sorted(set(ALLOWED_CATEGORIES.values())))}",
                )
            )
            continue

        if row.stock < 0:
            errors.append(
                FeedRowError(
                    row_number=row.row_number,
                    sku=sku,
                    error="Stock quantity cannot be negative",
                )
            )
            continue

        try:
            price_cents = _parse_money_to_cents(row.price)
            cost_cents = _parse_money_to_cents(row.cost if row.cost is not None else 0)
        except ValueError as err:
            errors.append(
                FeedRowError(row_number=row.row_number, sku=sku, error=str(err))
            )
            continue

        if price_cents <= 0:
            errors.append(
                FeedRowError(
                    row_number=row.row_number,
                    sku=sku,
                    error="Price must be greater than zero",
                )
            )
            continue

        warnings: list[str] = []
        if cost_cents > price_cents:
            warnings.append("cost_exceeds_price_negative_margin")
        margin_bps = (
            int(((price_cents - cost_cents) / price_cents) * 10000)
            if price_cents > 0
            else 0
        )

        seen_skus.add(sku)
        normalized_items.append(
            NormalizedFeedItem(
                row_number=row.row_number,
                sku=sku,
                title=title,
                category_slug=cat_slug,
                brand=row.brand.strip() or "Independent Maker",
                price_cents=price_cents,
                cost_cents=cost_cents,
                margin_bps=margin_bps,
                stock=row.stock,
                weight_grams=max(1, row.weight_grams),
                warnings=warnings,
            )
        )

    return FeedNormalizeResponse(
        seller_id=req.seller_id,
        total_rows=len(req.rows),
        valid_count=len(normalized_items),
        error_count=len(errors),
        normalized_items=normalized_items,
        errors=errors,
    )
