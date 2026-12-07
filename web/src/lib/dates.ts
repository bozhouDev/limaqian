export interface DatePreset {
  id: string;
  label: string;
  format: (date: Date) => string;
}

const EN_MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export const DATE_PRESETS: DatePreset[] = [
  {
    id: 'iso',
    label: 'YYYY-MM-DD',
    format: (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`,
  },
  {
    id: 'zh',
    label: 'YYYY年M月D日',
    format: (d) => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`,
  },
  {
    id: 'slash',
    label: 'YYYY/MM/DD',
    format: (d) => `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`,
  },
  {
    id: 'en',
    label: 'Mon D, YYYY',
    format: (d) => `${EN_MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
  },
  {
    id: 'us',
    label: 'MM/DD/YYYY',
    format: (d) => `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}/${d.getFullYear()}`,
  },
];

export function formatDateByPreset(date: Date, presetId: string): string {
  const preset = DATE_PRESETS.find((p) => p.id === presetId) ?? DATE_PRESETS[0];
  return preset.format(date);
}

export function getTodayFormatted(presetId = 'iso'): string {
  return formatDateByPreset(new Date(), presetId);
}

export function detectDatePreset(input?: string): string {
  if (!input || !input.trim()) return 'iso';
  const s = input.trim();
  if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(s)) return 'iso';
  if (/^\d{4}年\d{1,2}月\d{1,2}日$/.test(s)) return 'zh';
  if (/^\d{4}\/\d{1,2}\/\d{1,2}$/.test(s)) return 'slash';
  if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(s)) return 'us';
  if (/^[A-Za-z]{3}\s+\d{1,2},\s*\d{4}$/.test(s)) return 'en';
  return 'iso';
}

/**
 * Try to parse an existing formatted date string so switching format presets preserves the chosen date.
 * Falls back to today if the text was freely customized.
 */
export function parseLooseDate(input?: string): Date {
  if (!input || !input.trim()) return new Date();
  const s = input.trim();

  // YYYY-MM-DD or YYYY/MM/DD
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  // YYYY年M月D日
  m = s.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/);
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  // MM/DD/YYYY
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) {
    return new Date(Number(m[3]), Number(m[1]) - 1, Number(m[2]));
  }

  // Mon D, YYYY
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed;
  }

  return new Date();
}

export function formatRemainingTtl(expiresAtIso: string): { text: string; expired: boolean } {
  const target = new Date(expiresAtIso).getTime();
  if (Number.isNaN(target)) {
    return { text: '24小时后自动销毁', expired: false };
  }
  const diffMs = target - Date.now();
  if (diffMs <= 0) {
    return { text: '已到期', expired: true };
  }
  const totalMinutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return {
      text: `${hours}小时${minutes > 0 ? `${minutes}分` : ''}后自动销毁`,
      expired: false,
    };
  }
  if (minutes > 0) {
    return { text: `${minutes}分钟后自动销毁`, expired: false };
  }
  return { text: '不足1分钟后自动销毁', expired: false };
}
