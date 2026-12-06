/**
 * Thời khóa biểu cá nhân: lịch học, lịch thi, ca làm. Mỗi người chỉ đọc / sửa lịch của chính mình.
 * Kiểm tra trùng giờ làm ở trình duyệt (cần thấy cả tuần cùng lúc); máy chủ chỉ kiểm tra dữ liệu hợp lệ.
 */
import { db, tx } from './db.js';
import { HttpError } from './http.js';

export type TtKind = 'class' | 'exam' | 'work';
export type TtParity = 'all' | 'odd' | 'even';

export interface TtEntry {
  id: string;
  kind: TtKind;
  title: string;
  location: string;
  note: string;
  repeat: boolean;
  weekdays: number[];
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  parity: TtParity;
}

const COLS = `id, kind, title, location, note, repeat, weekdays, start_date as "startDate", end_date as "endDate",
  start_time as "startTime", end_time as "endTime", parity`;
const MAX_ENTRIES = 500;
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function bad(code: string): never {
  throw new HttpError(400, code);
}

function text(v: unknown, max: number, required = false): string {
  const s = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (required && !s) bad('tt_title');
  if (s.length > max) bad(required ? 'tt_title' : 'tt_text');
  return s;
}

function date(v: unknown): string {
  if (typeof v !== 'string' || !DATE_RE.test(v)) bad('tt_date');
  const d = new Date(`${v}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) bad('tt_date');
  return v;
}

const dayNo = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/** Đọc và kiểm tra một mục từ body của request */
export function readEntry(body: unknown): Omit<TtEntry, 'id'> {
  const b = (body ?? {}) as Record<string, unknown>;
  const kind = b.kind;
  if (kind !== 'class' && kind !== 'exam' && kind !== 'work') bad('tt_kind');
  const title = text(b.title, 80, true);
  const location = text(b.location, 80);
  const note = typeof b.note === 'string' ? b.note.trim() : '';
  if (note.length > 500) bad('tt_text');
  const startTime = typeof b.startTime === 'string' && TIME_RE.test(b.startTime) ? b.startTime : bad('tt_time');
  const endTime = typeof b.endTime === 'string' && TIME_RE.test(b.endTime) ? b.endTime : bad('tt_time');
  if (endTime <= startTime) bad('tt_time');
  const repeat = b.repeat === true;
  const startDate = date(b.startDate);
  if (!repeat) return { kind, title, location, note, repeat, weekdays: [], startDate, endDate: startDate, startTime, endTime, parity: 'all' };

  const endDate = date(b.endDate);
  if (endDate < startDate) bad('tt_range');
  // Tối đa khoảng một năm học, tránh lặp vô hạn
  if (dayNo(endDate) - dayNo(startDate) > 400) bad('tt_range');
  const raw = Array.isArray(b.weekdays) ? b.weekdays : [];
  const weekdays = [...new Set(raw.filter((x): x is number => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 6))].sort();
  if (!weekdays.length || weekdays.length !== raw.length) bad('tt_weekdays');
  const parity = b.parity === 'odd' || b.parity === 'even' ? b.parity : 'all';
  return { kind, title, location, note, repeat, weekdays, startDate, endDate, startTime, endTime, parity };
}

export async function listTimetable(me: string): Promise<TtEntry[]> {
  const { rows } = await db().query<TtEntry>(`select ${COLS} from timetable_entries where user_id = $1 order by start_date, start_time`, [me]);
  return rows;
}

export async function createEntry(me: string, body: unknown): Promise<TtEntry[]> {
  const e = readEntry(body);
  const { rows } = await db().query<{ n: number }>('select count(*)::int as n from timetable_entries where user_id = $1', [me]);
  if ((rows[0]?.n ?? 0) >= MAX_ENTRIES) bad('tt_limit');
  await db().query(
    `insert into timetable_entries (user_id, kind, title, location, note, repeat, weekdays, start_date, end_date, start_time, end_time, parity)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [me, e.kind, e.title, e.location, e.note, e.repeat, e.weekdays, e.startDate, e.endDate, e.startTime, e.endTime, e.parity],
  );
  return listTimetable(me);
}

export async function updateEntry(me: string, id: string, body: unknown): Promise<TtEntry[]> {
  const e = readEntry(body);
  const { rowCount } = await db().query(
    `update timetable_entries
        set kind = $3, title = $4, location = $5, note = $6, repeat = $7, weekdays = $8, start_date = $9, end_date = $10,
            start_time = $11, end_time = $12, parity = $13, updated_at = now()
      where id = $1 and user_id = $2`,
    [id, me, e.kind, e.title, e.location, e.note, e.repeat, e.weekdays, e.startDate, e.endDate, e.startTime, e.endTime, e.parity],
  );
  if (!rowCount) throw new HttpError(404, 'tt_not_found');
  return listTimetable(me);
}

export async function deleteEntry(me: string, id: string): Promise<TtEntry[]> {
  const { rowCount } = await db().query('delete from timetable_entries where id = $1 and user_id = $2', [id, me]);
  if (!rowCount) throw new HttpError(404, 'tt_not_found');
  return listTimetable(me);
}

/** Số mục tối đa cho một lần nhập file */
const MAX_IMPORT = 300;

/**
 * Nhập nhiều mục một lần (từ file Excel / CSV): kiểm tra hết trước, lưu trong một giao dịch — hoặc lưu tất cả, hoặc không lưu gì.
 * Mục hỏng trả lỗi 400 kèm vị trí (index) để màn hình chỉ ra đúng dòng.
 */
export async function importEntries(me: string, body: unknown): Promise<TtEntry[]> {
  const raw = (body as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_IMPORT) bad('tt_import');
  const items = raw.map((x, index) => {
    try {
      return readEntry(x);
    } catch (e) {
      if (e instanceof HttpError) throw new HttpError(400, e.code, { index });
      throw e;
    }
  });
  await tx(async (c) => {
    const { rows } = await c.query<{ n: number }>('select count(*)::int as n from timetable_entries where user_id = $1', [me]);
    if ((rows[0]?.n ?? 0) + items.length > MAX_ENTRIES) bad('tt_limit');
    for (const e of items)
      await c.query(
        `insert into timetable_entries (user_id, kind, title, location, note, repeat, weekdays, start_date, end_date, start_time, end_time, parity)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [me, e.kind, e.title, e.location, e.note, e.repeat, e.weekdays, e.startDate, e.endDate, e.startTime, e.endTime, e.parity],
      );
  });
  return listTimetable(me);
}
