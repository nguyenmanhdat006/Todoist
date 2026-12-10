/**
 * Trang Thời khóa biểu: lưới tuần gồm lịch học, lịch thi, ca làm; báo trùng giờ; gợi ý giờ trống để đăng ký ca làm.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { usePopover } from '../components/Social';
import { useT, type TKey } from '../i18n';
import { todayISO } from '../utils';
import { EntryDialog, newDraft } from './EntryDialog';
import { SlotsDialog } from './SlotsDialog';
import { ImportDialog } from './ImportDialog';
import {
  addDays,
  cellKey,
  countShifts,
  findConflicts,
  shiftStatus,
  SHIFTS,
  workShifts,
  dayParts,
  type Shift,
  groupRuns,
  fmtDur,
  freeSlots,
  fromMin,
  KINDS,
  daysBetween,
  layoutDay,
  monthEnd,
  monthStart,
  mondayOf,
  occurrences,
  shiftMonth,
  stats,
  toMin,
  type Occ,
  type TtDraft,
  type TtEntry,
  type TtKind,
} from './model';
import { loadTimetable, ttErrKey, useTimetable, useTtPrefs } from './store';
import './timetable.css';

const HOUR = 46; // chiều cao một giờ trên lưới (px)
const KIND_KEY: Record<TtKind, TKey> = { class: 'tt.kind.class', exam: 'tt.kind.exam', work: 'tt.kind.work' };
const ADD_KEY: Record<TtKind, TKey> = { class: 'tt.add.class', exam: 'tt.add.exam', work: 'tt.add.work' };
const HINT_KEY: Record<TtKind, TKey> = { class: 'tt.add.classHint', exam: 'tt.add.examHint', work: 'tt.add.workHint' };
/** Mốc giờ cách nhau 30 phút từ 05:00 đến 24:00 cho khung giờ có thể đi làm */
const TIMES = Array.from({ length: 39 }, (_, i) => fromMin(5 * 60 + i * 30));

type DialogState = { draft: TtDraft; id?: string } | null;

function nowMinutes() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

export function TimetablePage() {
  const t = useT();
  const { entries, loaded } = useTimetable();
  const prefs = useTtPrefs();
  const [week, setWeek] = useState(() => mondayOf(todayISO()));
  const [month, setMonth] = useState(() => monthStart(todayISO()));
  const [dialog, setDialog] = useState<DialogState>(null);
  // Chế độ chọn khung giờ: bấm / kéo trên các ô 30 phút, rồi Xác nhận để điền thông tin
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [slotsOpen, setSlotsOpen] = useState(false);
  /** Đang kéo chọn: ô bắt đầu, tô thêm hay bỏ chọn, và các ô đã chọn trước lúc kéo */
  const drag = useRef<{ day: number; min: number; add: boolean; base: Set<string> } | null>(null);
  /** Vùng cuộn của trang, để tự cuộn khi kéo chọn gần mép */
  const scroller = useRef<HTMLDivElement>(null);
  const scrollEl = useRef<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(nowMinutes);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const addRef = usePopover(addOpen, () => setAddOpen(false));
  const today = todayISO();

  useEffect(() => {
    loadTimetable().catch((e) => setError(t(ttErrKey(e))));
  }, [t]);
  useEffect(() => {
    const id = setInterval(() => setNow(nowMinutes()), 60_000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (!selecting) return;
    const up = () => {
      drag.current = null;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !slotsOpen) {
        setSelecting(false);
        setPicked(new Set());
      }
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('keydown', key);
    };
  }, [selecting, slotsOpen]);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const fmtDay = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(t.locale, o).format(new Date(`${iso}T00:00:00`));

  // Chế độ tháng: lưới đủ số tuần chứa cả tháng (bắt đầu từ thứ Hai)
  const isMonth = prefs.mode === 'month';
  const mEnd = monthEnd(month);
  const range = useMemo(() => {
    if (!isMonth) return days;
    const start = mondayOf(month);
    const rows = Math.ceil((daysBetween(start, mEnd) + 1) / 7);
    return Array.from({ length: rows * 7 }, (_, i) => addDays(start, i));
  }, [isMonth, days, month, mEnd]);
  const inScope = (date: string) => !isMonth || (date >= month && date <= mEnd);

  // Mọi buổi trong khoảng đang xem (để tính trùng lịch và giờ trống) và các buổi đang được hiện theo bộ lọc loại
  const all = useMemo(() => occurrences(entries, range[0], range[range.length - 1]), [entries, range]);
  const shown = all.filter((o) => prefs.show[o.entry.kind]);
  const allConflicts = useMemo(() => findConflicts(all), [all]);
  const clashKeys = useMemo(() => new Set(allConflicts.flatMap((c) => [c.a.key, c.b.key])), [allConflicts]);
  // Thống kê và danh sách trùng lịch: chỉ tính ngày thuộc tuần / tháng đang xem
  const conflicts = allConflicts.filter((c) => inScope(c.date));
  const clashDates = new Set(allConflicts.map((c) => c.date));
  const st = stats(all.filter((o) => inScope(o.date)));

  const winFrom = toMin(prefs.from);
  const winTo = toMin(prefs.to) > winFrom ? toMin(prefs.to) : winFrom + 60;
  const free = useMemo(
    () => range.map((date) => freeSlots(all.filter((o) => o.date === date), winFrom, winTo, prefs.minLen, prefs.buffer)),
    [range, all, winFrom, winTo, prefs.minLen, prefs.buffer],
  );
  const freeMin = (i: number) => free[i].reduce((m, x) => m + x.end - x.start, 0);
  // Buổi làm (sáng / chiều / tối) theo từng tuần của khoảng đang xem, so với mục tiêu mỗi tuần
  const shifts = useMemo(() => workShifts(all), [all]);
  // Ô tháng: tô nửa trái (sáng) / nửa phải (chiều) / vạch dưới (tối) theo loại lịch của buổi đó
  const parts = useMemo(() => dayParts(shown), [shown]);
  const weeks = useMemo(() => {
    const out: { from: string; to: string; n: number }[] = [];
    for (let i = 0; i + 6 < range.length; i += 7) out.push({ from: range[i], to: range[i + 6], n: countShifts(shifts, range[i], range[i + 6]) });
    return out;
  }, [range, shifts]);
  const sMin = prefs.shiftMin;
  const sMax = Math.max(prefs.shiftMax, prefs.shiftMin);
  const viewWeek = weeks[0];
  const viewStatus = viewWeek ? shiftStatus(viewWeek.n, sMin, sMax) : 'ok';
  // Chỉ cảnh báo những tuần chưa qua hết (tuần đã qua thì không sửa được nữa)
  const shortWeeks = weeks.filter((w) => w.to >= today && shiftStatus(w.n, sMin, sMax) === 'short');
  const monthShifts = countShifts(shifts, month, mEnd);

  // Khung giờ hiện trên lưới: đủ chứa khung đi làm và mọi buổi trong tuần
  const hStart = Math.max(0, Math.min(Math.floor(winFrom / 60), ...shown.map((o) => Math.floor(o.start / 60))));
  const hEnd = Math.min(24, Math.max(Math.ceil(winTo / 60), ...shown.map((o) => Math.ceil(o.end / 60))));
  const top = (m: number) => ((m - hStart * 60) / 60) * HOUR;

  // Lịch thi sắp tới (60 ngày)
  const exams = useMemo(
    () =>
      occurrences(
        entries.filter((e) => e.kind === 'exam'),
        today,
        addDays(today, 60),
      ).slice(0, 6),
    [entries, today],
  );

  const viewFrom = isMonth ? month : days[0];
  const viewTo = isMonth ? mEnd : days[6];
  const openNew = (kind: TtKind, date = viewFrom <= today && today <= viewTo ? today : viewFrom, times?: { start: string; end: string }) =>
    setDialog({ draft: newDraft(kind, date, times) });
  const openEdit = (e: TtEntry) => {
    const { id, ...draft } = e;
    setDialog({ draft, id });
  };
  // Bấm vào chỗ trống trên lưới: thêm ca làm 2 tiếng bắt đầu từ nửa giờ gần nhất
  const onColumnClick = (e: MouseEvent<HTMLDivElement>, date: string) => {
    if (e.target !== e.currentTarget) return;
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
    const start = Math.min(hStart * 60 + Math.floor(((y / HOUR) * 60) / 30) * 30, 22 * 60);
    openNew('work', date, { start: fromMin(start), end: fromMin(Math.min(start + 120, 23 * 60 + 55)) });
  };

  const occLabel = (o: Occ) => `${o.entry.title} (${fromMin(o.start)}–${fromMin(o.end)})`;
  const weekLabel = isMonth
    ? fmtDay(month, { month: 'long', year: 'numeric' })
    : t('tt.weekOf', { range: `${fmtDay(days[0], { day: 'numeric', month: 'short' })} – ${fmtDay(days[6], { day: 'numeric', month: 'short', year: 'numeric' })}` });
  const isCurrent = isMonth ? month === monthStart(today) : week === mondayOf(today);
  const weekName = week === mondayOf(today) ? t('tt.shift.thisWeek') : t('tt.weekOf', { range: `${fmtDay(days[0], { day: 'numeric', month: 'short' })} – ${fmtDay(days[6], { day: 'numeric', month: 'short' })}` });
  const shortRange = (a: string, b: string) => `${fmtDay(a, { day: 'numeric', month: 'numeric' })} – ${fmtDay(b, { day: 'numeric', month: 'numeric' })}`;
  const SHIFT_KEY: Record<Shift, TKey> = { morning: 'tt.shift.morning', afternoon: 'tt.shift.afternoon', evening: 'tt.shift.evening' };
  const partColor = (k?: TtKind) => (k ? `var(--tt-${k})` : 'transparent');
  const partStyle = (p?: Partial<Record<Shift, TtKind>>) =>
    ({ '--am': partColor(p?.morning), '--pm': partColor(p?.afternoon), '--ev': partColor(p?.evening) }) as CSSProperties;
  const partTitle = (p?: Partial<Record<Shift, TtKind>>) =>
    p
      ? SHIFTS.filter((sh) => p[sh])
          .map((sh) => `${t(SHIFT_KEY[sh])}: ${t(KIND_KEY[p[sh]!])}`)
          .join(' · ')
      : undefined;
  const step = (n: number) => (isMonth ? setMonth(shiftMonth(month, n)) : setWeek(addDays(week, 7 * n)));
  const goToday = () => (isMonth ? setMonth(monthStart(today)) : setWeek(mondayOf(today)));
  // Từ ô ngày trong chế độ tháng: mở tuần chứa ngày đó
  const openWeekOf = (date: string) => {
    setWeek(mondayOf(date));
    prefs.set({ mode: 'week' });
  };
  const setMode = (mode: 'week' | 'month') => {
    // Giữ đúng khoảng thời gian đang xem khi đổi chế độ
    if (mode === 'month') setMonth(monthStart(week <= today && today <= addDays(week, 6) ? today : week));
    else setWeek(mondayOf(month <= today && today <= mEnd ? today : month));
    prefs.set({ mode });
  };

  const runs = useMemo(() => groupRuns(picked), [picked]);
  const startSelect = () => {
    if (isMonth) setMode('week');
    setPicked(new Set());
    setSelecting(true);
  };
  const stopSelect = () => {
    setSelecting(false);
    setPicked(new Set());
    drag.current = null;
  };
  const cellAt = (x: number, y: number) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-cell]')?.dataset.cell ?? null;
  const parseCell = (key: string) => {
    const [date, m] = key.split('|');
    return { day: days.indexOf(date), min: Number(m) };
  };
  // Chọn theo vùng chữ nhật từ ô bắt đầu tới ô đang trỏ: kéo dọc là một khoảng giờ, kéo chéo là cùng khung giờ ở nhiều ngày
  const applyRect = (day: number, min: number) => {
    const g = drag.current;
    if (!g || day < 0) return;
    const next = new Set(g.base);
    for (let d = Math.min(day, g.day); d <= Math.max(day, g.day); d++)
      for (let m = Math.min(min, g.min); m <= Math.max(min, g.min); m += 30) {
        const k = cellKey(days[d], m);
        if (g.add) next.add(k);
        else next.delete(k);
      }
    setPicked(next);
  };
  // Bấm vào ô: chọn / bỏ chọn ô đó; giữ và kéo để chọn cả vùng (cả chuột lẫn cảm ứng)
  const onCellDown = (e: PointerEvent<HTMLDivElement>) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>('[data-cell]')?.dataset.cell;
    if (!key) return;
    e.preventDefault();
    // Giữ nhận sự kiện kéo kể cả khi con trỏ ra ngoài lưới (để tự cuộn)
    e.currentTarget.setPointerCapture(e.pointerId);
    const c = parseCell(key);
    drag.current = { ...c, add: !picked.has(key), base: new Set(picked) };
    // Vùng cuộn thật sự là phần tử cha gần nhất có thể cuộn dọc (tuỳ bố cục trang)
    let el: HTMLElement | null = e.currentTarget.parentElement;
    while (el && !(el.scrollHeight > el.clientHeight && /(auto|scroll)/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    scrollEl.current = el ?? scroller.current;
    applyRect(c.day, c.min);
  };
  const onCellMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    // Kéo tới gần mép trên / dưới vùng xem: tự cuộn để chọn tiếp
    const sc = scrollEl.current;
    const box = sc?.getBoundingClientRect();
    if (box && sc) {
      if (e.clientY > box.bottom - 40) sc.scrollTop += 16;
      else if (e.clientY < box.top + 40) sc.scrollTop -= 16;
    }
    const key = cellAt(e.clientX, e.clientY);
    if (key) {
      const c = parseCell(key);
      applyRect(c.day, c.min);
    }
  };

  return (
    <div className="tt" ref={scroller}>
      <header className="tt-head">
        <div className="tt-titles">
          <h1>{t('tt.title')}</h1>
          <p className="tt-range">{weekLabel}</p>
        </div>
        <div className="tt-actions">
          <button type="button" className={`tt-btn${selecting ? ' is-on' : ''}`} aria-pressed={selecting} onClick={selecting ? stopSelect : startSelect}>
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 11.5h4M11.5 9.5v4" />
            </svg>
            {t(selecting ? 'tt.select.cancel' : 'tt.select')}
          </button>
          <div className="tt-addwrap" ref={addRef}>
            <button type="button" className="tt-btn is-primary" aria-haspopup="menu" aria-expanded={addOpen} onClick={() => setAddOpen((v) => !v)}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
              {t('tt.add')}
              <svg className="tt-caret" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 6.5l4 4 4-4" />
              </svg>
            </button>
            {addOpen && (
              <div className="tt-menu" role="menu">
                {KINDS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    role="menuitem"
                    className={`tt-menu-item is-${k}`}
                    onClick={() => {
                      setAddOpen(false);
                      openNew(k);
                    }}
                  >
                    <i aria-hidden="true" />
                    <span>
                      <b>{t(ADD_KEY[k])}</b>
                      <small>{t(HINT_KEY[k])}</small>
                    </span>
                  </button>
                ))}
                <div className="tt-menu-sep" role="separator" />
                <button
                  type="button"
                  role="menuitem"
                  className="tt-menu-item is-import"
                  onClick={() => {
                    setAddOpen(false);
                    setImportOpen(true);
                  }}
                >
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M9 2H4.5A1.5 1.5 0 003 3.5v9A1.5 1.5 0 004.5 14h7a1.5 1.5 0 001.5-1.5V6zM9 2v4h4M5.5 9h5M5.5 11.5h5" />
                  </svg>
                  <span>
                    <b>{t('tt.imp.menu')}</b>
                    <small>{t('tt.imp.menuHint')}</small>
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="tt-toolbar">
        <div className="tt-nav">
          <div className="tt-seg" role="group" aria-label={t('tt.view')}>
            <button type="button" className={!isMonth ? 'on' : ''} aria-pressed={!isMonth} onClick={() => setMode('week')}>
              {t('tt.view.week')}
            </button>
            <button type="button" className={isMonth ? 'on' : ''} aria-pressed={isMonth} onClick={() => setMode('month')}>
              {t('tt.view.month')}
            </button>
          </div>
          <div className="tt-step">
            <button type="button" aria-label={t(isMonth ? 'tt.prevMonth' : 'tt.prevWeek')} title={t(isMonth ? 'tt.prevMonth' : 'tt.prevWeek')} onClick={() => step(-1)}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M10 3.5L5.5 8l4.5 4.5" />
              </svg>
            </button>
            <button type="button" className="tt-today" disabled={isCurrent} onClick={goToday}>
              {t(isMonth ? 'tt.thisMonth' : 'tt.thisWeek')}
            </button>
            <button type="button" aria-label={t(isMonth ? 'tt.nextMonth' : 'tt.nextWeek')} title={t(isMonth ? 'tt.nextMonth' : 'tt.nextWeek')} onClick={() => step(1)}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 3.5L10.5 8 6 12.5" />
              </svg>
            </button>
          </div>
        </div>
        <div className="tt-legend">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={prefs.show[k]}
              className={`tt-key is-${k}${prefs.show[k] ? '' : ' is-off'}`}
              title={t('tt.toggleKind')}
              onClick={() => prefs.set({ show: { ...prefs.show, [k]: !prefs.show[k] } })}
            >
              <i aria-hidden="true" />
              {t(KIND_KEY[k])}
            </button>
          ))}
          <label className="tt-switch">
            <input type="checkbox" checked={prefs.showFree} onChange={(e) => prefs.set({ showFree: e.target.checked })} />
            <span aria-hidden="true" />
            {t('tt.showFree')}
          </label>
        </div>
      </div>

      <div className="tt-summary">
        <div className="tt-metric is-class">
          <span>{t('tt.stat.class')}</span>
          <b>{fmtDur(st.minutes.class)}</b>
        </div>
        <div className="tt-metric is-work">
          <span>{t('tt.stat.work')}</span>
          <b>{fmtDur(st.minutes.work)}</b>
        </div>
        <div className="tt-metric is-exam">
          <span>{t('tt.stat.exam')}</span>
          <b>{st.exams}</b>
        </div>
        <div className={`tt-metric ${conflicts.length ? 'is-bad' : 'is-ok'}`}>
          <span>{t('tt.stat.clash')}</span>
          <b>{conflicts.length}</b>
        </div>
        {isMonth ? (
          <div className={`tt-metric ${shortWeeks.length ? 'is-warn' : 'is-good'}`}>
            <span>{t('tt.stat.shifts')}</span>
            <b>
              {monthShifts}
              <small>{shortWeeks.length ? t('tt.shift.monthShort', { n: shortWeeks.length }) : t('tt.shift.monthOk')}</small>
            </b>
          </div>
        ) : (
          <div className={`tt-metric ${viewStatus === 'short' ? 'is-warn' : viewStatus === 'over' ? 'is-over' : 'is-good'}`}>
            <span>{t('tt.stat.shifts')}</span>
            <b>
              {viewWeek?.n ?? 0}
              <small>/ {sMin === sMax ? sMin : `${sMin}–${sMax}`}</small>
            </b>
          </div>
        )}
      </div>

      {error && <p className="error">{error}</p>}

      {!isMonth && viewWeek && viewWeek.to >= today && viewStatus !== 'ok' && (
        <div className={`tt-alert is-${viewStatus}`} role="status">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2.2L14.4 13.4H1.6zM8 6.6v3M8 11.6v.1" />
          </svg>
          <span>
            {viewStatus === 'short'
              ? t('tt.shift.short', { week: weekName, n: viewWeek.n, m: sMin - viewWeek.n, min: sMin, max: sMax })
              : t('tt.shift.over', { week: weekName, n: viewWeek.n, max: sMax })}
          </span>
          {viewStatus === 'short' && (
            <button type="button" className="tt-btn" onClick={() => openNew('work')}>
              {t('tt.add.work')}
            </button>
          )}
        </div>
      )}
      {isMonth && shortWeeks.length > 0 && (
        <div className="tt-alert is-short" role="status">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2.2L14.4 13.4H1.6zM8 6.6v3M8 11.6v.1" />
          </svg>
          <span>{t('tt.shift.monthAlert', { n: shortWeeks.length, min: sMin })}</span>
        </div>
      )}

      {selecting && (
        <div className="tt-selbar" role="region" aria-label={t('tt.select')}>
          <span>{picked.size ? t('tt.select.count', { n: runs.length, h: fmtDur(picked.size * 30) }) : t('tt.select.hint')}</span>
          <button type="button" className="tt-btn" disabled={!picked.size} onClick={() => setPicked(new Set())}>
            {t('tt.select.clear')}
          </button>
          <button type="button" className="tt-btn" onClick={stopSelect}>
            {t('tt.select.cancel')}
          </button>
          <button type="button" className="tt-btn is-primary" disabled={!picked.size} onClick={() => setSlotsOpen(true)}>
            {t('tt.select.confirm')}
          </button>
        </div>
      )}

      <div className="tt-main">
        <div className="tt-board">
          {loaded && entries.length === 0 && !selecting && !prefs.hideStart && (
            <div className="tt-start">
              <button type="button" className="tt-start-x" aria-label={t('tt.empty.hide')} title={t('tt.empty.hide')} onClick={() => prefs.set({ hideStart: true })}>
                ✕
              </button>
              <span className="tt-start-ico" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3.5" y="4.5" width="17" height="16" rx="3" />
                  <path d="M3.5 9.5h17M9.5 9.5v11M15 9.5v11M8 2.5v4M16 2.5v4" />
                </svg>
              </span>
              <h2>{t('tt.empty.title')}</h2>
              <p>{t('tt.empty')}</p>
              <div className="tt-start-actions">
                <button type="button" className="tt-btn is-primary" onClick={() => openNew('class')}>
                  {t('tt.add.class')}
                </button>
                <button type="button" className="tt-btn" onClick={() => openNew('exam')}>
                  {t('tt.add.exam')}
                </button>
              </div>
              <button type="button" className="tt-start-link" onClick={() => setImportOpen(true)}>
                {t('tt.imp.orImport')}
              </button>
            </div>
          )}

          {isMonth ? (
            <div className="tt-scroll">
              <div className="tt-month">
                {range.slice(0, 7).map((date) => (
                  <div key={date} className="tt-mhead">
                    {fmtDay(date, { weekday: 'short' })}
                  </div>
                ))}
                {range.map((date, i) => {
                  const occs = shown.filter((o) => o.date === date).sort((a, b) => a.start - b.start);
                  const out = date < month || date > mEnd;
                  const exam = occs.some((o) => o.entry.kind === 'exam');
                  const clash = clashDates.has(date);
                  const freeToday = date >= today && !out ? freeMin(i) : 0;
                  return (
                    <div
                      key={date}
                      className={`tt-mcell${out ? ' is-out' : ''}${date < today ? ' is-past' : ''}${date === today ? ' is-today' : ''}${exam ? ' has-exam' : ''}${clash ? ' has-clash' : ''}`}
                      style={partStyle(parts.get(date))}
                      title={partTitle(parts.get(date))}
                    >
                      <div className="tt-mtop">
                        <button type="button" className="tt-mday" title={t('tt.openWeek')} onClick={() => openWeekOf(date)}>
                          {fmtDay(date, { day: 'numeric' })}
                        </button>
                        {clash && (
                          <span className="tt-mflag" title={t('tt.clashTag')}>
                            {t('tt.clashTag')}
                          </span>
                        )}
                      </div>
                      <div className="tt-mlist">
                        {occs.slice(0, 3).map((o) => (
                          <button
                            key={o.key}
                            type="button"
                            className={`tt-mocc is-${o.entry.kind}${clashKeys.has(o.key) ? ' is-clash' : ''}`}
                            title={`${t(KIND_KEY[o.entry.kind])}: ${occLabel(o)}${o.entry.location ? ` · ${o.entry.location}` : ''}`}
                            onClick={() => openEdit(o.entry)}
                          >
                            <i aria-hidden="true" />
                            <b>
                              {fromMin(o.start)}–{fromMin(o.end)}
                            </b>
                            <span>{o.entry.title}</span>
                          </button>
                        ))}
                        {occs.length > 3 && (
                          <button type="button" className="tt-mmore" onClick={() => openWeekOf(date)}>
                            {t('tt.more', { n: occs.length - 3 })}
                          </button>
                        )}
                      </div>
                      {prefs.showFree && freeToday > 0 && (
                        <button
                          type="button"
                          className="tt-mfree"
                          title={t('tt.free.add', { time: free[i].map((x) => `${fromMin(x.start)}–${fromMin(x.end)}`).join(', ') })}
                          onClick={() => openNew('work', date, { start: fromMin(free[i][0].start), end: fromMin(free[i][0].end) })}
                        >
                          {t('tt.dayFree', { h: fmtDur(freeToday) })}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="tt-mlegend">
                <span className="tt-mlegend-cell" aria-hidden="true">
                  <i className="is-am" />
                  <i className="is-pm" />
                </span>
                <span>{t('tt.legend.halves')}</span>
                <span className="tt-mlegend-keys">
                  {KINDS.map((k) => (
                    <span key={k} className={`is-${k}`}>
                      <i aria-hidden="true" />
                      {t(KIND_KEY[k])}
                    </span>
                  ))}
                </span>
              </div>
            </div>
          ) : (
            <div className="tt-scroll">
              <div
                className={`tt-grid${selecting ? ' is-selecting' : ''}`}
                style={{ '--hour': `${HOUR}px` } as CSSProperties}
                onPointerDown={selecting ? onCellDown : undefined}
                onPointerMove={selecting ? onCellMove : undefined}
              >
                <div className="tt-corner" />
                {days.map((date) => (
                  <div key={date} className={`tt-dayhead${date === today ? ' is-today' : ''}${date < today ? ' is-past' : ''}`}>
                    <span>{fmtDay(date, { weekday: 'short' })}</span>
                    <b>{fmtDay(date, { day: 'numeric' })}</b>
                  </div>
                ))}

                <div className="tt-hours" style={{ height: (hEnd - hStart) * HOUR }}>
                  {Array.from({ length: hEnd - hStart }, (_, i) => (
                    <span key={i} style={{ top: i * HOUR }}>
                      {fromMin((hStart + i) * 60)}
                    </span>
                  ))}
                </div>
                {days.map((date, di) => {
                  const dayOccs = shown.filter((o) => o.date === date);
                  const lay = layoutDay(dayOccs);
                  return (
                    <div
                      key={date}
                      className={`tt-col${date === today ? ' is-today' : ''}${date < today ? ' is-past' : ''}`}
                      style={{ height: (hEnd - hStart) * HOUR }}
                      onClick={selecting ? undefined : (e) => onColumnClick(e, date)}
                      title={selecting ? undefined : t('tt.clickToAdd')}
                    >
                      {prefs.showFree &&
                        date >= today &&
                        free[di].map((s) => (
                          <button
                            key={s.start}
                            type="button"
                            className="tt-free"
                            style={{ top: top(s.start) + 2, height: top(s.end) - top(s.start) - 4 }}
                            title={t('tt.free.add', { time: `${fromMin(s.start)}–${fromMin(s.end)}` })}
                            onClick={() => openNew('work', date, { start: fromMin(s.start), end: fromMin(s.end) })}
                          >
                            <span>
                              + {fromMin(s.start)}–{fromMin(s.end)}
                            </span>
                          </button>
                        ))}
                      {dayOccs.map((o) => {
                        const l = lay.get(o.key)!;
                        const clash = clashKeys.has(o.key);
                        const h = top(o.end) - top(o.start);
                        return (
                          <button
                            key={o.key}
                            type="button"
                            className={`tt-block is-${o.entry.kind}${clash ? ' is-clash' : ''}${h < 34 ? ' is-short' : ''}`}
                            style={{ top: top(o.start) + 1, height: Math.max(h - 2, 18), left: `calc(${(l.lane / l.lanes) * 100}% + 3px)`, width: `calc(${100 / l.lanes}% - 6px)` }}
                            title={`${t(KIND_KEY[o.entry.kind])}: ${occLabel(o)}${o.entry.location ? ` · ${o.entry.location}` : ''}${clash ? ` · ${t('tt.clashTag')}` : ''}`}
                            onClick={() => openEdit(o.entry)}
                          >
                            <strong>{o.entry.title}</strong>
                            <small>
                              {fromMin(o.start)}–{fromMin(o.end)}
                              {o.entry.location ? ` · ${o.entry.location}` : ''}
                            </small>
                            {clash && <em className="tt-clash-tag">{t('tt.clashTag')}</em>}
                          </button>
                        );
                      })}
                      {date === today && now >= hStart * 60 && now <= hEnd * 60 && <div className="tt-now" style={{ top: top(now) }} aria-hidden="true" />}
                      {selecting && (
                        <div className="tt-cells">
                          {Array.from({ length: (hEnd - hStart) * 2 }, (_, i) => {
                            const m = hStart * 60 + i * 30;
                            const k = cellKey(date, m);
                            return (
                              <div
                                key={m}
                                data-cell={k}
                                className={`tt-cell${picked.has(k) ? ' on' : ''}${m % 60 ? ' is-half' : ''}`}
                                style={{ top: (i * HOUR) / 2, height: HOUR / 2 }}
                                title={`${fromMin(m)}–${fromMin(Math.min(m + 30, 24 * 60 - 1))}`}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <aside className="tt-side">
          <section className={`tt-card tt-shifts${(isMonth ? shortWeeks.length : viewStatus === 'short' && viewWeek && viewWeek.to >= today) ? ' is-warn' : ''}`}>
            <header>
              <h2>{t(isMonth ? 'tt.shift.titleMonth' : 'tt.shift.title')}</h2>
              {!isMonth && viewWeek && (
                <span className={`tt-badge is-${viewStatus}`}>
                  {viewWeek.n}/{sMin === sMax ? sMin : `${sMin}–${sMax}`}
                </span>
              )}
            </header>
            {!isMonth && viewWeek ? (
              <>
                <div className="tt-meter" role="img" aria-label={t('tt.shift.meter', { n: viewWeek.n, min: sMin, max: sMax })}>
                  {Array.from({ length: Math.max(sMax, viewWeek.n) }, (_, i) => (
                    <i key={i} className={`${i < viewWeek.n ? 'on' : ''}${i === sMin - 1 ? ' is-min' : ''}${i >= sMax ? ' is-extra' : ''}`} />
                  ))}
                </div>
                <ul className="tt-shiftdays">
                  {days.map((date) => {
                    const set = shifts.get(date);
                    return (
                      <li key={date} className={date < today ? 'is-past' : ''}>
                        <span className="tt-fday">
                          {fmtDay(date, { weekday: 'short' })} {fmtDay(date, { day: 'numeric', month: 'numeric' })}
                        </span>
                        <span className="tt-shiftchips">
                          {SHIFTS.map((sh) => (
                            <span key={sh} className={`tt-shiftchip${set?.has(sh) ? ' on' : ''}`}>
                              {t(SHIFT_KEY[sh])}
                            </span>
                          ))}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </>
            ) : (
              <ul className="tt-weeks">
                {weeks.map((w) => {
                  const st2 = shiftStatus(w.n, sMin, sMax);
                  return (
                    <li key={w.from} className={`is-${st2}${w.to < today ? ' is-past' : ''}`}>
                      <button type="button" onClick={() => openWeekOf(w.from)}>
                        <span>{shortRange(w.from, w.to)}</span>
                        <b>{t('tt.shift.count', { n: w.n })}</b>
                        <i aria-hidden="true">{st2 === 'short' ? '!' : st2 === 'over' ? '↑' : '✓'}</i>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="tt-target">
              <span>{t('tt.shift.target')}</span>
              <select value={sMin} aria-label={t('tt.shift.targetMin')} onChange={(e) => prefs.set({ shiftMin: Number(e.target.value), shiftMax: Math.max(Number(e.target.value), prefs.shiftMax) })}>
                {Array.from({ length: 14 }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <span>–</span>
              <select value={sMax} aria-label={t('tt.shift.targetMax')} onChange={(e) => prefs.set({ shiftMax: Number(e.target.value) })}>
                {Array.from({ length: 21 - sMin + 1 }, (_, i) => i + sMin).map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
              <span>{t('tt.shift.perWeek')}</span>
            </div>
            <p className="tt-muted">{t('tt.shift.rule')}</p>
          </section>

          <section className={`tt-card${conflicts.length ? ' is-bad' : ''}`}>
            <header>
              <h2>{t(isMonth ? 'tt.clash.titleMonth' : 'tt.clash.title')}</h2>
              {conflicts.length > 0 && <span className="tt-badge is-bad">{conflicts.length}</span>}
            </header>
            {conflicts.length === 0 ? (
              <p className="tt-okline">
                <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="8" cy="8" r="6.2" />
                  <path d="M5.4 8.2l1.8 1.8 3.4-3.6" />
                </svg>
                {t('tt.clash.none')}
              </p>
            ) : (
              <ul className="tt-items">
                {conflicts.map((c) => {
                  const work = c.a.entry.kind === 'work' ? c.a : c.b;
                  const other = work === c.a ? c.b : c.a;
                  return (
                    <li key={`${c.a.key}|${c.b.key}`}>
                      <button type="button" onClick={() => openEdit(work.entry)}>
                        <span className="tt-datebox">
                          <small>{fmtDay(c.date, { weekday: 'short' })}</small>
                          <b>{fmtDay(c.date, { day: 'numeric' })}</b>
                        </span>
                        <span className="tt-itemtext">
                          <b>{work.entry.title}</b>
                          <small>{t('tt.clash.with', { b: occLabel(other) })}</small>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="tt-card">
            <header>
              <h2>{t('tt.free.title')}</h2>
            </header>
            <div className="tt-prefs">
              <label>
                <span>{t('tt.free.from')}</span>
                <select value={prefs.from} onChange={(e) => prefs.set({ from: e.target.value })}>
                  {TIMES.slice(0, -1).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('tt.free.to')}</span>
                <select value={prefs.to} onChange={(e) => prefs.set({ to: e.target.value })}>
                  {TIMES.slice(1).map((v) => (
                    <option key={v} value={v}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('tt.free.min')}</span>
                <select value={prefs.minLen} onChange={(e) => prefs.set({ minLen: Number(e.target.value) })}>
                  {[60, 120, 180, 240, 300].map((m) => (
                    <option key={m} value={m}>
                      {fmtDur(m)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('tt.free.buffer')}</span>
                <select value={prefs.buffer} onChange={(e) => prefs.set({ buffer: Number(e.target.value) })}>
                  {[0, 15, 30, 45, 60].map((m) => (
                    <option key={m} value={m}>
                      {m ? t('tt.minutes', { n: m }) : t('tt.none')}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="tt-muted">{t(isMonth ? 'tt.free.monthHint' : 'tt.free.hint')}</p>
            {!isMonth && (
              <ul className="tt-freelist">
                {days.map((date, di) =>
                  date < today ? null : (
                    <li key={date}>
                      <span className="tt-fday">{fmtDay(date, { weekday: 'short', day: '2-digit', month: '2-digit' })}</span>
                      <span className="tt-slots">
                        {free[di].length === 0 ? (
                          <em>{t('tt.free.none')}</em>
                        ) : (
                          free[di].map((s) => (
                            <button key={s.start} type="button" className="tt-slot" onClick={() => openNew('work', date, { start: fromMin(s.start), end: fromMin(s.end) })}>
                              {fromMin(s.start)}–{fromMin(s.end)}
                            </button>
                          ))
                        )}
                      </span>
                    </li>
                  ),
                )}
                {days[6] < today && <li className="tt-muted">{t('tt.free.pastWeek')}</li>}
              </ul>
            )}
          </section>

          <section className="tt-card">
            <header>
              <h2>{t('tt.exams.title')}</h2>
            </header>
            {exams.length === 0 ? (
              <p className="tt-muted">{t('tt.exams.none')}</p>
            ) : (
              <ul className="tt-items">
                {exams.map((o) => (
                  <li key={o.key}>
                    <button type="button" onClick={() => openEdit(o.entry)}>
                      <span className="tt-datebox is-exam">
                        <small>{fmtDay(o.date, { weekday: 'short' })}</small>
                        <b>{fmtDay(o.date, { day: 'numeric' })}</b>
                      </span>
                      <span className="tt-itemtext">
                        <b>{o.entry.title}</b>
                        <small>
                          {fmtDay(o.date, { day: 'numeric', month: 'short' })} · {fromMin(o.start)}–{fromMin(o.end)}
                          {o.entry.location ? ` · ${o.entry.location}` : ''}
                        </small>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>

      {slotsOpen && (
        <SlotsDialog
          runs={runs}
          onClose={() => setSlotsOpen(false)}
          onSaved={() => {
            setSlotsOpen(false);
            stopSelect();
          }}
        />
      )}
      {importOpen && <ImportDialog onClose={() => setImportOpen(false)} />}
      {dialog && <EntryDialog key={dialog.id ?? 'new'} initial={dialog.draft} id={dialog.id} onClose={() => setDialog(null)} />}
    </div>
  );
}
