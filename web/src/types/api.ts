export type SourceFormat = 'pdf' | 'docx';
export type ExportFormat = 'pdf' | 'docx';
export type FieldType = 'signature' | 'date' | 'text' | 'checkbox';
export type SigningStatus = 'idle' | 'writing' | 'signed';
export type TextColor = '#000000' | '#222222';
export type SlotNumber = 1 | 2;

export interface TextBlock {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageInfo {
  page: number;
  width_pt: number;
  height_pt: number;
  image_url: string;
  text_blocks: TextBlock[];
}

export interface FieldItem {
  id: string;
  type: FieldType;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  slot?: SlotNumber;
  value?: string;
  label?: string;
  font_size?: number;
  color?: TextColor;
  date_format?: string;
}

export interface SlotInfo {
  signed: boolean;
  updated_at: string | null;
  image_url: string | null;
  width: number | null;
  height: number | null;
}

export type SlotsMap = Record<'1' | '2', SlotInfo>;

export interface SessionCreateResponse {
  session_id: string;
  file_name: string;
  source_format: SourceFormat;
  exportable_formats: ExportFormat[];
  page_count: number;
  created_at: string;
  expires_at: string;
  workspace_token: string;
  sign_token: string;
  workspace_url: string;
  mobile_sign_url: string;
}

export interface WorkspaceData {
  session_id: string;
  file_name: string;
  source_format: SourceFormat;
  exportable_formats: ExportFormat[];
  page_count: number;
  created_at: string;
  expires_at: string;
  workspace_token: string;
  sign_token: string;
  workspace_url: string;
  mobile_sign_url: string;
  fields: FieldItem[];
  slots: SlotsMap;
  signing_status: SigningStatus;
  pages: PageInfo[];
}

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface MobilePlacement {
  field_id: string;
  slot: SlotNumber;
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
  crop_image_url: string;
  page_image_url: string;
  crop_box: CropBox;
}

export interface MobileSignData {
  file_name: string;
  expires_at: string;
  page_count: number;
  required_slots: SlotNumber[];
  signed_slots: SlotNumber[];
  placements: MobilePlacement[];
}

export interface ApiErrorPayload {
  error?: string;
  message?: string;
  detail?: string | { error?: string; message?: string };
}
