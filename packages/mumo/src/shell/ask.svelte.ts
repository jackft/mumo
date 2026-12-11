/**
 * In-app replacements for the browser's `confirm`, `alert` and `prompt`.
 *
 * The native ones ignore the theme, block the whole window and look different
 * on every platform. These return promises instead and are drawn by
 * `AskDlg.svelte`, which the app mounts once. Requests made while another is
 * showing wait their turn.
 */

export interface AskRequest {
  kind: 'confirm' | 'notify' | 'text'
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
  /** A third answer between Cancel and the confirming one ('' = none). */
  altLabel: string
  /** The confirming action destroys something: the button is red. */
  danger: boolean
  /** Initial value of the text field (kind 'text'). */
  value: string
  placeholder: string
  resolve: (result: AskResult) => void
}

/** 'alt' = the third answer (AskRequest.altLabel) was chosen. */
type AskResult = boolean | string | null | typeof ALT
const ALT = Symbol('alt')

export interface AskOptions {
  title?: string
  confirmLabel?: string
  cancelLabel?: string
  altLabel?: string
  danger?: boolean
  placeholder?: string
}

const queue: AskRequest[] = []
export const ask = $state<{ current: AskRequest | null }>({ current: null })

function enqueue(kind: AskRequest['kind'], message: string, value: string, options: AskOptions, confirmLabel: string): Promise<AskResult> {
  return new Promise(resolve => {
    queue.push({
      kind,
      message,
      value,
      title: options.title ?? '',
      confirmLabel: options.confirmLabel ?? confirmLabel,
      cancelLabel: options.cancelLabel ?? 'Cancel',
      altLabel: options.altLabel ?? '',
      danger: options.danger ?? false,
      placeholder: options.placeholder ?? '',
      resolve,
    })
    if (!ask.current) ask.current = queue.shift() ?? null
  })
}

/** Ask a yes/no question. Resolves false on Cancel or Escape. */
export async function askConfirm(message: string, options: AskOptions = {}): Promise<boolean> {
  return await enqueue('confirm', message, '', options, 'OK') === true
}

/** Ask a question with two real answers and a way out. Cancel and Escape
 *  resolve 'cancel', the `altLabel` button 'alt'. */
export async function askChoice(message: string, options: AskOptions & { confirmLabel: string; altLabel: string }): Promise<'confirm' | 'alt' | 'cancel'> {
  const result = await enqueue('confirm', message, '', options, options.confirmLabel)
  return result === true ? 'confirm' : result === ALT ? 'alt' : 'cancel'
}

/** Ask for a line of text. Resolves null on Cancel or Escape. */
export async function askText(message: string, initial = '', options: AskOptions = {}): Promise<string | null> {
  const result = await enqueue('text', message, initial, options, 'OK')
  return typeof result === 'string' ? result : null
}

/** Tell the user something they must acknowledge. */
export async function notify(message: string, options: AskOptions = {}): Promise<void> {
  await enqueue('notify', message, '', options, 'OK')
}

/** Called by the dialog: answer the request showing now and show the next. */
export function settleAsk(result: boolean | string | null | 'alt'): void {
  const request = ask.current
  if (!request) return
  ask.current = queue.shift() ?? null
  request.resolve(result === 'alt' && request.altLabel ? ALT : result)
}
