/**
 * Thời khóa biểu: tính các buổi trong một khoảng ngày, tìm chỗ trùng giờ và giờ trống để đăng ký ca làm.
 * Ngày dạng "YYYY-MM-DD", giờ dạng "HH:MM" (giờ địa phương). Tính trên lịch UTC để không lệch vì múi giờ.
 */

export type TtKind = 'class' | 'exam' | 'work';
export type TtParity = 'all' | 'odd' | 'even';

export interface TtEntry {
  id: string;
  kind: TtKind;
  title: string;
  location: string;
  note: string;
  repeat: boolean;
  /** 0 = thứ Hai … 6 = Chủ nhật */
  weekdays: number[];
  startDate: string;
  endDate: string;
  startTime: string;
  endTime: string;
  parity: TtParity;
}

export type TtDraft = Omit<TtEntry, 'id'>;

/** Một buổi cụ thể của một mục (start, end tính bằng phút từ 0:00) */
export interface Occ {
  key: string;
  entry: TtEntry;
  date: string;
  start: number;
  end: number;
}

export interface Conflict {
  date: string;
  a: Occ;
  b: Occ;
  /** Khoảng thời gian bị trùng */
  from: number;
  to: number;
}

export interface Slot {
  start: number;
  end: number;
}

export const KINDS: TtKind[] = ['class', 'exam', 'work'];

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
export const fromMin = (n: number) => `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
/** 150 → "2h30", 120 → "2h" */
export const fmtDur = (n: number) => `${Math.floor(n / 60)}h${n % 60 ? String(n % 60).padStart(2, '0') : ''}`;

const dayNo = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);
const fromDayNo = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10);

export const addDays = (iso: string, n: number) => fromDayNo(dayNo(iso) + n);
/** 0 = thứ Hai … 6 = Chủ nhật */
export const weekday = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7;
export const mondayOf = (iso: string) => addDays(iso, -weekday(iso));
export const daysBetween = (a: string, b: string) => dayNo(b) - dayNo(a);
/** Ngày đầu tháng chứa iso (dạng YYYY-MM-01) */
export const monthStart = (iso: string) => `${iso.slice(0, 8)}01`;
/** Ngày đầu tháng sau / trước (n = 1 hoặc -1) */
export function shiftMonth(first: string, n: number) {
  const [y, m] = first.split('-').map(Number);
  const k = y * 12 + (m - 1) + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}-01`;
}
export const monthEnd = (first: string) => addDays(shiftMonth(first, 1), -1);

/** Tuần thứ mấy kể từ tuần chứa ngày bắt đầu (tuần đầu là 1) */
export const weekIndex = (start: string, iso: string) => Math.floor(daysBetween(mondayOf(start), mondayOf(iso)) / 7) + 1;

export function occursOn(e: TtDraft, iso: string): boolean {
  if (iso < e.startDate || iso > e.endDate) return false;
  if (!e.repeat) return iso === e.startDate;
  if (!e.weekdays.includes(weekday(iso))) return false;
  if (e.parity === 'all') return true;
  const odd = weekIndex(e.startDate, iso) % 2 === 1;
  return e.parity === 'odd' ? odd : !odd;
}

/** Mọi buổi của các mục trong khoảng [from, to] (tối đa ~1 năm) */
export function occurrences(entries: TtEntry[], from: string, to: string): Occ[] {
  const out: Occ[] = [];
  const n = Math.min(daysBetween(from, to), 400);
  for (let i = 0; i <= n; i++) {
    const date = addDays(from, i);
    for (const e of entries)
      if (occursOn(e, date)) out.push({ key: `${e.id}@${date}`, entry: e, date, start: toMin(e.startTime), end: toMin(e.endTime) });
  }
  return out;
}

/**
 * Hai buổi trùng giờ có phải là vấn đề không: ca làm đè lên giờ học, giờ thi hoặc ca làm khác.
 * Giờ học trùng giờ thi thì không tính (tuần thi thường nghỉ học).
 */
export const clashes = (a: TtKind, b: TtKind) => a === 'work' || b === 'work';

export function findConflicts(occs: Occ[]): Conflict[] {
  const byDate = new Map<string, Occ[]>();
  for (const o of occs) byDate.set(o.date, [...(byDate.get(o.date) ?? []), o]);
  const out: Conflict[] = [];
  for (const [date, list] of byDate) {
    list.sort((x, y) => x.start - y.start);
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (b.start >= a.end) break;
        if (a.entry.id === b.entry.id || !clashes(a.entry.kind, b.entry.kind)) continue;
        out.push({ date, a, b, from: Math.max(a.start, b.start), to: Math.min(a.end, b.end) });
      }
  }
  return out.sort((x, y) => (x.date === y.date ? x.from - y.from : x.date < y.date ? -1 : 1));
}

/**
 * Giờ trống trong một ngày để đi làm: nằm trong khung [from, to], không đụng buổi nào (chừa thêm `buffer` phút
 * trước và sau mỗi buổi để di chuyển), và dài ít nhất `minLen` phút.
 */
export function freeSlots(dayOccs: Occ[], from: number, to: number, minLen: number, buffer = 0): Slot[] {
  const busy = dayOccs
    .map((o) => ({ start: Math.max(from, o.start - buffer), end: Math.min(to, o.end + buffer) }))
    .filter((x) => x.end > x.start)
    .sort((x, y) => x.start - y.start);
  const out: Slot[] = [];
  let cur = from;
  for (const b of busy) {
    if (b.start - cur >= minLen) out.push({ start: cur, end: b.start });
    cur = Math.max(cur, b.end);
  }
  if (to - cur >= minLen) out.push({ start: cur, end: to });
  return out;
}

/** Xếp các buổi chồng giờ trong một ngày thành các làn cạnh nhau (như lịch Google) */
export function layoutDay(dayOccs: Occ[]): Map<string, { lane: number; lanes: number }> {
  const sorted = [...dayOccs].sort((x, y) => x.start - y.start || y.end - x.end);
  const out = new Map<string, { lane: number; lanes: number }>();
  let cluster: Occ[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    for (const o of cluster) out.get(o.key)!.lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };
  for (const o of sorted) {
    if (o.start >= clusterEnd) flush();
    let lane = laneEnds.findIndex((end) => end <= o.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(o.end);
    } else laneEnds[lane] = o.end;
    out.set(o.key, { lane, lanes: 1 });
    cluster.push(o);
    clusterEnd = Math.max(clusterEnd, o.end);
  }
  flush();
  return out;
}

/** Số phút theo từng loại và số buổi thi */
export function stats(occs: Occ[]) {
  const minutes: Record<TtKind, number> = { class: 0, exam: 0, work: 0 };
  let exams = 0;
  for (const o of occs) {
    minutes[o.entry.kind] += o.end - o.start;
    if (o.entry.kind === 'exam') exams++;
  }
  return { minutes, exams };
}

/** Chỗ trùng của một mục đang soạn với các mục khác, trên mọi buổi của nó (dùng cho cảnh báo trong hộp thoại) */
export function draftConflicts(draft: TtDraft, others: TtEntry[], selfId = '__draft__'): Conflict[] {
  const self: TtEntry = { ...draft, id: selfId };
  const rest = others.filter((e) => e.id !== selfId);
  const mine = occurrences([self], draft.startDate, draft.endDate);
  const dates = new Set(mine.map((o) => o.date));
  if (!dates.size) return [];
  const theirs = occurrences(rest, draft.startDate, draft.endDate).filter((o) => dates.has(o.date));
  return findConflicts([...mine, ...theirs]).filter((c) => c.a.entry.id === selfId || c.b.entry.id === selfId);
}

/* ---------- chọn khung giờ bằng ô trên lưới ---------- */

/** Một ô chọn trên lưới: "YYYY-MM-DD|phút bắt đầu" */
export const cellKey = (date: string, min: number) => `${date}|${min}`;

export interface Run {
  date: string;
  start: number;
  end: number;
}

/** Gom các ô liền nhau trong cùng ngày thành từng khung giờ (ô dài `step` phút; giờ kết thúc tối đa 23:59) */
export function groupRuns(keys: Iterable<string>, step = 30): Run[] {
  const byDate = new Map<string, number[]>();
  for (const k of keys) {
    const [date, m] = k.split('|');
    byDate.set(date, [...(byDate.get(date) ?? []), Number(m)]);
  }
  const out: Run[] = [];
  for (const date of [...byDate.keys()].sort()) {
    const mins = [...new Set(byDate.get(date))].sort((a, b) => a - b);
    let start = mins[0];
    let prev = mins[0];
    for (const m of mins.slice(1)) {
      if (m !== prev + step) {
        out.push({ date, start, end: Math.min(prev + step, 24 * 60 - 1) });
        start = m;
      }
      prev = m;
    }
    out.push({ date, start, end: Math.min(prev + step, 24 * 60 - 1) });
  }
  return out;
}

/**
 * Biến các khung đã chọn thành các mục để lưu.
 * Không lặp: mỗi khung một buổi. Lặp hằng tuần: các khung cùng giờ được gộp thành một lịch lặp vào các thứ đó,
 * bắt đầu từ ngày sớm nhất, kéo dài tới `until`.
 */
export function runsToDrafts(runs: Run[], base: Pick<TtDraft, 'kind' | 'title' | 'location' | 'note'>, repeat: boolean, until: string): TtDraft[] {
  if (!repeat)
    return runs.map((r) => ({ ...base, repeat: false, weekdays: [weekday(r.date)], startDate: r.date, endDate: r.date, startTime: fromMin(r.start), endTime: fromMin(r.end), parity: 'all' }));
  const groups = new Map<string, Run[]>();
  for (const r of runs) groups.set(`${r.start}-${r.end}`, [...(groups.get(`${r.start}-${r.end}`) ?? []), r]);
  return [...groups.values()].map((list) => {
    const startDate = list.map((r) => r.date).sort()[0];
    return {
      ...base,
      repeat: true,
      weekdays: [...new Set(list.map((r) => weekday(r.date)))].sort(),
      startDate,
      endDate: until < startDate ? startDate : until,
      startTime: fromMin(list[0].start),
      endTime: fromMin(list[0].end),
      parity: 'all',
    };
  });
}

/* ---------- buổi làm (sáng / chiều / tối) ---------- */

export type Shift = 'morning' | 'afternoon' | 'evening';
export const SHIFTS: Shift[] = ['morning', 'afternoon', 'evening'];
/** Khung của từng buổi (phút trong ngày): sáng trước 12:00, chiều 12:00–18:00, tối sau 18:00 */
export const SHIFT_WINDOW: Record<Shift, [number, number]> = { morning: [0, 12 * 60], afternoon: [12 * 60, 18 * 60], evening: [18 * 60, 24 * 60] };
/** Ca làm phủ ít nhất bấy nhiêu phút trong một buổi thì tính là làm buổi đó */
export const SHIFT_MIN_OVERLAP = 60;

/** Các buổi đi làm của từng ngày (hai ca trong cùng một buổi chỉ tính một buổi) */
export function workShifts(occs: Occ[]): Map<string, Set<Shift>> {
  const out = new Map<string, Set<Shift>>();
  for (const o of occs) {
    if (o.entry.kind !== 'work') continue;
    for (const s of SHIFTS) {
      const [a, b] = SHIFT_WINDOW[s];
      if (Math.min(o.end, b) - Math.max(o.start, a) >= SHIFT_MIN_OVERLAP) {
        const set = out.get(o.date) ?? new Set<Shift>();
        set.add(s);
        out.set(o.date, set);
      }
    }
  }
  return out;
}

/** Tổng số buổi làm từ ngày from tới ngày to (tính cả hai đầu) */
export function countShifts(shifts: Map<string, Set<Shift>>, from: string, to: string): number {
  let n = 0;
  for (const [date, set] of shifts) if (date >= from && date <= to) n += set.size;
  return n;
}

/** Trạng thái so với mục tiêu số buổi mỗi tuần */
export const shiftStatus = (n: number, min: number, max: number): 'short' | 'ok' | 'over' => (n < min ? 'short' : n > max ? 'over' : 'ok');

/** Thứ tự ưu tiên khi một buổi có nhiều loại lịch: thi > làm > học */
const PART_RANK: Record<TtKind, number> = { exam: 3, work: 2, class: 1 };

/** Mỗi ngày: buổi sáng / chiều / tối đang có loại lịch gì (để tô màu theo nửa ô) */
export function dayParts(occs: Occ[]): Map<string, Partial<Record<Shift, TtKind>>> {
  const out = new Map<string, Partial<Record<Shift, TtKind>>>();
  for (const o of occs)
    for (const s of SHIFTS) {
      const [a, b] = SHIFT_WINDOW[s];
      if (Math.min(o.end, b) - Math.max(o.start, a) < SHIFT_MIN_OVERLAP) continue;
      const parts = out.get(o.date) ?? {};
      const cur = parts[s];
      if (!cur || PART_RANK[o.entry.kind] > PART_RANK[cur]) parts[s] = o.entry.kind;
      out.set(o.date, parts);
    }
  return out;
}
