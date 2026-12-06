from decimal import Decimal, ROUND_HALF_UP
from .schemas import (
    LineItemPricing,
    PricingEvaluateRequest,
    PricingEvaluateResponse,
)

# Category commission overrides (in basis points)
CATEGORY_COMMISSION_BPS: dict[str, int] = {
    "electronics": 1000,   # 10%
    "home-living": 1400,   # 14%
    "apparel": 1500,       # 15%
    "audio": 1100,         # 11%
    "workspace": 1200,     # 12%
}


def _round_cents(val: Decimal) -> int:
    return int(val.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def evaluate_pricing(req: PricingEvaluateRequest) -> PricingEvaluateResponse:
    """
    Deterministic cent-accurate pricing, promotion, shipping, tax, and commission calculator.
    Prevents discount abuse by capping discounts at eligible subtotal and allocating line shares
    with exact integer remainder reconciliation.
    """
    line_subtotals: list[int] = [
        item.unit_price_cents * item.quantity for item in req.items
    ]
    subtotal_cents = sum(line_subtotals)

    discount_cents = 0
    promotion_applied = False
    promotion_reason = "no_promotion"

    eligible_indices: list[int] = []
    if req.promotion is not None:
        promo = req.promotion
        if promo.category_slug:
            eligible_indices = [
                idx
                for idx, item in enumerate(req.items)
                if item.category_slug == promo.category_slug
            ]
        else:
            eligible_indices = list(range(len(req.items)))

        eligible_subtotal = sum(line_subtotals[i] for i in eligible_indices)
        if not eligible_indices:
            promotion_reason = f"no_items_in_category:{promo.category_slug}"
        elif subtotal_cents < promo.min_subtotal_cents:
            promotion_reason = f"below_min_subtotal:{promo.min_subtotal_cents}"
        else:
            if promo.discount_type == "percentage":
                pct = min(promo.discount_value, 90)  # Safety cap: max 90% discount
                raw_discount = (Decimal(eligible_subtotal) * Decimal(pct)) / Decimal(100)
                discount_cents = _round_cents(raw_discount)
            else:
                discount_cents = min(promo.discount_value, eligible_subtotal)

            if promo.max_discount_cents is not None:
                discount_cents = min(discount_cents, promo.max_discount_cents)

            discount_cents = max(0, min(discount_cents, eligible_subtotal))
            if discount_cents > 0:
                promotion_applied = True
                promotion_reason = f"applied:{promo.code.upper()}"

    # Proportional line-item discount allocation with exact cent reconciliation
    line_discounts = [0] * len(req.items)
    if discount_cents > 0 and eligible_indices:
        eligible_subtotal = sum(line_subtotals[i] for i in eligible_indices)
        allocated = 0
        for pos, idx in enumerate(eligible_indices):
            if pos == len(eligible_indices) - 1:
                share = discount_cents - allocated
            else:
                share = (
                    Decimal(discount_cents)
                    * Decimal(line_subtotals[idx])
                    / Decimal(eligible_subtotal)
                )
                share = int(share)  # floor; remainder goes to last eligible line
            line_discounts[idx] = share
            allocated += share

    # Shipping calculation (free standard shipping >= $150.00 after discount)
    discounted_subtotal = max(0, subtotal_cents - discount_cents)
    total_weight_grams = sum(item.weight_grams * item.quantity for item in req.items)
    if req.shipping_method == "express":
        shipping_cents = 1800 + max(0, (total_weight_grams - 2000) // 1000) * 250
    else:
        if discounted_subtotal >= 15000:
            shipping_cents = 0
        else:
            shipping_cents = 795 + max(0, (total_weight_grams - 3000) // 1000) * 150

    tax_cents = _round_cents(
        Decimal(discounted_subtotal) * Decimal(req.tax_rate_bps) / Decimal(10000)
    )
    total_cents = discounted_subtotal + shipping_cents + tax_cents

    priced_lines: list[LineItemPricing] = []
    total_commission_cents = 0

    for idx, item in enumerate(req.items):
        line_sub = line_subtotals[idx]
        line_disc = line_discounts[idx]
        taxable = max(0, line_sub - line_disc)
        comm_bps = CATEGORY_COMMISSION_BPS.get(
            item.category_slug, item.seller_commission_bps
        )
        comm_cents = _round_cents(
            Decimal(taxable) * Decimal(comm_bps) / Decimal(10000)
        )
        seller_net = max(0, taxable - comm_cents)
        total_commission_cents += comm_cents

        priced_lines.append(
            LineItemPricing(
                variant_id=item.variant_id,
                sku=item.sku,
                quantity=item.quantity,
                unit_price_cents=item.unit_price_cents,
                line_subtotal_cents=line_sub,
                discount_share_cents=line_disc,
                taxable_amount_cents=taxable,
                commission_bps=comm_bps,
                commission_cents=comm_cents,
                seller_net_cents=seller_net,
            )
        )

    return PricingEvaluateResponse(
        currency=req.currency.upper(),
        subtotal_cents=subtotal_cents,
        discount_cents=discount_cents,
        shipping_cents=shipping_cents,
        tax_cents=tax_cents,
        total_cents=total_cents,
        total_commission_cents=total_commission_cents,
        promotion_applied=promotion_applied,
        promotion_reason=promotion_reason,
        lines=priced_lines,
    )
