from collections import defaultdict
from .schemas import (
    CatalogProductSummary,
    RecommendationItem,
    RecommendationRequest,
    RecommendationResponse,
)

EVENT_WEIGHTS = {
    "view": 1.0,
    "add_to_cart": 2.5,
    "purchase": 4.0,
}


def compute_recommendations(req: RecommendationRequest) -> RecommendationResponse:
    """
    Hybrid co-occurrence + category affinity + popularity recommender.
    Provides deterministic, explainable fallback recommendations when user or anchor history is empty.
    """
    if not req.catalog:
        return RecommendationResponse(
            strategy="empty_catalog",
            personalized=False,
            recommendations=[],
            metadata={"reason": "No catalog products supplied"},
        )

    catalog_by_id: dict[str, CatalogProductSummary] = {
        p.product_id: p for p in req.catalog
    }
    excluded_ids = set(req.cart_product_ids)
    if req.anchor_product_id:
        excluded_ids.add(req.anchor_product_id)

    # Build actor -> weighted product interactions and product popularity
    actor_products: dict[str, dict[str, float]] = defaultdict(dict)
    popularity_raw: dict[str, float] = defaultdict(float)

    for ev in req.events:
        if ev.product_id not in catalog_by_id:
            continue
        weight = EVENT_WEIGHTS.get(ev.event_type, 1.0)
        popularity_raw[ev.product_id] += weight
        actor_key = (
            f"u:{ev.user_id}"
            if ev.user_id
            else (f"s:{ev.session_token}" if ev.session_token else None)
        )
        if actor_key:
            prev = actor_products[actor_key].get(ev.product_id, 0.0)
            actor_products[actor_key][ev.product_id] = prev + weight

    max_pop = max(popularity_raw.values(), default=1.0) or 1.0

    # Identify current actor's history
    current_actor = (
        f"u:{req.user_id}"
        if req.user_id
        else (f"s:{req.session_token}" if req.session_token else None)
    )
    user_history = actor_products.get(current_actor, {}) if current_actor else {}

    seed_products: set[str] = set(user_history.keys()) | set(req.cart_product_ids)
    if req.anchor_product_id and req.anchor_product_id in catalog_by_id:
        seed_products.add(req.anchor_product_id)

    # Compute co-occurrence scores from all actors who interacted with seed products
    co_occurrence: dict[str, float] = defaultdict(float)
    for actor_key, prod_weights in actor_products.items():
        if actor_key == current_actor:
            continue
        overlap = set(prod_weights.keys()) & seed_products
        if not overlap:
            continue
        for pid, weight in prod_weights.items():
            if pid not in excluded_ids:
                co_occurrence[pid] += weight * len(overlap)

    max_co = max(co_occurrence.values(), default=0.0)

    # Preferred categories inferred from anchor, explicit filter, or user history
    preferred_categories: set[str] = set()
    if req.preferred_category_slug:
        preferred_categories.add(req.preferred_category_slug)
    if req.anchor_product_id and req.anchor_product_id in catalog_by_id:
        preferred_categories.add(catalog_by_id[req.anchor_product_id].category_slug)
    for pid in seed_products:
        if pid in catalog_by_id:
            preferred_categories.add(catalog_by_id[pid].category_slug)

    personalized = bool(user_history or req.cart_product_ids or req.anchor_product_id)
    has_co_occurrence = max_co > 0

    scored: list[RecommendationItem] = []
    for prod in req.catalog:
        if prod.product_id in excluded_ids or not prod.in_stock:
            continue

        norm_pop = popularity_raw.get(prod.product_id, 0.0) / max_pop
        rating_signal = (prod.avg_rating / 5.0) * (1.0 if prod.review_count > 0 else 0.5)
        cat_match = 1.0 if prod.category_slug in preferred_categories else 0.0
        norm_co = (co_occurrence.get(prod.product_id, 0.0) / max_co) if max_co > 0 else 0.0

        if has_co_occurrence and norm_co > 0:
            score = 0.55 * norm_co + 0.25 * cat_match + 0.15 * norm_pop + 0.05 * rating_signal
            if req.anchor_product_id:
                reason_code = "co_interacted_with_product"
                explanation = "Frequently viewed or purchased alongside this item"
            else:
                reason_code = "personalized_co_occurrence"
                explanation = "Matched to shoppers with similar browsing and cart activity"
        elif cat_match > 0:
            score = 0.50 * cat_match + 0.30 * norm_pop + 0.20 * rating_signal
            reason_code = (
                "fallback_category_affinity"
                if not personalized
                else "category_similarity_fallback"
            )
            explanation = f"Top-rated in {prod.category_slug.replace('-', ' ')}"
        else:
            score = 0.60 * norm_pop + 0.40 * rating_signal
            reason_code = "fallback_global_trending"
            explanation = (
                "Popular across MarketSphere (no prior browsing history)"
                if not personalized
                else "Trending across MarketSphere"
            )

        scored.append(
            RecommendationItem(
                product_id=prod.product_id,
                slug=prod.slug,
                title=prod.title,
                category_slug=prod.category_slug,
                price_cents=prod.price_cents,
                score=round(score, 4),
                reason_code=reason_code,
                explanation=explanation,
            )
        )

    scored.sort(key=lambda r: (-r.score, -r.price_cents, r.product_id))
    top_items = scored[: req.limit]

    strategy = (
        "hybrid_co_occurrence"
        if has_co_occurrence
        else ("category_affinity_fallback" if preferred_categories else "cold_start_trending_fallback")
    )

    return RecommendationResponse(
        strategy=strategy,
        personalized=personalized and has_co_occurrence,
        recommendations=top_items,
        metadata={
            "catalog_size": len(req.catalog),
            "event_count": len(req.events),
            "preferred_categories": sorted(preferred_categories),
        },
    )
