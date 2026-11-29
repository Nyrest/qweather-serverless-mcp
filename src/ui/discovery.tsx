import {
  BookOpen, ChevronDown, CloudRain, CloudSun, Gauge, History, KeyRound, LockKeyhole, MapPin, Moon, Search, Sun,
  Tornado, TriangleAlert, Waves, Wind, X, type LucideIcon,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ApiInfo, ToolInfo } from './api'
import { catalogCopy } from './catalog-copy'
import { CodeBlock, CopyButton, InlineCopy, OutsideLink, cx } from './components'
import { categoryName, type Copy, type Locale } from './i18n'
import { PageHeader } from './manage'
import { ClientSnippets } from './snippets'

const categoryIcons: Record<string, [LucideIcon, string]> = {
  geoapi: [MapPin, 'sky'], weather: [CloudSun, 'amber'], minutely: [CloudRain, 'teal'], warning: [TriangleAlert, 'rose'],
  indices: [Gauge, 'violet'], 'air-quality': [Wind, 'teal'], 'time-machine': [History, 'slate'], 'tropical-cyclone': [Tornado, 'rose'],
  ocean: [Waves, 'sky'], 'solar-radiation': [Sun, 'amber'], astronomy: [Moon, 'violet'],
}

export function CategoryIcon({ category, size = 17, tile }: { category: string; size?: number; tile?: boolean }) {
  const [Icon, tone] = categoryIcons[category] ?? [CloudSun, 'sky']
  return tile ? <span className={`item-icon tone-${tone}`}><Icon size={size} /></span>
    : <Icon size={size} className={`tone-text-${tone}`} aria-hidden="true" />
}

function CategoryChips({ t, items, category, setCategory }: {
  t: Copy; items: { category: string }[]; category: string; setCategory: (value: string) => void
}) {
  const counts = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of items) map.set(item.category, (map.get(item.category) ?? 0) + 1)
    return [...map]
  }, [items])
  return <div className="chip-scroller" role="toolbar" aria-label={t.allCategories}>
    <button type="button" className={cx('filter-chip', !category && 'on')} aria-pressed={!category} onClick={() => setCategory('')}>
      {t.allCategories}<span>{items.length}</span>
    </button>
    {counts.map(([value, count]) => <button key={value} type="button" className={cx('filter-chip', category === value && 'on')}
      aria-pressed={category === value} onClick={() => setCategory(category === value ? '' : value)}>
      <CategoryIcon category={value} size={14} />{categoryName(t, value)}<span>{count}</span>
    </button>)}
  </div>
}

function SearchField({ value, onChange, label }: { value: string; onChange: (value: string) => void; label: string }) {
  return <label className="search-field">
    <Search size={16} aria-hidden="true" />
    <input type="search" value={value} placeholder={label} aria-label={label} onChange={(event) => onChange(event.target.value)} />
    {value && <button type="button" className="search-clear" aria-label="Clear" onClick={() => onChange('')}><X size={14} /></button>}
  </label>
}

function matches(t: Copy, category: string, search: string, itemCategory: string, ...fields: string[]) {
  return (!category || category === itemCategory) &&
    [categoryName(t, itemCategory), itemCategory, ...fields].join(' ').toLowerCase().includes(search.trim().toLowerCase())
}

function NoResults({ t, total, empty, reset }: { t: Copy; total: number; empty: string; reset: () => void }) {
  return <div className="no-results reveal">
    <Search size={22} aria-hidden="true" />
    <p>{total ? t.noMatches : empty}</p>
    {total > 0 && <button type="button" className="button ghost compact" onClick={reset}>{t.clearFilters}</button>}
  </div>
}

function ToolCard({ tool, t, index }: { tool: ToolInfo & { title: string; description: string }; t: Copy; index: number }) {
  const [open, setOpen] = useState(false)
  return <li className={cx('tool-card glass reveal', open && 'open')} style={{ '--i': Math.min(index, 12) } as React.CSSProperties}>
    <button type="button" className="tool-card-hit" aria-expanded={open} onClick={() => setOpen(!open)}>
      <CategoryIcon category={tool.category} tile size={17} />
      <span className="tool-card-head">
        <strong>{tool.title}</strong>
        <code>{tool.name}</code>
      </span>
      <ChevronDown size={16} className="tool-card-chevron" aria-hidden="true" />
    </button>
    <p className="tool-card-desc">{tool.description}</p>
    <div className="tool-card-foot">
      <span className="pill pill-muted">{categoryName(t, tool.category)}</span>
      <CopyButton value={tool.name} t={t} />
    </div>
  </li>
}

export function McpPanel({ t, locale, origin, tools }: { t: Copy; locale: Locale; origin: string; tools: ToolInfo[] }) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const entries = useMemo(() => tools.map((tool) => ({ ...tool, ...catalogCopy(locale, tool.name, tool.title, tool.description) })), [tools, locale])
  const filtered = entries.filter((tool) => matches(t, category, search, tool.category, tool.title, tool.name, tool.description))

  return <section className="page">
    <PageHeader eyebrow={t.groupExplore} title={t.mcps} detail={t.mcpsIntro} />
    <div className="endpoint-hero glass reveal">
      <div className="endpoint-main">
        <span className="eyebrow">{t.mcpEndpoint} · {t.mcpTransport}</span>
        <div className="endpoint-url"><code>{origin}/mcp</code><CopyButton value={`${origin}/mcp`} t={t} variant="solid" label /></div>
      </div>
      <div className="auth-methods">
        <div className="auth-method">
          <span className="item-icon tone-teal"><LockKeyhole size={17} /></span>
          <div><strong>OAuth 2.1</strong><p>{t.mcpOAuth}</p></div>
        </div>
        <div className="auth-method">
          <span className="item-icon tone-amber"><KeyRound size={17} /></span>
          <div><strong>{t.headerAuth}</strong><p>{t.mcpHeader}</p>
            <div className="chip-row"><code className="code-chip">X-API-Key: &lt;token&gt;</code><code className="code-chip">Authorization: Bearer &lt;token&gt;</code></div>
          </div>
        </div>
      </div>
    </div>
    <div className="split-2">
      <section className="glass panel-card reveal" style={{ '--i': 1 } as React.CSSProperties}>
        <h2 className="section-title">{t.clientSetup}</h2>
        <ClientSnippets t={t} origin={origin} includeHttp={false} />
      </section>
      <section className="glass panel-card skill-card reveal" style={{ '--i': 2 } as React.CSSProperties}>
        <span className="item-icon tone-violet"><BookOpen size={18} /></span>
        <h2 className="section-title">{t.mcpSkills}</h2>
        <p className="muted">{t.mcpSkillsIntro}</p>
        <OutsideLink className="button soft" href="/skills/qweather/SKILL.md">{t.skillFile}</OutsideLink>
      </section>
    </div>
    <section className="catalog">
      <header className="catalog-header">
        <h2 className="section-title">{t.availableTools} <span className="count-badge">{tools.length}</span></h2>
        <SearchField value={search} onChange={setSearch} label={t.searchTools} />
      </header>
      <CategoryChips t={t} items={tools} category={category} setCategory={setCategory} />
      {filtered.length ? <ul className="tool-grid" key={`${category}|${search}`}>
        {filtered.map((tool, index) => <ToolCard key={tool.name} tool={tool} t={t} index={index} />)}
      </ul> : <NoResults t={t} total={tools.length} empty={t.noTools} reset={() => { setSearch(''); setCategory('') }} />}
    </section>
  </section>
}

export function ApiPanel({ t, locale, origin, apis }: { t: Copy; locale: Locale; origin: string; apis: ApiInfo[] }) {
  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const entries = useMemo(() => apis.map((api) => ({ ...api, ...catalogCopy(locale, api.id, api.title) })), [apis, locale])
  const filtered = entries.filter((api) => matches(t, category, search, api.category, api.title, api.path))
  const example = `curl -H "X-API-Key: YOUR_ACCESS_TOKEN" \\\n  "${origin}/api/v7/weather/now?location=101010100"`

  return <section className="page">
    <PageHeader eyebrow={t.groupExplore} title={t.apis} detail={t.apisIntro} />
    <div className="split-2 api-intro">
      <section className="glass panel-card reveal">
        <span className="eyebrow">{t.baseUrl}</span>
        <div className="endpoint-url"><code>{origin}/api</code><CopyButton value={`${origin}/api`} t={t} variant="solid" label /></div>
        <p className="muted">{t.apiEndpointDetail}</p>
      </section>
      <section className="reveal" style={{ '--i': 1 } as React.CSSProperties}>
        <CodeBlock t={t} language={t.apiSample} value={example} />
      </section>
    </div>
    <section className="catalog">
      <header className="catalog-header">
        <h2 className="section-title">{t.availableApis} <span className="count-badge">{apis.length}</span></h2>
        <SearchField value={search} onChange={setSearch} label={t.searchApis} />
      </header>
      <CategoryChips t={t} items={apis} category={category} setCategory={setCategory} />
      {filtered.length ? <ul className="api-table glass" key={`${category}|${search}`}>
        {filtered.map((api, index) => {
          const path = api.path.startsWith('/api/') ? api.path : `/api${api.path}`
          return <li key={api.id} className="api-row reveal" style={{ '--i': Math.min(index, 14) } as React.CSSProperties}>
            <span className="method">{t.get}</span>
            <div className="api-row-main">
              <strong>{api.title}</strong>
              <InlineCopy t={t} value={`${origin}${path}`} display={path} />
            </div>
            <span className="api-row-cat"><CategoryIcon category={api.category} size={14} />{categoryName(t, api.category)}</span>
            <a className="icon-button" href={api.docs} target="_blank" rel="noreferrer" aria-label={`${t.documentation}: ${api.title}`} data-tip={t.documentation}>
              <BookOpen size={15} />
            </a>
          </li>
        })}
      </ul> : <NoResults t={t} total={apis.length} empty={t.noApis} reset={() => { setSearch(''); setCategory('') }} />}
    </section>
  </section>
}
