import type { ReactNode } from 'react';
import { UI } from '@arra/ui';
import { formatBytes } from './format';
import { statusText, type ExportDownloadLink, type ExportProgressState } from './exportJob';
import { EXPORT_FORMATS, type ExportFormat } from './exportModel';

// Markup classes are `ex-*`, defined in export.page.css (the Studio's stylesheet only holds the utilities its own
// sources use). Buttons, inputs, selects and the toggle keep the shared `UI.*` classes from @arra/ui.
export const PRIMARY = UI.btnPrimary;
export const SECONDARY = UI.btn;

export function Section({ title, subtitle, children, className = '' }: { title: string; subtitle?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`ex-section ${className}`} aria-label={title}>
      <h2 className="ex-section-title">{title}</h2>
      {subtitle && <p className="ex-section-sub">{subtitle}</p>}
      <div className="ex-section-body">{children}</div>
    </section>
  );
}

export function FormatPicker({ formats, value, onChange }: { formats: ExportFormat[]; value: ExportFormat; onChange: (f: ExportFormat) => void }) {
  return (
    <div className="ex-formats" role="radiogroup" aria-label="Export format">
      {EXPORT_FORMATS.filter((f) => formats.includes(f.value)).map((f) => (
        <label key={f.value} className={`ex-format ${value === f.value ? 'ex-format-on' : ''}`}>
          <input className="ex-format-radio" type="radio" name="export-format" checked={value === f.value} onChange={() => onChange(f.value)} />
          <span><span className="ex-format-label">{f.label}</span><span className="ex-format-detail">{f.detail}</span></span>
        </label>
      ))}
    </div>
  );
}

export function ProgressCard({ state, link, onRetry }: { state: ExportProgressState; link: ExportDownloadLink | null; onRetry: () => void }) {
  const active = state.status === 'starting' || state.status === 'running';
  const pct = Math.max(0, Math.min(100, state.progress));
  const shown = active || state.status === 'done' ? pct : 0;
  return (
    <Section title="Export progress">
      <div className="ex-progress-head">
        <span className={`ex-pill ex-pill-${state.status}`} aria-live="polite">{statusText(state)}</span>
        {link && state.status === 'done' && (
          <a className={`${PRIMARY} ex-nolink`} href={link.url} download={link.filename}>Download {link.filename}</a>
        )}
        {state.status === 'error' && <button type="button" className={SECONDARY} onClick={onRetry}>Retry</button>}
      </div>
      <div className="ex-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(shown)} aria-valuetext={statusText(state)}>
        <div className={`ex-bar-fill ex-bar-${state.status === 'error' ? 'error' : state.status === 'done' ? 'done' : 'run'}`} style={{ width: `${shown}%` }} />
      </div>
      <dl className="ex-facts">
        <div><dt>Job</dt><dd>{state.jobId ?? 'not started'}</dd></div>
        <div><dt>Size</dt><dd>{state.fileSizeEstimate !== undefined ? formatBytes(state.fileSizeEstimate) : '—'}</dd></div>
        <div><dt>File</dt><dd>{state.filename ?? 'pending'}</dd></div>
      </dl>
      {state.status === 'error' && state.error && <p className="ex-error-text">{state.error}</p>}
    </Section>
  );
}
