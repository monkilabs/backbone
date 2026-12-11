'use client';

import { forwardRef, useId, type InputHTMLAttributes } from 'react';

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
  /**
   * A rule or hint shown under the field before anything is typed (say,
   * "At least 8 characters"), so it is not learnt only from a refused submit.
   * Screen readers read it as the field's description.
   */
  note?: string;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ label, error, note, id, ...props }, ref) => {
    // Generated, not built from the label: a translated label gave ids with
    // accents and spaces, and two fields with one label shared an id, so the
    // second field had no label of its own.
    const generatedId = useId();
    const inputId = id || generatedId;
    const describedBy =
      [note ? `${inputId}-note` : null, error ? `${inputId}-error` : null].filter(Boolean).join(' ') || undefined;
    return (
      <div>
        <label htmlFor={inputId}>
          {label}
        </label>
        <input
          ref={ref}
          id={inputId}
          aria-invalid={!!error}
          aria-describedby={describedBy}
          {...props}
        />
        {note && <p id={`${inputId}-note`}>{note}</p>}
        {error && (
          <p
            id={`${inputId}-error`}
            role="alert"
          >
            {error}
          </p>
        )}
      </div>
    );
  }
);

Input.displayName = 'Input';
