/**
 * Trang Thời khóa biểu: lưới tuần gồm lịch học, lịch thi, ca làm; báo trùng giờ; gợi ý giờ trống để đăng ký ca làm.
 */
import { useEffect, useMemo, useState, type CSSProperties, type MouseEvent } from 'react';
import { useT, type TKey } from '../i18n';
import { todayISO } from '../utils';
import { EntryDialog, newDraft } from './EntryDialog';
import {
  addDays,
  findConflicts,
  fmtDur,
  freeSlots,
  fromMin,
  KINDS,
  layoutDay,
  mondayOf,
  occurrences,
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
  const [dialog, setDialog] = useState<DialogState>(null);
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

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(week, i)), [week]);
  const fmtDay = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(t.locale, o).format(new Date(`${iso}T00:00:00`));

  // Mọi buổi trong tuần (để tính trùng lịch và giờ trống) và các buổi đang được hiện theo bộ lọc loại
  const all = useMemo(() => occurrences(entries, days[0], days[6]), [entries, days]);
  const shown = all.filter((o) => prefs.show[o.entry.kind]);
  const conflicts = useMemo(() => findConflicts(all), [all]);
  const clashKeys = useMemo(() => new Set(conflicts.flatMap((c) => [c.a.key, c.b.key])), [conflicts]);
  const st = stats(all);

  const winFrom = toMin(prefs.from);
  const winTo = toMin(prefs.to) > winFrom ? toMin(prefs.to) : winFrom + 60;
  const free = useMemo(
    () => days.map((date) => freeSlots(all.filter((o) => o.date === date), winFrom, winTo, prefs.minLen, prefs.buffer)),
    [days, all, winFrom, winTo, prefs.minLen, prefs.buffer],
  );
  // Chỉ tính giờ trống từ hôm nay trở đi (ngày đã qua không đăng ký ca được nữa)
  const freeTotal = free.reduce((n, list, i) => (days[i] < today ? n : n + list.reduce((m, x) => m + x.end - x.start, 0)), 0);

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

  const openNew = (kind: TtKind, date = days[0] < today && today <= days[6] ? today : days[0], times?: { start: string; end: string }) =>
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
  const weekLabel = `${fmtDay(days[0], { day: '2-digit', month: '2-digit' })} – ${fmtDay(days[6], { day: '2-digit', month: '2-digit', year: 'numeric' })}`;

  return (
    <div className="tt">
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
          <button type="button" className="icon-btn" aria-label={t('tt.prevWeek')} title={t('tt.prevWeek')} onClick={() => setWeek(addDays(week, -7))}>
            ‹
          </button>
          <button type="button" className="btn ghost sm" disabled={week === mondayOf(today)} onClick={() => setWeek(mondayOf(today))}>
            {t('tt.thisWeek')}
          </button>
          <button type="button" className="icon-btn" aria-label={t('tt.nextWeek')} title={t('tt.nextWeek')} onClick={() => setWeek(addDays(week, 7))}>
            ›
          </button>
          <strong className="tt-week">{weekLabel}</strong>
        </div>
        <div className="tt-filters">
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

      <div className="tt-main">
        <div className="tt-grid-wrap">
          <div className="tt-grid" style={{ '--hour': `${HOUR}px` } as CSSProperties}>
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
                  onClick={(e) => onColumnClick(e, date)}
                  title={t('tt.clickToAdd')}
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
                </div>
              );
            })}
          </div>
        </div>

        <aside className="tt-side">
          <section className={`tt-panel${conflicts.length ? ' is-bad' : ''}`}>
            <h2>{t('tt.clash.title')}</h2>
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
            <p className="tt-muted">{t('tt.free.hint')}</p>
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

      {dialog && <EntryDialog key={dialog.id ?? 'new'} initial={dialog.draft} id={dialog.id} onClose={() => setDialog(null)} />}
    </div>
  );
}
