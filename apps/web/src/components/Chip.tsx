import type { InputHTMLAttributes, ReactNode } from 'react';

/**
 * A filter chip: a native checkbox or radio drawn as a box of its label, so
 * the keyboard and screen readers get the real control. Checkboxes show a tick
 * when on; radios only fill, since one of them always is.
 */
export function Chip({
  type,
  dashed = false,
  children,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  type: 'checkbox' | 'radio';
  dashed?: boolean;
  children: ReactNode;
}) {
  return (
    <label
      className={`relative inline-flex min-h-11 cursor-pointer items-center border-2 border-ink px-4 text-[15px] transition-colors hover:bg-paper has-checked:bg-ink has-checked:font-semibold has-checked:text-paper has-focus-visible:outline-3 has-focus-visible:outline-offset-3 has-focus-visible:outline-red ${
        dashed ? 'border-dashed' : ''
      }`}
    >
      <input type={type} {...props} className="peer sr-only" />
      {type === 'checkbox' ? (
        <span aria-hidden="true" className="mr-1.5 hidden peer-checked:inline">
          ✓
        </span>
      ) : null}
      {children}
    </label>
  );
}
