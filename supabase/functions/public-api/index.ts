// Public API — data aduan untuk pihak eksternal, diakses dengan API key.
//
// Deploy (JWT Supabase TIDAK dipakai; autentikasi lewat header X-API-Key):
//   supabase functions deploy public-api --no-verify-jwt
//
// Endpoint (GET):
//   /public-api                                  → info API (tanpa key)
//   /public-api/aduan/jalan/tidak-diterima       → scope jalan_tidak_diterima
//   /public-api/aduan/jembatan/tidak-diterima    → scope jembatan_tidak_diterima
//   /public-api/aduan/jalan/selesai              → scope jalan_selesai
//   /public-api/aduan/jembatan/selesai           → scope jembatan_selesai
//
// Dokumentasi lengkap: docs/API.md

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const API_VERSION = "1.0.0";
const FUNCTION_NAME = "public-api";

const STATUS_REJECTED = "Tidak diterima";
const STATUS_COMPLETED = "Selesai dikerjakan";

interface EndpointDef {
  scope: string;
  path: string;
  category: "Jalan" | "Jembatan";
  status: string;
}

// Harus sama dengan src/lib/apiEndpoints.ts
const ENDPOINTS: EndpointDef[] = [
  { scope: "jalan_tidak_diterima",    path: "aduan/jalan/tidak-diterima",    category: "Jalan",    status: STATUS_REJECTED },
  { scope: "jembatan_tidak_diterima", path: "aduan/jembatan/tidak-diterima", category: "Jembatan", status: STATUS_REJECTED },
  { scope: "jalan_selesai",           path: "aduan/jalan/selesai",           category: "Jalan",    status: STATUS_COMPLETED },
  { scope: "jembatan_selesai",        path: "aduan/jembatan/selesai",        category: "Jembatan", status: STATUS_COMPLETED },
];

// Kolom yang boleh keluar. Data pribadi pelapor (nama, no. HP) & catatan
// internal SENGAJA tidak disertakan.
const COMMON_FIELDS = [
  "ticket_number", "category", "status", "priority", "description",
  "location", "landmark", "lat", "lng", "date_submitted", "date_updated", "image_url",
] as const;
const REJECTED_FIELDS = [...COMMON_FIELDS, "rejection_reason"] as const;
const COMPLETED_FIELDS = [...COMMON_FIELDS, "completion_date", "photo_after"] as const;

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

// Rate limit sederhana per instance (in-memory). Bukan pengganti rate limit
// terdistribusi: instance edge function bisa berganti/berjumlah lebih dari satu.
const RATE_LIMIT_PER_MINUTE = 60;
const rateBuckets = new Map<string, { windowStart: number; count: number }>();

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "x-api-key, content-type",
};

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    },
  });

const errorResponse = (status: number, code: string, message: string, extra: Record<string, string> = {}) =>
  json({ success: false, error: { code, message } }, status, extra);

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
};

const isValidDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));

const nextDay = (s: string): string => {
  const d = new Date(`${s}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

const pick = (row: Record<string, unknown>, fields: readonly string[]) => {
  const out: Record<string, unknown> = {};
  for (const f of fields) out[f] = row[f] ?? null;
  return out;
};

/** Ambil sub-path setelah nama function, mis. "aduan/jalan/selesai". */
const getSubPath = (pathname: string): string => {
  const parts = pathname.split("/").filter(Boolean);
  const idx = parts.indexOf(FUNCTION_NAME);
  const rest = idx >= 0 ? parts.slice(idx + 1) : parts;
  return rest.join("/").toLowerCase();
};

const checkRateLimit = (keyId: string): { ok: boolean; remaining: number; resetSec: number } => {
  const now = Date.now();
  const bucket = rateBuckets.get(keyId);
  if (!bucket || now - bucket.windowStart >= 60_000) {
    rateBuckets.set(keyId, { windowStart: now, count: 1 });
    return { ok: true, remaining: RATE_LIMIT_PER_MINUTE - 1, resetSec: 60 };
  }
  bucket.count += 1;
  const resetSec = Math.ceil((60_000 - (now - bucket.windowStart)) / 1000);
  return { ok: bucket.count <= RATE_LIMIT_PER_MINUTE, remaining: Math.max(0, RATE_LIMIT_PER_MINUTE - bucket.count), resetSec };
};

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "GET") return errorResponse(405, "METHOD_NOT_ALLOWED", "Hanya metode GET yang didukung.");

  const url = new URL(req.url);
  const subPath = getSubPath(url.pathname);

  // ── Info API (tanpa autentikasi, tanpa data) ──────────────────────────────
  if (subPath === "") {
    return json({
      success: true,
      name: "Public API Data Aduan",
      version: API_VERSION,
      authentication: "Header X-API-Key",
      endpoints: ENDPOINTS.map((e) => ({ path: `/${e.path}`, scope: e.scope, category: e.category, status: e.status })),
    });
  }

  const endpoint = ENDPOINTS.find((e) => e.path === subPath);
  if (!endpoint) return errorResponse(404, "NOT_FOUND", "Endpoint tidak ditemukan.");

  // ── Autentikasi ───────────────────────────────────────────────────────────
  const apiKey = req.headers.get("x-api-key")?.trim();
  if (!apiKey) return errorResponse(401, "MISSING_API_KEY", "Header X-API-Key wajib diisi.");
  if (apiKey.length < 20 || apiKey.length > 200) return errorResponse(401, "INVALID_API_KEY", "API key tidak valid.");

  const SUPABASE_URL = Deno.env.get("SUPABASE_URL");
  const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    console.error("Missing SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY");
    return errorResponse(500, "SERVER_MISCONFIGURED", "Konfigurasi server belum lengkap.");
  }

  const db = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const keyHash = await sha256Hex(apiKey);
  const { data: keyRow, error: keyError } = await db
    .from("api_keys")
    .select("id, scopes, is_active, expires_at")
    .eq("key_hash", keyHash)
    .maybeSingle();

  if (keyError) {
    console.error("api_keys lookup failed:", keyError.message);
    return errorResponse(500, "INTERNAL_ERROR", "Terjadi kesalahan pada server.");
  }
  if (!keyRow) return errorResponse(401, "INVALID_API_KEY", "API key tidak valid.");
  if (!keyRow.is_active) return errorResponse(401, "API_KEY_REVOKED", "API key telah dinonaktifkan.");
  if (keyRow.expires_at && new Date(keyRow.expires_at).getTime() <= Date.now()) {
    return errorResponse(401, "API_KEY_EXPIRED", "API key telah kedaluwarsa.");
  }
  if (!Array.isArray(keyRow.scopes) || !keyRow.scopes.includes(endpoint.scope)) {
    return errorResponse(403, "FORBIDDEN_SCOPE", "API key tidak memiliki akses ke endpoint ini.");
  }

  const rl = checkRateLimit(keyRow.id);
  const rlHeaders = {
    "X-RateLimit-Limit": String(RATE_LIMIT_PER_MINUTE),
    "X-RateLimit-Remaining": String(rl.remaining),
    "X-RateLimit-Reset": String(rl.resetSec),
  };
  if (!rl.ok) {
    return errorResponse(429, "RATE_LIMITED", "Terlalu banyak permintaan. Coba lagi nanti.", { ...rlHeaders, "Retry-After": String(rl.resetSec) });
  }

  // ── Validasi query parameter ──────────────────────────────────────────────
  const pageRaw = url.searchParams.get("page") ?? "1";
  const limitRaw = url.searchParams.get("limit") ?? String(DEFAULT_LIMIT);
  const startDate = url.searchParams.get("start_date");
  const endDate = url.searchParams.get("end_date");
  const order = (url.searchParams.get("order") ?? "desc").toLowerCase();

  const page = Number(pageRaw);
  const limit = Number(limitRaw);
  if (!Number.isInteger(page) || page < 1) return errorResponse(400, "INVALID_PARAMETER", "Parameter page harus bilangan bulat >= 1.");
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return errorResponse(400, "INVALID_PARAMETER", `Parameter limit harus bilangan bulat 1–${MAX_LIMIT}.`);
  }
  if (startDate && !isValidDate(startDate)) return errorResponse(400, "INVALID_PARAMETER", "Format start_date harus YYYY-MM-DD.");
  if (endDate && !isValidDate(endDate)) return errorResponse(400, "INVALID_PARAMETER", "Format end_date harus YYYY-MM-DD.");
  if (startDate && endDate && startDate > endDate) return errorResponse(400, "INVALID_PARAMETER", "start_date tidak boleh setelah end_date.");
  if (order !== "asc" && order !== "desc") return errorResponse(400, "INVALID_PARAMETER", "Parameter order harus asc atau desc.");

  // ── Query data ────────────────────────────────────────────────────────────
  const from = (page - 1) * limit;
  let query = db
    .from("complaints")
    .select("*", { count: "exact" })
    .eq("category", endpoint.category)
    .eq("status", endpoint.status);

  if (startDate) query = query.gte("date_submitted", startDate);
  if (endDate) query = query.lt("date_submitted", nextDay(endDate));

  const { data: rows, count, error: dataError } = await query
    .order("date_submitted", { ascending: order === "asc" })
    .order("ticket_number", { ascending: order === "asc" })
    .range(from, from + limit - 1);

  if (dataError) {
    console.error("complaints query failed:", dataError.message);
    return errorResponse(500, "INTERNAL_ERROR", "Terjadi kesalahan pada server.", rlHeaders);
  }

  // Catat pemakaian (kegagalan tidak membatalkan respons)
  const { error: touchError } = await db.rpc("api_key_touch", { p_id: keyRow.id });
  if (touchError) console.error("api_key_touch failed:", touchError.message);

  const fields = endpoint.status === STATUS_REJECTED ? REJECTED_FIELDS : COMPLETED_FIELDS;
  const total = count ?? 0;

  return json({
    success: true,
    endpoint: `/${endpoint.path}`,
    filter: {
      category: endpoint.category,
      status: endpoint.status,
      start_date: startDate,
      end_date: endDate,
      order,
    },
    pagination: {
      page,
      limit,
      total,
      total_pages: Math.ceil(total / limit),
    },
    data: (rows ?? []).map((r) => pick(r as Record<string, unknown>, fields)),
  }, 200, rlHeaders);
});
