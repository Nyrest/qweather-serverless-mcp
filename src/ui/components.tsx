import {
  Check, ChevronDown, CircleAlert, CircleCheck, Copy as CopyIcon, ExternalLink, Info, Search, X,
} from 'lucide-react'
import {
  createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useRef, useState,
  type FormEvent, type KeyboardEvent, type ReactNode,
} from 'react'
import type { Copy } from './i18n'

export const useIsoLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function cx(...names: (string | false | null | undefined)[]) {
  return names.filter(Boolean).join(' ')
}

/* ───────── Feedback ───────── */

export function Alert({ children, tone = 'danger' }: { children: ReactNode; tone?: 'danger' | 'info' | 'warning' }) {
  const Icon = tone === 'danger' ? CircleAlert : Info
  return <div className={`alert alert-${tone}`} role={tone === 'danger' ? 'alert' : 'note'}>
    <Icon size={17} aria-hidden="true" /><div>{children}</div>
  </div>
}

type Toast = { id: number; tone: 'success' | 'error' | 'info'; message: string; leaving?: boolean }
const ToastContext = createContext<(tone: Toast['tone'], message: string) => void>(() => {})
export const useToast = () => useContext(ToastContext)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const seq = useRef(0)
  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.map((toast) => toast.id === id ? { ...toast, leaving: true } : toast))
    setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), 260)
  }, [])
  const push = useCallback((tone: Toast['tone'], message: string) => {
    const id = ++seq.current
    setToasts((list) => [...list.slice(-3), { id, tone, message }])
    setTimeout(() => dismiss(id), tone === 'error' ? 6000 : 3400)
  }, [dismiss])
  return <ToastContext.Provider value={push}>
    {children}
    <div className="toast-region" role="status" aria-live="polite">
      {toasts.map((toast) => <div key={toast.id} className={cx('toast', `toast-${toast.tone}`, toast.leaving && 'leaving')}>
        <span className="toast-icon">{toast.tone === 'success' ? <CircleCheck size={17} /> : toast.tone === 'error' ? <CircleAlert size={17} /> : <Info size={17} />}</span>
        <span className="toast-message">{toast.message}</span>
        <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismiss(toast.id)}><X size={14} /></button>
      </div>)}
    </div>
  </ToastContext.Provider>
}

/* ───────── Form fields ───────── */

export function Field({ label, hint, error, children, aside }: {
  label: string; hint?: ReactNode; error?: string; aside?: ReactNode
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode
}) {
  const id = useId()
  const hintId = hint || error ? `${id}-hint` : undefined
  return <div className={cx('field', error && 'has-error')}>
    <div className="field-top">
      <label className="field-label" htmlFor={id}>{label}</label>
      {aside}
    </div>
    {children({ id, 'aria-describedby': hintId, 'aria-invalid': error ? true : undefined })}
    {(error || hint) && <span className={cx('field-hint', error && 'field-error')} id={hintId}>{error || hint}</span>}
  </div>
}

export function Switch({ checked, onChange, labelledBy, label, disabled, size }: {
  checked: boolean; onChange: (value: boolean) => void; labelledBy?: string; label?: string; disabled?: boolean; size?: 'sm'
}) {
  return <button type="button" role="switch" aria-checked={checked} aria-labelledby={labelledBy} aria-label={label}
    disabled={disabled} className={cx('switch', checked && 'on', size === 'sm' && 'switch-sm')} onClick={() => onChange(!checked)}>
    <span className="switch-thumb" />
  </button>
}

export function SwitchRow({ label, hint, checked, onChange, icon }: {
  label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void; icon?: ReactNode
}) {
  const id = useId()
  return <div className={cx('switch-row', checked && 'on')} onClick={(event) => {
    if ((event.target as HTMLElement).closest('button')) return
    onChange(!checked)
  }}>
    {icon && <span className="switch-row-icon">{icon}</span>}
    <span className="switch-row-text">
      <span className="switch-row-label" id={id}>{label}</span>
      {hint && <span className="field-hint">{hint}</span>}
    </span>
    <Switch checked={checked} onChange={onChange} labelledBy={id} />
  </div>
}

/** Sliding-thumb segmented control. */
export function Segmented<T extends string>({ options, value, onChange, label, size, stretch }: {
  options: { value: T; label: ReactNode; icon?: ReactNode; title?: string }[]
  value: T; onChange: (value: T) => void; label: string; size?: 'sm'; stretch?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [thumb, setThumb] = useState<{ left: number; width: number } | null>(null)
  const [, force] = useState(0)
  useIsoLayoutEffect(() => {
    const active = ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')
    if (!active) return
    const next = { left: active.offsetLeft, width: active.offsetWidth }
    if (!thumb || thumb.left !== next.left || thumb.width !== next.width) setThumb(next)
  })
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => force((n) => n + 1))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  function onKey(event: KeyboardEvent) {
    const index = options.findIndex((option) => option.value === value)
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    if (!delta) return
    event.preventDefault()
    const next = options[(index + delta + options.length) % options.length]
    onChange(next.value)
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
  }
  return <div ref={ref} role="radiogroup" aria-label={label} className={cx('segmented', size === 'sm' && 'segmented-sm', stretch && 'stretch')} onKeyDown={onKey}>
    {thumb && <span className="segmented-thumb" style={{ transform: `translateX(${thumb.left}px)`, width: thumb.width }} aria-hidden="true" />}
    {options.map((option) => <button key={option.value} type="button" role="radio" aria-checked={option.value === value}
      tabIndex={option.value === value ? 0 : -1} title={option.title} onClick={() => onChange(option.value)}>
      {option.icon}{option.label && <span>{option.label}</span>}
    </button>)}
  </div>
}

/** Accessible custom listbox select. */
export function Select<T extends string>({ value, options, onChange, label, icon, align = 'start', className, searchable, searchLabel, id: triggerId, describedBy }: {
  value: T; options: { value: T; label: string; hint?: string }[]; onChange: (value: T) => void
  label: string; icon?: ReactNode; align?: 'start' | 'end'; className?: string
  searchable?: boolean; searchLabel?: string; id?: string; describedBy?: string
}) {
  const [open, setOpen] = useState(false)
  const [side, setSide] = useState<'bottom' | 'top'>('bottom')
  const [active, setActive] = useState(0)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const id = useId()
  const current = options.find((option) => option.value === value)
  const needle = query.trim().toLowerCase()
  const visible = needle ? options.filter((option) => `${option.label} ${option.hint ?? ''}`.toLowerCase().includes(needle)) : options

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', onDown)
    if (searchable) search.current?.focus()
    else list.current?.focus()
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open])

  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`#${CSS.escape(`${id}-${active}`)}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, open])

  function show() {
    const rect = button.current!.getBoundingClientRect()
    const height = Math.min(options.length * 40 + 16, 320) + (searchable ? 52 : 0)
    setSide(window.innerHeight - rect.bottom < height && rect.top > height ? 'top' : 'bottom')
    setQuery('')
    setActive(Math.max(0, options.findIndex((option) => option.value === value)))
    setOpen(true)
  }
  function choose(index: number) {
    const option = visible[index]
    if (!option) return
    onChange(option.value)
    setOpen(false)
    button.current?.focus()
  }
  function onListKey(event: KeyboardEvent) {
    if (event.key === 'ArrowDown') setActive((index) => Math.min(visible.length - 1, index + 1))
    else if (event.key === 'ArrowUp') setActive((index) => Math.max(0, index - 1))
    else if (event.key === 'Home' && !searchable) setActive(0)
    else if (event.key === 'End' && !searchable) setActive(visible.length - 1)
    else if (event.key === 'Enter' || (event.key === ' ' && !searchable)) choose(active)
    else if (event.key === 'Escape') { setOpen(false); button.current?.focus() }
    else if (event.key === 'Tab') { setOpen(false); return }
    else {
      if (!searchable && event.key.length === 1) {
        const match = visible.findIndex((option) => option.label.toLowerCase().startsWith(event.key.toLowerCase()))
        if (match >= 0) setActive(match)
      }
      return
    }
    event.preventDefault()
  }

  return <div className={cx('select', open && 'open', className)} ref={root}>
    <button ref={button} id={triggerId} type="button" className="select-trigger" aria-haspopup="listbox" aria-expanded={open}
      aria-label={triggerId ? undefined : label} title={label} aria-describedby={describedBy}
      onClick={() => open ? setOpen(false) : show()}
      onKeyDown={(event) => { if (['ArrowDown', 'ArrowUp'].includes(event.key)) { event.preventDefault(); show() } }}>
      {icon}<span className="select-value">{current?.label ?? value}</span><ChevronDown size={15} className="select-chevron" aria-hidden="true" />
    </button>
    {open && <div className={cx('select-pop', `side-${side}`, `align-${align}`, searchable && 'searchable')}>
      {searchable && <div className="select-search">
        <Search size={14} aria-hidden="true" />
        <input ref={search} value={query} placeholder={searchLabel ?? label} aria-label={searchLabel ?? label} role="combobox"
          aria-expanded="true" aria-controls={`${id}-list`} aria-activedescendant={visible.length ? `${id}-${active}` : undefined}
          onChange={(event) => { setQuery(event.target.value); setActive(0) }} onKeyDown={onListKey} />
      </div>}
      <ul ref={list} id={`${id}-list`} role="listbox" tabIndex={-1} aria-label={label}
        aria-activedescendant={!searchable && visible.length ? `${id}-${active}` : undefined}
        className="select-list" onKeyDown={searchable ? undefined : onListKey}>
        {visible.length === 0 && <li className="select-empty" aria-disabled="true">—</li>}
        {visible.map((option, index) => <li key={option.value} id={`${id}-${index}`} role="option" aria-selected={option.value === value}
          className={cx(index === active && 'active')} onPointerEnter={() => setActive(index)} onClick={() => choose(index)}>
          <span className="option-text"><span>{option.label}</span>{option.hint && <small>{option.hint}</small>}</span>
          {option.value === value && <Check size={15} aria-hidden="true" />}
        </li>)}
      </ul>
    </div>}
  </div>
}

/** Chip-style multi-value input (IP ranges, coordinates). */
export function TagInput({ id, values, onChange, normalize, separators, placeholder, max, invalidMessage, describedBy }: {
  id?: string; values: string[]; onChange: (values: string[]) => void; normalize: (value: string) => string | null
  separators: RegExp; placeholder: string; max?: number; invalidMessage: string; describedBy?: string
}) {
  const [draft, setDraft] = useState('')
  const [invalid, setInvalid] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const full = max !== undefined && values.length >= max

  function commit(raw: string) {
    const parts = raw.split(separators).map((part) => part.trim()).filter(Boolean)
    if (!parts.length) return true
    const next = [...values]
    const rejected: string[] = []
    for (const part of parts) {
      const value = normalize(part)
      if (!value || (max !== undefined && next.length >= max)) rejected.push(part)
      else if (!next.includes(value)) next.push(value)
    }
    if (next.length !== values.length) onChange(next)
    setDraft(rejected.join(' '))
    setInvalid(rejected.length > 0)
    return rejected.length === 0
  }

  return <div className={cx('tag-input', invalid && 'invalid', full && 'full')} onClick={() => input.current?.focus()}>
    {values.map((value) => <span className="tag" key={value}>
      <code>{value}</code>
      <button type="button" aria-label={`Remove ${value}`} onClick={(event) => { event.stopPropagation(); onChange(values.filter((item) => item !== value)) }}>
        <X size={12} />
      </button>
    </span>)}
    {!full && <input ref={input} id={id} value={draft} placeholder={values.length ? '' : placeholder} spellCheck={false}
      autoCapitalize="none" autoComplete="off" aria-describedby={describedBy} aria-invalid={invalid || undefined}
      onChange={(event) => { setDraft(event.target.value); setInvalid(false) }}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || (event.key === ' ' && separators.test(' '))) {
          event.preventDefault()
          commit(draft)
        } else if (event.key === 'Backspace' && !draft && values.length) {
          onChange(values.slice(0, -1))
        }
      }}
      onPaste={(event) => {
        const text = event.clipboardData.getData('text')
        if (separators.test(text.trim())) { event.preventDefault(); commit(`${draft} ${text}`) }
      }}
      onBlur={() => commit(draft)} />}
    {invalid && <span className="tag-error" role="alert">{invalidMessage}</span>}
  </div>
}

/* ───────── Copy & code ───────── */

export function CopyButton({ value, t, label, variant = 'ghost' }: { value: string; t: Copy; label?: boolean; variant?: 'ghost' | 'dark' | 'solid' }) {
  const [state, setState] = useState<'ready' | 'copied' | 'failed'>('ready')
  useEffect(() => {
    if (state === 'ready') return
    const timeout = setTimeout(() => setState('ready'), 2000)
    return () => clearTimeout(timeout)
  }, [state])
  const text = state === 'copied' ? t.copied : state === 'failed' ? t.copyFailed : t.copy
  return <button type="button" className={cx('copy-button', `copy-${variant}`, state === 'copied' && 'copied', label && 'labelled')}
    title={text} aria-label={label ? undefined : text} onClick={async (event) => {
      event.stopPropagation()
      try {
        await navigator.clipboard.writeText(value)
        setState('copied')
      } catch {
        setState('failed')
      }
    }}>
    <span className="copy-icons" aria-hidden="true"><CopyIcon size={14} className="i-copy" /><Check size={14} className="i-check" /></span>
    {label && <span aria-live="polite">{text}</span>}
  </button>
}

export function CodeBlock({ value, t, language, wrap }: { value: string; t: Copy; language?: string; wrap?: boolean }) {
  return <div className="code-block">
    <div className="code-block-bar">
      <span className="code-dots" aria-hidden="true"><i /><i /><i /></span>
      {language && <span className="code-lang">{language}</span>}
      <CopyButton value={value} t={t} variant="dark" label />
    </div>
    <pre className={cx(wrap && 'wrap')}><code>{value}</code></pre>
  </div>
}

export function InlineCopy({ value, t, display }: { value: string; t: Copy; display?: ReactNode }) {
  return <span className="inline-copy">
    <code>{display ?? value}</code>
    <CopyButton value={value} t={t} />
  </span>
}

export function OutsideLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return <a className={cx('outside-link', className)} href={href} target="_blank" rel="noreferrer">
    {children}<ExternalLink size={13} aria-hidden="true" />
  </a>
}

/* ───────── Modal & sheet ───────── */

export function useModal(onExited: () => void) {
  const [open, setOpen] = useState(true)
  return { open, close: () => setOpen(false), props: { open, onRequestClose: () => setOpen(false), onExited } }
}

export function Modal({ open, onRequestClose, onExited, title, description, icon, t, locked, variant = 'center', size,
  onSubmit, footer, children, tone }: {
  open: boolean; onRequestClose: () => void; onExited: () => void
  title: string; description?: ReactNode; icon?: ReactNode; t: Copy; locked?: boolean
  variant?: 'center' | 'sheet'; size?: 'sm' | 'md' | 'lg'; tone?: 'danger' | 'success'
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void; footer?: ReactNode; children: ReactNode
}) {
  const id = useId()
  const ref = useRef<HTMLDialogElement>(null)
  const downOnBackdrop = useRef(false)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => { if (dialog?.open) dialog.close() }
  }, [])
  useEffect(() => {
    if (open) return
    const timeout = setTimeout(onExited, reducedMotion() ? 0 : 230)
    return () => clearTimeout(timeout)
  }, [open])
  const request = () => { if (!locked) onRequestClose() }
  const inner = <>
    <header className="modal-header">
      {icon && <span className="modal-icon">{icon}</span>}
      <div className="modal-heading">
        <h2 id={id}>{title}</h2>
        {description && <p id={`${id}-detail`}>{description}</p>}
      </div>
      <button className="icon-button modal-close" type="button" disabled={locked} aria-label={t.close} title={t.close} onClick={request}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
    <div className="modal-body">{children}</div>
    {footer && <footer className="modal-footer">{footer}</footer>}
  </>
  return <dialog ref={ref} className={cx('modal', `modal-${variant}`, size && `modal-${size}`, tone && `modal-${tone}`)}
    data-state={open ? 'open' : 'closing'} aria-labelledby={id} aria-describedby={description ? `${id}-detail` : undefined}
    onCancel={(event) => { event.preventDefault(); request() }}
    onPointerDown={(event) => { downOnBackdrop.current = event.target === event.currentTarget }}
    onClick={(event) => { if (downOnBackdrop.current && event.target === event.currentTarget) request() }}>
    {onSubmit ? <form className="modal-frame" onSubmit={onSubmit}>{inner}</form> : <div className="modal-frame">{inner}</div>}
  </dialog>
}

/* ───────── Misc ───────── */

export function Skeleton({ lines = 3 }: { lines?: number }) {
  return <div className="skeleton-stack" aria-hidden="true">
    {Array.from({ length: lines }, (_, index) => <div key={index} className="skeleton" style={{ '--i': index } as React.CSSProperties} />)}
  </div>
}

export function ProgressRing({ value, size = 56, stroke = 5 }: { value: number; size?: number; stroke?: number }) {
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  return <svg className="progress-ring" width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
    <circle cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} className="ring-track" />
    <circle cx={size / 2} cy={size / 2} r={radius} strokeWidth={stroke} className="ring-value"
      strokeDasharray={circumference} strokeDashoffset={circumference * (1 - value)} />
  </svg>
}

export function relativeTime(iso: string, locale: string) {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  const units: [Intl.RelativeTimeFormatUnit, number][] = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]]
  for (const [unit, seconds] of units) {
    if (Math.abs(diff) >= seconds) return format.format(Math.round(diff / seconds), unit)
  }
  return format.format(0, 'minute')
}
