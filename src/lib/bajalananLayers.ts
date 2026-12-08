// Layer MapLibre untuk data Bajalanan (ruas jalan = garis, jembatan = titik).
// Dipanggil ulang setiap `style.load` karena ganti basemap memakai setStyle()
// yang menghapus semua source/layer tambahan.

import maplibregl from 'maplibre-gl';
import {
  BajalananCollection,
  BajalananDataset,
  KONDISI_COLORS,
  KONDISI_DEFAULT_COLOR,
  buildPopupHtml,
} from './bajalanan';

export type InfraData = Record<BajalananDataset, BajalananCollection | null>;
export type InfraVisibility = Record<BajalananDataset, boolean>;

const sourceId = (d: BajalananDataset) => `bajalanan-${d}`;

const RUAS_LAYER = 'bajalanan-ruas_jalan-line';
const RUAS_CASING = 'bajalanan-ruas_jalan-casing';
const RUAS_HIT = 'bajalanan-ruas_jalan-hit';
const JEMBATAN_LAYER = 'bajalanan-jembatan-point';

const LAYERS_BY_DATASET: Record<BajalananDataset, string[]> = {
  ruas_jalan: [RUAS_CASING, RUAS_LAYER, RUAS_HIT],
  jembatan: [JEMBATAN_LAYER],
};

/** Lapisan yang bisa diklik → dataset asalnya. */
export const CLICKABLE_LAYERS: Record<string, BajalananDataset> = {
  [RUAS_HIT]: 'ruas_jalan',
  [JEMBATAN_LAYER]: 'jembatan',
};

const kondisiColorExpr = (): maplibregl.ExpressionSpecification => [
  'match',
  ['downcase', ['to-string', ['coalesce', ['get', 'kondisi'], '']]],
  ...Object.entries(KONDISI_COLORS).flat(),
  KONDISI_DEFAULT_COLOR,
] as unknown as maplibregl.ExpressionSpecification;

const LINE_FILTER: maplibregl.FilterSpecification =
  ['in', ['geometry-type'], ['literal', ['LineString', 'MultiLineString']]];
const POINT_FILTER: maplibregl.FilterSpecification =
  ['in', ['geometry-type'], ['literal', ['Point', 'MultiPoint']]];

const addRuasLayers = (map: maplibregl.Map) => {
  const source = sourceId('ruas_jalan');
  map.addLayer({
    id: RUAS_CASING, type: 'line', source, filter: LINE_FILTER,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': '#ffffff',
      'line-opacity': 0.85,
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 3, 14, 6, 18, 12],
    },
  });
  map.addLayer({
    id: RUAS_LAYER, type: 'line', source, filter: LINE_FILTER,
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: {
      'line-color': kondisiColorExpr(),
      'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 14, 3.5, 18, 8],
    },
  });
  // Garis transparan lebar agar ruas mudah diklik.
  map.addLayer({
    id: RUAS_HIT, type: 'line', source, filter: LINE_FILTER,
    paint: { 'line-color': '#000000', 'line-opacity': 0, 'line-width': 14 },
  });
};

const addJembatanLayers = (map: maplibregl.Map) => {
  map.addLayer({
    id: JEMBATAN_LAYER, type: 'circle', source: sourceId('jembatan'), filter: POINT_FILTER,
    paint: {
      'circle-color': kondisiColorExpr(),
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 10, 3.5, 14, 6, 18, 9],
      'circle-stroke-color': '#ffffff',
      'circle-stroke-width': 2,
    },
  });
};

/** Tambah/perbarui source & layer sesuai data dan visibilitas saat ini. */
export const syncInfraLayers = (map: maplibregl.Map, data: InfraData, visible: InfraVisibility): void => {
  if (!map.isStyleLoaded()) return;

  (Object.keys(data) as BajalananDataset[]).forEach(dataset => {
    const fc = data[dataset];
    if (!fc) return;

    const src = map.getSource(sourceId(dataset)) as maplibregl.GeoJSONSource | undefined;
    if (src) {
      src.setData(fc as unknown as GeoJSON.FeatureCollection);
    } else {
      map.addSource(sourceId(dataset), { type: 'geojson', data: fc as unknown as GeoJSON.FeatureCollection });
      if (dataset === 'ruas_jalan') addRuasLayers(map);
      else addJembatanLayers(map);
    }

    const visibility = visible[dataset] ? 'visible' : 'none';
    LAYERS_BY_DATASET[dataset].forEach(id => {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility);
    });
  });
};

/** Pasang popup & kursor untuk layer yang bisa diklik. Panggil sekali per map. */
export const registerInfraInteractions = (map: maplibregl.Map): void => {
  // Satu handler klik: bila jembatan & ruas bertumpuk, tampilkan satu popup saja
  // (jembatan diprioritaskan karena titiknya lebih kecil/spesifik).
  map.on('click', e => {
    const layers = [JEMBATAN_LAYER, RUAS_HIT].filter(id => map.getLayer(id));
    if (layers.length === 0) return;
    const features = map.queryRenderedFeatures(e.point, { layers });
    const feature = features.find(f => f.layer.id === JEMBATAN_LAYER) ?? features[0];
    if (!feature) return;
    const dataset = CLICKABLE_LAYERS[feature.layer.id];
    new maplibregl.Popup({ maxWidth: '320px', closeButton: true })
      .setLngLat(e.lngLat)
      .setHTML(buildPopupHtml(dataset, feature.properties as Record<string, unknown> | null))
      .addTo(map);
  });
  Object.keys(CLICKABLE_LAYERS).forEach(layerId => {
    map.on('mouseenter', layerId, () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', layerId, () => { map.getCanvas().style.cursor = ''; });
  });
};
