# Dokumentasi Public API — Data Aduan

Public API menyediakan data aduan **jalan** dan **jembatan** berstatus **Tidak diterima** dan **Selesai dikerjakan** dalam format JSON, untuk dipakai oleh sistem lain (dashboard instansi, portal satu data, dan sebagainya).

- Semua endpoint **read-only** (`GET`).
- Akses wajib memakai **API key** yang dibuat admin dari menu **API Key** (`/admin/api-keys`).
- Data pribadi pelapor (nama, nomor HP) dan catatan internal **tidak pernah dibagikan**.
- Versi dokumentasi ini juga tampil di aplikasi: **Admin → API Key → Dokumentasi API** (`/admin/api-keys/docs`), dengan Base URL project yang sudah terisi otomatis.

---

## 1. Base URL

```
https://<PROJECT_REF>.supabase.co/functions/v1/public-api
```

`<PROJECT_REF>` sama dengan project Supabase yang dipakai aplikasi (`VITE_SUPABASE_URL`). URL lengkapnya juga ditampilkan di tab **Dokumentasi API** pada menu API Key.

## 2. Autentikasi

Kirim API key lewat header HTTP `X-API-Key`:

```
X-API-Key: lpr_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Ketentuan:

- Format key: `lpr_` diikuti 43 karakter acak (base64url, 256-bit).
- Key **hanya ditampilkan sekali** saat dibuat. Server hanya menyimpan hash SHA-256-nya, jadi key yang hilang tidak bisa dipulihkan. Buat key baru, lalu nonaktifkan yang lama.
- Jangan kirim key lewat query string, dan jangan taruh key di kode frontend/browser yang bisa dilihat publik. Panggil API dari **server** Anda.
- Setiap key punya **scope**: daftar endpoint yang boleh diakses, dipilih saat key dibuat.

## 3. Endpoint

| Method | Path | Kategori | Status | Scope |
|---|---|---|---|---|
| GET | `/` | — | — | tanpa key (info API saja, tanpa data) |
| GET | `/aduan/jalan/tidak-diterima` | Jalan | Tidak diterima | `jalan_tidak_diterima` |
| GET | `/aduan/jembatan/tidak-diterima` | Jembatan | Tidak diterima | `jembatan_tidak_diterima` |
| GET | `/aduan/jalan/selesai` | Jalan | Selesai dikerjakan | `jalan_selesai` |
| GET | `/aduan/jembatan/selesai` | Jembatan | Selesai dikerjakan | `jembatan_selesai` |

### Query parameter (opsional)

| Parameter | Tipe | Default | Keterangan |
|---|---|---|---|
| `page` | integer ≥ 1 | `1` | Nomor halaman |
| `limit` | integer 1–100 | `50` | Jumlah data per halaman |
| `start_date` | `YYYY-MM-DD` | — | Aduan dengan `date_submitted` ≥ tanggal ini |
| `end_date` | `YYYY-MM-DD` | — | Aduan dengan `date_submitted` ≤ tanggal ini (inklusif) |
| `order` | `asc` \| `desc` | `desc` | Urutan berdasarkan tanggal aduan masuk |

## 4. Format respons

### Sukses — `200 OK`

```json
{
  "success": true,
  "endpoint": "/aduan/jalan/selesai",
  "filter": {
    "category": "Jalan",
    "status": "Selesai dikerjakan",
    "start_date": "2026-01-01",
    "end_date": "2026-12-31",
    "order": "desc"
  },
  "pagination": { "page": 1, "limit": 50, "total": 128, "total_pages": 3 },
  "data": [
    {
      "ticket_number": "ADU-20260312-0001",
      "category": "Jalan",
      "status": "Selesai dikerjakan",
      "priority": "high",
      "description": "Jalan berlubang di depan sekolah",
      "location": "Jl. Contoh No. 1",
      "landmark": "Depan SDN 1",
      "lat": -3.3194,
      "lng": 114.5908,
      "date_submitted": "2026-03-12",
      "date_updated": "2026-03-20T08:15:00.000Z",
      "image_url": "https://.../before.jpg",
      "completion_date": "2026-03-19",
      "photo_after": "https://.../after.jpg"
    }
  ]
}
```

Nilai di atas hanya contoh ilustrasi.

### Field data

| Field | Ada di endpoint | Keterangan |
|---|---|---|
| `ticket_number` | semua | Nomor tiket aduan |
| `category` | semua | `Jalan` atau `Jembatan` |
| `status` | semua | `Tidak diterima` atau `Selesai dikerjakan` |
| `priority` | semua | `low`, `medium`, `high`, `critical`, atau `null` |
| `description` | semua | Uraian kerusakan dari pelapor |
| `location` | semua | Alamat/lokasi |
| `landmark` | semua | Patokan lokasi (bisa `null`) |
| `lat`, `lng` | semua | Koordinat WGS84 (bisa `null`) |
| `date_submitted` | semua | Tanggal aduan masuk |
| `date_updated` | semua | Waktu terakhir data diperbarui |
| `image_url` | semua | URL foto kondisi awal (bisa `null`) |
| `rejection_reason` | `tidak-diterima` | Alasan aduan tidak diterima |
| `completion_date` | `selesai` | Tanggal selesai dikerjakan |
| `photo_after` | `selesai` | URL foto setelah dikerjakan (bisa `null`) |

Field yang tidak berisi nilai dikirim sebagai `null`.

### Header respons

| Header | Keterangan |
|---|---|
| `X-RateLimit-Limit` | Batas request per menit per key (60) |
| `X-RateLimit-Remaining` | Sisa kuota pada jendela saat ini |
| `X-RateLimit-Reset` | Detik hingga kuota direset |
| `Retry-After` | Hanya pada respons 429 |

### Error

Semua error memakai format:

```json
{
  "success": false,
  "error": { "code": "INVALID_API_KEY", "message": "API key tidak valid." }
}
```

| HTTP | `code` | Penyebab |
|---|---|---|
| 400 | `INVALID_PARAMETER` | Query parameter tidak valid |
| 401 | `MISSING_API_KEY` | Header `X-API-Key` tidak dikirim |
| 401 | `INVALID_API_KEY` | API key tidak dikenal |
| 401 | `API_KEY_REVOKED` | API key dinonaktifkan admin |
| 401 | `API_KEY_EXPIRED` | API key melewati masa berlaku |
| 403 | `FORBIDDEN_SCOPE` | API key tidak punya akses ke endpoint tersebut |
| 404 | `NOT_FOUND` | Path endpoint salah |
| 405 | `METHOD_NOT_ALLOWED` | Metode selain `GET` |
| 429 | `RATE_LIMITED` | Melebihi ±60 request/menit per key |
| 500 | `INTERNAL_ERROR` / `SERVER_MISCONFIGURED` | Kesalahan server |

## 5. Contoh penggunaan

### cURL

```bash
curl -X GET "https://<PROJECT_REF>.supabase.co/functions/v1/public-api/aduan/jalan/selesai?page=1&limit=50&start_date=2026-01-01&end_date=2026-12-31" \
  -H "X-API-Key: $LAPOR_API_KEY"
```

### JavaScript / Node.js (server-side)

```js
const BASE = "https://<PROJECT_REF>.supabase.co/functions/v1/public-api";

async function fetchAll(path) {
  const all = [];
  let page = 1;
  while (true) {
    const res = await fetch(`${BASE}${path}?page=${page}&limit=100`, {
      headers: { "X-API-Key": process.env.LAPOR_API_KEY },
    });
    const json = await res.json();
    if (!json.success) throw new Error(`${json.error.code}: ${json.error.message}`);
    all.push(...json.data);
    if (page >= json.pagination.total_pages) break;
    page++;
  }
  return all;
}

const jembatanDitolak = await fetchAll("/aduan/jembatan/tidak-diterima");
```

### Python

```python
import os, requests

BASE = "https://<PROJECT_REF>.supabase.co/functions/v1/public-api"
headers = {"X-API-Key": os.environ["LAPOR_API_KEY"]}

r = requests.get(f"{BASE}/aduan/jalan/tidak-diterima",
                 headers=headers, params={"page": 1, "limit": 100}, timeout=30)
body = r.json()
if not body["success"]:
    raise RuntimeError(body["error"])
print(body["pagination"]["total"], len(body["data"]))
```

### PHP

```php
$ch = curl_init("https://<PROJECT_REF>.supabase.co/functions/v1/public-api/aduan/jembatan/selesai?limit=100");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["X-API-Key: " . getenv("LAPOR_API_KEY")],
]);
$body = json_decode(curl_exec($ch), true);
curl_close($ch);
```

---

## 6. Panduan admin: mengelola API key

Menu: **Admin → API Key** (`/admin/api-keys`).

1. Klik **Buat API Key**, isi nama pengguna key (mis. nama instansi/aplikasi), keterangan, centang endpoint yang boleh diakses, dan pilih masa berlaku.
2. Salin key yang muncul. Key **hanya tampil sekali**. Kirim ke pihak penerima lewat saluran aman, bukan grup chat publik.
3. Pantau kolom **Pemakaian** (jumlah request dan waktu terakhir dipakai).
4. **Nonaktifkan** untuk menghentikan akses sementara (bisa diaktifkan lagi). **Hapus** untuk mencabut permanen.
5. Jika key bocor: nonaktifkan atau hapus segera, lalu buat key baru.

Semua pembuatan, perubahan status, dan penghapusan key dicatat di **Audit Log** (modul "API Key").

### Hak akses menu

Menu ini terlihat oleh role admin dan role yang diberi izin berikut di **Manajemen Izin / Manajemen Role**:

| Kode izin | Fungsi |
|---|---|
| `API_KEYS_READ` | Melihat daftar key dan dokumentasi |
| `API_KEYS_CREATE` | Membuat key |
| `API_KEYS_UPDATE` | Mengaktifkan/menonaktifkan key |
| `API_KEYS_DELETE` | Menghapus key |

Izin ini juga ditegakkan di database lewat RLS (fungsi `can_manage_api_keys`).

---

## 7. Deployment (untuk developer)

1. **Jalankan migration** `supabase/migrations/20261205000000_create_api_keys.sql` (via `supabase db push` atau SQL Editor). Migration ini membuat tabel `api_keys`, kebijakan RLS, fungsi `can_manage_api_keys` dan `api_key_touch`, serta seed 4 izin `API_KEYS_*`.
2. **Deploy edge function** tanpa verifikasi JWT, karena autentikasi memakai `X-API-Key`:

   ```bash
   supabase functions deploy public-api --no-verify-jwt
   ```

   `supabase/config.toml` sudah berisi `[functions.public-api] verify_jwt = false`.
3. Function memakai secret bawaan Supabase `SUPABASE_URL` dan `SUPABASE_SERVICE_ROLE_KEY`. Tidak perlu secret tambahan.
4. Uji: `curl https://<PROJECT_REF>.supabase.co/functions/v1/public-api` harus mengembalikan info API.

Jika endpoint atau scope ditambah, ubah di tiga tempat sekaligus: `src/lib/apiEndpoints.ts`, `ENDPOINTS` di `supabase/functions/public-api/index.ts`, dan constraint `api_keys_scopes_valid` (lewat migration baru).

---

## 8. Batasan & catatan penting

- **Rate limit** (60 request/menit per key) disimpan di memori instance edge function. Supabase bisa menjalankan beberapa instance atau me-restart-nya, jadi batas ini **perkiraan, bukan jaminan**. Untuk perlindungan ketat, perlu rate limiter terpusat (mis. tabel/Redis).
- **Data pribadi**: nama dan nomor HP pelapor tidak dibagikan. Namun `description`, `location`, koordinat, dan foto (`image_url`, `photo_after`) tetap bisa memuat informasi yang mengidentifikasi orang (wajah, plat nomor, alamat rumah). Pastikan pembagian data sesuai **UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi** dan kebijakan keterbukaan informasi instansi, idealnya dengan perjanjian penggunaan data bersama penerima key.
- **URL foto** mengarah ke storage. Jika bucket bersifat publik, siapa pun yang memegang URL dapat membuka foto tanpa API key.
- **Superadmin via email** (`VITE_SUPERADMIN_EMAIL`) dikenali di frontend, tetapi RLS database hanya mengenali role/izin di tabel `users`/`roles`/`permissions`. Akun superadmin perlu punya role yang namanya mengandung "admin" atau izin `API_KEYS_*` agar bisa membaca/menulis tabel `api_keys`.
- Pembuatan key memerlukan browser dalam *secure context* (HTTPS atau `localhost`) karena memakai Web Crypto API.
- Penghitung `request_count` hanya bertambah untuk request yang lolos autentikasi dan berhasil mengambil data.
- Filter tanggal memakai `date_submitted` (tanggal aduan masuk), bukan tanggal selesai/ditolak.
