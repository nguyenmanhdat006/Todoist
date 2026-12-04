/** Popup điền thông tin cho các khung giờ vừa chọn trên lưới, rồi lưu thành lịch học / lịch thi / ca làm */
import { useMemo, useState } from 'react';
import { Dialog } from '../components/Social';
import { useT, type TKey } from '../i18n';
import { toast } from '../toast';
import { addDays, draftConflicts, fmtDur, fromMin, KINDS, mondayOf, runsToDrafts, type Run, type TtKind } from './model';
import { saveEntry, ttErrKey, useTimetable } from './store';

const KIND_KEY: Record<TtKind, TKey> = { class: 'tt.kind.class', exam: 'tt.kind.exam', work: 'tt.kind.work' };
const PH_KEY: Record<TtKind, TKey> = { class: 'tt.ph.class', exam: 'tt.ph.exam', work: 'tt.ph.work' };
/** Mặc định lặp tới: lịch học một học kỳ (15 tuần), còn lại 4 tuần */
const defaultUntil = (kind: TtKind, from: string) => addDays(mondayOf(from), kind === 'class' ? 7 * 15 - 1 : 7 * 4 - 1);

export function SlotsDialog({ runs, onClose, onSaved }: { runs: Run[]; onClose: () => void; onSaved: () => void }) {
  const t = useT();
  const entries = useTimetable((s) => s.entries);
  const first = runs[0]?.date ?? '';
  const [kind, setKind] = useState<TtKind>('work');
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  const [repeat, setRepeat] = useState(false);
  const [until, setUntil] = useState(() => defaultUntil('work', first));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const fmtDate = (iso: string) => new Intl.DateTimeFormat(t.locale, { weekday: 'short', day: '2-digit', month: '2-digit' }).format(new Date(`${iso}T00:00:00`));
  const total = runs.reduce((n, r) => n + r.end - r.start, 0);
  const drafts = useMemo(() => runsToDrafts(runs, { kind, title: title.trim(), location, note }, repeat, until), [runs, kind, title, location, note, repeat, until]);

  // Trùng lịch của từng mục sắp tạo với lịch đã có
  const clashes = useMemo(() => drafts.flatMap((d) => draftConflicts(d, entries)), [drafts, entries]);

  const save = async () => {
    if (!title.trim()) {
      setError(t('tt.err.title'));
      return;
    }
    if (repeat && until < first) {
      setError(t('tt.err.range'));
      return;
    }
    setBusy(true);
    setError(null);
    let done = 0;
    try {
      for (const d of drafts) {
        await saveEntry(d);
        done++;
      }
      toast.success('tt.sel.saved', { n: done });
      onSaved();
    } catch (e) {
      setError(done ? t('tt.sel.partial', { n: done, err: t(ttErrKey(e)) }) : t(ttErrKey(e)));
      setBusy(false);
    }
  };

  return (
    <Dialog title={t('tt.sel.title', { n: runs.length })} onClose={onClose}>
      <form
        className="project-form tt-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="field">
          <span>
            {t('tt.sel.slots')} · {fmtDur(total)}
          </span>
          <div className="tt-runs">
            {runs.map((r) => (
              <span key={`${r.date}-${r.start}`} className="tt-run">
                <b>{fmtDate(r.date)}</b> {fromMin(r.start)}–{fromMin(r.end)}
              </span>
            ))}
          </div>
        </div>

        <div className="tt-kinds" role="radiogroup" aria-label={t('tt.f.kind')}>
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={`tt-kind is-${k}${kind === k ? ' on' : ''}`}
              onClick={() => {
                setKind(k);
                setUntil(defaultUntil(k, first));
              }}
            >
              <i aria-hidden="true" />
              {t(KIND_KEY[k])}
            </button>
          ))}
        </div>

        <label className="field">
          <span>{t('tt.f.title')}</span>
          <input autoFocus maxLength={80} value={title} placeholder={t(PH_KEY[kind])} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="field">
          <span>{t('tt.f.location')}</span>
          <input maxLength={80} value={location} placeholder={t('tt.ph.location')} onChange={(e) => setLocation(e.target.value)} />
        </label>

        <label className="tt-check">
          <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} />
          {t('tt.f.repeat')}
        </label>
        {repeat && (
          <label className="field">
            <span>{t('tt.f.until')}</span>
            <input type="date" value={until} min={first} onChange={(e) => setUntil(e.target.value)} />
            <small className="hint">{t('tt.sel.mergeHint', { n: drafts.length })}</small>
          </label>
        )}

        <label className="field">
          <span>{t('tt.f.note')}</span>
          <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        <div className={`tt-warn${clashes.length ? ' is-bad' : ' is-ok'}`} role="status">
          {clashes.length === 0 ? (
            <strong>{t('tt.warn.ok')}</strong>
          ) : (
            <>
              <strong>{t('tt.warn.title', { n: clashes.length })}</strong>
              <ul>
                {clashes.slice(0, 5).map((c) => {
                  const other = c.a.entry.id === '__draft__' ? c.b : c.a;
                  return (
                    <li key={`${c.date}:${other.key}:${c.from}`}>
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

        {error && <small className="error">{error}</small>}

        <footer className="modal-foot">
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            {t('modal.cancel')}
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            {t('tt.sel.save', { n: drafts.length })}
          </button>
        </footer>
      </form>
    </Dialog>
  );
}
