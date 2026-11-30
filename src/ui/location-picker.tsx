import {
  Check, CircleAlert, Info, LoaderCircle, Map as MapIcon, MapPin, MapPinCheck, MapPinned, MousePointerClick,
  Satellite, Search, SearchX, X,
} from 'lucide-react'
import {
  Component, Suspense, lazy, useEffect, useId, useRef, useState,
  type KeyboardEvent, type ReactNode,
} from 'react'
import { canonicalLocation } from '../shared/event-location'
import { RequestError, request, requestMessage } from './api'
import { Modal, Segmented, cx, useModal } from './components'
import type { Copy, Locale } from './i18n'
import './location-picker.css'

const LocationMap = lazy(() => import('./location-map'))

type Layer = 'road' | 'satellite'
type Place = { id: string; name: string; detail: string; coordinate: string }
type SearchState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; results: Place[]; attributions: string[] }
  | { status: 'error'; message: string }
type Selection = { coordinate: string; name?: string; attributions?: string[] }

const MAX_LOCATIONS = 8
const SEARCH_DELAY = 320
const searchLang: Record<Locale, string> = { en: 'en', 'zh-Hans': 'zh-hans', 'zh-Hant': 'zh-hant' }

/* ───────── Localized copy ───────── */

const en = {
  title: 'Choose an event location',
  searchLabel: 'Search cities, districts and scenic spots',
  searchPlaceholder: 'Search a city, district or scenic spot',
  searchClear: 'Clear search',
  searchOff: 'Place search needs a QWeather credential. You can still pick any point on the map.',
  searching: 'Searching…',
  searchFailed: 'Place search is unavailable right now. You can still pick a point on the map.',
  noResults: 'No places found. Try another name, or pick on the map.',
  results: '{n} place(s) found',
  added: 'Added',
  layer: 'Map style',
  road: 'Road',
  satellite: 'Satellite',
  map: 'Location map',
  mapHint: 'Click or tap the map to drop a pin',
  mapLoading: 'Loading map…',
  mapFailed: 'The map could not be loaded.',
  pending: 'Alert coordinates',
  precision: 'Rounded to two decimal places for weather alerts.',
  nothing: 'Select a point to continue',
  duplicate: 'This location is already on your list.',
  full: 'You already have {n} locations. Remove one in Settings to add another.',
  clear: 'Clear selection',
  confirm: 'Add location',
  picked: 'Pin placed at {value}.',
  source: 'QWeather',
}

type PickerCopy = typeof en

const copy: Record<Locale, PickerCopy> = {
  en,
  'zh-Hans': {
    title: '选择事件地点',
    searchLabel: '搜索城市、区县和景点',
    searchPlaceholder: '搜索城市、区县或景点',
    searchClear: '清除搜索',
    searchOff: '地点搜索需要和风天气凭据。你仍可直接在地图上选点。',
    searching: '正在搜索…',
    searchFailed: '地点搜索暂时不可用。你仍可直接在地图上选点。',
    noResults: '未找到地点。换个名称试试，或直接在地图上选点。',
    results: '找到 {n} 个地点',
    added: '已添加',
    layer: '地图样式',
    road: '道路',
    satellite: '卫星',
    map: '位置地图',
    mapHint: '点击地图放置图钉',
    mapLoading: '正在加载地图…',
    mapFailed: '地图加载失败。',
    pending: '预警坐标',
    precision: '预警查询坐标四舍五入至两位小数。',
    nothing: '请选择一个地点',
    duplicate: '此地点已在列表中。',
    full: '已有 {n} 个地点。请先在设置中移除一个再添加。',
    clear: '清除选择',
    confirm: '添加地点',
    picked: '图钉已放置在 {value}。',
    source: '和风天气',
  },
  'zh-Hant': {
    title: '選擇事件地點',
    searchLabel: '搜尋城市、行政區和景點',
    searchPlaceholder: '搜尋城市、行政區或景點',
    searchClear: '清除搜尋',
    searchOff: '地點搜尋需要和風天氣憑證。你仍可直接在地圖上選點。',
    searching: '正在搜尋…',
    searchFailed: '地點搜尋暫時無法使用。你仍可直接在地圖上選點。',
    noResults: '找不到地點。請換個名稱試試，或直接在地圖上選點。',
    results: '找到 {n} 個地點',
    added: '已新增',
    layer: '地圖樣式',
    road: '道路',
    satellite: '衛星',
    map: '位置地圖',
    mapHint: '點選地圖以放置圖釘',
    mapLoading: '正在載入地圖…',
    mapFailed: '無法載入地圖。',
    pending: '警報座標',
    precision: '警報查詢座標四捨五入至小數點後兩位。',
    nothing: '請選擇一個地點',
    duplicate: '此地點已在清單中。',
    full: '已有 {n} 個地點。請先在設定中移除一個再新增。',
    clear: '清除選擇',
    confirm: '新增地點',
    picked: '圖釘已放置在 {value}。',
    source: '和風天氣',
  },
}

/* ───────── Helpers ───────── */

function attributionText(source: string, attributions: string[]) {
  return [source, ...attributions.filter((value) => value !== source)].join(' · ')
}

class MapBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

/* ───────── Picker ───────── */

export default function LocationPicker({ t, locale, locations, searchEnabled, onSelect, onClose }: {
  t: Copy; locale: Locale; locations: string[]; searchEnabled: boolean
  onSelect: (coordinate: string) => void; onClose: () => void
}) {
  const c = copy[locale]
  const modal = useModal(onClose)
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const committed = useRef(false)

  const [layer, setLayer] = useState<Layer>('road')
  const [pending, setPending] = useState<Selection | null>(null)
  const [focus, setFocus] = useState<{ coordinate: string } | null>(null)
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState<SearchState>({ status: 'idle' })
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [unconfigured, setUnconfigured] = useState(false)
  const [composing, setComposing] = useState(false)

  const canSearch = searchEnabled && !unconfigured
  const coordinate = pending ? canonicalLocation(pending.coordinate) : null
  const duplicate = coordinate !== null && locations.includes(coordinate)
  const full = locations.length >= MAX_LOCATIONS
  const canConfirm = coordinate !== null && !duplicate && !full && modal.open
  const results = search.status === 'done' ? search.results : []
  const term = query.trim()
  const listOpen = canSearch && open && !composing && term.length > 0 && search.status !== 'idle'

  // Focus the search on desktop only; on touch devices the keyboard would cover the map.
  useEffect(() => {
    if (!canSearch || !window.matchMedia('(pointer: fine)').matches) return
    const frame = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [canSearch])

  useEffect(() => {
    if (!canSearch || composing || !term || !modal.open) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: term, lang: searchLang[locale] })
        const body = await request<{ locations: Place[]; attributions?: string[] }>(`/admin/locations?${params}`, 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        setSearch({ status: 'done', results: body.locations, attributions: body.attributions ?? [] })
      } catch (error) {
        if (controller.signal.aborted) return
        if (error instanceof RequestError && error.code === 'location_search_unconfigured') {
          setUnconfigured(true)
          setSearch({ status: 'idle' })
          return
        }
        const message = error instanceof RequestError && error.status === 429 ? t.errors.rate_limited
          : error instanceof RequestError && error.code === 'location_search_failed' ? c.searchFailed : requestMessage(error, t)
        setSearch({ status: 'error', message })
      }
    }, SEARCH_DELAY)
    return () => { clearTimeout(timer); controller.abort() }
  }, [term, canSearch, composing, locale, modal.open, c.searchFailed, t])

  function changeQuery(value: string) {
    if (value.trim() !== term) {
      setSearch({ status: value.trim() ? 'loading' : 'idle' })
      setActive(-1)
    }
    setQuery(value)
  }

  function pick(value: string) {
    setPending({ coordinate: value })
    setOpen(false)
  }

  function choose(place: Place) {
    setFocus({ coordinate: place.coordinate })
    setPending({ coordinate: place.coordinate, name: place.name, attributions: search.status === 'done' ? search.attributions : [] })
    setOpen(false)
    changeQuery('')
    if (window.matchMedia('(pointer: coarse)').matches) input.current?.blur()
  }

  function confirm() {
    if (!canConfirm || coordinate === null || committed.current) return
    committed.current = true
    onSelect(coordinate)
    modal.close()
  }

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!results.length) return
      setOpen(true)
      const delta = event.key === 'ArrowDown' ? 1 : -1
      setActive((index) => index === -1 ? (delta === 1 ? 0 : results.length - 1) : (index + delta + results.length) % results.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const place = results[active] ?? (results.length === 1 ? results[0] : undefined)
      if (place) choose(place)
    } else if (event.key === 'Escape') {
      // Close the list or clear the query before letting Escape close the dialog.
      if (listOpen) { event.preventDefault(); event.stopPropagation(); setOpen(false) }
      else if (query) { event.preventDefault(); event.stopPropagation(); changeQuery('') }
    }
  }

  useEffect(() => {
    if (active >= 0) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: 'nearest' })
  }, [active, id])

  const warning = full ? c.full.replace('{n}', String(locations.length)) : duplicate ? c.duplicate : null

  return <Modal {...modal.props} t={t} size="lg" icon={<MapPinned size={20} aria-hidden="true" />} title={c.title}
    footer={<>
      <button className="button ghost" type="button" onClick={modal.close}>{t.cancel}</button>
      <button className="button primary" type="button" disabled={!canConfirm} onClick={confirm}>
        <Check size={16} aria-hidden="true" />{c.confirm}
      </button>
    </>}>
    <div className="location-picker">
      <div className="lp-toolbar">
        <div className={cx('lp-search', !canSearch && 'is-off')}>
          <Search size={16} aria-hidden="true" className="lp-search-icon" />
          <input ref={input} type="search" role="combobox" value={query} disabled={!canSearch}
            placeholder={c.searchPlaceholder} aria-label={c.searchLabel} title={canSearch ? undefined : c.searchOff}
            aria-autocomplete="list" aria-expanded={listOpen} aria-controls={`${id}-results`}
            aria-activedescendant={listOpen && active >= 0 ? `${id}-option-${active}` : undefined}
            aria-describedby={canSearch ? undefined : `${id}-search-off`}
            autoComplete="off" autoCapitalize="none" spellCheck={false} enterKeyHint="search" maxLength={100}
            onChange={(event) => { changeQuery(event.target.value); setOpen(true) }}
            onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
            onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onSearchKey} />
          {search.status === 'loading' && <LoaderCircle size={16} className="lp-spin" aria-hidden="true" />}
          {query && canSearch && search.status !== 'loading' && <button type="button" className="lp-search-clear" aria-label={c.searchClear} title={c.searchClear}
            onPointerDown={(event) => event.preventDefault()} onClick={() => { changeQuery(''); input.current?.focus() }}>
            <X size={14} aria-hidden="true" />
          </button>}

          <div className={cx('lp-results', listOpen && 'open')} hidden={!listOpen}>
            {search.status === 'loading' && <p className="lp-results-note"><LoaderCircle size={15} className="lp-spin" aria-hidden="true" />{c.searching}</p>}
            {search.status === 'error' && <p className="lp-results-note is-error"><CircleAlert size={15} aria-hidden="true" />{search.message}</p>}
            {search.status === 'done' && results.length === 0 && <p className="lp-results-note"><SearchX size={15} aria-hidden="true" />{c.noResults}</p>}
            <ul id={`${id}-results`} role="listbox" aria-label={c.searchLabel}>
              {results.map((place, index) => {
                const known = locations.includes(canonicalLocation(place.coordinate) ?? place.coordinate)
                return <li key={place.id || `${place.coordinate}-${index}`} id={`${id}-option-${index}`} role="option" aria-selected={index === active}
                  className={cx(index === active && 'active')} onPointerEnter={() => setActive(index)}
                  onPointerDown={(event) => event.preventDefault()} onClick={() => choose(place)}>
                  <span className="lp-result-icon"><MapPin size={15} aria-hidden="true" /></span>
                  <span className="lp-result-text">
                    <strong>{place.name}</strong>
                    {place.detail && <small>{place.detail}</small>}
                  </span>
                  {known && <span className="pill pill-muted">{c.added}</span>}
                </li>
              })}
            </ul>
            {search.status === 'done' && results.length > 0 && <p className="lp-attribution">{attributionText(c.source, search.attributions)}</p>}
          </div>
        </div>
        <Segmented<Layer> label={c.layer} value={layer} onChange={setLayer} options={[
          { value: 'road', label: c.road, icon: <MapIcon size={15} aria-hidden="true" /> },
          { value: 'satellite', label: c.satellite, icon: <Satellite size={15} aria-hidden="true" /> },
        ]} />
      </div>

      {!canSearch && <p className="lp-note" id={`${id}-search-off`}><Info size={14} aria-hidden="true" />{c.searchOff}</p>}

      <div className="lp-map" role="group" aria-label={c.map} aria-describedby={`${id}-map-hint`}>
        <MapBoundary fallback={<div className="lp-map-state is-error" role="alert">
          <CircleAlert size={20} aria-hidden="true" />
          <span>{c.mapFailed}</span>
        </div>}>
          <Suspense fallback={<div className="lp-map-state" aria-busy="true"><LoaderCircle size={20} className="lp-spin" aria-hidden="true" /><span>{c.mapLoading}</span></div>}>
            <LocationMap locale={locale} layer={layer} locations={locations} coordinate={pending?.coordinate ?? null} focus={focus} onPick={pick} />
          </Suspense>
        </MapBoundary>
        <span className={cx('lp-map-hint', pending && 'hide')} id={`${id}-map-hint`}>
          <MousePointerClick size={14} aria-hidden="true" />{c.mapHint}
        </span>
      </div>

      <div className={cx('lp-selection', pending && 'has-value', warning && 'is-warn')}>
        <span className="lp-selection-icon">{pending ? <MapPinCheck size={18} aria-hidden="true" /> : <MapPin size={18} aria-hidden="true" />}</span>
        <div className="lp-selection-text">
          {pending && coordinate ? <>
            {pending.name && <strong>{pending.name}</strong>}
            <span className="lp-selection-value"><small>{c.pending}</small><code>{coordinate}</code></span>
            <small>{c.precision}</small>
            {pending.attributions && <small className="lp-attribution">{attributionText(c.source, pending.attributions)}</small>}
          </> : <strong>{c.nothing}</strong>}
          {warning && <span className="lp-status">
            <CircleAlert size={13} aria-hidden="true" />{warning}
          </span>}
        </div>
        {pending && <button type="button" className="icon-button" aria-label={c.clear} title={c.clear} onClick={() => setPending(null)}>
          <X size={16} aria-hidden="true" />
        </button>}
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {coordinate ? c.picked.replace('{value}', coordinate) : ''}{listOpen && search.status === 'done' ? ` ${results.length ? c.results.replace('{n}', String(results.length)) : c.noResults}` : ''}
      </p>
    </div>
  </Modal>
}
