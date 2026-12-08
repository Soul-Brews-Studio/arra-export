// A stand-in for the Studio's @arra/ui, for the render smoke test only (page-render.test.ts): plain elements.
import type { ReactNode } from 'react';

export const UI = { btn: 'btn', btnPrimary: 'btn-primary', input: 'input', select: 'select', toggle: 'toggle' };
export const PageShell = ({ children }: { children: ReactNode }) => <main data-stub="PageShell">{children}</main>;
export const PageHeader = ({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) => (
  <header data-stub="PageHeader"><h1>{title}</h1><p>{subtitle}</p>{actions}</header>
);
export const Segmented = ({ items, value, label }: { items: Array<{ key: string; label: string }>; value: string; label: string }) => (
  <div role="radiogroup" aria-label={label}>{items.map((i) => <button key={i.key} aria-checked={i.key === value}>{i.label}</button>)}</div>
);
