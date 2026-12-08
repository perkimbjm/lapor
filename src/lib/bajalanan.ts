// Integrasi data Bajalanan (ruas jalan & jembatan) untuk Peta Sebaran.
// Data diambil lewat Edge Function `bajalanan` agar BAJALANAN_KEY tetap di server.

import { supabase } from '../supabase';

export type BajalananDataset = 'ruas_jalan' | 'jembatan';

export interface BajalananFeature {
  type: 'Feature';
  geometry: { type: string; coordinates: unknown } | null;
  properties: Record<string, unknown> | null;
}

export interface BajalananCollection {
  type: 'FeatureCollection';
  features: BajalananFeature[];
}

export const BAJALANAN_DATASETS: readonly BajalananDataset[] = ['ruas_jalan', 'jembatan'];

export const BAJALANAN_LABELS: Record<BajalananDataset, string> = {
  ruas_jalan: 'Ruas Jalan',
  jembatan: 'Jembatan',
};

/** Warna kondisi (cocok tanpa peduli huruf besar/kecil). */
export const KONDISI_COLORS: Record<string, string> = {
  baik: '#16a34a',
  sedang: '#eab308',
  'rusak ringan': '#f97316',
  'rusak berat': '#dc2626',
};
export const KONDISI_DEFAULT_COLOR = '#6366f1';

export const isFeatureCollection = (value: unknown): value is BajalananCollection => {
  if (!value || typeof value !== 'object') return false;
  const v = value as { type?: unknown; features?: unknown };
  return v.type === 'FeatureCollection' && Array.isArray(v.features);
};

/** Buang fitur tanpa geometri agar MapLibre tidak menolak sumber data. */
export const sanitizeCollection = (fc: BajalananCollection): BajalananCollection => ({
  type: 'FeatureCollection',
  features: fc.features.filter(
    f => f && f.type === 'Feature' && f.geometry != null && f.geometry.coordinates != null
  ),
});

export const fetchBajalananDataset = async (dataset: BajalananDataset): Promise<BajalananCollection> => {
  const { data, error } = await supabase.functions.invoke(`bajalanan/${dataset}`, { method: 'GET' });
  if (error) throw new Error(`Gagal memuat ${BAJALANAN_LABELS[dataset]}: ${error.message}`);
  const parsed: unknown = typeof data === 'string' ? JSON.parse(data) : data;
  if (!isFeatureCollection(parsed)) {
    throw new Error(`Data ${BAJALANAN_LABELS[dataset]} bukan GeoJSON FeatureCollection`);
  }
  return sanitizeCollection(parsed);
};

// ── Popup ─────────────────────────────────────────────────────────────────────

const TITLE_KEYS: Record<BajalananDataset, string[]> = {
  ruas_jalan: ['nama_ruas', 'nama_jalan', 'nama', 'kode_ruas'],
  jembatan: ['nama_jembatan', 'nama', 'kode_jembatan'],
};

const HIDDEN_KEYS = new Set(['id', 'uuid', 'geom', 'geometry', 'the_geom', 'created_at', 'updated_at', 'deleted_at']);

export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

/** `panjang_ruas` → `Panjang Ruas` */
export const humanizeKey = (key: string): string =>
  key
    .split('_')
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');

const formatValue = (value: unknown): string | null => {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return value.toLocaleString('id-ID');
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

export const getFeatureTitle = (dataset: BajalananDataset, props: Record<string, unknown>): string => {
  for (const key of TITLE_KEYS[dataset]) {
    const v = formatValue(props[key]);
    if (v) return v;
  }
  return BAJALANAN_LABELS[dataset];
};

export const getPopupRows = (props: Record<string, unknown>): { label: string; value: string }[] =>
  Object.entries(props)
    .filter(([key]) => !HIDDEN_KEYS.has(key.toLowerCase()))
    .map(([key, value]) => ({ label: humanizeKey(key), value: formatValue(value) }))
    .filter((row): row is { label: string; value: string } => row.value !== null);

export const getKondisiColor = (kondisi: unknown): string =>
  typeof kondisi === 'string'
    ? KONDISI_COLORS[kondisi.trim().toLowerCase()] ?? KONDISI_DEFAULT_COLOR
    : KONDISI_DEFAULT_COLOR;

/** HTML popup; seluruh nilai dari API di-escape. */
export const buildPopupHtml = (dataset: BajalananDataset, props: Record<string, unknown> | null): string => {
  const safeProps = props ?? {};
  const title = escapeHtml(getFeatureTitle(dataset, safeProps));
  const rows = getPopupRows(safeProps)
    .map(
      r => `<tr><th style="text-align:left;padding:2px 8px 2px 0;color:#64748b;font-weight:600;vertical-align:top;white-space:nowrap">${escapeHtml(r.label)}</th>` +
        `<td style="padding:2px 0;color:#0f172a;word-break:break-word">${escapeHtml(r.value)}</td></tr>`
    )
    .join('');
  const badgeColor = getKondisiColor(safeProps.kondisi);
  return (
    `<div style="font-family:inherit;font-size:12px;max-width:280px">` +
    `<div style="font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:${badgeColor};margin-bottom:2px">Bajalanan · ${escapeHtml(BAJALANAN_LABELS[dataset])}</div>` +
    `<div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:6px">${title}</div>` +
    `<div style="max-height:220px;overflow-y:auto"><table style="border-collapse:collapse;width:100%">${rows || '<tr><td style="color:#94a3b8">Tidak ada atribut</td></tr>'}</table></div>` +
    `</div>`
  );
};
