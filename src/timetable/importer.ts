/**
 * Nhập thời khóa biểu từ file Excel (.xlsx) hoặc CSV.
 *  - Không dùng thư viện ngoài: .xlsx là file zip chứa XML, giải nén bằng DecompressionStream và đọc bằng DOMParser.
 *  - Tên cột linh hoạt (tiếng Việt / tiếng Anh, có dấu hay không), thứ viết "T2, T4" / "2,4" / "Mon, Wed",
 *    giờ "7h30" / "07:30" / ô giờ của Excel, ngày "dd/mm/yyyy" / "yyyy-mm-dd" / ô ngày của Excel.
 */
import type { TKey } from '../i18n';
import { daysBetween, weekday, type TtDraft, type TtEntry, type TtKind, type TtParity } from './model';

export type Cell = string | number | null;

/* ---------- đọc CSV ---------- */

/** Tách CSV (có ngoặc kép, xuống dòng trong ô); tự nhận dấu phẩy, chấm phẩy hoặc tab */
export function parseCsv(text: string): Cell[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = [',', ';', '\t'].map((s) => [s, firstLine.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return trimEnd(rows);
}

/** Bỏ các hàng trống ở cuối (giữ hàng trống ở giữa để số dòng khớp với Excel) */
const trimEnd = (rows: Cell[][]) => {
  let n = rows.length;
  while (n > 0 && !rows[n - 1].some((c) => String(c ?? '').trim() !== '')) n--;
  return rows.slice(0, n);
};

/* ---------- đọc .xlsx (zip + XML) ---------- */

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Các file trong zip: tên → nội dung đã giải nén */
async function unzip(buf: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const v = new DataView(buf);
  const bytes = new Uint8Array(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66_000); i--)
    if (v.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new Error('not_zip');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, Uint8Array>();
  for (let n = 0; n < count; n++) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error('bad_zip');
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    // Chỉ cần các file XML của bảng tính
    if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name)) continue;
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const data = bytes.subarray(start, start + size);
    if (method === 0) out.set(name, data);
    else if (method === 8) out.set(name, await inflate(data));
  }
  return out;
}

const colIndex = (ref: string) => {
  const letters = ref.replace(/[^A-Z]/gi, '').toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

/** Trang tính đầu tiên của file .xlsx thành mảng hàng × ô (ô số giữ nguyên là số, ví dụ ngày / giờ của Excel) */
export async function readXlsx(buf: ArrayBuffer): Promise<Cell[][]> {
  const files = await unzip(buf);
  const dec = new TextDecoder();
  const xml = (name: string) => {
    const b = files.get(name);
    return b ? new DOMParser().parseFromString(dec.decode(b), 'application/xml') : null;
  };
  const tags = (doc: Document | Element, tag: string) => [...doc.getElementsByTagNameNS('*', tag)];

  // Trang tính đầu tiên theo thứ tự trong workbook
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const wb = xml('xl/workbook.xml');
  const rels = xml('xl/_rels/workbook.xml.rels');
  const firstSheet = wb ? tags(wb, 'sheet')[0] : undefined;
  const rid = firstSheet?.getAttribute('r:id') ?? firstSheet?.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  const target = rid && rels ? tags(rels, 'Relationship').find((r) => r.getAttribute('Id') === rid)?.getAttribute('Target') : null;
  if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;

  const shared = (() => {
    const ss = xml('xl/sharedStrings.xml');
    return ss ? tags(ss, 'si').map((si) => tags(si, 't').map((t) => t.textContent ?? '').join('')) : [];
  })();
  const sheet = xml(sheetPath);
  if (!sheet) throw new Error('no_sheet');

  const rows: Cell[][] = [];
  for (const r of tags(sheet, 'row')) {
    // Đặt đúng vị trí theo số hàng của Excel (bỏ qua hàng trống không có trong file)
    const at = Number(r.getAttribute('r')) - 1;
    const row: Cell[] = [];
    for (const c of tags(r, 'c')) {
      const i = colIndex(c.getAttribute('r') ?? '');
      const type = c.getAttribute('t');
      const v = tags(c, 'v')[0]?.textContent ?? null;
      let val: Cell = null;
      if (type === 's') val = v !== null ? (shared[Number(v)] ?? '') : '';
      else if (type === 'inlineStr') val = tags(c, 't').map((t) => t.textContent ?? '').join('');
      else if (type === 'str' || type === 'b' || type === 'e') val = v;
      else if (v !== null && v !== '') val = Number(v);
      if (i >= 0) row[i] = val;
    }
    rows[at >= 0 ? at : rows.length] = Array.from(row, (x) => x ?? null);
  }
  return trimEnd(Array.from(rows, (r) => r ?? []));
}

export async function readTableFile(file: File): Promise<Cell[][]> {
  if (/\.xlsx$/i.test(file.name)) return readXlsx(await file.arrayBuffer());
  if (/\.(csv|txt)$/i.test(file.name)) return parseCsv(await file.text());
  throw new Error('bad_type');
}

/* ---------- hiểu nội dung ---------- */

/** chữ thường, bỏ dấu tiếng Việt */
export const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd')
    .trim();
const key = (s: string) => fold(s).replace(/[^a-z0-9]/g, '');

type Field = 'kind' | 'title' | 'days' | 'date' | 'from' | 'to' | 'start' | 'end' | 'parity' | 'location' | 'note';
const ALIASES: Record<Field, string[]> = {
  kind: ['loai', 'kind', 'type', 'phanloai', 'loailich'],
  title: ['ten', 'tenmon', 'monhoc', 'mon', 'tenca', 'tenlich', 'name', 'title', 'subject'],
  days: ['thu', 'cacthu', 'thutrongtuan', 'days', 'day', 'weekday', 'weekdays'],
  date: ['ngay', 'ngaythi', 'date'],
  from: ['tungay', 'ngaybatdau', 'from', 'startdate', 'fromdate'],
  to: ['denngay', 'ngayketthuc', 'to', 'enddate', 'until', 'todate'],
  start: ['batdau', 'giobatdau', 'giovao', 'start', 'starttime', 'begin'],
  end: ['ketthuc', 'gioketthuc', 'giora', 'end', 'endtime', 'finish'],
  parity: ['tuan', 'tuanhoc', 'week', 'weeks', 'parity', 'lap'],
  location: ['diadiem', 'phong', 'phonghoc', 'noi', 'location', 'room', 'place'],
  note: ['ghichu', 'note', 'notes', 'mota'],
};
const FIELD_OF = new Map<string, Field>(Object.entries(ALIASES).flatMap(([f, list]) => list.map((a) => [a, f as Field] as const)));

/** Tìm hàng tiêu đề trong 10 hàng đầu: phải có ít nhất tên, giờ bắt đầu và giờ kết thúc */
function findHeader(rows: Cell[][]): { at: number; cols: Map<Field, number> } | null {
  for (let at = 0; at < Math.min(rows.length, 10); at++) {
    const cols = new Map<Field, number>();
    rows[at].forEach((c, i) => {
      const f = FIELD_OF.get(key(String(c ?? '')));
      if (f && !cols.has(f)) cols.set(f, i);
    });
    if (cols.has('title') && cols.has('start') && cols.has('end')) return { at, cols };
  }
  return null;
}

export function parseKind(v: Cell): TtKind | null {
  const s = fold(String(v ?? ''));
  if (!s) return null;
  if (/thi|exam|test/.test(s)) return 'exam';
  if (/lam|ca |^ca$|work|shift|job/.test(s)) return 'work';
  if (/hoc|lop|class|course|mon/.test(s)) return 'class';
  return null;
}

const ISO = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return dt.toISOString().slice(0, 10);
};

/** Ngày: ô ngày của Excel (số), "yyyy-mm-dd", hoặc "dd/mm/yyyy" (ngày trước tháng, kiểu Việt Nam) */
export function parseDate(v: Cell): string | null {
  if (v === null || v === '') return null;
  if (typeof v === 'number') {
    if (v < 20_000 || v > 80_000) return null;
    return new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86_400_000).toISOString().slice(0, 10);
  }
  const s = String(v).trim();
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(s);
  if (m) return ISO(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(s);
  if (m) return ISO(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
  const n = Number(s);
  return Number.isFinite(n) && /^\d+(\.\d+)?$/.test(s) ? parseDate(n) : null;
}

/** Giờ: ô giờ của Excel (phần lẻ của ngày), "07:30", "7:30", "7h30", "7h", "7g30", "7.30", có thể kèm AM / PM */
export function parseTime(v: Cell): string | null {
  if (v === null || v === '') return null;
  let mins: number;
  if (typeof v === 'number') {
    const frac = v >= 1 ? v % 1 : v;
    mins = Math.round(frac * 24 * 60);
  } else {
    const s = fold(String(v)).replace(/\s+/g, '');
    const m = /^(\d{1,2})(?:[:hg.](\d{1,2})?(?::\d{1,2})?)?(am|pm|sa|ch)?$/.exec(s.replace(/phut$/, ''));
    if (!m) {
      const n = Number(s);
      return Number.isFinite(n) && n > 0 && n < 1 ? parseTime(n) : null;
    }
    let h = +m[1];
    const mm = m[2] ? +m[2] : 0;
    const ampm = m[3];
    if (ampm === 'pm' || ampm === 'ch') h = h % 12 + 12;
    if ((ampm === 'am' || ampm === 'sa') && h === 12) h = 0;
    if (h > 23 || mm > 59) return null;
    mins = h * 60 + mm;
  }
  if (mins < 0 || mins >= 24 * 60) return null;
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

/** Các thứ trong tuần (0 = thứ Hai … 6 = Chủ nhật) từ "T2, T4", "Thứ 2 - Thứ 6", "2,4,6", "CN", "Mon, Wed" … */
export function parseDays(v: Cell): number[] | null {
  if (v === null || v === '') return null;
  let s = ` ${fold(String(v))} `;
  s = s.replace(/chu\s*nhat|chunhat/g, ' cn ').replace(/\b(?:thu|t)\s*([2-8])\b/g, ' $1 ');
  const map: Record<string, number> = {
    '2': 0, '3': 1, '4': 2, '5': 3, '6': 4, '7': 5, '8': 6, cn: 6,
    hai: 0, ba: 1, tu: 2, nam: 3, sau: 4, bay: 5,
    mon: 0, monday: 0, tue: 1, tues: 1, tuesday: 1, wed: 2, wednesday: 2, thu: 3, thur: 3, thurs: 3, thursday: 3,
    fri: 4, friday: 4, sat: 5, saturday: 5, sun: 6, sunday: 6,
  };
  const out = new Set<number>();
  for (const tok of s.split(/[^a-z0-9]+/).filter(Boolean)) {
    // "2-4-6" hay "246" đều được
    if (/^[2-8]{2,7}$/.test(tok)) {
      for (const ch of tok) out.add(map[ch]);
      continue;
    }
    if (!(tok in map)) return null;
    out.add(map[tok]);
  }
  return out.size ? [...out].sort((a, b) => a - b) : null;
}

export function parseParity(v: Cell): TtParity | null {
  const s = fold(String(v ?? ''));
  if (!s || /moi|tat ca|all|every|hang tuan/.test(s)) return 'all';
  if (/\ble\b|odd/.test(s)) return 'odd';
  if (/chan|even/.test(s)) return 'even';
  return null;
}

export interface ImportRow {
  /** Số dòng trong file (đếm từ 1, như Excel) */
  line: number;
  draft?: TtDraft;
  error?: { key: TKey; vars?: Record<string, string | number> };
}

export interface ImportResult {
  rows: ImportRow[];
  /** Không tìm thấy hàng tiêu đề */
  noHeader?: boolean;
}

/** Biến các hàng của bảng tính thành mục thời khóa biểu (hoặc lỗi của từng dòng) */
export function rowsToDrafts(table: Cell[][]): ImportResult {
  const head = findHeader(table);
  if (!head) return { rows: [], noHeader: true };
  const get = (row: Cell[], f: Field): Cell => {
    const i = head.cols.get(f);
    if (i === undefined) return null;
    const v = row[i];
    return typeof v === 'string' ? v.trim() : (v ?? null);
  };
  const rows: ImportRow[] = [];
  table.slice(head.at + 1).forEach((row, i) => {
    const line = head.at + i + 2;
    const err = (k: TKey, vars?: Record<string, string | number>): ImportRow => ({ line, error: { key: k, vars } });
    const title = String(get(row, 'title') ?? '').replace(/\s+/g, ' ').trim();
    if (!title) {
      // Dòng không có tên và gần như trống: bỏ qua lặng lẽ
      if (row.filter((c) => String(c ?? '').trim()).length <= 1) return;
      return void rows.push(err('tt.imp.err.title'));
    }
    if (title.length > 80) return void rows.push(err('tt.imp.err.title'));
    const daysCell = get(row, 'days');
    // Ô Loại để trống: có cột Thứ thì là lịch học, không có thì là lịch thi
    const kindCell = get(row, 'kind');
    const kind = parseKind(kindCell) ?? (String(kindCell ?? '').trim() ? null : daysCell ? 'class' : 'exam');
    if (!kind) return void rows.push(err('tt.imp.err.kind', { v: String(get(row, 'kind') ?? '') }));
    const startTime = parseTime(get(row, 'start'));
    const endTime = parseTime(get(row, 'end'));
    if (!startTime || !endTime || endTime <= startTime) return void rows.push(err('tt.imp.err.time'));
    const parity = parseParity(get(row, 'parity'));
    if (!parity) return void rows.push(err('tt.imp.err.parity', { v: String(get(row, 'parity') ?? '') }));
    const location = String(get(row, 'location') ?? '').trim().slice(0, 80);
    const note = String(get(row, 'note') ?? '').trim().slice(0, 500);
    const base = { kind, title, location, note, startTime, endTime };

    const days = daysCell ? parseDays(daysCell) : null;
    if (daysCell && !days) return void rows.push(err('tt.imp.err.days', { v: String(daysCell) }));
    const date = parseDate(get(row, 'date'));
    const from = parseDate(get(row, 'from'));
    const to = parseDate(get(row, 'to'));
    if ((get(row, 'date') && !date) || (get(row, 'from') && !from) || (get(row, 'to') && !to)) return void rows.push(err('tt.imp.err.date'));

    if (days) {
      // Lặp hằng tuần: cần khoảng ngày
      const s = from ?? date;
      if (!s || !to) return void rows.push(err('tt.imp.err.range'));
      if (to < s || daysBetween(s, to) > 400) return void rows.push(err('tt.imp.err.range'));
      rows.push({ line, draft: { ...base, repeat: true, weekdays: days, startDate: s, endDate: to, parity } });
    } else {
      // Một buổi: cần ngày
      const d = date ?? from;
      if (!d) return void rows.push(err('tt.imp.err.noDate'));
      rows.push({ line, draft: { ...base, repeat: false, weekdays: [weekday(d)], startDate: d, endDate: d, parity: 'all' } });
    }
  });
  return { rows };
}

/** Mục đã có sẵn trong thời khóa biểu (để nhập lại cùng file không bị nhân đôi) */
export const sameEntry = (a: TtDraft, b: TtDraft | TtEntry) =>
  a.kind === b.kind &&
  fold(a.title) === fold(b.title) &&
  a.startTime === b.startTime &&
  a.endTime === b.endTime &&
  a.startDate === b.startDate &&
  a.endDate === b.endDate &&
  a.repeat === b.repeat &&
  (!a.repeat || (a.parity === b.parity && a.weekdays.join() === b.weekdays.join()));

/** File mẫu (CSV, mở bằng Excel được) */
export function templateCsv(lang: 'vi' | 'en'): string {
  const vi = [
    ['Loại', 'Tên', 'Thứ', 'Từ ngày', 'Đến ngày', 'Ngày', 'Bắt đầu', 'Kết thúc', 'Tuần', 'Địa điểm', 'Ghi chú'],
    ['Lịch học', 'Toán rời rạc', 'T2, T4', '07/09/2026', '20/12/2026', '', '07:30', '09:30', 'Mọi tuần', 'B1-203', ''],
    ['Lịch học', 'Thực hành Cơ sở dữ liệu', 'T6', '07/09/2026', '20/12/2026', '', '13:00', '16:00', 'Tuần lẻ', 'Lab C2', ''],
    ['Lịch thi', 'Thi cuối kỳ Toán rời rạc', '', '', '', '22/12/2026', '08:00', '10:00', '', 'Hội trường A', 'Mang thẻ sinh viên'],
    ['Ca làm', 'Ca sáng quán cà phê', 'T7, CN', '01/12/2026', '31/01/2027', '', '07:00', '11:00', 'Mọi tuần', 'Q.3', ''],
  ];
  const en = [
    ['Type', 'Name', 'Days', 'From', 'Until', 'Date', 'Start', 'End', 'Weeks', 'Location', 'Note'],
    ['Class', 'Discrete maths', 'Mon, Wed', '2026-09-07', '2026-12-20', '', '07:30', '09:30', 'Every week', 'B1-203', ''],
    ['Class', 'Databases lab', 'Fri', '2026-09-07', '2026-12-20', '', '13:00', '16:00', 'Odd weeks', 'Lab C2', ''],
    ['Exam', 'Discrete maths final', '', '', '', '2026-12-22', '08:00', '10:00', '', 'Hall A', 'Bring student card'],
    ['Work', 'Morning shift at the cafe', 'Sat, Sun', '2026-12-01', '2027-01-31', '', '07:00', '11:00', 'Every week', 'District 3', ''],
  ];
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return '﻿' + (lang === 'vi' ? vi : en).map((r) => r.map(q).join(',')).join('\r\n') + '\r\n';
}
