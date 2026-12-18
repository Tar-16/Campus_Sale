import {
  useEffect,
  useId,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import { Link, type LinkProps } from 'react-router';

const focus =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600';

type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost';
type ButtonSize = 'md' | 'sm';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 disabled:bg-brand-600/50',
  secondary:
    'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:text-slate-400',
  danger: 'border border-rose-200 bg-white text-rose-700 hover:bg-rose-50 disabled:text-rose-300',
  ghost: 'text-slate-700 hover:bg-slate-100 disabled:text-slate-400',
};
const BUTTON_SIZES: Record<ButtonSize, string> = {
  // 44px tall: a comfortable thumb target.
  md: 'min-h-11 px-4 text-sm',
  sm: 'min-h-9 px-3 text-xs',
};

const buttonClass = (variant: ButtonVariant, size: ButtonSize, className: string) =>
  `inline-flex items-center justify-center rounded-xl text-center font-semibold transition-colors disabled:cursor-not-allowed ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${focus} ${className}`;

export function Button({
  className = '',
  variant = 'primary',
  size = 'md',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return <button {...props} className={buttonClass(variant, size, className)} />;
}

/** A link that looks like a button: for going somewhere, not for doing something. */
export function ButtonLink({
  className = '',
  variant = 'primary',
  size = 'md',
  ...props
}: LinkProps & { className?: string; variant?: ButtonVariant; size?: ButtonSize }) {
  return <Link {...props} className={buttonClass(variant, size, className)} />;
}

/** An inline link in running text or next to a label. */
export function TextLink({ className = '', ...props }: LinkProps & { className?: string }) {
  return (
    <Link
      {...props}
      className={`rounded font-medium text-brand-700 hover:underline ${focus} ${className}`}
    />
  );
}

const PAGE_WIDTHS = { full: '', reading: 'mx-auto max-w-2xl', narrow: 'mx-auto max-w-md' };

/** The vertical rhythm of every page, at one of three widths. */
export function Page({
  width = 'full',
  children,
}: {
  width?: keyof typeof PAGE_WIDTHS;
  children: ReactNode;
}) {
  return <div className={`space-y-6 ${PAGE_WIDTHS[width]}`}>{children}</div>;
}

/** The page's one h1, with an optional way back, summary line and main action. */
export function PageHeader({
  title,
  titleSuffix,
  description,
  back,
  action,
}: {
  title: string;
  titleSuffix?: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  action?: ReactNode;
}) {
  useDocumentTitle(title);
  return (
    <div className="space-y-2">
      {back ? (
        <TextLink to={back.to} className="inline-block text-sm">
          ← {back.label}
        </TextLink>
      ) : null}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight break-words text-slate-900">
            {title}
            {titleSuffix}
          </h1>
          {description ? <div className="mt-1 text-sm text-slate-600">{description}</div> : null}
        </div>
        {action}
      </div>
    </div>
  );
}

/** Names the browser tab after the page. */
export function useDocumentTitle(title: string) {
  useEffect(() => {
    document.title = `${title} · Campus Sale`;
    return () => {
      document.title = 'Campus Sale';
    };
  }, [title]);
}

export function SectionTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-semibold text-slate-900">{children}</h2>;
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

/** A page or list that failed to load, with a way to try again. */
export function ErrorState({ title, onRetry }: { title: string; onRetry: () => unknown }) {
  return (
    <EmptyState
      title={title}
      action={
        <Button variant="secondary" onClick={() => void onRetry()}>
          Try again
        </Button>
      }
    >
      The server did not answer as expected. Check your connection and try again.
    </EmptyState>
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

const CARD_PADDING = { none: '', sm: 'p-4', md: 'p-5 sm:p-6' };

/** The one panel style. Lists that draw their own rows use padding="none". */
export function Card({
  children,
  padding = 'md',
  className = '',
}: {
  children: ReactNode;
  padding?: keyof typeof CARD_PADDING;
  className?: string;
}) {
  return (
    <div
      className={`rounded-2xl border border-slate-200 bg-white shadow-sm ${CARD_PADDING[padding]} ${className}`}
    >
      {children}
    </div>
  );
}
