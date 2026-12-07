from __future__ import annotations

import asyncio
import base64
from typing import Any

from fastapi import APIRouter, Request, Response
from fastapi.responses import FileResponse

from ..errors import AppError
from ..events import EventBroker
from ..pdf_engine import compute_crop_box, crop_page_image, validate_signature_png
from ..schemas import (
    MobilePlacement,
    MobileSignInfoResponse,
    MobileStatusRequest,
)
from ..store import SessionStore, build_slots_payload

router = APIRouter(prefix="/api/v1/sign", tags=["mobile"])


def _find_signature_field(meta: dict[str, Any], field_id: str) -> dict[str, Any] | None:
    for fld in meta.get("fields", []):
        if fld.get("id") == field_id and fld.get("type") == "signature":
            return fld
    return None


def _page_dims_for(meta: dict[str, Any], page_num: int) -> tuple[float, float]:
    for p in meta.get("pages", []):
        if p.get("page") == page_num:
            return float(p.get("width_pt", 595.28)), float(p.get("height_pt", 841.89))
    return 595.28, 841.89


@router.get("/{sign_token}", response_model=MobileSignInfoResponse)
async def get_mobile_sign_info(request: Request, sign_token: str) -> MobileSignInfoResponse:
    store: SessionStore = request.app.state.store
    meta = store.authenticate_sign_token(sign_token)

    placements: list[MobilePlacement] = []
    required_set: set[int] = set()

    for fld in meta.get("fields", []):
        if fld.get("type") != "signature":
            continue
        slot_num = int(fld.get("slot") or 1)
        required_set.add(slot_num)
        page_num = int(fld["page"])
        pw, ph = _page_dims_for(meta, page_num)
        crop_box = compute_crop_box(
            field_x=float(fld["x"]),
            field_y=float(fld["y"]),
            field_w=float(fld["width"]),
            field_h=float(fld["height"]),
            page_width_pt=pw,
            page_height_pt=ph,
        )
        fid = fld["id"]
        placements.append(
            MobilePlacement(
                field_id=fid,
                slot=slot_num,
                page=page_num,
                x=float(fld["x"]),
                y=float(fld["y"]),
                width=float(fld["width"]),
                height=float(fld["height"]),
                crop_image_url=f"/api/v1/sign/{sign_token}/placements/{fid}/crop",
                page_image_url=f"/api/v1/sign/{sign_token}/placements/{fid}/page",
                crop_box=crop_box,
            )
        )

    raw_slots = meta.get("slots", {})
    signed_slots = sorted(
        int(k) for k, v in raw_slots.items() if k in ("1", "2") and isinstance(v, dict) and v.get("signed")
    )

    return MobileSignInfoResponse(
        file_name=meta["file_name"],
        expires_at=meta["expires_at"],
        page_count=meta["page_count"],
        required_slots=sorted(required_set),
        signed_slots=signed_slots,
        placements=placements,
    )


@router.get("/{sign_token}/placements/{field_id}/crop")
async def get_mobile_placement_crop(
    request: Request, sign_token: str, field_id: str
) -> Response:
    store: SessionStore = request.app.state.store
    meta = store.authenticate_sign_token(sign_token)

    fld = _find_signature_field(meta, field_id)
    if fld is None:
        raise AppError(404, "placement_not_found", "未找到对应的签名落点")

    page_num = int(fld["page"])
    img_path = store.get_page_image_path(meta["session_id"], page_num)
    if not img_path.exists():
        raise AppError(404, "page_image_not_found", "签字页预览图不存在")

    pw, ph = _page_dims_for(meta, page_num)
    crop_box = compute_crop_box(
        field_x=float(fld["x"]),
        field_y=float(fld["y"]),
        field_w=float(fld["width"]),
        field_h=float(fld["height"]),
        page_width_pt=pw,
        page_height_pt=ph,
    )
    png_bytes = await asyncio.to_thread(crop_page_image, img_path, crop_box)
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={"Cache-Control": "no-store"},
    )


@router.get("/{sign_token}/placements/{field_id}/page")
async def get_mobile_placement_page(
    request: Request, sign_token: str, field_id: str
) -> FileResponse:
    store: SessionStore = request.app.state.store
    meta = store.authenticate_sign_token(sign_token)

    fld = _find_signature_field(meta, field_id)
    if fld is None:
        raise AppError(404, "placement_not_found", "未找到对应的签名落点")

    page_num = int(fld["page"])
    img_path = store.get_page_image_path(meta["session_id"], page_num)
    if not img_path.exists():
        raise AppError(404, "page_image_not_found", "签字页预览图不存在")

    return FileResponse(
        img_path,
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=300"},
    )


@router.post("/{sign_token}/status")
async def update_mobile_status(
    request: Request, sign_token: str, body: MobileStatusRequest
) -> dict[str, Any]:
    store: SessionStore = request.app.state.store
    broker: EventBroker = request.app.state.broker
    meta = store.authenticate_sign_token(sign_token)

    session_id = meta["session_id"]
    updated = store.set_signing_status(session_id, body.status)
    broker.publish(
        session_id,
        "signature.writing",
        {
            "session_id": session_id,
            "status": body.status,
            "signing_status": updated["signing_status"],
        },
    )
    return {"ok": True, "signing_status": updated["signing_status"]}


@router.post("/{sign_token}/slots/{slot}")
async def upload_mobile_slot(
    request: Request, sign_token: str, slot: int
) -> dict[str, Any]:
    store: SessionStore = request.app.state.store
    broker: EventBroker = request.app.state.broker
    meta = store.authenticate_sign_token(sign_token)

    if slot not in (1, 2):
        raise AppError(400, "invalid_slot", "签名槽位仅支持 1 或 2")

    content_type = (request.headers.get("content-type") or "").lower()
    raw_bytes: bytes | None = None

    if "multipart/form-data" in content_type:
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "read"):
            raise AppError(400, "invalid_signature_image", "缺少签名图片文件字段 file")
        raw_bytes = await upload.read()
    else:
        try:
            data = await request.json()
        except Exception as exc:
            raise AppError(400, "invalid_request", "请提交 JSON (image_base64) 或 multipart 文件") from exc
        b64 = data.get("image_base64") if isinstance(data, dict) else None
        if not isinstance(b64, str) or not b64.strip():
            raise AppError(400, "invalid_signature_image", "缺少 image_base64 签名数据")
        b64_str = b64.strip()
        if "," in b64_str and b64_str.lower().startswith("data:"):
            b64_str = b64_str.split(",", 1)[1]
        try:
            raw_bytes = base64.b64decode(b64_str, validate=True)
        except Exception as exc:
            raise AppError(400, "invalid_signature_image", "签名 Base64 数据格式无效") from exc

    png_bytes, width, height = await asyncio.to_thread(validate_signature_png, raw_bytes)
    session_id = meta["session_id"]
    updated = store.save_slot_signature(
        session_id=session_id,
        slot=slot,
        png_bytes=png_bytes,
        width=width,
        height=height,
    )

    slots_payload = {k: v.model_dump() for k, v in build_slots_payload(updated).items()}
    broker.publish(
        session_id,
        "signature.updated",
        {
            "session_id": session_id,
            "slot": slot,
            "signing_status": updated["signing_status"],
            "slots": slots_payload,
            "updated_at": slots_payload[str(slot)]["updated_at"],
        },
    )
    return {
        "ok": True,
        "slot": slot,
        "width": width,
        "height": height,
        "updated_at": slots_payload[str(slot)]["updated_at"],
        "signing_status": updated["signing_status"],
    }
