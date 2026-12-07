from __future__ import annotations

import shutil
import subprocess
import tempfile
from pathlib import Path

from .errors import AppError


def convert_with_libreoffice(
    soffice_bin: str | None,
    input_path: Path,
    target_format: str,
    output_dir: Path,
    timeout_seconds: int = 90,
) -> Path:
    """Convert .doc -> .docx or .docx -> .pdf via headless LibreOffice with isolated user profile."""
    if not soffice_bin or not Path(soffice_bin).exists():
        raise AppError(
            500,
            "libreoffice_unavailable",
            "服务端未安装 LibreOffice，暂无法解析 Word 文档（请安装 LibreOffice 或配置 QUICKSIGN_SOFFICE_BIN）",
        )

    output_dir.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="quicksign_lo_profile_") as profile_dir:
        profile_uri = Path(profile_dir).resolve().as_uri()
        cmd = [
            soffice_bin,
            f"-env:UserInstallation={profile_uri}",
            "--headless",
            "--nologo",
            "--nodefault",
            "--nofirststartwizard",
            "--norestore",
            "--convert-to",
            target_format,
            "--outdir",
            str(output_dir),
            str(input_path),
        ]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=timeout_seconds,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise AppError(
                400,
                "document_conversion_timeout",
                "Word 文档版式解析超时，请检查文件是否过大或损坏",
            ) from exc
        except OSError as exc:
            raise AppError(
                500,
                "libreoffice_execution_failed",
                f"调用 LibreOffice 失败：{exc}",
            ) from exc

        expected = output_dir / f"{input_path.stem}.{target_format}"
        if proc.returncode != 0 or not expected.exists() or expected.stat().st_size == 0:
            # LibreOffice sometimes picks a slightly different extension casing; check output_dir
            candidates = list(output_dir.glob(f"*.{target_format}"))
            if candidates and candidates[0].stat().st_size > 0:
                expected = candidates[0]
            else:
                detail = (proc.stderr or proc.stdout or "").strip()
                raise AppError(
                    400,
                    "corrupted_file",
                    "Word 文档已损坏或无法解析，请确认文件能在 Word 中正常打开后重试"
                    + (f"（{detail[:120]}）" if detail else ""),
                )
        return expected


def normalize_word_to_docx_and_pdf(
    soffice_bin: str | None,
    uploaded_path: Path,
    ext: str,
    dest_docx: Path,
    dest_pdf: Path,
    timeout_seconds: int = 90,
) -> None:
    """Produce canonical source.docx and baseline.pdf from uploaded .doc or .docx."""
    with tempfile.TemporaryDirectory(prefix="quicksign_conv_") as work_dir_str:
        work_dir = Path(work_dir_str)
        if ext == ".doc":
            converted_docx = convert_with_libreoffice(
                soffice_bin=soffice_bin,
                input_path=uploaded_path,
                target_format="docx",
                output_dir=work_dir / "docx_out",
                timeout_seconds=timeout_seconds,
            )
            shutil.copy2(converted_docx, dest_docx)
        else:
            shutil.copy2(uploaded_path, dest_docx)

        converted_pdf = convert_with_libreoffice(
            soffice_bin=soffice_bin,
            input_path=dest_docx,
            target_format="pdf",
            output_dir=work_dir / "pdf_out",
            timeout_seconds=timeout_seconds,
        )
        shutil.copy2(converted_pdf, dest_pdf)
