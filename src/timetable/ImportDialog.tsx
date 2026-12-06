/** Nhập thời khóa biểu từ file Excel / CSV: tải file mẫu, chọn file, xem trước từng dòng, rồi nhập một lần */
import { useMemo, useRef, useState, type DragEvent } from 'react';
import { Dialog } from '../components/Social';
import { useT, type TKey } from '../i18n';
import { ApiError } from '../sync/api';
import { toast } from '../toast';
import { draftConflicts, type TtDraft, type TtEntry, type TtKind } from './model';
import { readTableFile, rowsToDrafts, sameEntry, templateCsv, type ImportResult } from './importer';
import { importEntries, ttErrKey, useTimetable } from './store';

const KIND_KEY: Record<TtKind, TKey> = { class: 'tt.kind.class', exam: 'tt.kind.exam', work: 'tt.kind.work' };

type Status = 'ok' | 'exists' | 'dup' | 'error';

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const entries = useTimetable((s) => s.entries);
  const input = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skip, setSkip] = useState<Set<number>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const wd = useMemo(() => {
    const f = new Intl.DateTimeFormat(t.locale, { weekday: 'short' });
    return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, 1 + i)));
  }, [t.locale]);
  const fmtDate = (iso: string) => new Intl.DateTimeFormat(t.locale, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${iso}T00:00:00`));
  const when = (d: TtDraft) =>
    d.repeat
      ? `${d.weekdays.map((i) => wd[i]).join(', ')} · ${d.startTime}–${d.endTime} · ${fmtDate(d.startDate)} → ${fmtDate(d.endDate)}${d.parity !== 'all' ? ` · ${t(d.parity === 'odd' ? 'tt.parity.odd' : 'tt.parity.even')}` : ''}`
      : `${fmtDate(d.startDate)} · ${d.startTime}–${d.endTime}`;

  // Đánh giá từng dòng: lỗi, đã có trong thời khóa biểu, trùng một dòng phía trên, hoặc hợp lệ (kèm số buổi trùng lịch)
  const rows = useMemo(() => {
    if (!result) return [];
    const seen: TtDraft[] = [];
    const marked = result.rows.map((r) => {
      if (!r.draft) return { ...r, status: 'error' as Status, clashes: 0 };
      const status: Status = entries.some((e) => sameEntry(r.draft!, e)) ? 'exists' : seen.some((s) => sameEntry(r.draft!, s)) ? 'dup' : 'ok';
      seen.push(r.draft);
      return { ...r, status, clashes: 0 };
    });
    // Trùng lịch: so với thời khóa biểu hiện có và với các dòng hợp lệ khác trong cùng file
    const fromFile: TtEntry[] = marked.filter((r) => r.status === 'ok').map((r) => ({ ...r.draft!, id: `__row_${r.line}` }));
    return marked.map((r) =>
      r.status === 'ok' ? { ...r, clashes: draftConflicts(r.draft!, [...entries, ...fromFile], `__row_${r.line}`).length } : r,
    );
  }, [result, entries]);
  const chosen = rows.filter((r) => r.status === 'ok' && !skip.has(r.line));
  const count = (s: Status) => rows.filter((r) => r.status === s).length;

  const load = async (f: File) => {
    setError(null);
    setResult(null);
    setSkip(new Set());
    try {
      const table = await readTableFile(f);
      const r = rowsToDrafts(table);
      setFileName(f.name);
      if (r.noHeader) setError(t('tt.imp.noHeader'));
      else if (!r.rows.length) setError(t('tt.imp.empty'));
      else setResult(r);
    } catch (e) {
      setFileName(f.name);
      setError(t(e instanceof Error && e.message === 'bad_type' ? 'tt.imp.badType' : 'tt.imp.readFail'));
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files[0];
    if (f) void load(f);
  };

  const downloadTemplate = () => {
    const blob = new Blob([templateCsv(t.lang === 'vi' ? 'vi' : 'en')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = t('tt.imp.templateName');
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const submit = async () => {
    if (!chosen.length) return;
    setBusy(true);
    setError(null);
    try {
      await importEntries(chosen.map((r) => r.draft!));
      toast.success('tt.imp.done', { n: chosen.length });
      onClose();
    } catch (e) {
      const index = e instanceof ApiError ? (e.data as { index?: unknown } | undefined)?.index : undefined;
      const msg = t(ttErrKey(e));
      setError(typeof index === 'number' && chosen[index] ? t('tt.imp.atLine', { line: chosen[index].line, msg }) : msg);
      setBusy(false);
    }
  };

  const toggle = (line: number) =>
    setSkip((prev) => {
      const next = new Set(prev);
      if (next.has(line)) next.delete(line);
      else next.add(line);
      return next;
    });

  return (
    <Dialog title={t('tt.imp.title')} onClose={onClose}>
      <div className="project-form tt-imp">
        <ol className="tt-imp-steps">
          <li>
            <span>{t('tt.imp.step1')}</span>
            <button type="button" className="btn ghost sm" onClick={downloadTemplate}>
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13.5h10" />
              </svg>
              {t('tt.imp.template')}
            </button>
          </li>
          <li>{t('tt.imp.step2')}</li>
        </ol>

        <input
          ref={input}
          type="file"
          accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void load(f);
          }}
        />
        {!result ? (
          <button
            type="button"
            className={`tt-drop${dragOver ? ' is-over' : ''}`}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={onDrop}
          >
            <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8zM14 3v5h5M9 13h6M9 17h6M9 9h2" />
            </svg>
            <b>{fileName && error ? fileName : t('tt.imp.drop')}</b>
            <small>{t('tt.imp.columns')}</small>
          </button>
        ) : (
          <>
            <div className="tt-imp-head">
              <span className="tt-imp-file">{t('tt.imp.file', { name: fileName ?? '' })}</span>
              <button type="button" className="btn ghost sm" onClick={() => input.current?.click()}>
                {t('tt.imp.other')}
              </button>
            </div>
            <div className="tt-imp-sum">
              <span className="is-ok">{t('tt.imp.sumOk', { n: count('ok') })}</span>
              {count('error') > 0 && <span className="is-err">{t('tt.imp.sumErr', { n: count('error') })}</span>}
              {count('exists') + count('dup') > 0 && <span className="is-skip">{t('tt.imp.sumExists', { n: count('exists') + count('dup') })}</span>}
            </div>
            <ul className="tt-imp-rows">
              {rows.map((r) => (
                <li key={r.line} className={`is-${r.status}`}>
                  <input
                    type="checkbox"
                    aria-label={t('tt.imp.line', { n: r.line })}
                    disabled={r.status !== 'ok'}
                    checked={r.status === 'ok' && !skip.has(r.line)}
                    onChange={() => toggle(r.line)}
                  />
                  <span className="tt-imp-line">{t('tt.imp.line', { n: r.line })}</span>
                  {r.draft ? (
                    <span className="tt-imp-main">
                      <b>
                        <i className={`tt-imp-dot is-${r.draft.kind}`} aria-hidden="true" />
                        {r.draft.title}
                        <small>{t(KIND_KEY[r.draft.kind])}</small>
                      </b>
                      <small>
                        {when(r.draft)}
                        {r.draft.location ? ` · ${r.draft.location}` : ''}
                      </small>
                    </span>
                  ) : (
                    <span className="tt-imp-main">
                      <small className="tt-imp-err">{t(r.error!.key, r.error!.vars)}</small>
                    </span>
                  )}
                  <span className={`tt-imp-badge is-${r.status}${r.clashes ? ' has-clash' : ''}`}>
                    {r.status === 'error'
                      ? t('tt.imp.bad')
                      : r.status === 'exists'
                        ? t('tt.imp.exists')
                        : r.status === 'dup'
                          ? t('tt.imp.dup')
                          : r.clashes
                            ? t('tt.imp.clash', { n: r.clashes })
                            : t('tt.imp.ok')}
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}

        {error && <small className="error">{error}</small>}

        <footer className="modal-foot">
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose}>
            {t('modal.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={busy || chosen.length === 0} onClick={() => void submit()}>
            {t('tt.imp.submit', { n: chosen.length })}
          </button>
        </footer>
      </div>
    </Dialog>
  );
}
