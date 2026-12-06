from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator


class LineItemInput(BaseModel):
    variant_id: str = Field(..., min_length=1)
    product_id: str = Field(..., min_length=1)
    seller_id: str = Field(..., min_length=1)
    category_slug: str = Field(..., min_length=1)
    sku: str = Field(..., min_length=1)
    quantity: int = Field(..., ge=1, le=1000)
    unit_price_cents: int = Field(..., gt=0)
    weight_grams: int = Field(default=500, ge=1)
    seller_commission_bps: int = Field(default=1200, ge=0, le=5000)


class PromotionRuleInput(BaseModel):
    code: str = Field(..., min_length=1, max_length=64)
    discount_type: Literal["percentage", "fixed_cents"]
    discount_value: int = Field(..., gt=0)
    min_subtotal_cents: int = Field(default=0, ge=0)
    max_discount_cents: Optional[int] = Field(default=None, gt=0)
    category_slug: Optional[str] = None


class PricingEvaluateRequest(BaseModel):
    currency: str = Field(default="USD", min_length=3, max_length=3)
    items: list[LineItemInput] = Field(..., min_length=1)
    promotion: Optional[PromotionRuleInput] = None
    shipping_method: Literal["standard", "express"] = "standard"
    tax_rate_bps: int = Field(default=825, ge=0, le=2500)


class LineItemPricing(BaseModel):
    variant_id: str
    sku: str
    quantity: int
    unit_price_cents: int
    line_subtotal_cents: int
    discount_share_cents: int
    taxable_amount_cents: int
    commission_bps: int
    commission_cents: int
    seller_net_cents: int


class PricingEvaluateResponse(BaseModel):
    currency: str
    subtotal_cents: int
    discount_cents: int
    shipping_cents: int
    tax_cents: int
    total_cents: int
    total_commission_cents: int
    promotion_applied: bool
    promotion_reason: str
    lines: list[LineItemPricing]


class RawFeedRow(BaseModel):
    row_number: int = Field(..., ge=1)
    sku: str
    title: str
    category: str
    price: str | float | int
    cost: Optional[str | float | int] = 0
    stock: int = 0
    weight_grams: int = 500
    brand: str = ""


class FeedNormalizeRequest(BaseModel):
    seller_id: str = Field(..., min_length=1)
    default_currency: str = Field(default="USD", min_length=3, max_length=3)
    rows: list[RawFeedRow] = Field(..., min_length=1, max_length=5000)


class NormalizedFeedItem(BaseModel):
    row_number: int
    sku: str
    title: str
    category_slug: str
    brand: str
    price_cents: int
    cost_cents: int
    margin_bps: int
    stock: int
    weight_grams: int
    warnings: list[str] = Field(default_factory=list)


class FeedRowError(BaseModel):
    row_number: int
    sku: str
    error: str


class FeedNormalizeResponse(BaseModel):
    seller_id: str
    total_rows: int
    valid_count: int
    error_count: int
    normalized_items: list[NormalizedFeedItem]
    errors: list[FeedRowError]


class CatalogProductSummary(BaseModel):
    product_id: str
    slug: str
    title: str
    category_slug: str
    price_cents: int
    avg_rating: float = 0.0
    review_count: int = 0
    in_stock: bool = True


class InteractionEvent(BaseModel):
    user_id: Optional[str] = None
    session_token: Optional[str] = None
    product_id: str
    event_type: Literal["view", "add_to_cart", "purchase"]


class RecommendationRequest(BaseModel):
    user_id: Optional[str] = None
    session_token: Optional[str] = None
    anchor_product_id: Optional[str] = None
    preferred_category_slug: Optional[str] = None
    cart_product_ids: list[str] = Field(default_factory=list)
    limit: int = Field(default=6, ge=1, le=24)
    catalog: list[CatalogProductSummary] = Field(default_factory=list)
    events: list[InteractionEvent] = Field(default_factory=list)

    @field_validator("limit")
    @classmethod
    def clamp_limit(cls, v: int) -> int:
        return min(max(v, 1), 24)


class RecommendationItem(BaseModel):
    product_id: str
    slug: str
    title: str
    category_slug: str
    price_cents: int
    score: float
    reason_code: str
    explanation: str


class RecommendationResponse(BaseModel):
    strategy: str
    personalized: bool
    recommendations: list[RecommendationItem]
    metadata: dict[str, Any] = Field(default_factory=dict)
