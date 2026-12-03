/** Thêm / sửa một mục thời khóa biểu; báo ngay các buổi bị trùng giờ trước khi lưu */
import { useMemo, useState } from 'react';
import { askConfirm } from '../confirm';
import { Dialog } from '../components/Social';
import { useT, type TKey } from '../i18n';
import { toast } from '../toast';
import { addDays, daysBetween, draftConflicts, fromMin, KINDS, mondayOf, weekday, type TtDraft, type TtKind } from './model';
import { removeEntry, saveEntry, ttErrKey, useTimetable } from './store';

const KIND_KEY: Record<TtKind, TKey> = { class: 'tt.kind.class', exam: 'tt.kind.exam', work: 'tt.kind.work' };
const PH_KEY: Record<TtKind, TKey> = { class: 'tt.ph.class', exam: 'tt.ph.exam', work: 'tt.ph.work' };

/** Bản nháp mặc định cho từng loại, bắt đầu từ ngày `date` */
export function newDraft(kind: TtKind, date: string, times?: { start: string; end: string }): TtDraft {
  const t =
    times ?? (kind === 'work' ? { start: '08:00', end: '12:00' } : kind === 'exam' ? { start: '07:30', end: '09:30' } : { start: '07:30', end: '09:30' });
  return {
    kind,
    title: '',
    location: '',
    note: '',
    repeat: kind === 'class',
    weekdays: [weekday(date)],
    startDate: date,
    // Lịch học mặc định một học kỳ (15 tuần), ca làm lặp lại mặc định 4 tuần
    endDate: addDays(mondayOf(date), kind === 'class' ? 7 * 15 - 1 : 7 * 4 - 1),
    startTime: t.start,
    endTime: t.end,
    parity: 'all',
  };
}

export function EntryDialog({ initial, id, onClose }: { initial: TtDraft; id?: string; onClose: () => void }) {
  const t = useT();
  const entries = useTimetable((s) => s.entries);
  const [d, setD] = useState<TtDraft>(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<TtDraft>) => setD((x) => ({ ...x, ...p }));

  const weekdayNames = useMemo(() => {
    const f = new Intl.DateTimeFormat(t.locale, { weekday: 'short' });
    // 2024-01-01 là thứ Hai
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, 1 + i)));
  }, [t.locale]);
  const fmtDate = (iso: string) => new Intl.DateTimeFormat(t.locale, { weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${iso}T00:00:00`));

  // Kiểm tra giống máy chủ để báo lỗi trước khi gửi
  const problem: TKey | null = !d.title.trim()
    ? 'tt.err.title'
    : !d.startTime || !d.endTime || d.endTime <= d.startTime
      ? 'tt.err.time'
      : !d.startDate || (d.repeat && !d.endDate)
        ? 'tt.err.date'
        : d.repeat && d.weekdays.length === 0
          ? 'tt.err.days'
          : d.repeat && (d.endDate < d.startDate || daysBetween(d.startDate, d.endDate) > 400)
            ? 'tt.err.range'
            : null;

  // Chỗ trùng với các mục khác (chỉ tính khi giờ và ngày hợp lệ)
  const clashes = useMemo(() => {
    if (!d.startTime || !d.endTime || d.endTime <= d.startTime || !d.startDate) return [];
    const draft = d.repeat ? d : { ...d, endDate: d.startDate };
    if (draft.repeat && (draft.endDate < draft.startDate || daysBetween(draft.startDate, draft.endDate) > 400 || !draft.weekdays.length)) return [];
    return draftConflicts(draft, entries, id ?? '__draft__');
  }, [d, entries, id]);

  const submit = async () => {
    if (problem) {
      setError(t(problem));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await saveEntry({ ...d, title: d.title.trim(), endDate: d.repeat ? d.endDate : d.startDate }, id);
      toast.success('tt.saved');
      onClose();
    } catch (e) {
      setError(t(ttErrKey(e)));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!id) return;
    if (!(await askConfirm({ message: t('tt.deleteConfirm', { name: initial.title }), confirmLabel: t('tt.delete'), danger: true }))) return;
    try {
      await removeEntry(id);
      toast.success('tt.deleted');
      onClose();
    } catch (e) {
      setError(t(ttErrKey(e)));
    }
  };

  return (
    <Dialog title={t(id ? 'tt.dlg.edit' : 'tt.dlg.new')} onClose={onClose}>
      <form
        className="project-form tt-form"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="tt-kinds" role="radiogroup" aria-label={t('tt.f.kind')}>
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={d.kind === k}
              className={`tt-kind is-${k}${d.kind === k ? ' on' : ''}`}
              onClick={() => {
                // Mục mới: đổi loại thì đổi luôn mặc định lặp lại và khoảng ngày cho hợp loại đó
                if (id) patch({ kind: k });
                else {
                  const n = newDraft(k, d.startDate, { start: d.startTime, end: d.endTime });
                  patch({ kind: k, repeat: n.repeat, endDate: n.endDate });
                }
              }}
            >
              <i aria-hidden="true" />
              {t(KIND_KEY[k])}
            </button>
          ))}
        </div>

        <label className="field">
          <span>{t('tt.f.title')}</span>
          <input autoFocus maxLength={80} value={d.title} placeholder={t(PH_KEY[d.kind])} onChange={(e) => patch({ title: e.target.value })} />
        </label>

        <div className="tt-row">
          <label className="field">
            <span>{t('tt.f.start')}</span>
            <input type="time" step={300} value={d.startTime} onChange={(e) => patch({ startTime: e.target.value })} />
          </label>
          <label className="field">
            <span>{t('tt.f.end')}</span>
            <input type="time" step={300} value={d.endTime} onChange={(e) => patch({ endTime: e.target.value })} />
          </label>
        </div>

        <label className="tt-check">
          <input type="checkbox" checked={d.repeat} onChange={(e) => patch({ repeat: e.target.checked, weekdays: d.weekdays.length ? d.weekdays : [weekday(d.startDate)] })} />
          {t('tt.f.repeat')}
        </label>

        {d.repeat ? (
          <>
            <div className="field">
              <span>{t('tt.f.days')}</span>
              <div className="tt-days">
                {weekdayNames.map((name, i) => {
                  const on = d.weekdays.includes(i);
                  return (
                    <button
                      key={i}
                      type="button"
                      aria-pressed={on}
                      className={`tt-day${on ? ' on' : ''}`}
                      onClick={() => patch({ weekdays: on ? d.weekdays.filter((x) => x !== i) : [...d.weekdays, i].sort() })}
                    >
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="tt-row">
              <label className="field">
                <span>{t('tt.f.from')}</span>
                <input type="date" value={d.startDate} onChange={(e) => patch({ startDate: e.target.value })} />
              </label>
              <label className="field">
                <span>{t('tt.f.to')}</span>
                <input type="date" value={d.endDate} min={d.startDate} onChange={(e) => patch({ endDate: e.target.value })} />
              </label>
            </div>
            <label className="field">
              <span>{t('tt.f.parity')}</span>
              <select value={d.parity} onChange={(e) => patch({ parity: e.target.value as TtDraft['parity'] })}>
                <option value="all">{t('tt.parity.all')}</option>
                <option value="odd">{t('tt.parity.odd')}</option>
                <option value="even">{t('tt.parity.even')}</option>
              </select>
              {d.parity !== 'all' && <small className="hint">{t('tt.parity.hint')}</small>}
            </label>
          </>
        ) : (
          <label className="field">
            <span>{t('tt.f.date')}</span>
            <input type="date" value={d.startDate} onChange={(e) => patch({ startDate: e.target.value, weekdays: e.target.value ? [weekday(e.target.value)] : d.weekdays })} />
          </label>
        )}

        <div className="tt-row">
          <label className="field">
            <span>{t('tt.f.location')}</span>
            <input maxLength={80} value={d.location} placeholder={t('tt.ph.location')} onChange={(e) => patch({ location: e.target.value })} />
          </label>
        </div>
        <label className="field">
          <span>{t('tt.f.note')}</span>
          <textarea rows={2} maxLength={500} value={d.note} onChange={(e) => patch({ note: e.target.value })} />
        </label>

        {(!problem || problem === 'tt.err.title') && (
          <div className={`tt-warn${clashes.length ? ' is-bad' : ' is-ok'}`} role="status">
            {clashes.length === 0 ? (
              <strong>{t('tt.warn.ok')}</strong>
            ) : (
              <>
                <strong>{t('tt.warn.title', { n: clashes.length })}</strong>
                <ul>
                  {clashes.slice(0, 5).map((c) => {
                    const other = c.a.entry.id === (id ?? '__draft__') ? c.b : c.a;
                    return (
                      <li key={`${c.date}:${other.key}`}>
                        {t('tt.warn.item', { date: fmtDate(c.date), title: other.entry.title, time: `${fromMin(other.start)}–${fromMin(other.end)}` })}
                      </li>
                    );
                  })}
                </ul>
                {clashes.length > 5 && <small>{t('tt.warn.more', { n: clashes.length - 5 })}</small>}
                <small>{t('tt.warn.save')}</small>
              </>
            )}
          </div>
        )}

        {error && <small className="error">{error}</small>}

        <footer className="modal-foot">
          {id && (
            <button type="button" className="btn danger-ghost" onClick={() => void remove()}>
              {t('tt.delete')}
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            {t('modal.cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {t('modal.save')}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
