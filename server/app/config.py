from __future__ import annotations

import os
import shutil
from dataclasses import dataclass, field
from pathlib import Path


def _detect_soffice_bin() -> str | None:
    env_val = os.getenv("QUICKSIGN_SOFFICE_BIN", "").strip()
    if env_val and Path(env_val).exists():
        return env_val

    for name in ("soffice", "libreoffice"):
        found = shutil.which(name)
        if found:
            return found

    candidates = [
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        "/usr/bin/soffice",
        "/usr/bin/libreoffice",
        "/usr/local/bin/soffice",
    ]
    for path in candidates:
        if Path(path).exists():
            return path
    return None


def _detect_cjk_font_path() -> str | None:
    env_val = os.getenv("QUICKSIGN_FONT_PATH", "").strip()
    if env_val and Path(env_val).exists():
        return env_val

    candidates = [
        # Linux / Docker Noto Sans CJK & WenQuanYi
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc",
        "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
        "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc",
        # macOS CJK + Latin fonts (single TTF preferred for clean PDF subsetting)
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/Library/Fonts/Arial Unicode.ttf",
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/System/Library/Fonts/Hiragino Sans GB.ttc",
        "/System/Library/Fonts/Supplemental/Songti.ttc",
    ]
    for path in candidates:
        if Path(path).exists():
            return path
    return None


def _default_data_dir() -> Path:
    env_dir = os.getenv("QUICKSIGN_DATA_DIR", "").strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return (Path(__file__).resolve().parent.parent / "data" / "sessions").resolve()


def _default_web_dist_dir() -> Path:
    env_dir = os.getenv("QUICKSIGN_WEB_DIST", "").strip()
    if env_dir:
        return Path(env_dir).expanduser().resolve()
    return (Path(__file__).resolve().parent.parent.parent / "web" / "dist").resolve()


@dataclass
class Settings:
    data_dir: Path = field(default_factory=_default_data_dir)
    web_dist_dir: Path = field(default_factory=_default_web_dist_dir)
    public_url: str | None = field(
        default_factory=lambda: os.getenv("QUICKSIGN_PUBLIC_URL", "").strip().rstrip("/") or None
    )
    soffice_bin: str | None = field(default_factory=_detect_soffice_bin)
    font_path: str | None = field(default_factory=_detect_cjk_font_path)

    max_file_size_bytes: int = field(
        default_factory=lambda: int(os.getenv("QUICKSIGN_MAX_FILE_MB", "25")) * 1024 * 1024
    )
    max_pages: int = field(default_factory=lambda: int(os.getenv("QUICKSIGN_MAX_PAGES", "100")))
    render_dpi: int = field(default_factory=lambda: int(os.getenv("QUICKSIGN_RENDER_DPI", "180")))
    session_ttl_seconds: int = field(
        default_factory=lambda: int(os.getenv("QUICKSIGN_SESSION_TTL_SECONDS", str(24 * 3600)))
    )
    sweeper_interval_seconds: int = field(
        default_factory=lambda: int(os.getenv("QUICKSIGN_SWEEPER_INTERVAL_SECONDS", str(15 * 60)))
    )
    rate_limit_sessions_per_hour: int = field(
        default_factory=lambda: int(os.getenv("QUICKSIGN_RATE_LIMIT_SESSIONS_PER_HOUR", "60"))
    )
    max_concurrent_exports: int = field(
        default_factory=lambda: int(os.getenv("QUICKSIGN_MAX_CONCURRENT_EXPORTS", "4"))
    )
    soffice_timeout_seconds: int = field(
        default_factory=lambda: int(os.getenv("QUICKSIGN_SOFFICE_TIMEOUT_SECONDS", "90"))
    )
    cors_origins: list[str] = field(
        default_factory=lambda: [
            o.strip()
            for o in os.getenv("QUICKSIGN_CORS_ORIGINS", "*").split(",")
            if o.strip()
        ]
    )

    def resolve_soffice_bin(self) -> str | None:
        if self.soffice_bin and Path(self.soffice_bin).exists():
            return self.soffice_bin
        self.soffice_bin = _detect_soffice_bin()
        return self.soffice_bin

    def resolve_font_path(self) -> str | None:
        if self.font_path and Path(self.font_path).exists():
            return self.font_path
        self.font_path = _detect_cjk_font_path()
        return self.font_path
