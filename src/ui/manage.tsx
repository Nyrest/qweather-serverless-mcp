import {
  Activity, ArrowRight, Bell, Check, ChevronDown, CircleCheck, Clock, LogOut, Moon, Play, Database, Download, Eye, EyeOff, FileKey2, Globe, KeyRound, Network, Pencil, Plus,
  Search, ShieldCheck, Sparkles, Ticket, Trash2, Braces, TriangleAlert, Undo2, WandSparkles, MapPin, type LucideIcon,
} from 'lucide-react'
import { useId, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { canonicalLocation } from '../shared/event-location'
import { createQweatherJwt } from '../shared/qweather-jwt'
import { EmptyArt } from './art'
import {
  downloadPem, generateEd25519, request, requestMessage,
  type AccessToken, type Credential, type ScheduleStatus, type Settings, type ToolInfo,
} from './api'
import {
  Alert, CodeBlock, CopyButton, Field, Modal, OutsideLink, Segmented, Select, Switch, SwitchRow, TagInput, cx, relativeTime, useModal, useToast,
} from './components'
import { catalogCopy } from './catalog-copy'
import { categoryName, type Copy, type Locale } from './i18n'
import { CategoryIcon } from './discovery'
import LocationPicker from './location-picker'
import { ClientSnippets } from './snippets'

export function PageHeader({ title, detail, action, eyebrow }: { title: string; detail: string; action?: ReactNode; eyebrow?: string }) {
  return <header className="page-header reveal">
    <div>
      {eyebrow && <span className="eyebrow">{eyebrow}</span>}
      <h1>{title}</h1>
      <p className="lede">{detail}</p>
    </div>
    {action && <div className="page-actions">{action}</div>}
  </header>
}

function Empty({ title, detail, icon: Icon, action }: { title: string; detail: string; icon: LucideIcon; action: ReactNode }) {
  return <div className="empty glass reveal">
    <EmptyArt><Icon size={22} strokeWidth={2} /></EmptyArt>
    <h2>{title}</h2><p>{detail}</p>{action}
  </div>
}

function ConfirmRemove({ item, token, t, onClose, onDone }: {
  item: { id: string; name: string }; token?: boolean; t: Copy; onClose: () => void; onDone: () => Promise<void>
}) {
  const modal = useModal(onClose)
  const toast = useToast()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function remove() {
    setSaving(true)
    setError('')
    try {
      await request(`/admin/${token ? 'tokens' : 'credentials'}/${encodeURIComponent(item.id)}`, 'DELETE')
      await onDone()
      toast('success', token ? t.tokenRevoked : t.credentialDeleted)
      modal.close()
    } catch (error) {
      setError(requestMessage(error, t))
      setSaving(false)
    }
  }

  return <Modal {...modal.props} size="sm" tone="danger" icon={<Trash2 size={20} />} t={t} locked={saving}
    title={token ? t.deleteToken : t.deleteCredential} description={token ? t.revokeDetail : t.deleteCredentialDetail}
    footer={<>
      <button className="button ghost" type="button" disabled={saving} onClick={modal.close}>{t.cancel}</button>
      <button className="button danger" type="button" disabled={saving} onClick={() => void remove()}>
        {saving ? t.deleting : token ? t.revoke : t.remove}
      </button>
    </>}>
    {error && <Alert>{error}</Alert>}
    <div className="confirm-item">{item.name}</div>
  </Modal>
}

function ChoiceCard({ selected, onSelect, icon, title, detail, name, value, multi }: {
  selected: boolean; onSelect: () => void; icon: ReactNode; title: string; detail: string; name: string; value: string; multi?: boolean
}) {
  return <label className={cx('choice-card', selected && 'selected')}>
    <input type={multi ? 'checkbox' : 'radio'} name={name} value={value} checked={selected} onChange={onSelect} className="sr-only" />
    <span className="choice-icon">{icon}</span>
    <span className="choice-text"><strong>{title}</strong><small>{detail}</small></span>
    <span className="choice-check" aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
  </label>
}

function SecretInput(props: { id: string; name: string; required?: boolean; placeholder?: string; t: Copy; 'aria-describedby'?: string }) {
  const [show, setShow] = useState(false)
  const { t, ...rest } = props
  return <div className="input-affix">
    <input {...rest} type={show ? 'text' : 'password'} autoComplete="off" spellCheck={false} className="mono" />
    <button type="button" className="affix-button" aria-label={show ? t.hide : t.show} title={show ? t.hide : t.show} onClick={() => setShow(!show)}>
      {show ? <EyeOff size={16} /> : <Eye size={16} />}
    </button>
  </div>
}

function FormSection({ step, title, children, aside }: { step?: number; title: string; children: ReactNode; aside?: ReactNode }) {
  return <section className="form-section">
    <header>{step !== undefined && <span className="step-dot">{step}</span>}<h3>{title}</h3>{aside}</header>
    <div className="form-section-body">{children}</div>
  </section>
}

function CredentialForm({ credential, t, locale, onClose, onDone }: {
  credential: Credential | null; t: Copy; locale: Locale; onClose: () => void; onDone: () => Promise<void>
}) {
  const modal = useModal(onClose)
  const toast = useToast()
  const [kind, setKind] = useState<Credential['kind']>(credential?.kind ?? 'api-key')
  const [projectId, setProjectId] = useState(credential?.projectId ?? '')
  const [privateKey, setPrivateKey] = useState('')
  const [publicKey, setPublicKey] = useState('')
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState(false)
  const [signing, setSigning] = useState(false)
  const [jwt, setJwt] = useState<{ value: string; expiresAt: Date }>()
  const [signError, setSignError] = useState('')
  const [testOpen, setTestOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const addingSecret = !credential || kind !== credential.kind
  const busy = saving || signing || generating

  async function generate() {
    setGenerating(true)
    setGenError(false)
    setJwt(undefined)
    setSignError('')
    try {
      const keys = await generateEd25519()
      setPrivateKey(keys.privateKey)
      setPublicKey(keys.publicKey)
    } catch {
      setGenError(true)
    } finally {
      setGenerating(false)
    }
  }

  async function sign(form: HTMLFormElement | null) {
    if (!form) return
    setJwt(undefined)
    setSignError('')
    const data = new FormData(form)
    const developerId = String(data.get('developerId') ?? '').trim()
    const credentialId = String(data.get('credentialId') ?? '').trim()
    const project = projectId.trim()
    if (!/^Q[A-Za-z0-9]{9}$/.test(developerId) || !/^[\w-]{1,100}$/.test(project) ||
        !/^[\w-]{1,100}$/.test(credentialId) || !privateKey.trim()) {
      setSignError(t.jwtInputs)
      return
    }
    setSigning(true)
    try {
      const value = await createQweatherJwt({ developerId, projectId: project, credentialId, privateKey: privateKey.trim() })
      const payload = JSON.parse(atob(value.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))) as { exp: number }
      setJwt({ value, expiresAt: new Date(payload.exp * 1000) })
    } catch {
      setSignError(t.jwtFailed)
    } finally {
      setSigning(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const apiKey = String(data.get('apiKey') ?? '').trim()
    const project = projectId.trim()
    const secret = privateKey.trim()
    const details = kind === 'jwt' ? {
      developerId: String(data.get('developerId') ?? '').trim(),
      projectId: project,
      credentialId: String(data.get('credentialId') ?? '').trim(),
      ...(secret && { privateKey: secret }),
    } : { ...(apiKey && { apiKey }), ...(project && { projectId: project }) }
    setSaving(true)
    setError('')
    try {
      await request('/admin/credentials', 'POST', {
        ...(credential && { id: credential.id }),
        name: String(data.get('name') ?? '').trim(),
        host: String(data.get('host') ?? '').trim(),
        kind,
        ...details,
      })
      await onDone()
      toast('success', credential ? t.credentialUpdated : t.credentialAdded)
      modal.close()
    } catch (error) {
      setError(requestMessage(error, t))
      setSaving(false)
      form.querySelector('.modal-body')?.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  return <Modal {...modal.props} variant="sheet" t={t} locked={saving || signing} onSubmit={submit}
    icon={<KeyRound size={20} />} title={credential ? t.editCredential : t.newCredential} description={t.credentialFormIntro}
    footer={<>
      <button className="button ghost" type="button" disabled={saving || signing} onClick={modal.close}>{t.cancel}</button>
      <button className="button primary" type="submit" disabled={busy}>{saving ? t.saving : credential ? t.save : t.newCredential}</button>
    </>}>
    <div onChange={() => { setJwt(undefined); setSignError('') }} className="form-stack">
      {error && <Alert>{error}</Alert>}
      <FormSection step={1} title={t.basics}>
        <Field label={t.credentialName}>
          {(props) => <input {...props} name="name" required maxLength={80} defaultValue={credential?.name} placeholder={t.credentialNameHint} />}
        </Field>
        <div className="field">
          <span className="field-label">{t.credentialKind}</span>
          <div className="choice-grid">
            <ChoiceCard name="kind" value="api-key" selected={kind === 'api-key'} onSelect={() => setKind('api-key')}
              icon={<KeyRound size={18} />} title={t.apiKey} detail={t.apiKeyDetail} />
            <ChoiceCard name="kind" value="jwt" selected={kind === 'jwt'} onSelect={() => setKind('jwt')}
              icon={<FileKey2 size={18} />} title={t.jwt} detail={t.jwtDetail} />
          </div>
        </div>
        <Field label={t.credentialHost} hint={t.credentialHostHint}
          aside={<OutsideLink href="https://dev.qweather.com/docs/configuration/api-host/">{t.hostDocs}</OutsideLink>}>
          {(props) => <input {...props} name="host" required maxLength={253} autoCapitalize="none" spellCheck={false} className="mono"
            defaultValue={credential?.host} placeholder="abc1234xyz.re.qweatherapi.com" />}
        </Field>
      </FormSection>

      {kind === 'api-key' ? <FormSection step={2} title={t.secret} key="api">
        <Field label={t.apiKey} hint={addingSecret ? undefined : t.leaveSecret}>
          {(props) => <SecretInput {...props} t={t} name="apiKey" required={addingSecret} placeholder={addingSecret ? '' : '••••••••••••'} />}
        </Field>
        <Field label={t.optionalProjectId} hint={t.apiKeyProjectHint}>
          {(props) => <input {...props} name="projectId" maxLength={100} pattern="(?:[A-Za-z0-9_]|-){1,100}" value={projectId} className="mono"
            spellCheck={false} autoCapitalize="none" onChange={(event) => setProjectId(event.target.value)} />}
        </Field>
      </FormSection> : <>
        <FormSection step={2} title={t.keyPair} key="keys"
          aside={<OutsideLink href="https://dev.qweather.com/docs/configuration/authentication/">{t.authDocs}</OutsideLink>}>
          {!publicKey && <div className="generate-callout">
            <span className="generate-glyph"><WandSparkles size={18} /></span>
            <div><strong>{t.generateKeys}</strong><p className="field-hint">{t.generateKeysHint}</p></div>
            <button className="button soft" type="button" disabled={busy} onClick={() => void generate()}>
              <Sparkles size={15} aria-hidden="true" />{generating ? t.generating : t.generate}
            </button>
          </div>}
          {genError && <Alert>{t.generatingFailed}</Alert>}
          {publicKey && <div className="key-result reveal">
            <span className="field-label">{t.publicKey}</span>
            <CodeBlock t={t} value={publicKey} language="PEM" />
            <Alert tone="warning">{t.registerKey}</Alert>
            <div className="button-row">
              <button className="button soft compact" type="button" onClick={() => downloadPem(publicKey, 'qweather-public.pem')}>
                <Download size={14} aria-hidden="true" />{t.downloadPublic}
              </button>
              <button className="button soft compact" type="button" onClick={() => downloadPem(privateKey, 'qweather-private.pem')}>
                <Download size={14} aria-hidden="true" />{t.downloadPrivate}
              </button>
            </div>
          </div>}
          <Field label={t.privateKey} hint={addingSecret ? t.privateKeyHint : t.leaveSecret}>
            {(props) => <textarea {...props} className="mono" name="privateKey" rows={4} spellCheck={false} required={addingSecret} readOnly={signing}
              placeholder="-----BEGIN PRIVATE KEY-----" value={privateKey} onChange={(event) => {
                setPrivateKey(event.target.value)
                setPublicKey('')
              }} />}
          </Field>
        </FormSection>
        <FormSection step={3} title={t.identifiers} key="ids">
          <Field label={t.developerId}>
            {(props) => <input {...props} name="developerId" required pattern="Q[A-Za-z0-9]{9}" placeholder="Q123456789" readOnly={signing} className="mono"
              defaultValue={credential?.developerId} spellCheck={false} autoCapitalize="none" />}
          </Field>
          <div className="field-grid">
            <Field label={t.projectId}>
              {(props) => <input {...props} name="projectId" required maxLength={100} readOnly={signing} value={projectId} className="mono"
                spellCheck={false} autoCapitalize="none" onChange={(event) => setProjectId(event.target.value)} />}
            </Field>
            <Field label={t.credentialId}>
              {(props) => <input {...props} name="credentialId" required maxLength={100} readOnly={signing} className="mono"
                defaultValue={credential?.credentialId} spellCheck={false} autoCapitalize="none" />}
            </Field>
          </div>
        </FormSection>
        <section className={cx('disclosure', testOpen && 'open')}>
          <button type="button" className="disclosure-trigger" aria-expanded={testOpen} onClick={() => setTestOpen(!testOpen)}>
            <ShieldCheck size={16} aria-hidden="true" />
            <span><strong>{t.browserJwt}</strong><small>{t.browserJwtHint}</small></span>
            <ChevronDown size={16} className="disclosure-chevron" aria-hidden="true" />
          </button>
          <div className="disclosure-panel"><div className="disclosure-inner">
            <button className="button soft" type="button" disabled={busy} onClick={(event) => void sign(event.currentTarget.form)}>
              <KeyRound size={15} aria-hidden="true" />{signing ? t.generating : t.signJwt}
            </button>
            {signError && <Alert>{signError}</Alert>}
            {jwt && <div className="reveal form-stack">
              <CodeBlock value={jwt.value} t={t} language="JWT" wrap />
              <p className="field-hint">{t.jwtExpiry} <time dateTime={jwt.expiresAt.toISOString()}>{jwt.expiresAt.toLocaleTimeString(locale)}</time></p>
            </div>}
          </div></div>
        </section>
      </>}
    </div>
  </Modal>
}

function RowActions({ t, title, onEdit, onRemove, revoke }: { t: Copy; title: string; onEdit: () => void; onRemove: () => void; revoke?: boolean }) {
  const label = revoke ? t.revoke : t.remove
  return <div className="row-actions">
    <button className="icon-button" type="button" aria-label={`${t.edit} ${title}`} data-tip={t.edit} onClick={onEdit}><Pencil size={15} /></button>
    <button className="icon-button danger-hover" type="button" aria-label={`${label} ${title}`} data-tip={label} onClick={onRemove}><Trash2 size={15} /></button>
  </div>
}

export function CredentialsPanel({ t, locale, credentials, refresh }: {
  t: Copy; locale: Locale; credentials: Credential[]; refresh: () => Promise<void>
}) {
  const [editing, setEditing] = useState<Credential | null | undefined>(undefined)
  const [removing, setRemoving] = useState<Credential | null>(null)
  const add = <button className="button primary" type="button" onClick={() => setEditing(null)}>
    <Plus size={16} aria-hidden="true" />{t.newCredential}
  </button>
  const projects = new Set(credentials.map((credential) => credential.projectId).filter(Boolean)).size

  return <section className="page">
    <PageHeader eyebrow={t.groupManage} title={t.credentials} detail={t.credentialsIntro} action={credentials.length > 0 ? add : undefined} />
    {credentials.length === 0 ? <Empty icon={KeyRound} title={t.emptyCredentials} detail={t.emptyCredentialsDetail} action={add} /> : <>
      <div className="pool-banner glass reveal">
        <span className="pool-orbs" aria-hidden="true">{credentials.slice(0, 5).map((credential, index) => <i key={credential.id} style={{ '--i': index } as React.CSSProperties} />)}</span>
        <div><strong>{t.poolTitle.replace('{n}', String(credentials.length))}</strong><p>{t.poolDetail}{projects > 0 && ` ${t.poolProjects.replace('{n}', String(projects))}`}</p></div>
      </div>
      <ul className="card-grid">{credentials.map((credential, index) => <li className="item-card glass reveal" key={credential.id} style={{ '--i': index } as React.CSSProperties}>
        <div className="item-card-top">
          <span className={cx('item-icon', credential.kind === 'jwt' ? 'tone-violet' : 'tone-sky')}>
            {credential.kind === 'jwt' ? <FileKey2 size={19} /> : <KeyRound size={19} />}
          </span>
          <div className="item-title">
            <strong title={credential.name}>{credential.name}</strong>
            <span className={cx('pill', credential.kind === 'jwt' ? 'pill-violet' : 'pill-sky')}>{credential.kind === 'jwt' ? t.jwt : t.apiKey}</span>
          </div>
          <RowActions t={t} title={credential.name} onEdit={() => setEditing(credential)} onRemove={() => setRemoving(credential)} />
        </div>
        <dl className="item-meta">
          <div><dt><Globe size={13} />{t.credentialHost}</dt><dd><code>{credential.host}</code></dd></div>
          {credential.projectId && <div><dt><Database size={13} />{t.projectId}</dt><dd><code>{credential.projectId}</code></dd></div>}
          {credential.developerId && <div><dt><Sparkles size={13} />{t.developerId}</dt><dd><code>{credential.developerId}</code></dd></div>}
        </dl>
      </li>)}
      <li className="reveal" style={{ '--i': credentials.length } as React.CSSProperties}>
        <button type="button" className="add-card" onClick={() => setEditing(null)}><Plus size={20} /><span>{t.newCredential}</span></button>
      </li>
      </ul>
    </>}
    {editing !== undefined && <CredentialForm credential={editing} t={t} locale={locale} onClose={() => setEditing(undefined)} onDone={refresh} />}
    {removing && <ConfirmRemove item={removing} t={t} onClose={() => setRemoving(null)} onDone={refresh} />}
  </section>
}

const ipPattern = /^[0-9a-f.:]+(?:\/\d{1,3})?$/i
const normalizeIp = (value: string) => ipPattern.test(value) && /[.:]/.test(value) ? value.toLowerCase() : null

function ToolPicker({ tools, selected, setSelected, t, locale }: {
  tools: ToolInfo[]; selected: Set<string>; setSelected: (next: Set<string>) => void; t: Copy; locale: Locale
}) {
  const [query, setQuery] = useState('')
  const groups = useMemo(() => {
    const map = new Map<string, (ToolInfo & { label: string })[]>()
    for (const tool of tools) {
      const label = catalogCopy(locale, tool.name, tool.title).title
      const haystack = `${label} ${tool.name} ${categoryName(t, tool.category)}`.toLowerCase()
      if (query && !haystack.includes(query.trim().toLowerCase())) continue
      map.set(tool.category, [...(map.get(tool.category) ?? []), { ...tool, label }])
    }
    return [...map]
  }, [tools, query, locale, t])
  const id = useId()

  function toggle(names: string[], on: boolean) {
    const next = new Set(selected)
    for (const name of names) on ? next.add(name) : next.delete(name)
    setSelected(next)
  }

  return <div className="tool-picker">
    <div className="tool-picker-bar">
      <label className="search-field small">
        <Search size={15} aria-hidden="true" />
        <input type="search" value={query} placeholder={t.searchTools} aria-label={t.searchTools} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <span className="pill pill-sky">{selected.size} / {tools.length}</span>
      <button type="button" className="text-button" onClick={() => setSelected(selected.size === tools.length ? new Set() : new Set(tools.map((tool) => tool.name)))}>
        {selected.size === tools.length ? t.selectNone : t.selectAll}
      </button>
    </div>
    <div className="tool-groups">
      {groups.length === 0 && <p className="muted-note">{t.noMatches}</p>}
      {groups.map(([category, items]) => {
        const count = items.filter((tool) => selected.has(tool.name)).length
        const all = count === items.length
        return <fieldset key={category} className="tool-group">
          <legend>
            <button type="button" className={cx('check', all && 'on', count > 0 && !all && 'mixed')} role="checkbox"
              aria-checked={all ? true : count ? 'mixed' : false} onClick={() => toggle(items.map((tool) => tool.name), !all)}>
              <Check size={11} strokeWidth={3.5} />
            </button>
            <CategoryIcon category={category} size={14} />
            <span>{categoryName(t, category)}</span>
            <small>{count}/{items.length}</small>
          </legend>
          {items.map((tool) => <label key={tool.name} className={cx('tool-option', selected.has(tool.name) && 'on')}>
            <input type="checkbox" className="sr-only" checked={selected.has(tool.name)} aria-describedby={`${id}-${tool.name}`}
              onChange={(event) => toggle([tool.name], event.target.checked)} />
            <span className="check" aria-hidden="true"><Check size={11} strokeWidth={3.5} /></span>
            <span className="tool-option-text"><span>{tool.label}</span><code id={`${id}-${tool.name}`}>{tool.name}</code></span>
          </label>)}
        </fieldset>
      })}
    </div>
  </div>
}

function TokenForm({ token, tools, t, locale, onClose, onDone }: {
  token: AccessToken | null; tools: ToolInfo[]; t: Copy; locale: Locale; onClose: () => void; onDone: (token?: string) => Promise<void>
}) {
  const modal = useModal(onClose)
  const toast = useToast()
  const [apiAccess, setApiAccess] = useState(token?.apiAccess ?? false)
  const [mcpAccess, setMcpAccess] = useState(token?.mcpAccess ?? true)
  const [enabled, setEnabled] = useState(token?.enabled ?? true)
  const [mode, setMode] = useState<'all' | 'some'>(token?.tools == null ? 'all' : 'some')
  const [selected, setSelected] = useState(() => new Set((token?.tools ?? []).filter((name) => tools.some((tool) => tool.name === name))))
  const [ips, setIps] = useState(token?.ipWhitelist ?? [])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const ipId = useId()

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    try {
      const result = await request<{ token?: string }>('/admin/tokens', 'POST', {
        ...(token && { id: token.id }),
        name: String(data.get('name') ?? '').trim(),
        apiAccess,
        mcpAccess,
        tools: mode === 'all' ? null : [...selected],
        ipWhitelist: ips,
        enabled,
      })
      if (token) toast('success', t.tokenUpdated)
      await onDone(result.token)
      modal.close()
    } catch (error) {
      setError(requestMessage(error, t))
      setSaving(false)
    }
  }

  return <Modal {...modal.props} variant="sheet" size="lg" t={t} locked={saving} onSubmit={submit}
    icon={<Ticket size={20} />} title={token ? t.editToken : t.newToken} description={t.tokenFormIntro}
    footer={<>
      <button className="button ghost" type="button" disabled={saving} onClick={modal.close}>{t.cancel}</button>
      <button className="button primary" type="submit" disabled={saving}>{saving ? t.saving : token ? t.save : t.newToken}</button>
    </>}>
    <div className="form-stack">
      {error && <Alert>{error}</Alert>}
      <FormSection step={1} title={t.basics}>
        <Field label={t.tokenName}>
          {(props) => <input {...props} name="name" required maxLength={80} defaultValue={token?.name} placeholder={t.tokenNameHint} />}
        </Field>
        <SwitchRow label={t.tokenEnabled} hint={t.tokenEnabledHint} checked={enabled} onChange={setEnabled} />
      </FormSection>
      <FormSection step={2} title={t.permissions}>
        <div className="choice-grid">
          <ChoiceCard multi name="mcp" value="mcp" selected={mcpAccess} onSelect={() => setMcpAccess(!mcpAccess)}
            icon={<Network size={18} />} title={t.mcpAccess} detail={t.mcpAccessDetail} />
          <ChoiceCard multi name="api" value="api" selected={apiAccess} onSelect={() => setApiAccess(!apiAccess)}
            icon={<Braces size={18} />} title={t.apiAccess} detail={t.apiAccessDetail} />
        </div>
        {!mcpAccess && !apiAccess && <Alert tone="warning">{t.noAccessWarning}</Alert>}
        {mcpAccess && <div className="reveal form-stack">
          <div className="field-top">
            <span className="field-label">{t.mcpToolPermissions}</span>
            <Segmented size="sm" label={t.mcpToolPermissions} value={mode} onChange={setMode}
              options={[{ value: 'all', label: t.allTools }, { value: 'some', label: t.selectedTools }]} />
          </div>
          {mode === 'some' && selected.size === 0 && <Alert tone="warning">{t.noToolsWarning}</Alert>}
          {mode === 'some' ? <ToolPicker tools={tools} selected={selected} setSelected={setSelected} t={t} locale={locale} />
            : <p className="field-hint">{t.allToolsHint.replace('{n}', String(tools.length))}</p>}
        </div>}
      </FormSection>
      <FormSection step={3} title={t.network}>
        <div className="field">
          <div className="field-top"><label className="field-label" htmlFor={ipId}>{t.ipList}</label><small className="counter">{ips.length}/50</small></div>
          <TagInput id={ipId} values={ips} onChange={setIps} normalize={normalizeIp} separators={/[\s,;]+/} max={50}
            placeholder="203.0.113.0/24" invalidMessage={t.errors.invalid_ip} describedBy={`${ipId}-hint`} />
          <span className="field-hint" id={`${ipId}-hint`}>{t.ipHint}</span>
        </div>
      </FormSection>
    </div>
  </Modal>
}

function TokenReveal({ value, t, origin, onClose }: { value: string; t: Copy; origin: string; onClose: () => void }) {
  const modal = useModal(onClose)
  return <Modal {...modal.props} size="lg" tone="success" t={t} icon={<ShieldCheck size={20} />}
    title={t.tokenReady} description={t.tokenReadyDetail}
    footer={<button className="button primary" type="button" onClick={modal.close}>{t.done}</button>}>
    <div className="token-reveal">
      <div className="token-ticket">
        <span className="token-ticket-label"><Ticket size={14} />{t.tokenValue}</span>
        <code>{value}</code>
        <CopyButton value={value} t={t} variant="solid" label />
      </div>
      <Alert tone="warning">{t.tokenOnce}</Alert>
      <div className="form-stack">
        <h3 className="section-title">{t.useItNow}</h3>
        <ClientSnippets t={t} origin={origin} token={value} />
      </div>
    </div>
  </Modal>
}

export function TokensPanel({ t, locale, origin, tokens, tools, refresh }: {
  t: Copy; locale: Locale; origin: string; tokens: AccessToken[]; tools: ToolInfo[]; refresh: () => Promise<void>
}) {
  const toast = useToast()
  const [editing, setEditing] = useState<AccessToken | null | undefined>(undefined)
  const [removing, setRemoving] = useState<AccessToken | null>(null)
  const [plaintext, setPlaintext] = useState<string>()
  const [toggling, setToggling] = useState<string>()
  const add = <button className="button primary" type="button" onClick={() => setEditing(null)}>
    <Plus size={16} aria-hidden="true" />{t.newToken}
  </button>

  async function saved(value?: string) {
    await refresh()
    if (value) setTimeout(() => setPlaintext(value), 240)
  }

  async function toggle(token: AccessToken, enabled: boolean) {
    setToggling(token.id)
    try {
      const { id, name, apiAccess, mcpAccess, tools, ipWhitelist } = token
      await request('/admin/tokens', 'POST', { id, name, apiAccess, mcpAccess, tools, ipWhitelist, enabled })
      await refresh()
      toast('success', enabled ? t.tokenEnabledToast : t.tokenDisabledToast)
    } catch (error) {
      toast('error', requestMessage(error, t))
    } finally {
      setToggling(undefined)
    }
  }

  return <section className="page">
    <PageHeader eyebrow={t.groupManage} title={t.tokens} detail={t.tokensIntro} action={tokens.length > 0 ? add : undefined} />
    {tokens.length === 0 ? <Empty icon={Ticket} title={t.emptyTokens} detail={t.emptyTokensDetail} action={add} /> :
      <ul className="token-list">{tokens.map((token, index) => {
        const switchId = `token-${token.id}`
        return <li className={cx('token-row glass reveal', !token.enabled && 'is-off')} key={token.id} style={{ '--i': index } as React.CSSProperties}>
          <span className="item-icon tone-amber"><Ticket size={19} /></span>
          <div className="token-main">
            <div className="item-title">
              <strong id={switchId}>{token.name}</strong>
              <code className="token-prefix">{token.prefix}…</code>
            </div>
            <div className="chip-row">
              {token.mcpAccess && <span className="pill pill-sky"><Network size={12} />{t.mcpAccess} · {token.tools === null ? t.allTools : `${token.tools.length} ${t.toolsSelected}`}</span>}
              {token.apiAccess && <span className="pill pill-violet"><Braces size={12} />{t.apiAccess}</span>}
              {!token.apiAccess && !token.mcpAccess && <span className="pill pill-muted"><TriangleAlert size={12} />{t.noAccess}</span>}
              {token.ipWhitelist.length > 0 && <span className="pill pill-muted" title={token.ipWhitelist.join('\n')}><Globe size={12} />{t.ipList} · {token.ipWhitelist.length}</span>}
              <span className="token-date" title={new Date(token.createdAt).toLocaleString(locale)}>{t.created} {relativeTime(token.createdAt, locale)}</span>
            </div>
          </div>
          <div className="token-status">
            <span className={cx('status-text', token.enabled && 'on')}>{token.enabled ? t.enabled : t.disabled}</span>
            <Switch checked={token.enabled} labelledBy={switchId} disabled={toggling === token.id} onChange={(value) => void toggle(token, value)} />
          </div>
          <RowActions t={t} title={token.name} revoke onEdit={() => setEditing(token)} onRemove={() => setRemoving(token)} />
        </li>
      })}</ul>}
    {editing !== undefined && <TokenForm token={editing} tools={tools} t={t} locale={locale} onClose={() => setEditing(undefined)} onDone={saved} />}
    {removing && <ConfirmRemove item={removing} token t={t} onClose={() => setRemoving(null)} onDone={refresh} />}
    {plaintext && <TokenReveal value={plaintext} t={t} origin={origin} onClose={() => setPlaintext(undefined)} />}
  </section>
}

const intervals = [5, 10, 15, 20, 30, 60, 120, 180, 240, 360, 480, 720, 1440]

function intervalLabel(t: Copy, minutes: number) {
  if (minutes === 1440) return t.everyDay
  return minutes < 60 ? t.everyMinutes.replace('{n}', String(minutes))
    : minutes === 60 ? t.everyHour : t.everyHours.replace('{n}', String(minutes / 60))
}

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

function zoneOffset(timeZone: string) {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(new Date())
      .find((part) => part.type === 'timeZoneName')?.value
    return name === 'GMT' ? 'UTC' : name?.replace('GMT', 'UTC') ?? ''
  } catch { return '' }
}

function timeZones(current: string) {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] }
  const list = intl.supportedValuesOf?.('timeZone') ?? []
  return [...new Set(['UTC', current, Intl.DateTimeFormat().resolvedOptions().timeZone, ...list])].filter(Boolean)
}

/** Previews the upcoming slots exactly as the server computes them. */
function previewRuns(interval: number, anchor: number, timeZone: string, count = 3) {
  const runs: number[] = []
  try {
    const format = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', hour: 'numeric', minute: 'numeric' })
    const minuteOf = (time: number) => {
      const parts = Object.fromEntries(format.formatToParts(time).map((part) => [part.type, part.value]))
      return (Number(parts.hour) % 24) * 60 + Number(parts.minute)
    }
    const base = ((anchor % interval) + interval) % interval
    let time = Math.ceil((Date.now() + 1000) / 60_000) * 60_000
    for (let step = 0; runs.length < count && step < 3 * 1440; step++, time += 60_000) {
      if ((minuteOf(time) - base + 1440) % interval === 0) runs.push(time)
    }
  } catch { /* invalid zone */ }
  return runs
}

function ScheduleStatusLine({ t, locale, schedule, timeZone }: { t: Copy; locale: Locale; schedule: ScheduleStatus | null; timeZone: string }) {
  const format = (time: number) => new Date(time).toLocaleString(locale, { timeZone, dateStyle: 'medium', timeStyle: 'short' })
  const last = schedule?.lastRun
  return <div className="schedule-status">
    <div className="schedule-stat">
      <span className="schedule-stat-label"><Clock size={13} />{t.nextRun}</span>
      <strong>{schedule?.nextRunAt ? format(schedule.nextRunAt) : '—'}</strong>
      {schedule?.nextRunAt && <small>{relativeTime(new Date(schedule.nextRunAt).toISOString(), locale)}</small>}
    </div>
    <div className="schedule-stat">
      <span className="schedule-stat-label"><Activity size={13} />{t.lastRun}</span>
      {last ? <>
        <strong className={cx('run-result', last.ok ? 'ok' : 'bad')}>
          {last.ok ? <CircleCheck size={14} /> : <TriangleAlert size={14} />}
          {last.skipped === 'no-credentials' ? t.runNoCredentials : last.ok
            ? t.runOk.replace('{n}', String(last.inserted ?? 0))
            : last.error ? t.runError : t.runPartial.replace('{n}', String(last.failures ?? 0))}
        </strong>
        <small>{relativeTime(new Date(last.at).toISOString(), locale)} · {last.durationMs} ms</small>
      </> : <strong>{t.neverRun}</strong>}
    </div>
  </div>
}

export function SettingsPanel({ t, locale, settings, schedule, refresh, preferences, onLogout, locationSearchEnabled }: {
  t: Copy; locale: Locale; settings: Settings; schedule: ScheduleStatus | null; refresh: () => Promise<void>
  preferences: ReactNode; onLogout: () => void; locationSearchEnabled: boolean
}) {
  const toast = useToast()
  const [cache, setCache] = useState(settings.cacheEnabled)
  const [events, setEvents] = useState(settings.eventsEnabled)
  const [locations, setLocations] = useState(settings.eventLocations ?? [])
  const [pickingLocation, setPickingLocation] = useState(false)
  const [interval, setInterval] = useState(settings.eventInterval)
  const [anchor, setAnchor] = useState(settings.eventAnchor)
  const [zone, setZone] = useState(settings.eventTimezone)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')
  const locationId = useId()
  const scheduleId = useId()
  const zones = useMemo(() => timeZones(settings.eventTimezone).map((value) => ({ value, label: value.replace(/_/g, ' '), hint: zoneOffset(value) })), [settings.eventTimezone])
  const browserZone = typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : 'UTC'
  const anchors = useMemo(() => Array.from({ length: Math.min(interval, 1440) / Math.min(interval, 30) }, (_, index) => {
    const value = index * Math.min(interval, 30)
    return { value: String(value), label: clock(value) }
  }), [interval])
  const preview = useMemo(() => events ? previewRuns(interval, anchor, zone) : [], [events, interval, anchor, zone])
  const dirty = cache !== settings.cacheEnabled || events !== settings.eventsEnabled ||
    locations.join('|') !== (settings.eventLocations ?? []).join('|') ||
    interval !== settings.eventInterval || anchor !== settings.eventAnchor || zone !== settings.eventTimezone

  function discard() {
    setCache(settings.cacheEnabled)
    setEvents(settings.eventsEnabled)
    setLocations(settings.eventLocations ?? [])
    setInterval(settings.eventInterval)
    setAnchor(settings.eventAnchor)
    setZone(settings.eventTimezone)
    setError('')
  }

  function changeInterval(value: number) {
    setInterval(value)
    setAnchor((current) => value <= 30 ? 0 : current % value - (current % value) % Math.min(value, 30))
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (events && !locations.length) {
      setError(t.errors.invalid_event_locations)
      return
    }
    setSaving(true)
    setError('')
    try {
      await request('/admin/settings', 'PUT', {
        cacheEnabled: cache, eventsEnabled: events, eventLocations: locations,
        eventInterval: interval, eventAnchor: anchor, eventTimezone: zone,
      })
      await refresh()
      toast('success', events && !settings.eventsEnabled ? t.scheduleStarted : !events && settings.eventsEnabled ? t.scheduleStopped : t.saved)
    } catch (error) {
      setError(requestMessage(error, t))
    } finally {
      setSaving(false)
    }
  }

  async function runNow() {
    setRunning(true)
    try {
      const result = await request<{ schedule: ScheduleStatus }>('/admin/events/run', 'POST', {})
      await refresh()
      toast(result.schedule.lastRun?.ok ? 'success' : 'error', result.schedule.lastRun?.ok ? t.runFinished : t.runError)
    } catch (error) {
      toast('error', requestMessage(error, t))
    } finally {
      setRunning(false)
    }
  }

  return <section className="page">
    <PageHeader eyebrow={t.groupSystem} title={t.settings} detail={t.settingsIntro} />
    <form className="settings-grid" onSubmit={submit}>
      {error && <Alert>{error}</Alert>}
      <div className="glass setting-card reveal" style={{ '--i': 0 } as React.CSSProperties}>
        <SwitchRow icon={<Database size={18} />} label={t.cacheTitle} hint={t.cacheHint} checked={cache} onChange={setCache} />
      </div>
      <div className="glass setting-card reveal" style={{ '--i': 1 } as React.CSSProperties}>
        <SwitchRow icon={<Bell size={18} />} label={t.eventsTitle} hint={t.eventsHint} checked={events} onChange={setEvents} />
        <div className={cx('collapse', events && 'open')}><div className="collapse-inner">
          <div className="setting-events">
            {settings.eventsEnabled && <ScheduleStatusLine t={t} locale={locale} schedule={schedule} timeZone={settings.eventTimezone} />}
            <div className="field">
              <div className="field-top"><label className="field-label" htmlFor={locationId}>{t.eventLocations}</label><small className="counter">{locations.length}/8</small></div>
              <div className="button-row">
                <button type="button" className="button soft compact" onClick={() => setPickingLocation(true)} disabled={locations.length >= 8} aria-haspopup="dialog">
                  <MapPin size={15} aria-hidden="true" />{t.chooseEventLocation}
                </button>
              </div>
              <TagInput id={locationId} values={locations} onChange={setLocations} normalize={canonicalLocation} separators={/[\s;]+/} max={8}
                placeholder="116.41,39.92" invalidMessage={t.errors.invalid_event_locations} describedBy={`${locationId}-hint`} />
              <span className="field-hint" id={`${locationId}-hint`}>{t.eventLocationsHint}</span>
            </div>
            <div className="schedule-grid">
              <div className="field">
                <label className="field-label" htmlFor={`${scheduleId}-interval`}>{t.frequency}</label>
                <Select id={`${scheduleId}-interval`} label={t.frequency} value={String(interval)} onChange={(value) => changeInterval(Number(value))}
                  options={intervals.map((value) => ({ value: String(value), label: intervalLabel(t, value) }))} />
              </div>
              <div className="field">
                <label className="field-label" htmlFor={`${scheduleId}-anchor`}>{interval === 1440 ? t.runAt : t.startAt}</label>
                <Select id={`${scheduleId}-anchor`} label={t.startAt} value={String(anchor)} onChange={(value) => setAnchor(Number(value))}
                  options={anchors} />
              </div>
              <div className="field schedule-zone">
                <div className="field-top">
                  <label className="field-label" htmlFor={`${scheduleId}-zone`}>{t.timeZone}</label>
                  {zone !== browserZone && <button type="button" className="text-button" onClick={() => setZone(browserZone)}>{t.useMyZone}</button>}
                </div>
                <Select id={`${scheduleId}-zone`} label={t.timeZone} searchable searchLabel={t.searchTimeZone} value={zone} onChange={setZone} options={zones} />
              </div>
            </div>
            {preview.length > 0 && <div className="run-preview">
              <span className="field-hint">{t.upcomingRuns}</span>
              <div className="chip-row">{preview.map((time) => <span key={time} className="code-chip">
                {new Date(time).toLocaleString(locale, { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit' })}
              </span>)}</div>
              <span className="field-hint">{t.costHint.replace('{n}', String(Math.round(1440 / interval) * Math.max(1, locations.length)))}</span>
            </div>}
            {settings.eventsEnabled && <div className="button-row">
              <button type="button" className="button soft compact" disabled={running || dirty} onClick={() => void runNow()}
                title={dirty ? t.saveFirst : undefined}>
                <Play size={14} />{running ? t.running : t.runNow}
              </button>
            </div>}
          </div>
        </div></div>
        {!events && <p className="field-hint idle-note"><Moon size={13} />{t.eventsIdle}</p>}
      </div>
      <div className={cx('save-bar', dirty && 'show')} aria-hidden={!dirty}>
        <span className="save-bar-dot" /><span>{t.unsaved}</span>
        <button type="button" className="button ghost compact" tabIndex={dirty ? 0 : -1} disabled={saving} onClick={discard}><Undo2 size={14} />{t.discard}</button>
        <button type="submit" className="button primary compact" tabIndex={dirty ? 0 : -1} disabled={saving}>{saving ? t.saving : t.save}<ArrowRight size={14} /></button>
      </div>
    </form>
    {pickingLocation && <LocationPicker t={t} locale={locale} locations={locations} searchEnabled={locationSearchEnabled}
      onSelect={(coordinate) => {
        const value = canonicalLocation(coordinate)
        if (value) setLocations((current) => current.includes(value) || current.length >= 8 ? current : [...current, value])
      }} onClose={() => setPickingLocation(false)} />}
    <div className="glass setting-card reveal" style={{ '--i': 2 } as React.CSSProperties}>
      <h2 className="section-title">{t.preferences}</h2>
      {preferences}
    </div>
    <div className="glass setting-card account-card reveal" style={{ '--i': 3 } as React.CSSProperties}>
      <div><h2 className="section-title">{t.session}</h2><p className="field-hint">{t.sessionHint}</p></div>
      <button type="button" className="button danger-soft" onClick={onLogout}><LogOut size={15} />{t.logout}</button>
    </div>
  </section>
}
