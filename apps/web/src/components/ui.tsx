import {
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600';

export function Button({
  className = '',
  variant = 'primary',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
}) {
  const styles =
    variant === 'primary'
      ? 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-600/50'
      : variant === 'secondary'
        ? 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:text-slate-400'
        : variant === 'danger'
          ? 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 disabled:text-rose-300'
          : 'text-slate-700 hover:bg-slate-100 disabled:text-slate-400';
  return (
    <button
      {...props}
      className={`inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed ${styles} ${focus} ${className}`}
    />
  );
}

const control =
  'w-full rounded-xl border border-slate-300 bg-white px-3.5 text-base text-slate-900 placeholder:text-slate-400';

/**
 * Label, control and hint, wired together for assistive technology.
 *
 * The hint is referenced with aria-describedby rather than nested in the label:
 * inside it, its text would become part of the control's accessible name.
 */
function Labelled({
  label,
  hint,
  inputId,
  children,
}: {
  label: string;
  hint?: string;
  inputId: string;
  children: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-slate-700">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${inputId}-hint`} className="mt-1.5 text-xs text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function Field({
  label,
  hint,
  className = '',
  id,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <Labelled label={label} hint={hint} inputId={inputId}>
      <input
        {...props}
        id={inputId}
        {...(hint ? { 'aria-describedby': `${inputId}-hint` } : {})}
        className={`min-h-11 ${control} ${focus} ${className}`}
      />
    </Labelled>
  );
}

export function TextArea({
  label,
  hint,
  className = '',
  id,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <Labelled label={label} hint={hint} inputId={inputId}>
      <textarea
        {...props}
        id={inputId}
        {...(hint ? { 'aria-describedby': `${inputId}-hint` } : {})}
        className={`py-2.5 ${control} ${focus} ${className}`}
      />
    </Labelled>
  );
}

export function Select({
  label,
  hint,
  className = '',
  id,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label: string; hint?: string }) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <Labelled label={label} hint={hint} inputId={inputId}>
      <select
        {...props}
        id={inputId}
        {...(hint ? { 'aria-describedby': `${inputId}-hint` } : {})}
        className={`min-h-11 ${control} ${focus} ${className}`}
      >
        {children}
      </select>
    </Labelled>
  );
}

/** A small, quiet label for a listing's condition, category or status. */
export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'brand' | 'warn' | 'good' | 'bad';
}) {
  const tones = {
    neutral: 'bg-slate-100 text-slate-700',
    brand: 'bg-brand-50 text-brand-700',
    warn: 'bg-amber-100 text-amber-800',
    good: 'bg-emerald-100 text-emerald-800',
    bad: 'bg-rose-100 text-rose-800',
  };
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

/** Announced to screen readers, so a slow page is not silent. */
export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p role="status" className="py-10 text-center text-sm text-slate-500">
      {label}
    </p>
  );
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      <h2 className="text-base font-semibold text-slate-900">{title}</h2>
      {children ? (
        <p className="mx-auto mt-1.5 max-w-sm text-sm text-slate-600">{children}</p>
      ) : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

/** Error text tied to the form, announced to screen readers when it appears. */
export function FormError({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <p role="alert" className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">
      {children}
    </p>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={`rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8 ${className}`}
    >
      {children}
    </div>
  );
}
