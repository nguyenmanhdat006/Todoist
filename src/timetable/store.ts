/** Dữ liệu thời khóa biểu (lấy từ API, không lưu offline) và tuỳ chọn tìm giờ trống (lưu trên máy) */
import { create } from 'zustand';
import type { TKey } from '../i18n';
import { api, ApiError } from '../sync/api';
import type { TtDraft, TtEntry, TtKind } from './model';

interface TtState {
  entries: TtEntry[];
  loaded: boolean;
}

export const useTimetable = create<TtState>(() => ({ entries: [], loaded: false }));

let loading: Promise<void> | null = null;

/** Tải một lần (hoặc tải lại khi force); nhiều chỗ gọi cùng lúc chỉ tạo một yêu cầu */
export function loadTimetable(force = false): Promise<void> {
  if (useTimetable.getState().loaded && !force) return Promise.resolve();
  loading ??= api
    .timetable()
    .then(({ entries }) => useTimetable.setState({ entries, loaded: true }))
    .finally(() => {
      loading = null;
    });
  return loading;
}

export async function saveEntry(draft: TtDraft, id?: string) {
  const { entries } = id ? await api.updateTimetable(id, draft) : await api.addTimetable(draft);
  useTimetable.setState({ entries, loaded: true });
}

/** Lưu nhiều mục một lần (nhập từ file) */
export async function importEntries(drafts: TtDraft[]) {
  const { entries } = await api.importTimetable(drafts);
  useTimetable.setState({ entries, loaded: true });
}

export async function removeEntry(id: string) {
  const { entries } = await api.deleteTimetable(id);
  useTimetable.setState({ entries, loaded: true });
}

/** Lỗi từ máy chủ → câu thông báo */
export function ttErrKey(e: unknown): TKey {
  const code = e instanceof ApiError ? e.code : '';
  const map: Record<string, TKey> = {
    tt_title: 'tt.err.title',
    tt_time: 'tt.err.time',
    tt_weekdays: 'tt.err.days',
    tt_range: 'tt.err.range',
    tt_date: 'tt.err.date',
    tt_limit: 'tt.err.limit',
    tt_import: 'tt.imp.err.tooMany',
  };
  return map[code] ?? 'tt.err.server';
}

/* ---------- tuỳ chọn tìm giờ trống ---------- */

export interface TtPrefs {
  /** Khung giờ có thể đi làm trong ngày */
  from: string;
  to: string;
  /** Khoảng trống ngắn nhất đáng kể (phút) */
  minLen: number;
  /** Thời gian di chuyển chừa trước và sau mỗi buổi (phút) */
  buffer: number;
  showFree: boolean;
  show: Record<TtKind, boolean>;
  /** Xem theo tuần hay theo tháng */
  mode: 'week' | 'month';
  /** Đã tắt thẻ hướng dẫn bắt đầu */
  hideStart: boolean;
  /** Mục tiêu số buổi làm mỗi tuần: ít nhất / nhiều nhất */
  shiftMin: number;
  shiftMax: number;
}

const PREFS_KEY = 'tm-tt';
const DEFAULTS: TtPrefs = { from: '07:00', to: '22:00', minLen: 120, buffer: 30, showFree: true, show: { class: true, exam: true, work: true }, mode: 'week', hideStart: false, shiftMin: 5, shiftMax: 6 };

function readPrefs(): TtPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) ?? 'null');
    if (raw && typeof raw === 'object') return { ...DEFAULTS, ...raw, show: { ...DEFAULTS.show, ...(raw.show ?? {}) } };
  } catch {
    /* bỏ qua */
  }
  return DEFAULTS;
}

export const useTtPrefs = create<TtPrefs & { set: (p: Partial<TtPrefs>) => void }>((set, get) => ({
  ...readPrefs(),
  set: (p) => {
    set(p);
    const { set: _s, ...rest } = { ...get(), ...p };
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(rest));
    } catch {
      /* bỏ qua */
    }
  },
}));
