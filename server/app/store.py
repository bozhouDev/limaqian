from __future__ import annotations

import json
import logging
import shutil
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import RLock
from typing import Any

from .errors import AppError, forbidden_error, session_gone_error
from .schemas import OverlayField, SigningStatus, SlotState, SourceFormat
from .security import safe_equals, token_hash

logger = logging.getLogger(__name__)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def isoformat_utc(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_iso_utc(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)


class SessionStore:
    """Filesystem-backed session store with atomic metadata updates and tombstone tracking."""

    TOMBSTONE_FILE = "_tombstones.json"
    TOMBSTONE_RETENTION_DAYS = 7

    def __init__(self, data_dir: Path, ttl_seconds: int = 24 * 3600) -> None:
        self.data_dir = data_dir
        self.ttl_seconds = ttl_seconds
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self._lock = RLock()

        # In-memory indexes rebuilt from disk on startup
        self._sessions: dict[str, dict[str, Any]] = {}
        self._by_wst: dict[str, str] = {}
        self._by_sgt: dict[str, str] = {}

        # Tombstones: zero PII, only session_id + SHA-256 token hashes + destroyed_at
        self._tombstones: dict[str, dict[str, str]] = {}
        self._tombstone_by_wst_hash: dict[str, str] = {}
        self._tombstone_by_sgt_hash: dict[str, str] = {}

        self._load_state()

    @property
    def _tombstone_path(self) -> Path:
        return self.data_dir / self.TOMBSTONE_FILE

    def session_dir(self, session_id: str) -> Path:
        return self.data_dir / session_id

    def _meta_path(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "meta.json"

    def _load_state(self) -> None:
        with self._lock:
            self._sessions.clear()
            self._by_wst.clear()
            self._by_sgt.clear()
            self._tombstones.clear()
            self._tombstone_by_wst_hash.clear()
            self._tombstone_by_sgt_hash.clear()

            if self._tombstone_path.exists():
                try:
                    raw = json.loads(self._tombstone_path.read_text(encoding="utf-8"))
                    if isinstance(raw, dict):
                        for sid, entry in raw.items():
                            if isinstance(entry, dict):
                                self._tombstones[sid] = entry
                                if entry.get("wst_hash"):
                                    self._tombstone_by_wst_hash[entry["wst_hash"]] = sid
                                if entry.get("sgt_hash"):
                                    self._tombstone_by_sgt_hash[entry["sgt_hash"]] = sid
                except Exception as exc:
                    logger.warning("Failed to load tombstones: %s", exc)

            for child in self.data_dir.iterdir():
                if not child.is_dir() or child.name.startswith("_") or child.name.startswith("."):
                    continue
                meta_file = child / "meta.json"
                if not meta_file.exists():
                    continue
                try:
                    meta = json.loads(meta_file.read_text(encoding="utf-8"))
                    sid = meta["session_id"]
                    self._sessions[sid] = meta
                    self._by_wst[meta["workspace_token"]] = sid
                    self._by_sgt[meta["sign_token"]] = sid
                except Exception as exc:
                    logger.warning("Skipping corrupt session dir %s: %s", child, exc)

    def _persist_meta(self, meta: dict[str, Any]) -> None:
        sid = meta["session_id"]
        target = self._meta_path(sid)
        tmp = target.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(target)

    def _persist_tombstones(self) -> None:
        tmp = self._tombstone_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._tombstones, ensure_ascii=False), encoding="utf-8")
        tmp.replace(self._tombstone_path)

    def register_session(self, meta: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            sid = meta["session_id"]
            self._persist_meta(meta)
            self._sessions[sid] = meta
            self._by_wst[meta["workspace_token"]] = sid
            self._by_sgt[meta["sign_token"]] = sid
            return json.loads(json.dumps(meta))

    def _is_expired(self, meta: dict[str, Any], now: datetime | None = None) -> bool:
        now = now or utcnow()
        return now >= parse_iso_utc(meta["expires_at"])

    def _destroy_locked(self, session_id: str) -> bool:
        meta = self._sessions.pop(session_id, None)
        if meta is not None:
            wst = meta.get("workspace_token", "")
            sgt = meta.get("sign_token", "")
            self._by_wst.pop(wst, None)
            self._by_sgt.pop(sgt, None)
            entry = {
                "wst_hash": token_hash(wst) if wst else "",
                "sgt_hash": token_hash(sgt) if sgt else "",
                "destroyed_at": isoformat_utc(utcnow()),
            }
            self._tombstones[session_id] = entry
            if entry["wst_hash"]:
                self._tombstone_by_wst_hash[entry["wst_hash"]] = session_id
            if entry["sgt_hash"]:
                self._tombstone_by_sgt_hash[entry["sgt_hash"]] = session_id
            self._persist_tombstones()

        sdir = self.session_dir(session_id)
        if sdir.exists():
            shutil.rmtree(sdir, ignore_errors=True)
        return meta is not None

    def destroy_session(self, session_id: str) -> bool:
        with self._lock:
            return self._destroy_locked(session_id)

    def sweep_expired(self, now: datetime | None = None) -> list[str]:
        now = now or utcnow()
        removed: list[str] = []
        with self._lock:
            for sid, meta in list(self._sessions.items()):
                if self._is_expired(meta, now=now):
                    self._destroy_locked(sid)
                    removed.append(sid)

            # Prune very old tombstones (> 7 days)
            cutoff = now - timedelta(days=self.TOMBSTONE_RETENTION_DAYS)
            pruned = False
            for sid, entry in list(self._tombstones.items()):
                ts = entry.get("destroyed_at")
                if ts:
                    try:
                        if parse_iso_utc(ts) < cutoff:
                            self._tombstones.pop(sid, None)
                            if entry.get("wst_hash"):
                                self._tombstone_by_wst_hash.pop(entry["wst_hash"], None)
                            if entry.get("sgt_hash"):
                                self._tombstone_by_sgt_hash.pop(entry["sgt_hash"], None)
                            pruned = True
                    except Exception:
                        pass
            if pruned:
                self._persist_tombstones()

            # Also clean any stray staging directories older than 1 hour
            for child in self.data_dir.iterdir():
                if child.is_dir() and child.name.startswith("_staging_"):
                    try:
                        mtime = datetime.fromtimestamp(child.stat().st_mtime, tz=timezone.utc)
                        if now - mtime > timedelta(hours=1):
                            shutil.rmtree(child, ignore_errors=True)
                    except Exception:
                        pass
        return removed

    def authenticate_workspace(self, session_id: str, token: str | None) -> dict[str, Any]:
        """Validate workspace_token against session_id. Raises 403 on wrong/sign token, 410 on expired/destroyed."""
        if not token:
            raise forbidden_error("缺少工作台访问凭证")

        with self._lock:
            meta = self._sessions.get(session_id)
            if meta is not None:
                if not safe_equals(token, meta["workspace_token"]):
                    raise forbidden_error("无权使用该凭证访问工作台接口")
                if self._is_expired(meta):
                    self._destroy_locked(session_id)
                    raise session_gone_error()
                return json.loads(json.dumps(meta))

            # Not active: check tombstones
            tomb = self._tombstones.get(session_id)
            if tomb is not None:
                th = token_hash(token)
                if tomb.get("sgt_hash") and safe_equals(th, tomb["sgt_hash"]):
                    raise forbidden_error("手机签署凭证无权访问工作台接口")
                if tomb.get("wst_hash") and safe_equals(th, tomb["wst_hash"]):
                    raise session_gone_error()
                raise forbidden_error("无效的工作台访问凭证")

            raise forbidden_error("无效的工作台访问凭证或会话不存在")

    def authenticate_workspace_by_token(self, workspace_token: str) -> dict[str, Any]:
        """Bootstrap /api/v1/workspace/{workspace_token}."""
        if not workspace_token:
            raise forbidden_error("缺少工作台访问凭证")

        with self._lock:
            sid = self._by_wst.get(workspace_token)
            if sid is not None:
                meta = self._sessions[sid]
                if self._is_expired(meta):
                    self._destroy_locked(sid)
                    raise session_gone_error()
                return json.loads(json.dumps(meta))

            # Explicitly reject if caller passed an active sign_token
            if workspace_token in self._by_sgt:
                raise forbidden_error("手机签署凭证无权访问电脑工作台")

            th = token_hash(workspace_token)
            if th in self._tombstone_by_sgt_hash:
                raise forbidden_error("手机签署凭证无权访问电脑工作台")
            if th in self._tombstone_by_wst_hash:
                raise session_gone_error()

            raise forbidden_error("无效的工作台访问凭证")

    def authenticate_sign_token(self, sign_token: str) -> dict[str, Any]:
        """Authenticate mobile endpoints by sign_token ONLY."""
        if not sign_token:
            raise forbidden_error("缺少手机签署凭证")

        with self._lock:
            sid = self._by_sgt.get(sign_token)
            if sid is not None:
                meta = self._sessions[sid]
                if self._is_expired(meta):
                    self._destroy_locked(sid)
                    raise session_gone_error()
                return json.loads(json.dumps(meta))

            if sign_token in self._by_wst:
                raise forbidden_error("请使用手机专用签署链接访问该页面")

            th = token_hash(sign_token)
            if th in self._tombstone_by_sgt_hash:
                raise session_gone_error()
            if th in self._tombstone_by_wst_hash:
                raise forbidden_error("请使用手机专用签署链接访问该页面")

            raise forbidden_error("无效的手机签署链接")

    def replace_fields(self, session_id: str, fields: list[OverlayField]) -> dict[str, Any]:
        """PUT fields: replace fields list without EVER clearing uploaded slots."""
        with self._lock:
            meta = self._sessions.get(session_id)
            if meta is None:
                raise session_gone_error()
            page_count = meta["page_count"]
            for fld in fields:
                if fld.page > page_count:
                    raise AppError(
                        400,
                        "invalid_field_page",
                        f"字段 {fld.id} 的页码 {fld.page} 超出文档总页数 {page_count}",
                    )
            meta["fields"] = [f.model_dump() for f in fields]
            self._persist_meta(meta)
            return json.loads(json.dumps(meta))

    def patch_fields(
        self,
        session_id: str,
        upsert_fields: list[OverlayField],
        delete_ids: list[str],
    ) -> dict[str, Any]:
        """PATCH fields: upsert matching IDs, append new ones, remove delete_ids. NEVER clears slots."""
        with self._lock:
            meta = self._sessions.get(session_id)
            if meta is None:
                raise session_gone_error()
            page_count = meta["page_count"]
            for fld in upsert_fields:
                if fld.page > page_count:
                    raise AppError(
                        400,
                        "invalid_field_page",
                        f"字段 {fld.id} 的页码 {fld.page} 超出文档总页数 {page_count}",
                    )

            delete_set = set(delete_ids)
            current: list[dict[str, Any]] = [
                f for f in meta.get("fields", []) if f.get("id") not in delete_set
            ]
            idx_by_id = {f["id"]: i for i, f in enumerate(current)}
            for fld in upsert_fields:
                dumped = fld.model_dump()
                fid = dumped["id"]
                if fid in delete_set:
                    continue
                if fid in idx_by_id:
                    current[idx_by_id[fid]] = dumped
                else:
                    idx_by_id[fid] = len(current)
                    current.append(dumped)

            meta["fields"] = current
            self._persist_meta(meta)
            return json.loads(json.dumps(meta))

    def set_signing_status(self, session_id: str, status: SigningStatus) -> dict[str, Any]:
        with self._lock:
            meta = self._sessions.get(session_id)
            if meta is None:
                raise session_gone_error()
            meta["signing_status"] = status
            self._persist_meta(meta)
            return json.loads(json.dumps(meta))

    def save_slot_signature(
        self,
        session_id: str,
        slot: int,
        png_bytes: bytes,
        width: int,
        height: int,
    ) -> dict[str, Any]:
        with self._lock:
            meta = self._sessions.get(session_id)
            if meta is None:
                raise session_gone_error()
            slots_dir = self.session_dir(session_id) / "slots"
            slots_dir.mkdir(parents=True, exist_ok=True)
            slot_path = slots_dir / f"slot_{slot}.png"
            tmp_path = slots_dir / f"slot_{slot}.png.tmp"
            tmp_path.write_bytes(png_bytes)
            tmp_path.replace(slot_path)

            now_iso = isoformat_utc(utcnow())
            meta.setdefault("slots", {})
            meta["slots"][str(slot)] = {
                "signed": True,
                "updated_at": now_iso,
                "width": width,
                "height": height,
            }
            meta["signing_status"] = "signed"
            self._persist_meta(meta)
            return json.loads(json.dumps(meta))

    def get_slot_path(self, session_id: str, slot: int) -> Path:
        return self.session_dir(session_id) / "slots" / f"slot_{slot}.png"

    def get_page_image_path(self, session_id: str, page: int) -> Path:
        return self.session_dir(session_id) / "pages" / f"page_{page}.png"

    def get_baseline_pdf_path(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "baseline.pdf"

    def get_source_docx_path(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "source.docx"


def build_slots_payload(meta: dict[str, Any]) -> dict[str, SlotState]:
    sid = meta["session_id"]
    wst = meta["workspace_token"]
    raw_slots = meta.get("slots", {})
    out: dict[str, SlotState] = {}
    for k in ("1", "2"):
        info = raw_slots.get(k) or {}
        signed = bool(info.get("signed", False))
        out[k] = SlotState(
            signed=signed,
            updated_at=info.get("updated_at") if signed else None,
            image_url=f"/api/v1/sessions/{sid}/slots/{k}/image?token={wst}" if signed else None,
            width=info.get("width") if signed else None,
            height=info.get("height") if signed else None,
        )
    return out
