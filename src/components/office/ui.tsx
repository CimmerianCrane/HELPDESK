import type { FormState } from '@/server/action-result'

/**
 * Shared form styling, so every form in the app looks like the same app.
 *
 * Harbour Blue: a card is flat white with a hairline border; `panel` and `raised` remain the muted
 * tone steps for table heads and secondary actions. The signal blue is the primary action and is
 * never used behind body text.
 */

export const inputClass =
  'mt-1 block w-full rounded-md border border-control bg-field px-3 py-2 text-ink placeholder:text-faint focus:border-signal focus:outline-none focus:ring-2 focus:ring-signal/50 disabled:bg-panel disabled:text-muted'

export const labelClass = 'block text-sm font-medium text-ink'

export const buttonClass =
  'rounded-md bg-accent px-4 py-2 font-medium text-accent-fg hover:bg-accent-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-60'

export const secondaryButtonClass =
  'rounded-md bg-raised px-4 py-2 font-medium text-ink hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink disabled:opacity-60'

// A flat white card with a hairline border — the brief's core surface, one radius everywhere.
export const cardClass = 'rounded-xl border border-line bg-field p-6'

/** Document numbers, asset tags and codes, in the identifier face and lining figures. */
export const codeClass = 'text-[0.92em] tracking-tight'

/** The page's own heading, in the condensed display face. */
export const pageTitleClass = 'font-display text-title font-semibold text-ink'

/** Renders nothing until the form has been submitted, then either the error or the confirmation. */
export function FormMessage({ state }: { state: FormState }) {
  if (!state.message) return null

  return (
    <p
      role={state.ok ? 'status' : 'alert'}
      className={
        state.ok
          ? 'rounded-md bg-panel px-3 py-2 text-sm text-pos'
          : 'rounded-md bg-neg/10 px-3 py-2 text-sm text-neg'
      }
    >
      {state.message}
    </p>
  )
}

/** Per-field messages, keyed the way Zod reports them. */
export function FieldError({ state, name }: { state: FormState; name: string }) {
  const messages = state.fields?.[name]
  if (!messages?.length) return null

  return (
    <p id={`${name}-error`} className="mt-1 text-sm text-neg">
      {messages.join(' ')}
    </p>
  )
}
