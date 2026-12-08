// Proxy data Bajalanan (ruas jalan & jembatan) untuk Peta Sebaran admin.
//
// BAJALANAN_KEY TIDAK boleh sampai ke browser, jadi frontend memanggil fungsi
// ini dan fungsi inilah yang menambahkan header X-API-Key ke API Bajalanan.
//
// Secret yang dibutuhkan (Supabase → Edge Functions → Secrets):
//   supabase secrets set BAJALANAN_KEY=xxxx
//   (opsional) BAJALANAN_BASE_URL, default https://api.bajalanan.web.id/data/v1
//
// Deploy:
//   supabase functions deploy bajalanan
//
// Endpoint (GET, wajib login — Authorization: Bearer <access token user>):
//   /bajalanan/ruas_jalan  → GeoJSON FeatureCollection ruas jalan
//   /bajalanan/jembatan    → GeoJSON FeatureCollection jembatan

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const FUNCTION_NAME = "bajalanan";
const DEFAULT_BASE_URL = "https://api.bajalanan.web.id/data/v1";
const ALLOWED_DATASETS = new Set(["ruas_jalan", "jembatan"]);

// Data master jalan/jembatan jarang berubah: cache per instance 10 menit
// supaya peta tidak memanggil API Bajalanan setiap kali dibuka.
const CACHE_TTL_MS = 10 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 25_000;
const cache = new Map<string, { expiresAt: number; body: string }>();

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (body: unknown, status: number, extra: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, max-age=300",
      ...extra,
    },
  });

const errorResponse = (status: number, code: string, message: string) =>
  json({ success: false, error: { code, message } }, status, { "Cache-Control": "no-store" });

const extractDataset = (url: URL): string => {
  const parts = url.pathname.split("/").filter(Boolean);
  const idx = parts.lastIndexOf(FUNCTION_NAME);
  return idx >= 0 ? (parts[idx + 1] ?? "") : (parts[parts.length - 1] ?? "");
};

const isAuthenticated = async (req: Request): Promise<boolean> => {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) return false;
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? "",
    { global: { headers: { Authorization: authHeader } } },
  );
  const { data, error } = await supabase.auth.getUser();
  return !error && !!data.user;
};

const fetchUpstream = async (dataset: string, apiKey: string): Promise<Response> => {
  const baseUrl = (Deno.env.get("BAJALANAN_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(`${baseUrl}/${dataset}`, {
      headers: { "X-API-Key": apiKey, Accept: "application/json" },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (req.method !== "GET") return errorResponse(405, "method_not_allowed", "Hanya metode GET yang didukung.");

  const dataset = extractDataset(new URL(req.url));
  if (!ALLOWED_DATASETS.has(dataset)) {
    return errorResponse(404, "dataset_not_found", "Dataset harus 'ruas_jalan' atau 'jembatan'.");
  }

  if (!(await isAuthenticated(req))) {
    return errorResponse(401, "unauthorized", "Silakan login terlebih dahulu.");
  }

  const apiKey = Deno.env.get("BAJALANAN_KEY");
  if (!apiKey) {
    console.error("[bajalanan] BAJALANAN_KEY belum diset sebagai secret Edge Function");
    return errorResponse(500, "not_configured", "Integrasi Bajalanan belum dikonfigurasi.");
  }

  const cached = cache.get(dataset);
  if (cached && cached.expiresAt > Date.now()) {
    return json(cached.body, 200, { "X-Cache": "HIT" });
  }

  try {
    const upstream = await fetchUpstream(dataset, apiKey);
    const body = await upstream.text();
    if (!upstream.ok) {
      console.error(`[bajalanan] upstream ${dataset} ${upstream.status}: ${body.slice(0, 300)}`);
      // Sajikan cache lama bila ada, daripada peta kosong.
      if (cached) return json(cached.body, 200, { "X-Cache": "STALE" });
      return errorResponse(502, "upstream_error", `API Bajalanan merespons ${upstream.status}.`);
    }
    const parsed = JSON.parse(body);
    if (parsed?.type !== "FeatureCollection" || !Array.isArray(parsed.features)) {
      return errorResponse(502, "invalid_upstream", "Respons API Bajalanan bukan GeoJSON FeatureCollection.");
    }
    cache.set(dataset, { expiresAt: Date.now() + CACHE_TTL_MS, body });
    return json(body, 200, { "X-Cache": "MISS" });
  } catch (err) {
    console.error(`[bajalanan] gagal mengambil ${dataset}:`, err);
    if (cached) return json(cached.body, 200, { "X-Cache": "STALE" });
    return errorResponse(502, "upstream_unreachable", "API Bajalanan tidak dapat dihubungi.");
  }
});
