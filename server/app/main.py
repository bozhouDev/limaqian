from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from .config import Settings
from .errors import AppError
from .events import EventBroker
from .routers import mobile, sessions
from .security import ExportLimiter, SlidingWindowRateLimiter
from .store import SessionStore

logger = logging.getLogger(__name__)


async def _sweeper_loop(store: SessionStore, broker: EventBroker, interval_seconds: int) -> None:
    interval = max(1, interval_seconds)
    while True:
        try:
            removed = await asyncio.to_thread(store.sweep_expired)
            for sid in removed:
                broker.publish(
                    sid,
                    "session.destroyed",
                    {
                        "session_id": sid,
                        "message": "本次签署链接已销毁或已过期，原合同与签名数据已从服务器彻底清除",
                    },
                )
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("TTL sweeper error: %s", exc)
        await asyncio.sleep(interval)


def create_app(settings: Settings | None = None) -> FastAPI:
    cfg = settings or Settings()
    store = SessionStore(data_dir=cfg.data_dir, ttl_seconds=cfg.session_ttl_seconds)
    broker = EventBroker()
    rate_limiter = SlidingWindowRateLimiter(
        limit=cfg.rate_limit_sessions_per_hour, window_seconds=3600
    )
    export_limiter = ExportLimiter(max_concurrent=cfg.max_concurrent_exports)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        sweeper_task = asyncio.create_task(
            _sweeper_loop(store, broker, cfg.sweeper_interval_seconds)
        )
        try:
            yield
        finally:
            sweeper_task.cancel()
            try:
                await sweeper_task
            except asyncio.CancelledError:
                pass

    app = FastAPI(title="QuickSign API", version="1.0.0", lifespan=lifespan)
    app.state.settings = cfg
    app.state.store = store
    app.state.broker = broker
    app.state.rate_limiter = rate_limiter
    app.state.export_limiter = export_limiter

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["Content-Disposition"],
    )

    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.error, "message": exc.message},
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation_error(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        first_msg = "请求参数格式不正确"
        errs = exc.errors()
        if errs:
            msg = errs[0].get("msg")
            loc = ".".join(str(x) for x in errs[0].get("loc", []))
            if msg:
                first_msg = f"参数校验失败（{loc}）：{msg}" if loc else str(msg)
        return JSONResponse(
            status_code=400,
            content={"error": "validation_error", "message": first_msg},
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http_exception(
        _request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        code_map = {
            400: "bad_request",
            401: "unauthorized",
            403: "forbidden",
            404: "not_found",
            405: "method_not_allowed",
            410: "session_expired_or_destroyed",
            413: "file_too_large",
            429: "rate_limit_exceeded",
        }
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": code_map.get(exc.status_code, f"http_{exc.status_code}"),
                "message": str(exc.detail) if exc.detail else "请求处理失败",
            },
        )

    @app.get("/api/v1/health")
    async def health() -> dict[str, object]:
        return {
            "status": "ok",
            "soffice_available": cfg.resolve_soffice_bin() is not None,
            "font_available": cfg.resolve_font_path() is not None,
        }

    app.include_router(sessions.router)
    app.include_router(mobile.router)

    # Static SPA fallback when web/dist exists
    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"], include_in_schema=False)
    async def serve_spa(full_path: str):
        if full_path.startswith("api/") or full_path == "api":
            return JSONResponse(
                status_code=404,
                content={"error": "not_found", "message": "接口不存在"},
            )
        dist_dir = cfg.web_dist_dir
        index_html = dist_dir / "index.html"
        if not index_html.exists():
            return JSONResponse(
                status_code=404,
                content={
                    "error": "frontend_not_built",
                    "message": "前端页面尚未构建，请运行 npm run build 或通过开发服务器访问",
                },
            )
        if full_path:
            candidate = (dist_dir / full_path).resolve()
            try:
                candidate.relative_to(dist_dir.resolve())
                if candidate.is_file():
                    return FileResponse(candidate)
            except ValueError:
                pass
        return FileResponse(index_html)

    return app


app = create_app()
