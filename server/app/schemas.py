from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


FieldType = Literal["signature", "date", "text", "checkbox"]
SigningStatus = Literal["idle", "writing", "signed"]
SourceFormat = Literal["pdf", "docx"]
ExportFormat = Literal["pdf", "docx"]


class TextBlock(BaseModel):
    text: str
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    width: float = Field(ge=0.0, le=1.0)
    height: float = Field(ge=0.0, le=1.0)


class PageInfo(BaseModel):
    page: int = Field(ge=1)
    width_pt: float = Field(gt=0.0)
    height_pt: float = Field(gt=0.0)
    image_url: str
    text_blocks: list[TextBlock] = Field(default_factory=list)


class OverlayField(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(min_length=1, max_length=128)
    type: FieldType
    page: int = Field(ge=1)
    x: float = Field(ge=0.0, le=1.0)
    y: float = Field(ge=0.0, le=1.0)
    width: float = Field(gt=0.0, le=1.0)
    height: float = Field(gt=0.0, le=1.0)
    slot: int | None = None
    value: str | None = None
    label: str | None = None
    font_size: float | None = 12.0
    color: str | None = "#000000"
    date_format: str | None = None

    @field_validator("slot")
    @classmethod
    def validate_slot(cls, v: int | None) -> int | None:
        if v is not None and v not in (1, 2):
            raise ValueError("slot 仅支持 1 或 2")
        return v

    @field_validator("font_size")
    @classmethod
    def validate_font_size(cls, v: float | None) -> float | None:
        if v is None:
            return 12.0
        if v < 10 or v > 24:
            raise ValueError("font_size 必须在 10 到 24 之间")
        return float(v)

    @field_validator("color")
    @classmethod
    def validate_color(cls, v: str | None) -> str | None:
        if v is None or v == "":
            return "#000000"
        v = v.strip()
        if len(v) == 7 and v.startswith("#"):
            try:
                int(v[1:], 16)
                return v.upper() if v.lower() not in ("#000000", "#222222") else v.lower()
            except ValueError:
                pass
        raise ValueError("color 必须是有效的十六进制颜色值，如 #000000 或 #222222")

    @model_validator(mode="after")
    def normalize_by_type(self) -> "OverlayField":
        if self.type == "signature":
            if self.slot is None:
                self.slot = 1
        return self


class FieldsPutRequest(BaseModel):
    fields: list[OverlayField] = Field(default_factory=list)


class FieldsPatchRequest(BaseModel):
    fields: list[OverlayField] = Field(default_factory=list)
    delete_ids: list[str] = Field(default_factory=list)


class SlotState(BaseModel):
    signed: bool = False
    updated_at: str | None = None
    image_url: str | None = None
    width: int | None = None
    height: int | None = None


class SessionCreateResponse(BaseModel):
    session_id: str
    file_name: str
    source_format: SourceFormat
    exportable_formats: list[ExportFormat]
    page_count: int
    created_at: str
    expires_at: str
    workspace_token: str
    sign_token: str
    workspace_url: str
    mobile_sign_url: str


class SessionDetailResponse(SessionCreateResponse):
    fields: list[OverlayField]
    slots: dict[str, SlotState]
    signing_status: SigningStatus


class WorkspaceBootstrapResponse(SessionDetailResponse):
    pages: list[PageInfo]


class PagesResponse(BaseModel):
    pages: list[PageInfo]


class FieldsResponse(BaseModel):
    fields: list[OverlayField]
    slots: dict[str, SlotState]
    signing_status: SigningStatus


class ExportRequest(BaseModel):
    format: ExportFormat


class MobileStatusRequest(BaseModel):
    status: Literal["writing", "idle"]


class MobileSlotUploadJSON(BaseModel):
    image_base64: str


class CropBox(BaseModel):
    x: float
    y: float
    width: float
    height: float


class MobilePlacement(BaseModel):
    field_id: str
    slot: int
    page: int
    x: float
    y: float
    width: float
    height: float
    crop_image_url: str
    page_image_url: str
    crop_box: CropBox


class MobileSignInfoResponse(BaseModel):
    file_name: str
    expires_at: str
    page_count: int
    required_slots: list[int]
    signed_slots: list[int]
    placements: list[MobilePlacement]
