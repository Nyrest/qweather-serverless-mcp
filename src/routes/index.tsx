import { createFileRoute } from '@tanstack/react-router'
import {
  ArrowRight, Braces, Eye, EyeOff, KeyRound, Languages, LayoutDashboard, LockKeyhole, LogOut, Menu, Monitor, Moon, Network,
  RotateCcw, Settings2, Sun, Ticket, X, Zap,
} from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { RequestError, request, requestMessage, type Config, type Status } from '../ui/api'
import { BrandMark, SkyBackdrop, WeatherScene, skyPhase } from '../ui/art'
import { Alert, Field, OutsideLink, Segmented, Select, Skeleton, ToastProvider, cx, useIsoLayoutEffect } from '../ui/components'
import { ApiPanel, McpPanel } from '../ui/discovery'
import { CredentialsPanel, SettingsPanel, TokensPanel } from '../ui/manage'
import { Overview } from '../ui/overview'
import { locales, messages, type Copy, type Locale, type Theme } from '../ui/i18n'

export const Route = createFileRoute('/')({ component: App })

type Tab = 'overview' | 'credentials' | 'tokens' | 'mcps' | 'apis' | 'settings'
const groups: { id: 'groupHome' | 'groupManage' | 'groupExplore' | 'groupSystem'; tabs: { id: Tab; icon: typeof KeyRound }[] }[] = [
  { id: 'groupHome', tabs: [{ id: 'overview', icon: LayoutDashboard }] },
  { id: 'groupManage', tabs: [{ id: 'credentials', icon: KeyRound }, { id: 'tokens', icon: Ticket }] },
  { id: 'groupExplore', tabs: [{ id: 'mcps', icon: Network }, { id: 'apis', icon: Braces }] },
  { id: 'groupSystem', tabs: [{ id: 'settings', icon: Settings2 }] },
]
const tabs = groups.flatMap((group) => group.tabs)

function browserLocale(): Locale {
  for (const language of navigator.languages) {
    const tag = language.toLowerCase()
    if (tag.startsWith('en')) return 'en'
    if (/^zh-(hant|tw|hk|mo)(?:-|$)/.test(tag)) return 'zh-Hant'
    if (tag === 'zh' || tag.startsWith('zh-')) return 'zh-Hans'
  }
  return 'en'
}

function ThemeSwitch({ theme, t, onTheme, stretch }: { theme: Theme; t: Copy; onTheme: (theme: Theme) => void; stretch?: boolean }) {
  return <Segmented label={t.appearance} size="sm" stretch={stretch} value={theme} onChange={onTheme} options={[
    { value: 'light', label: stretch ? t.light : '', icon: <Sun size={14} />, title: t.light },
    { value: 'dark', label: stretch ? t.dark : '', icon: <Moon size={14} />, title: t.dark },
    { value: 'system', label: stretch ? t.system : '', icon: <Monitor size={14} />, title: t.system },
  ]} />
}

function LanguageSelect({ locale, t, onLocale, align }: { locale: Locale; t: Copy; onLocale: (locale: Locale) => void; align?: 'start' | 'end' }) {
  return <Select label={t.language} icon={<Languages size={15} aria-hidden="true" />} value={locale} onChange={onLocale} align={align}
    options={(Object.entries(locales) as [Locale, string][]).map(([value, label]) => ({ value, label }))} />
}

function AuthScreen({ status, t, complete, locale, theme, onLocale, onTheme }: {
  status: Status; t: Copy; complete: () => Promise<void>
  locale: Locale; theme: Theme; onLocale: (locale: Locale) => void; onTheme: (theme: Theme) => void
}) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [show, setShow] = useState(false)
  const [password, setPassword] = useState('')
  const setup = !status.initialized
  const strength = Math.min(4, Math.floor(password.length / 4) + (/[^A-Za-z0-9]/.test(password) ? 1 : 0) + (/[A-Z]/.test(password) && /\d/.test(password) ? 1 : 0))

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setPending(true)
    setError('')
    try {
      await request(setup ? '/admin/setup' : '/admin/login', 'POST', {
        username: data.get('username'),
        password,
        ...(setup && status.setupKeyRequired ? { setupKey: data.get('setupKey') } : {}),
      })
      await complete()
    } catch (error) {
      if (setup && error instanceof RequestError && error.status === 409) await complete()
      else setError(requestMessage(error, t))
    } finally {
      setPending(false)
    }
  }

  return <div className="auth">
    <div className="auth-topbar">
      <a className="wordmark" href="/"><BrandMark size={34} /><span>{t.product}<small>{t.console}</small></span></a>
      <div className="auth-prefs">
        <LanguageSelect locale={locale} t={t} onLocale={onLocale} align="end" />
        <ThemeSwitch theme={theme} t={t} onTheme={onTheme} />
      </div>
    </div>
    <div className="auth-stage">
      <section className="auth-story">
        <WeatherScene className="auth-scene" />
        <h2>{t.authProduct}</h2>
        <p>{t.authProductDetail}</p>
        <ul className="auth-features">
          <li><Network size={16} />{t.featureTools}</li>
          <li><Braces size={16} />{t.featureProxy}</li>
          <li><LockKeyhole size={16} />{t.featureOAuth}</li>
          <li><Zap size={16} />{t.featurePool}</li>
        </ul>
      </section>
      <section className="auth-card glass">
        <span className="eyebrow">{setup ? t.firstRun : t.welcomeBack}</span>
        <h1>{setup ? t.setup : t.login}</h1>
        <p className="lede">{setup ? t.setupIntro : t.loginIntro}</p>
        <form className="form-stack" onSubmit={submit}>
          {error && <Alert>{error}</Alert>}
          <Field label={t.username}>
            {(props) => <input {...props} name="username" autoComplete="username" maxLength={80} required autoFocus />}
          </Field>
          <Field label={t.password} hint={setup ? t.passwordHint : undefined}>
            {(props) => <div className="input-affix">
              <input {...props} name="password" type={show ? 'text' : 'password'} autoComplete={setup ? 'new-password' : 'current-password'}
                minLength={setup ? 12 : undefined} maxLength={256} required value={password} onChange={(event) => setPassword(event.target.value)} />
              <button type="button" className="affix-button" aria-label={show ? t.hide : t.show} title={show ? t.hide : t.show} onClick={() => setShow(!show)}>
                {show ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>}
          </Field>
          {setup && <div className={`strength s${password.length < 12 ? Math.min(strength, 1) : strength}`} aria-hidden="true"><i /><i /><i /><i /></div>}
          {setup && status.setupKeyRequired && <Field label={t.setupKey} hint={t.setupKeyHint}>
            {(props) => <input {...props} name="setupKey" type="password" autoComplete="off" required className="mono" />}
          </Field>}
          <button className="button primary large" type="submit" disabled={pending}>
            {pending ? <span className="button-spinner" /> : null}
            {pending ? t.saving : setup ? t.createAdmin : t.login}
            {!pending && <ArrowRight size={16} />}
          </button>
        </form>
        <footer className="auth-foot"><OutsideLink href="https://dev.qweather.com/docs/">{t.qweatherDocs}</OutsideLink></footer>
      </section>
    </div>
  </div>
}

function Sidebar({ tab, t, status, onNavigate, onLogout, busy, open, onClose, locale, theme, onLocale, onTheme }: {
  tab: Tab; t: Copy; status: Status; onNavigate: (tab: Tab) => void; onLogout: () => void; busy: boolean
  open: boolean; onClose: () => void
  locale: Locale; theme: Theme; onLocale: (locale: Locale) => void; onTheme: (theme: Theme) => void
}) {
  const nav = useRef<HTMLElement>(null)
  const [indicator, setIndicator] = useState<{ top: number; height: number } | null>(null)
  useIsoLayoutEffect(() => {
    const active = nav.current?.querySelector<HTMLElement>('[aria-current="page"]')
    if (!active) return
    const next = { top: active.offsetTop, height: active.offsetHeight }
    if (!indicator || indicator.top !== next.top || indicator.height !== next.height) setIndicator(next)
  })
  return <>
    <div className={cx('scrim', open && 'show')} onClick={onClose} aria-hidden="true" />
    <aside className={cx('sidebar glass', open && 'open')} aria-label={t.navigation}>
      <div className="sidebar-head">
        <a className="wordmark" href="#overview" onClick={() => onNavigate('overview')}>
          <BrandMark size={36} /><span>{t.product}<small>{t.console}</small></span>
        </a>
        <button type="button" className="icon-button sidebar-close" aria-label={t.close} onClick={onClose}><X size={18} /></button>
      </div>
      <nav className="nav" ref={nav}>
        {indicator && <span className="nav-indicator" style={{ transform: `translateY(${indicator.top}px)`, height: indicator.height }} aria-hidden="true" />}
        {groups.map((group) => <div className="nav-group" key={group.id}>
          {group.id !== 'groupHome' && <span className="nav-group-label">{t[group.id]}</span>}
          {group.tabs.map(({ id, icon: Icon }) => <a key={id} href={`#${id}`} aria-current={tab === id ? 'page' : undefined}
            onClick={() => onNavigate(id)} className="nav-link">
            <Icon size={18} strokeWidth={1.9} aria-hidden="true" /><span>{t[id]}</span>
          </a>)}
        </div>)}
      </nav>
      <div className="sidebar-foot">
        <div className="sidebar-prefs">
          <LanguageSelect locale={locale} t={t} onLocale={onLocale} />
          <ThemeSwitch theme={theme} t={t} onTheme={onTheme} stretch />
        </div>
        <div className="account">
          <span className="avatar" aria-hidden="true">{(status.username ?? 'A').slice(0, 1).toUpperCase()}</span>
          <span className="account-text"><strong title={status.username}>{status.username ?? t.account}</strong><small>{t.account}</small></span>
          <button className="icon-button" type="button" disabled={busy} onClick={onLogout} aria-label={t.logout} data-tip={t.logout}>
            <LogOut size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    </aside>
  </>
}

function App() {
  return <ToastProvider><Console /></ToastProvider>
}

function Console() {
  const [locale, setLocale] = useState<Locale>('en')
  const [theme, setTheme] = useState<Theme>('system')
  const [tab, setTab] = useState<Tab>('overview')
  const [origin, setOrigin] = useState('')
  const [status, setStatus] = useState<Status | null>(null)
  const [config, setConfig] = useState<Config | null>(null)
  const [problem, setProblem] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const t = messages[locale]

  async function load() {
    setProblem(null)
    try {
      const next = await request<Status>('/admin/status')
      setStatus(next)
      setConfig(next.authenticated ? await request<Config>('/admin/config') : null)
    } catch (error) {
      setProblem(error)
    }
  }

  useEffect(() => {
    const storedLocale = localStorage.getItem('qweather-locale')
    const storedTheme = localStorage.getItem('qweather-theme')
    const preferredLocale = storedLocale && Object.hasOwn(locales, storedLocale) ? storedLocale as Locale : browserLocale()
    const preferredTheme = storedTheme === 'light' || storedTheme === 'dark' ? storedTheme : 'system'
    setLocale(preferredLocale)
    setTheme(preferredTheme)
    document.documentElement.lang = preferredLocale
    document.documentElement.dataset.theme = preferredTheme
    document.documentElement.dataset.sky = skyPhase()
    setOrigin(window.location.origin)
    function syncTab() {
      const hash = window.location.hash.slice(1)
      setTab(tabs.find((item) => item.id === hash)?.id ?? 'overview')
    }
    syncTab()
    window.addEventListener('hashchange', syncTab)
    void load()
    return () => window.removeEventListener('hashchange', syncTab)
  }, [])

  useEffect(() => { document.title = `${t[tab]} · ${t.product} MCP` }, [tab, t])

  async function refresh() {
    try {
      setConfig(await request<Config>('/admin/config'))
    } catch (error) {
      if (error instanceof RequestError && error.status === 401) await load()
      else setProblem(error)
    }
  }

  async function logout() {
    setProblem(null)
    setBusy(true)
    try {
      await request('/admin/logout', 'POST', {})
      await load()
    } catch (error) {
      setProblem(error)
    } finally {
      setBusy(false)
    }
  }

  function changeLocale(next: Locale) {
    setLocale(next)
    localStorage.setItem('qweather-locale', next)
    document.documentElement.lang = next
  }

  function changeTheme(next: Theme) {
    const apply = () => {
      setTheme(next)
      localStorage.setItem('qweather-theme', next)
      document.documentElement.dataset.theme = next
    }
    const doc = document as Document & { startViewTransition?: (callback: () => void) => unknown }
    if (doc.startViewTransition && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) doc.startViewTransition(apply)
    else apply()
  }

  function navigate(next: string) {
    const id = tabs.find((item) => item.id === next)?.id ?? 'overview'
    setTab(id)
    setDrawer(false)
    if (window.location.hash.slice(1) !== id) history.replaceState(null, '', `#${id}`)
    document.getElementById('console-content')?.scrollTo?.({ top: 0 })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const errorRegion = Boolean(problem) && <div className="error-region reveal">
    <Alert>{requestMessage(problem, t)}</Alert>
    <button type="button" className="button ghost" onClick={() => void load()}><RotateCcw size={15} />{t.retry}</button>
  </div>

  return <>
    <SkyBackdrop />
    <a className="skip-link" href="#console-content" onClick={(event) => {
      event.preventDefault()
      document.getElementById('console-content')?.focus()
    }}>{t.skip}</a>
    {status?.authenticated ? <div className="shell">
      <Sidebar tab={tab} t={t} status={status} busy={busy} onNavigate={navigate} onLogout={() => void logout()}
        open={drawer} onClose={() => setDrawer(false)} locale={locale} theme={theme} onLocale={changeLocale} onTheme={changeTheme} />
      <header className="mobile-bar glass">
        <button type="button" className="icon-button" aria-label={t.navigation} onClick={() => setDrawer(true)}><Menu size={19} /></button>
        <span className="mobile-title">{t[tab]}</span>
        <BrandMark size={30} />
      </header>
      <main className="content" id="console-content" tabIndex={-1}>
        {errorRegion}
        {config ? <div className="page-swap" key={tab}>
          {tab === 'overview' && <Overview t={t} config={config} origin={origin} username={status.username} go={navigate} />}
          {tab === 'credentials' && <CredentialsPanel t={t} locale={locale} credentials={config.credentials} refresh={refresh} />}
          {tab === 'mcps' && <McpPanel t={t} locale={locale} origin={origin} tools={config.tools} />}
          {tab === 'apis' && <ApiPanel t={t} locale={locale} origin={origin} apis={config.apis} />}
          {tab === 'tokens' && <TokensPanel t={t} locale={locale} origin={origin} tokens={config.tokens} tools={config.tools} refresh={refresh} />}
          {tab === 'settings' && <SettingsPanel t={t} locale={locale} settings={config.settings} schedule={config.schedule} refresh={refresh} onLogout={() => void logout()}
            locationSearchEnabled={config.credentials.length > 0}
            preferences={<div className="pref-rows">
              <div className="pref-row"><span><strong>{t.language}</strong><small>{t.languageHint}</small></span><LanguageSelect locale={locale} t={t} onLocale={changeLocale} align="end" /></div>
              <div className="pref-row"><span><strong>{t.appearance}</strong><small>{t.appearanceHint}</small></span><ThemeSwitch theme={theme} t={t} onTheme={changeTheme} stretch /></div>
            </div>} />}
        </div> : !problem && <div className="page"><Skeleton lines={4} /></div>}
      </main>
    </div> : <main className="auth-main" id="console-content" tabIndex={-1}>
      {problem ? <div className="auth-error">{errorRegion}</div>
        : status ? <AuthScreen key={String(status.initialized)} status={status} t={t} complete={load}
          locale={locale} theme={theme} onLocale={changeLocale} onTheme={changeTheme} />
        : <div className="boot" role="status"><BrandMark size={52} /><span className="sr-only">{t.loading}</span><span className="boot-text">{t.product}</span></div>}
    </main>}
  </>
}
