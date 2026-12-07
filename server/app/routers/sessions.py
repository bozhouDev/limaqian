from __future__ import annotations

import asyncio
import shutil
import zipfile
from datetime import timedelta
from pathlib import Path
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, File, Request, Response, UploadFile
from fastapi.responses import FileResponse, StreamingResponse

from ..config import Settings
from ..converter import normalize_word_to_docx_and_pdf
from ..docx_engine import export_signed_docx
from ..errors import AppError
from ..events import EventBroker
from ..pdf_engine import export_signed_pdf, inspect_and_render_pdf
from ..schemas import (
    ExportRequest,
    FieldsPatchRequest,
    FieldsPutRequest,
    FieldsResponse,
    OverlayField,
    PageInfo,
    PagesResponse,
    SessionCreateResponse,
    SessionDetailResponse,
    WorkspaceBootstrapResponse,
)
from ..security import (
    ExportLimiter,
    SlidingWindowRateLimiter,
    extract_bearer_or_query_token,
    generate_session_id,
    generate_sign_token,
    generate_workspace_token,
    get_client_ip,
)
from ..store import SessionStore, build_slots_payload, isoformat_utc, utcnow

router = APIRouter(prefix="/api/v1", tags=["sessions"])

ALLOWED_EXTENSIONS = {".pdf", ".docx", ".doc"}


def _get_origin(request: Request, settings: Settings) -> str:
    if settings.public_url:
        return settings.public_url
    proto = request.headers.get("x-forwarded-proto") or request.url.scheme
    host = request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc
    return f"{proto}://{host}".rstrip("/")


def _sanitize_filename(name: str | None) -> str:
    raw = (name or "document.pdf").strip()
    # Strip any path components while preserving unicode characters
    raw = raw.replace("\\", "/").split("/")[-1].strip()
    return raw or "document.pdf"


def _build_session_summary(meta: dict[str, Any], origin: str) -> dict[str, Any]:
    wst = meta["workspace_token"]
    sgt = meta["sign_token"]
    return {
        "session_id": meta["session_id"],
        "file_name": meta["file_name"],
        "source_format": meta["source_format"],
        "exportable_formats": meta["exportable_formats"],
        "page_count": meta["page_count"],
        "created_at": meta["created_at"],
        "expires_at": meta["expires_at"],
        "workspace_token": wst,
        "sign_token": sgt,
        "workspace_url": f"{origin}/w/{wst}",
        "mobile_sign_url": f"{origin}/s/{sgt}",
    }


def _build_pages_list(meta: dict[str, Any]) -> list[PageInfo]:
    sid = meta["session_id"]
    out: list[PageInfo] = []
    for p in meta.get("pages", []):
        out.append(
            PageInfo(
                page=p["page"],
                width_pt=p["width_pt"],
                height_pt=p["height_pt"],
                image_url=f"/api/v1/sessions/{sid}/pages/{p['page']}/image",
                text_blocks=p.get("text_blocks", []),
            )
        )
    return out


def _build_snapshot_payload(meta: dict[str, Any]) -> dict[str, Any]:
    slots = {k: v.model_dump() for k, v in build_slots_payload(meta).items()}
    return {
        "session_id": meta["session_id"],
        "signing_status": meta.get("signing_status", "idle"),
        "slots": slots,
        "fields": meta.get("fields", []),
        "expires_at": meta["expires_at"],
    }


def _validate_docx_archive(path: Path) -> None:
    try:
        with zipfile.ZipFile(path, "r") as zf:
            names = set(zf.namelist())
            if "word/document.xml" not in names:
                raise AppError(
                    400,
                    "corrupted_file",
                    "DOCX 文件结构不完整或已损坏，请检查原文件后重新上传",
                )
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            400,
            "corrupted_file",
            "DOCX 文件已损坏或格式不正确，请检查原文件后重新上传",
        ) from exc


def _validate_pdf_header(path: Path) -> None:
    with path.open("rb") as f:
        head = f.read(1024)
    if b"%PDF-" not in head:
        raise AppError(
            400,
            "corrupted_file",
            "PDF 文件格式无效或已损坏，请检查原文件后重新上传",
        )


def _validate_doc_file(path: Path) -> None:
    with path.open("rb") as f:
        head = f.read(8)
    # OLE2 compound document magic or RTF header (some .doc files are RTF)
    ole2 = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"
    if not (head.startswith(ole2) or head.startswith(b"{\\rtf") or head.startswith(b"PK\x03\x04")):
        raise AppError(
            400,
            "corrupted_file",
            "DOC 文件格式无效或已损坏，请确认是有效的 Word 文档后重试",
        )


def _process_uploaded_document(
    settings: Settings,
    staging_dir: Path,
    upload_path: Path,
    ext: str,
) -> tuple[str, list[str], list[dict[str, Any]]]:
    """Blocking document validation, LibreOffice conversion, and PyMuPDF page rendering."""
    baseline_pdf = staging_dir / "baseline.pdf"
    pages_dir = staging_dir / "pages"

    if ext == ".pdf":
        _validate_pdf_header(upload_path)
        shutil.copy2(upload_path, baseline_pdf)
        pages_meta = inspect_and_render_pdf(
            baseline_pdf,
            pages_dir=pages_dir,
            max_pages=settings.max_pages,
            dpi=settings.render_dpi,
        )
        return "pdf", ["pdf"], pages_meta

    if ext == ".docx":
        _validate_docx_archive(upload_path)
    elif ext == ".doc":
        _validate_doc_file(upload_path)

    source_docx = staging_dir / "source.docx"
    soffice_bin = settings.resolve_soffice_bin()
    normalize_word_to_docx_and_pdf(
        soffice_bin=soffice_bin,
        uploaded_path=upload_path,
        ext=ext,
        dest_docx=source_docx,
        dest_pdf=baseline_pdf,
        timeout_seconds=settings.soffice_timeout_seconds,
    )
    # Confirm produced source.docx is valid
    _validate_docx_archive(source_docx)

    pages_meta = inspect_and_render_pdf(
        baseline_pdf,
        pages_dir=pages_dir,
        max_pages=settings.max_pages,
        dpi=settings.render_dpi,
    )
    return "docx", ["pdf", "docx"], pages_meta


@router.post("/sessions", status_code=201, response_model=SessionCreateResponse)
async def create_session(request: Request, file: UploadFile = File(...)) -> SessionCreateResponse:
    settings: Settings = request.app.state.settings
    store: SessionStore = request.app.state.store
    rate_limiter: SlidingWindowRateLimiter = request.app.state.rate_limiter

    rate_limiter.check(get_client_ip(request))

    file_name = _sanitize_filename(file.filename)
    ext = Path(file_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise AppError(
            400,
            "unsupported_format",
            "仅支持上传 .pdf、.docx 或 .doc 格式的合同文件",
        )

    session_id = generate_session_id()
    staging_dir = settings.data_dir / f"_staging_{session_id}"
    staging_dir.mkdir(parents=True, exist_ok=True)
    upload_path = staging_dir / f"original{ext}"

    try:
        total_size = 0
        chunk_size = 1024 * 256
        with upload_path.open("wb") as out_f:
            while True:
                chunk = await file.read(chunk_size)
                if not chunk:
                    break
                total_size += len(chunk)
                if total_size > settings.max_file_size_bytes:
                    raise AppError(
                        413,
                        "file_too_large",
                        f"文件大小超过 {settings.max_file_size_bytes // (1024 * 1024)} MB 限制，请压缩后重新上传",
                    )
                out_f.write(chunk)

        if total_size == 0:
            raise AppError(
                400,
                "invalid_file",
                "上传的文件为空，请选择有效的合同文件",
            )

        source_format, exportable_formats, pages_meta = await asyncio.to_thread(
            _process_uploaded_document,
            settings,
            staging_dir,
            upload_path,
            ext,
        )

        # Remove raw upload duplicate if already saved as baseline.pdf / source.docx
        if upload_path.exists():
            upload_path.unlink(missing_ok=True)

        now = utcnow()
        expires = now + timedelta(seconds=settings.session_ttl_seconds)
        wst = generate_workspace_token()
        sgt = generate_sign_token()

        meta: dict[str, Any] = {
            "session_id": session_id,
            "file_name": file_name,
            "source_format": source_format,
            "exportable_formats": exportable_formats,
            "page_count": len(pages_meta),
            "created_at": isoformat_utc(now),
            "expires_at": isoformat_utc(expires),
            "workspace_token": wst,
            "sign_token": sgt,
            "signing_status": "idle",
            "fields": [],
            "slots": {},
            "pages": pages_meta,
        }

        final_dir = store.session_dir(session_id)
        staging_dir.rename(final_dir)
        store.register_session(meta)

        origin = _get_origin(request, settings)
        return SessionCreateResponse(**_build_session_summary(meta, origin))
    except Exception:
        shutil.rmtree(staging_dir, ignore_errors=True)
        final_dir = store.session_dir(session_id)
        if final_dir.exists() and session_id not in store._sessions:
            shutil.rmtree(final_dir, ignore_errors=True)
        raise
    finally:
        await file.close()


@router.get("/workspace/{workspace_token}", response_model=WorkspaceBootstrapResponse)
async def get_workspace_bootstrap(
    request: Request, workspace_token: str
) -> WorkspaceBootstrapResponse:
    settings: Settings = request.app.state.settings
    store: SessionStore = request.app.state.store
    meta = store.authenticate_workspace_by_token(workspace_token)
    origin = _get_origin(request, settings)
    summary = _build_session_summary(meta, origin)
    return WorkspaceBootstrapResponse(
        **summary,
        fields=[OverlayField(**f) for f in meta.get("fields", [])],
        slots=build_slots_payload(meta),
        signing_status=meta.get("signing_status", "idle"),
        pages=_build_pages_list(meta),
    )


@router.get("/sessions/{session_id}", response_model=SessionDetailResponse)
async def get_session_detail(request: Request, session_id: str) -> SessionDetailResponse:
    settings: Settings = request.app.state.settings
    store: SessionStore = request.app.state.store
    token = extract_bearer_or_query_token(request, allow_query=False)
    meta = store.authenticate_workspace(session_id, token)
    origin = _get_origin(request, settings)
    summary = _build_session_summary(meta, origin)
    return SessionDetailResponse(
        **summary,
        fields=[OverlayField(**f) for f in meta.get("fields", [])],
        slots=build_slots_payload(meta),
        signing_status=meta.get("signing_status", "idle"),
    )


@router.get("/sessions/{session_id}/pages", response_model=PagesResponse)
async def get_session_pages(request: Request, session_id: str) -> PagesResponse:
    store: SessionStore = request.app.state.store
    token = extract_bearer_or_query_token(request, allow_query=False)
    meta = store.authenticate_workspace(session_id, token)
    return PagesResponse(pages=_build_pages_list(meta))


@router.get("/sessions/{session_id}/pages/{page}/image")
async def get_page_image(request: Request, session_id: str, page: int) -> FileResponse:
    store: SessionStore = request.app.state.store
    token = extract_bearer_or_query_token(request, allow_query=True)
    meta = store.authenticate_workspace(session_id, token)
    if page < 1 or page > meta["page_count"]:
        raise AppError(404, "page_not_found", f"第 {page} 页不存在")
    img_path = store.get_page_image_path(session_id, page)
    if not img_path.exists():
        raise AppError(404, "page_image_not_found", f"第 {page} 页预览图不存在")
    return FileResponse(
        img_path,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.get("/sessions/{session_id}/slots/{slot}/image")
async def get_slot_image(request: Request, session_id: str, slot: int) -> FileResponse:
    store: SessionStore = request.app.state.store
    token = extract_bearer_or_query_token(request, allow_query=True)
    store.authenticate_workspace(session_id, token)
    if slot not in (1, 2):
        raise AppError(400, "invalid_slot", "签名槽位仅支持 1 或 2")
    slot_path = store.get_slot_path(session_id, slot)
    if not slot_path.exists():
        raise AppError(404, "slot_not_signed", f"签名槽位 {slot} 尚未完成手写")
    return FileResponse(
        slot_path,
        media_type="image/png",
        headers={"Cache-Control": "no-store"},
    )


@router.put("/sessions/{session_id}/fields", response_model=FieldsResponse)
async def put_fields(
    request: Request, session_id: str, body: FieldsPutRequest
) -> FieldsResponse:
    store: SessionStore = request.app.state.store
    broker: EventBroker = request.app.state.broker
    token = extract_bearer_or_query_token(request, allow_query=False)
    store.authenticate_workspace(session_id, token)

    updated = store.replace_fields(session_id, body.fields)
    broker.publish(
        session_id,
        "fields.updated",
        {
            "session_id": session_id,
            "fields": updated.get("fields", []),
            "slots": {k: v.model_dump() for k, v in build_slots_payload(updated).items()},
            "signing_status": updated.get("signing_status", "idle"),
        },
    )
    return FieldsResponse(
        fields=[OverlayField(**f) for f in updated.get("fields", [])],
        slots=build_slots_payload(updated),
        signing_status=updated.get("signing_status", "idle"),
    )


@router.patch("/sessions/{session_id}/fields", response_model=FieldsResponse)
async def patch_fields(
    request: Request, session_id: str, body: FieldsPatchRequest
) -> FieldsResponse:
    store: SessionStore = request.app.state.store
    broker: EventBroker = request.app.state.broker
    token = extract_bearer_or_query_token(request, allow_query=False)
    store.authenticate_workspace(session_id, token)

    updated = store.patch_fields(session_id, body.fields, body.delete_ids)
    broker.publish(
        session_id,
        "fields.updated",
        {
            "session_id": session_id,
            "fields": updated.get("fields", []),
            "slots": {k: v.model_dump() for k, v in build_slots_payload(updated).items()},
            "signing_status": updated.get("signing_status", "idle"),
        },
    )
    return FieldsResponse(
        fields=[OverlayField(**f) for f in updated.get("fields", [])],
        slots=build_slots_payload(updated),
        signing_status=updated.get("signing_status", "idle"),
    )


@router.get("/sessions/{session_id}/events")
async def stream_session_events(request: Request, session_id: str) -> StreamingResponse:
    store: SessionStore = request.app.state.store
    broker: EventBroker = request.app.state.broker
    token = extract_bearer_or_query_token(request, allow_query=True)
    meta = store.authenticate_workspace(session_id, token)
    snapshot = _build_snapshot_payload(meta)

    return StreamingResponse(
        broker.subscribe(session_id, initial_snapshot=snapshot),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/sessions/{session_id}/export")
async def export_session(
    request: Request, session_id: str, body: ExportRequest
) -> Response:
    settings: Settings = request.app.state.settings
    store: SessionStore = request.app.state.store
    export_limiter: ExportLimiter = request.app.state.export_limiter
    token = extract_bearer_or_query_token(request, allow_query=False)
    meta = store.authenticate_workspace(session_id, token)

    fmt = body.format
    if meta["source_format"] == "pdf" and fmt == "docx":
        raise AppError(
            400,
            "format_not_supported_for_pdf_source",
            "PDF 原件仅支持导出 PDF 格式",
        )

    fields = [OverlayField(**f) for f in meta.get("fields", [])]
    slot_paths: dict[int, Path] = {}
    for slot_num in (1, 2):
        sp = store.get_slot_path(session_id, slot_num)
        if sp.exists():
            slot_paths[slot_num] = sp

    baseline_pdf = store.get_baseline_pdf_path(session_id)
    source_docx = store.get_source_docx_path(session_id)

    async with export_limiter.semaphore():
        if fmt == "pdf":
            out_bytes = await asyncio.to_thread(
                export_signed_pdf,
                baseline_pdf,
                fields,
                slot_paths,
                settings.resolve_font_path(),
            )
            media_type = "application/pdf"
            ext = "pdf"
        else:
            if not source_docx.exists():
                raise AppError(
                    400,
                    "format_not_supported_for_pdf_source",
                    "PDF 原件仅支持导出 PDF 格式",
                )
            out_bytes = await asyncio.to_thread(
                export_signed_docx,
                source_docx,
                baseline_pdf,
                fields,
                slot_paths,
            )
            media_type = (
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            )
            ext = "docx"

    stem = Path(meta["file_name"]).stem or "signed"
    utf8_name = f"{stem}-已签署.{ext}"
    encoded_name = quote(utf8_name, safe="")
    content_disp = f'attachment; filename="signed.{ext}"; filename*=UTF-8\'\'{encoded_name}'

    return Response(
        content=out_bytes,
        media_type=media_type,
        headers={
            "Content-Disposition": content_disp,
            "Cache-Control": "no-store",
        },
    )


@router.delete("/sessions/{session_id}")
async def destroy_session(request: Request, session_id: str) -> dict[str, Any]:
    store: SessionStore = request.app.state.store
    broker: EventBroker = request.app.state.broker
    token = extract_bearer_or_query_token(request, allow_query=False)
    store.authenticate_workspace(session_id, token)

    store.destroy_session(session_id)
    broker.publish(
        session_id,
        "session.destroyed",
        {
            "session_id": session_id,
            "message": "本次签署链接已销毁或已过期，原合同与签名数据已从服务器彻底清除",
        },
    )
    return {"destroyed": True, "session_id": session_id}
