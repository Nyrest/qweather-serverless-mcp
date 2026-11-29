import { ArrowRight, Bell, Braces, Check, Database, KeyRound, Network, Plug, Ticket } from 'lucide-react'
import type { Config } from './api'
import { WeatherScene, skyPhase } from './art'
import { ProgressRing, cx } from './components'
import type { Copy } from './i18n'
import { ClientSnippets } from './snippets'

export function Overview({ t, config, origin, username, go }: {
  t: Copy; config: Config; origin: string; username?: string; go: (tab: string) => void
}) {
  const phase = skyPhase()
  const greeting = { dawn: t.greetMorning, day: t.greetDay, dusk: t.greetEvening, night: t.greetNight }[phase]
  const activeTokens = config.tokens.filter((token) => token.enabled && (token.mcpAccess || token.apiAccess)).length
  const steps = [
    { done: config.credentials.length > 0, title: t.stepCredential, detail: t.stepCredentialDetail, tab: 'credentials', icon: KeyRound },
    { done: activeTokens > 0, title: t.stepToken, detail: t.stepTokenDetail, tab: 'tokens', icon: Ticket },
  ]
  const done = steps.filter((step) => step.done).length
  const ready = done === steps.length
  const stats = [
    { label: t.credentials, value: config.credentials.length, icon: KeyRound, tone: 'sky', tab: 'credentials' },
    { label: t.activeTokens, value: activeTokens, of: config.tokens.length, icon: Ticket, tone: 'amber', tab: 'tokens' },
    { label: t.mcpToolsStat, value: config.tools.length, icon: Network, tone: 'teal', tab: 'mcps' },
    { label: t.apiOpsStat, value: config.apis.length, icon: Braces, tone: 'violet', tab: 'apis' },
  ]

  return <section className="page overview">
    <div className={cx('hero glass reveal', `phase-${phase}`)}>
      <div className="hero-copy">
        <span className={cx('status-pill', ready ? 'ok' : 'todo')}>
          <span className="pulse-dot" />{ready ? t.gatewayReady : t.setupProgress.replace('{n}', String(done)).replace('{total}', String(steps.length))}
        </span>
        <h1>{greeting}{username && <>, <span className="hero-name">{username}</span></>}</h1>
        <p className="lede">{ready ? t.overviewReady : t.overviewSetup}</p>
        <div className="hero-actions">
          {ready ? <a className="button primary" href="#connect" onClick={(event) => { event.preventDefault(); document.getElementById('connect')?.scrollIntoView({ behavior: 'smooth' }) }}>
            <Plug size={16} />{t.connectClient}
          </a> : <button type="button" className="button primary" onClick={() => go(steps.find((step) => !step.done)!.tab)}>
            {t.continueSetup}<ArrowRight size={16} />
          </button>}
          <button type="button" className="button ghost" onClick={() => go('mcps')}>{t.exploreTools}</button>
        </div>
      </div>
      <WeatherScene className="hero-scene" />
    </div>

    <ul className="stat-grid">
      {stats.map((stat, index) => <li key={stat.label} className="reveal" style={{ '--i': index + 1 } as React.CSSProperties}>
        <button type="button" className="stat-card glass" onClick={() => go(stat.tab)}>
          <span className={`item-icon tone-${stat.tone}`}><stat.icon size={18} /></span>
          <span className="stat-value">{stat.value}{stat.of !== undefined && stat.of !== stat.value && <small> / {stat.of}</small>}</span>
          <span className="stat-label">{stat.label}<ArrowRight size={14} className="stat-arrow" /></span>
        </button>
      </li>)}
    </ul>

    <div className="split-2 overview-split">
      <section className="glass panel-card checklist reveal" style={{ '--i': 5 } as React.CSSProperties}>
        <header className="checklist-head">
          <div className="ring-wrap"><ProgressRing value={done / steps.length} /><span>{done}/{steps.length}</span></div>
          <div><h2 className="section-title">{t.gettingStarted}</h2><p className="field-hint">{t.gettingStartedHint}</p></div>
        </header>
        <ol className="steps">
          {steps.map((step, index) => <li key={step.tab} className={cx('step', step.done && 'done')}>
            <span className="step-marker">{step.done ? <Check size={14} strokeWidth={3} /> : index + 1}</span>
            <div className="step-text"><strong>{step.title}</strong><p>{step.detail}</p></div>
            <button type="button" className={cx('button compact', step.done ? 'ghost' : 'soft')} onClick={() => go(step.tab)}>
              {step.done ? t.manage : t.start}<ArrowRight size={14} />
            </button>
          </li>)}
          <li className={cx('step', ready && 'current')}>
            <span className="step-marker">3</span>
            <div className="step-text"><strong>{t.stepConnect}</strong><p>{t.stepConnectDetail}</p></div>
          </li>
        </ol>
      </section>
      <section className="glass panel-card reveal" style={{ '--i': 6 } as React.CSSProperties}>
        <h2 className="section-title">{t.gatewayStatus}</h2>
        <ul className="status-list">
          <li>
            <span className="item-icon tone-teal"><Database size={17} /></span>
            <div><strong>{t.cacheTitle}</strong><p>{config.settings.cacheEnabled ? t.cacheOn : t.cacheOff}</p></div>
            <span className={cx('status-text', config.settings.cacheEnabled && 'on')}>{config.settings.cacheEnabled ? t.enabled : t.disabled}</span>
          </li>
          <li>
            <span className="item-icon tone-rose"><Bell size={17} /></span>
            <div><strong>{t.eventsTitle}</strong><p>{config.settings.eventsEnabled
              ? t.eventsOn.replace('{n}', String(config.settings.eventLocations.length)) : t.eventsOff}</p></div>
            <span className={cx('status-text', config.settings.eventsEnabled && 'on')}>{config.settings.eventsEnabled ? t.enabled : t.disabled}</span>
          </li>
        </ul>
        <button type="button" className="text-button" onClick={() => go('settings')}>{t.openSettings}<ArrowRight size={14} /></button>
      </section>
    </div>

    <section className="glass panel-card reveal" id="connect" style={{ '--i': 7 } as React.CSSProperties}>
      <div className="panel-card-head">
        <div><h2 className="section-title">{t.connectClient}</h2><p className="field-hint">{t.connectClientHint}</p></div>
      </div>
      <ClientSnippets t={t} origin={origin} />
    </section>
  </section>
}
