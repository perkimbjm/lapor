// src/lib/apiEndpoints.ts
// Definisi endpoint Public API (edge function `public-api`).
// PENTING: daftar ini harus sama dengan ENDPOINTS di
// supabase/functions/public-api/index.ts dan constraint scopes di
// migration 20261205000000_create_api_keys.sql.

export type ApiScope =
  | 'jalan_tidak_diterima'
  | 'jembatan_tidak_diterima'
  | 'jalan_selesai'
  | 'jembatan_selesai';

export interface ApiEndpointDefinition {
  scope: ApiScope;
  label: string;
  path: string;
  category: 'Jalan' | 'Jembatan';
  status: 'Tidak diterima' | 'Selesai dikerjakan';
}

export const API_ENDPOINTS: ApiEndpointDefinition[] = [
  { scope: 'jalan_tidak_diterima',    label: 'Aduan Jalan — Tidak Diterima',        path: '/aduan/jalan/tidak-diterima',    category: 'Jalan',    status: 'Tidak diterima' },
  { scope: 'jembatan_tidak_diterima', label: 'Aduan Jembatan — Tidak Diterima',     path: '/aduan/jembatan/tidak-diterima', category: 'Jembatan', status: 'Tidak diterima' },
  { scope: 'jalan_selesai',           label: 'Aduan Jalan — Selesai Dikerjakan',    path: '/aduan/jalan/selesai',           category: 'Jalan',    status: 'Selesai dikerjakan' },
  { scope: 'jembatan_selesai',        label: 'Aduan Jembatan — Selesai Dikerjakan', path: '/aduan/jembatan/selesai',        category: 'Jembatan', status: 'Selesai dikerjakan' },
];

export const API_FUNCTION_NAME = 'public-api';

/** Base URL Public API, mis. https://xxxx.supabase.co/functions/v1/public-api */
export const getApiBaseUrl = (): string => {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
  return `${url.replace(/\/+$/, '')}/functions/v1/${API_FUNCTION_NAME}`;
};

/** Prefix semua API key — memudahkan secret scanner mengenali key yang bocor. */
export const API_KEY_PREFIX = 'lpr_';

const toBase64Url = (bytes: Uint8Array): string => {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Buat API key acak 256-bit: `lpr_<43 karakter base64url>` */
export const generateApiKey = (): string => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return `${API_KEY_PREFIX}${toBase64Url(bytes)}`;
};

/** SHA-256 hex — harus identik dengan hashing di edge function. */
export const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
};

/** Potongan awal key yang aman ditampilkan (bukan rahasia). */
export const getKeyDisplayPrefix = (key: string): string => key.slice(0, API_KEY_PREFIX.length + 8);
