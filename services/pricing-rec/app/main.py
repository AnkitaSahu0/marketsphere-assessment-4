import logging
import time
import uuid
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from .feed_engine import normalize_feed
from .pricing_engine import evaluate_pricing
from .recommender import compute_recommendations
from .schemas import (
    FeedNormalizeRequest,
    FeedNormalizeResponse,
    PricingEvaluateRequest,
    PricingEvaluateResponse,
    RecommendationRequest,
    RecommendationResponse,
)

logging.basicConfig(
    level=logging.INFO,
    format='{"ts":"%(asctime)s","level":"%(levelname)s","logger":"%(name)s","msg":%(message)s}',
)
logger = logging.getLogger("marketsphere.pricing_rec")

app = FastAPI(
    title="MarketSphere Pricing, Feed & Recommendation Service",
    version="1.0.0",
    description="Bounded Python FastAPI service for deterministic pricing/promotions, bulk catalog feed normalization, and explainable recommendations.",
)


@app.middleware("http")
async def request_context_middleware(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    start = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception as exc:
        logger.error('{"request_id":"%s","error":"%s"}', request_id, str(exc))
        return JSONResponse(
            status_code=500,
            content={
                "error": {
                    "code": "INTERNAL_ERROR",
                    "message": "Pricing service encountered an internal error",
                    "requestId": request_id,
                }
            },
        )
    elapsed_ms = round((time.perf_counter() - start) * 1000, 2)
    response.headers["X-Request-Id"] = request_id
    response.headers["X-Process-Time-Ms"] = str(elapsed_ms)
    return response


@app.get("/health")
def health():
    return {"status": "ok", "service": "pricing-rec", "version": "1.0.0"}


@app.get("/ready")
def ready():
    return {"status": "ready", "service": "pricing-rec"}


@app.post("/v1/pricing/evaluate", response_model=PricingEvaluateResponse)
def pricing_evaluate(payload: PricingEvaluateRequest):
    return evaluate_pricing(payload)


@app.post("/v1/feeds/normalize", response_model=FeedNormalizeResponse)
def feeds_normalize(payload: FeedNormalizeRequest):
    return normalize_feed(payload)


@app.post("/v1/recommendations", response_model=RecommendationResponse)
def recommendations(payload: RecommendationRequest):
    return compute_recommendations(payload)
