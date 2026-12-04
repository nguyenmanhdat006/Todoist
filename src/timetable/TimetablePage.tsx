/**
 * Trang Thời khóa biểu: lưới tuần gồm lịch học, lịch thi, ca làm; báo trùng giờ; gợi ý giờ trống để đăng ký ca làm.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { useT, type TKey } from '../i18n';
import { todayISO } from '../utils';
import { EntryDialog, newDraft } from './EntryDialog';
import { SlotsDialog } from './SlotsDialog';
import {
  addDays,
  cellKey,
  findConflicts,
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
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(nowMinutes);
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
  // Chỉ tính giờ trống từ hôm nay trở đi (ngày đã qua không đăng ký ca được nữa)
  const freeTotal = range.reduce((n, date, i) => (date < today || !inScope(date) ? n : n + freeMin(i)), 0);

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
    : `${fmtDay(days[0], { day: '2-digit', month: '2-digit' })} – ${fmtDay(days[6], { day: '2-digit', month: '2-digit', year: 'numeric' })}`;
  const isCurrent = isMonth ? month === monthStart(today) : week === mondayOf(today);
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
    applyRect(c.day, c.min);
  };
  const onCellMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return;
    // Kéo tới gần mép trên / dưới vùng xem: tự cuộn để chọn tiếp
    const box = scroller.current?.getBoundingClientRect();
    if (box && scroller.current) {
      if (e.clientY > box.bottom - 40) scroller.current.scrollTop += 16;
      else if (e.clientY < box.top + 40) scroller.current.scrollTop -= 16;
    }
    const key = cellAt(e.clientX, e.clientY);
    if (key) {
      const c = parseCell(key);
      applyRect(c.day, c.min);
    }
  };

  return (
    <div className="tt" ref={scroller}>
      <div className="tt-head">
        <h1>{t('tt.title')}</h1>
        <div className="tt-add">
          {KINDS.map((k) => (
            <button key={k} type="button" className={`btn sm tt-add-btn is-${k}`} onClick={() => openNew(k)}>
              <i aria-hidden="true" />
              {t(ADD_KEY[k])}
            </button>
          ))}
        </div>
      </div>

      <div className="tt-bar">
        <div className="tt-nav">
          <div className="tt-mode" role="group" aria-label={t('tt.view')}>
            <button type="button" className={!isMonth ? 'on' : ''} aria-pressed={!isMonth} onClick={() => setMode('week')}>
              {t('tt.view.week')}
            </button>
            <button type="button" className={isMonth ? 'on' : ''} aria-pressed={isMonth} onClick={() => setMode('month')}>
              {t('tt.view.month')}
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label={t(isMonth ? 'tt.prevMonth' : 'tt.prevWeek')}
            title={t(isMonth ? 'tt.prevMonth' : 'tt.prevWeek')}
            onClick={() => step(-1)}
          >
            ‹
          </button>
          <button type="button" className="btn ghost sm" disabled={isCurrent} onClick={goToday}>
            {t(isMonth ? 'tt.thisMonth' : 'tt.thisWeek')}
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t(isMonth ? 'tt.nextMonth' : 'tt.nextWeek')}
            title={t(isMonth ? 'tt.nextMonth' : 'tt.nextWeek')}
            onClick={() => step(1)}
          >
            ›
          </button>
          <strong className="tt-week">{weekLabel}</strong>
        </div>
        <div className="tt-filters">
          <button type="button" className={`btn sm tt-select-btn${selecting ? ' on' : ''}`} aria-pressed={selecting} onClick={selecting ? stopSelect : startSelect}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M2.5 2.5h4v4h-4zM9.5 2.5h4v4h-4zM2.5 9.5h4v4h-4zM9.5 11.5h4M11.5 9.5v4" />
            </svg>
            {t(selecting ? 'tt.select.cancel' : 'tt.select')}
          </button>
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={prefs.show[k]}
              className={`tt-chip is-${k}${prefs.show[k] ? ' on' : ''}`}
              onClick={() => prefs.set({ show: { ...prefs.show, [k]: !prefs.show[k] } })}
            >
              <i aria-hidden="true" />
              {t(KIND_KEY[k])}
            </button>
          ))}
          <button type="button" aria-pressed={prefs.showFree} className={`tt-chip is-free${prefs.showFree ? ' on' : ''}`} onClick={() => prefs.set({ showFree: !prefs.showFree })}>
            <i aria-hidden="true" />
            {t('tt.showFree')}
          </button>
        </div>
      </div>

      <div className="tt-stats">
        <div className="tt-stat is-class">
          <small>{t('tt.stat.class')}</small>
          <b>{fmtDur(st.minutes.class)}</b>
        </div>
        <div className="tt-stat is-work">
          <small>{t('tt.stat.work')}</small>
          <b>{fmtDur(st.minutes.work)}</b>
        </div>
        <div className="tt-stat is-exam">
          <small>{t('tt.stat.exam')}</small>
          <b>{st.exams}</b>
        </div>
        <div className={`tt-stat ${conflicts.length ? 'is-bad' : 'is-good'}`}>
          <small>{t('tt.stat.clash')}</small>
          <b>{conflicts.length}</b>
        </div>
        <div className="tt-stat is-free">
          <small>{t('tt.stat.free')}</small>
          <b>{fmtDur(freeTotal)}</b>
        </div>
      </div>

      {error && <p className="error">{error}</p>}
      {loaded && entries.length === 0 && <p className="tt-empty">{t('tt.empty')}</p>}

      {selecting && (
        <div className="tt-selbar" role="region" aria-label={t('tt.select')}>
          <span>{picked.size ? t('tt.select.count', { n: runs.length, h: fmtDur(picked.size * 30) }) : t('tt.select.hint')}</span>
          <button type="button" className="btn ghost sm" disabled={!picked.size} onClick={() => setPicked(new Set())}>
            {t('tt.select.clear')}
          </button>
          <button type="button" className="btn ghost sm" onClick={stopSelect}>
            {t('tt.select.cancel')}
          </button>
          <button type="button" className="btn primary sm" disabled={!picked.size} onClick={() => setSlotsOpen(true)}>
            {t('tt.select.confirm')}
          </button>
        </div>
      )}

      <div className="tt-main">
        {isMonth ? (
          <div className="tt-grid-wrap">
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
                    className={`tt-mcell${out ? ' is-out' : ''}${date === today ? ' is-today' : ''}${exam ? ' has-exam' : ''}${clash ? ' has-clash' : ''}`}
                  >
                    <div className="tt-mtop">
                      <button type="button" className="tt-mday" title={t('tt.openWeek')} onClick={() => openWeekOf(date)}>
                        {fmtDay(date, { day: 'numeric' })}
                      </button>
                      {clash && (
                        <span className="tt-mflag" title={t('tt.clashTag')}>
                          ⚠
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
                          <b>{fromMin(o.start)}</b>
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
          </div>
        ) : (
        <div className="tt-grid-wrap">
          <div
            className={`tt-grid${selecting ? ' is-selecting' : ''}`}
            style={{ '--hour': `${HOUR}px` } as CSSProperties}
            onPointerDown={selecting ? onCellDown : undefined}
            onPointerMove={selecting ? onCellMove : undefined}
          >
            <div className="tt-corner" />
            {days.map((date) => (
              <div key={date} className={`tt-dayhead${date === today ? ' is-today' : ''}`}>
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
                  className={`tt-col${date === today ? ' is-today' : ''}`}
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
                        style={{ top: top(s.start), height: top(s.end) - top(s.start) }}
                        title={t('tt.free.add', { time: `${fromMin(s.start)}–${fromMin(s.end)}` })}
                        onClick={() => openNew('work', date, { start: fromMin(s.start), end: fromMin(s.end) })}
                      >
                        <span>{fmtDur(s.end - s.start)}</span>
                      </button>
                    ))}
                  {dayOccs.map((o) => {
                    const l = lay.get(o.key)!;
                    const clash = clashKeys.has(o.key);
                    return (
                      <button
                        key={o.key}
                        type="button"
                        className={`tt-block is-${o.entry.kind}${clash ? ' is-clash' : ''}`}
                        style={{ top: top(o.start), height: Math.max(top(o.end) - top(o.start), 20), left: `calc(${(l.lane / l.lanes) * 100}% + 2px)`, width: `calc(${100 / l.lanes}% - 4px)` }}
                        title={`${t(KIND_KEY[o.entry.kind])}: ${occLabel(o)}${o.entry.location ? ` · ${o.entry.location}` : ''}${clash ? ` · ${t('tt.clashTag')}` : ''}`}
                        onClick={() => openEdit(o.entry)}
                      >
                        <strong>
                          {clash && <span aria-hidden="true">⚠ </span>}
                          {o.entry.title}
                        </strong>
                        <small>
                          {fromMin(o.start)}–{fromMin(o.end)}
                          {o.entry.location ? ` · ${o.entry.location}` : ''}
                        </small>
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

        <aside className="tt-side">
          <section className={`tt-panel${conflicts.length ? ' is-bad' : ''}`}>
            <h2>{t(isMonth ? 'tt.clash.titleMonth' : 'tt.clash.title')}</h2>
            {conflicts.length === 0 ? (
              <p className="tt-muted">{t('tt.clash.none')}</p>
            ) : (
              <ul className="tt-list">
                {conflicts.map((c) => {
                  const work = c.a.entry.kind === 'work' ? c.a : c.b;
                  const other = work === c.a ? c.b : c.a;
                  return (
                    <li key={`${c.a.key}|${c.b.key}`}>
                      <button type="button" onClick={() => openEdit(work.entry)}>
                        <b>{fmtDay(c.date, { weekday: 'short', day: '2-digit', month: '2-digit' })}</b>
                        <span>{t('tt.clash.item', { a: occLabel(work), b: occLabel(other) })}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="tt-panel">
            <h2>{t('tt.free.title')}</h2>
            {isMonth && <p className="tt-muted">{t('tt.free.monthHint')}</p>}
            <div className="tt-prefs">
              <label>
                <span>{t('tt.free.window')}</span>
                <span className="tt-prefs-range">
                  <input type="time" step={1800} value={prefs.from} onChange={(e) => e.target.value && prefs.set({ from: e.target.value })} />
                  –
                  <input type="time" step={1800} value={prefs.to} onChange={(e) => e.target.value && prefs.set({ to: e.target.value })} />
                </span>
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
            {!isMonth && <p className="tt-muted">{t('tt.free.hint')}</p>}
            {!isMonth && (
            <ul className="tt-freelist">
              {days.map((date, di) => (
                <li key={date} className={date < today ? 'is-past' : ''}>
                  <b>{fmtDay(date, { weekday: 'short', day: '2-digit', month: '2-digit' })}</b>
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
              ))}
            </ul>
            )}
          </section>

          <section className="tt-panel">
            <h2>{t('tt.exams.title')}</h2>
            {exams.length === 0 ? (
              <p className="tt-muted">{t('tt.exams.none')}</p>
            ) : (
              <ul className="tt-list">
                {exams.map((o) => (
                  <li key={o.key}>
                    <button type="button" onClick={() => openEdit(o.entry)}>
                      <b>{fmtDay(o.date, { weekday: 'short', day: '2-digit', month: '2-digit' })}</b>
                      <span>
                        {occLabel(o)}
                        {o.entry.location ? ` · ${o.entry.location}` : ''}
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
      {dialog && <EntryDialog key={dialog.id ?? 'new'} initial={dialog.draft} id={dialog.id} onClose={() => setDialog(null)} />}
    </div>
  );
}
