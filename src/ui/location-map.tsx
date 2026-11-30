import { LocateFixed, MapPin, Minus, Plus } from 'lucide-react'
import type { LngLat, RasterSourceSpecification, StyleSpecification } from 'maplibre-gl'
import { useEffect, useState } from 'react'
import Map, { Marker, type MapRef } from 'react-map-gl/maplibre'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { Locale } from './i18n'
import './location-map.css'

type Layer = 'road' | 'satellite'

const raster = (host: 'webrd' | 'webst', style: 6 | 8): RasterSourceSpecification => ({
  type: 'raster',
  tiles: [`https://${host}01.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=${style}&x={x}&y={y}&z={z}`],
  tileSize: 256,
  maxzoom: 18,
})

const sources = { road: raster('webrd', 8), satellite: raster('webst', 6), labels: raster('webst', 8) }
const mapStyles: Record<Layer, StyleSpecification> = {
  road: { version: 8, sources: { road: sources.road }, layers: [{ id: 'road', source: 'road', type: 'raster' }] },
  satellite: {
    version: 8,
    sources: { satellite: sources.satellite, labels: sources.labels },
    layers: [
      { id: 'satellite', source: 'satellite', type: 'raster' },
      { id: 'labels', source: 'labels', type: 'raster' },
    ],
  },
}

const mapCopy = {
  en: {
    title: 'Location map', center: 'Select map center', zoomIn: 'Zoom in', zoomOut: 'Zoom out', attribution: '© AMap',
    unavailable: 'The map is unavailable. Search for a place or enter coordinates in Settings.',
    tilesUnavailable: 'Map imagery could not load. Try switching layers or moving the map.',
  },
  'zh-Hans': {
    title: '选点地图', center: '选择地图中心点', zoomIn: '放大', zoomOut: '缩小', attribution: '© 高德地图',
    unavailable: '地图无法打开。可搜索地点，或在设置中手动输入坐标。',
    tilesUnavailable: '地图图层加载失败，可尝试切换图层或移动地图。',
  },
  'zh-Hant': {
    title: '選點地圖', center: '選取地圖中心點', zoomIn: '放大', zoomOut: '縮小', attribution: '© 高德地圖',
    unavailable: '地圖無法開啟。可搜尋地點，或在設定中手動輸入座標。',
    tilesUnavailable: '地圖圖層載入失敗，可嘗試切換圖層或移動地圖。',
  },
}

function point(coordinate: string) {
  const [longitude, latitude] = coordinate.split(',').map(Number)
  return { longitude, latitude }
}

export default function LocationMap({ locale, layer, locations, coordinate, focus, onPick }: {
  locale: Locale
  layer: Layer
  locations: string[]
  coordinate: string | null
  focus: { coordinate: string } | null
  onPick: (coordinate: string) => void
}) {
  const copy = mapCopy[locale]
  const [map, setMap] = useState<MapRef | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const [failedLayer, setFailedLayer] = useState<Layer | null>(null)
  const existing = coordinate ?? locations[0]
  const selected = coordinate ? point(coordinate) : null

  useEffect(() => {
    if (!focus || !map) return
    const { longitude, latitude } = point(focus.coordinate)
    map.flyTo({ center: [longitude, latitude], zoom: 11 })
  }, [focus, map])

  function pick(lngLat: LngLat) {
    // AMap and QWeather already use GCJ-02 in mainland China. XYZ projection does not convert the datum.
    const { lng, lat } = lngLat.wrap()
    onPick(`${Number(lng.toFixed(6))},${Number(lat.toFixed(6))}`)
  }

  return <div className="location-map" role="region" aria-label={copy.title}>
    {unavailable ? <p className="location-map-message" role="status">{copy.unavailable}</p> : <>
      <Map ref={setMap} mapStyle={mapStyles[layer]}
        initialViewState={existing ? { ...point(existing), zoom: 10 } : { longitude: 105, latitude: 35, zoom: 3 }}
        minZoom={2} maxZoom={18} attributionControl={false} renderWorldCopies={false}
        dragRotate={false} touchPitch={false} maxPitch={0} cursor="crosshair"
        locale={{ 'Map.Title': copy.title }} onClick={({ lngLat }) => pick(lngLat)}
        onError={(event) => {
          if (!event.target) setUnavailable(true)
          else setFailedLayer(layer)
        }}
        onSourceData={({ sourceId, tile }) => {
          if (sourceId === layer && tile) setFailedLayer((failed) => failed === layer ? null : failed)
        }}>
        {locations.map((location) => <Marker key={location} {...point(location)}>
          <span className="location-map-saved" title={location} aria-hidden="true" />
        </Marker>)}
        {selected && <Marker {...selected} anchor="bottom">
          <MapPin className="location-map-pin" size={34} aria-hidden="true" />
        </Marker>}
      </Map>
      <div className="location-map-controls">
        <div className="location-map-zoom">
          <button type="button" disabled={!map} aria-label={copy.zoomIn} title={copy.zoomIn} onClick={() => map?.zoomIn()}>
            <Plus size={18} aria-hidden="true" />
          </button>
          <button type="button" disabled={!map} aria-label={copy.zoomOut} title={copy.zoomOut} onClick={() => map?.zoomOut()}>
            <Minus size={18} aria-hidden="true" />
          </button>
        </div>
        <button type="button" className="location-map-center" disabled={!map} aria-label={copy.center} title={copy.center}
          onClick={() => { if (map) pick(map.getCenter()) }}>
          <LocateFixed size={18} aria-hidden="true" />
        </button>
      </div>
      <a className="location-map-attribution" href="https://www.amap.com/" target="_blank" rel="noreferrer">{copy.attribution}</a>
      {failedLayer === layer && <p className="location-map-message" role="status">{copy.tilesUnavailable}</p>}
    </>}
  </div>
}
