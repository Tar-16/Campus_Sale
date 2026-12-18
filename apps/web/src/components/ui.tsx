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

/** `accent` is the one red button of a screen; on signed-in pages the header has it. */
type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'danger' | 'ghost';
type ButtonSize = 'md' | 'sm';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'border-ink bg-ink text-paper not-disabled:hover:bg-tabbar',
  accent:
    'border-red bg-red text-white not-disabled:hover:border-red-dark not-disabled:hover:bg-red-dark',
  secondary: 'border-ink text-ink not-disabled:hover:bg-ink not-disabled:hover:text-paper',
  danger: 'border-red text-red not-disabled:hover:bg-red not-disabled:hover:text-white',
  ghost: 'border-transparent text-ink underline-offset-4 not-disabled:hover:underline',
};
const BUTTON_SIZES: Record<ButtonSize, string> = {
  // 46px tall: a comfortable thumb target.
  md: 'min-h-11.5 px-4.5 py-1 text-lg',
  sm: 'min-h-9.5 px-3.5 text-base',
};

const buttonClass = (variant: ButtonVariant, size: ButtonSize, className: string) =>
  `condensed inline-flex cursor-pointer items-center justify-center gap-2 border-2 text-center leading-none tracking-[0.06em] transition-colors disabled:cursor-not-allowed disabled:border-off-line disabled:bg-photo disabled:text-off ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`;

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

const linkClass =
  'font-semibold underline decoration-1 underline-offset-4 hover:text-red disabled:text-off';

/** An inline link in running text or next to a label. */
export function TextLink({ className = '', ...props }: LinkProps & { className?: string }) {
  return <Link {...props} className={`${linkClass} ${className}`} />;
}

/** A button that reads as a link: small actions beside the main ones. */
export function LinkButton({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={`cursor-pointer text-[15px] ${linkClass} ${className}`}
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
  return <div className={`space-y-8 ${PAGE_WIDTHS[width]}`}>{children}</div>;
}

/** The type of a page's h1. */
export const pageTitleClass =
  'condensed text-[40px] leading-none font-extrabold wrap-anywhere sm:text-[52px]';

/** The page's one h1, with an optional way back, badge, summary line and main action. */
export function PageHeader({
  title,
  titleSuffix,
  description,
  back,
  badge,
  action,
}: {
  title: string;
  titleSuffix?: ReactNode;
  description?: ReactNode;
  back?: { to: string; label: string };
  badge?: ReactNode;
  action?: ReactNode;
}) {
  useDocumentTitle(title);
  return (
    <div className="space-y-3.5">
      {back ? (
        <TextLink to={back.to} className="inline-block text-[15px]">
          ← {back.label}
        </TextLink>
      ) : null}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className={pageTitleClass}>
              {title}
              {titleSuffix}
            </h1>
            {badge}
          </div>
          {description ? <div className="mt-1.5 text-sm text-muted">{description}</div> : null}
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
  return <h2 className="condensed text-2xl leading-none font-extrabold">{children}</h2>;
}

/** Every text box and select: white, square, ink border. */
export const controlClass =
  'border-2 border-ink bg-white px-3.5 text-base text-ink placeholder:text-muted disabled:border-off-line disabled:bg-photo disabled:text-off';

/** A select: the same box, with room on the right for the arrow. */
export const selectClass = `select-arrow ${controlClass} pr-9`;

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
      <label htmlFor={inputId} className="field-label mb-1.5 block">
        {label}
      </label>
      {children}
      {hint ? (
        <p id={`${inputId}-hint`} className="mt-1.5 text-[13px] text-muted">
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
        className={`min-h-12 w-full ${controlClass} ${className}`}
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
        className={`w-full py-2.5 ${controlClass} ${className}`}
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
        className={`min-h-12 w-full ${selectClass} ${className}`}
      >
        {children}
      </select>
    </Labelled>
  );
}

/** The state of an order or listing, or a fact about it, as a stamp. */
export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'brand' | 'warn' | 'good' | 'bad';
}) {
  const tones = {
    neutral: 'border-muted text-muted',
    brand: 'border-ink bg-ink text-paper',
    warn: 'border-dashed border-ink text-ink',
    good: 'border-done bg-done text-white',
    bad: 'border-red text-red',
  };
  return (
    <span
      className={`condensed inline-flex items-center border-2 px-2 py-0.5 text-sm leading-tight tracking-[0.08em] ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

const tagClass = 'inline-block border-[1.5px] border-ink px-1.5 py-0.5 text-xs leading-4 uppercase';

/** Every account is: signing in takes a code sent to a college address. */
export function VerifiedTag() {
  return (
    <span className={`${tagClass} font-semibold`}>
      <span aria-hidden="true">✓ </span>Verified
    </span>
  );
}

/** The seller also takes cash at the meetup. */
export function CashTag({ className = '' }: { className?: string }) {
  return <span className={`${tagClass} border-dashed ${className}`}>Cash ok</span>;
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
    <div className="border-2 border-dashed border-edge bg-card px-6 py-12 text-center">
      <h2 className="condensed text-2xl leading-tight font-extrabold">{title}</h2>
      {children ? <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted">{children}</p> : null}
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
    <p
      role="alert"
      className="border-2 border-red bg-card px-3.5 py-2.5 text-sm font-medium text-red"
    >
      {children}
    </p>
  );
}

const CARD_PADDING = { none: '', sm: 'p-4', md: 'p-5 sm:px-6' };

/** The one panel style: forms and tools. Things on the board are Pinned instead. */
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
    <div className={`border-2 border-ink bg-card ${CARD_PADDING[padding]} ${className}`}>
      {children}
    </div>
  );
}
