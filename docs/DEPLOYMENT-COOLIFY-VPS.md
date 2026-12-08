# Panduan Deploy SI-Pejantan (Bepadah) ke VPS Ubuntu dengan Coolify

Dokumen ini adalah panduan lengkap & best-practice untuk memindahkan aplikasi dari
**Vercel + Supabase Cloud** ke **VPS Ubuntu yang dikelola Coolify**, lengkap dengan
CI/CD GitHub, database, migrasi, domain, environment variable, hingga aplikasi berjalan.

> Semua perintah Ubuntu diberi blok `bash`. Jalankan di VPS melalui SSH, kecuali
> ditandai **(jalankan di komputer lokal)**.

---

## 0. Kenali Arsitektur Aplikasi Dulu

Sebelum deploy, pahami bentuk aplikasi Anda — ini menentukan cara deploy-nya:

| Komponen | Teknologi | Catatan deploy |
|---|---|---|
| Frontend | **Vite + React 19 SPA** (TypeScript, Tailwind v4, PWA) | Di-*build* jadi file statis (`dist/`). Bukan Node server. |
| Database & Backend | **Supabase** (Postgres + Auth + Storage + Edge Functions) | 3 Edge Function (`notify-new-complaint`, `public-api`, `bajalanan`) + 6 migrasi SQL |
| Env (build-time) | `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_SITE_URL`, `VITE_SUPERADMIN_EMAIL`, `GEMINI_API_KEY` | Variabel `VITE_*` "dibakar" ke bundle saat **build**, bukan runtime |

**Konsekuensi penting:**

1. Frontend Anda **statis**. Di Coolify ia dibangun lalu disajikan oleh Nginx —
   tidak ada proses Node yang berjalan terus-menerus. Ringan & cepat.
2. Karena `VITE_*` dibakar saat build, env harus tersedia **pada tahap build** di
   Coolify (bukan hanya runtime). Ini sering jadi sumber bug "env kosong".
3. Aplikasi butuh **Supabase penuh** (Auth, Storage, RLS, Edge Functions), bukan
   sekadar Postgres. Ini memengaruhi pilihan database di bawah.

### Dua strategi database — pilih sadar

| Opsi | Isi | Untuk siapa | Tingkat kesulitan |
|---|---|---|---|
| **A. Supabase Cloud tetap** (disarankan) | Deploy **hanya frontend** ke Coolify, database tetap di Supabase Cloud | Mayoritas kasus; paling stabil & cepat | ⭐ Mudah |
| **B. Self-host Supabase di Coolify** | Database + Auth + Storage + Edge Functions ikut pindah ke VPS | Butuh data 100% on-premise / kedaulatan data | ⭐⭐⭐ Lanjutan |

> **Rekomendasi jujur:** Mulai dengan **Opsi A**. Pindahkan frontend ke VPS lebih
> dulu, pastikan stabil, baru pertimbangkan self-host Supabase (Opsi B) bila memang
> ada kebutuhan kedaulatan data. Dokumen ini membahas keduanya — bagian
> [§7](#7-database--migrasi-di-coolify).

---

## 1. Prasyarat

- **VPS Ubuntu 22.04 / 24.04 LTS**, minimal:
  - Opsi A (frontend saja): **2 vCPU / 2 GB RAM / 40 GB SSD**
  - Opsi B (+ self-host Supabase): **4 vCPU / 8 GB RAM / 80 GB SSD** (Supabase berat)
- Akses **root / sudo** ke VPS.
- **Domain** yang Anda kuasai (mis. `bepadah.banjarmasinkota.go.id`) + akses DNS.
- Repository aplikasi di **GitHub**.
- Port **80, 443, 8000, 22** terbuka di firewall penyedia VPS.
- **(Lokal)** Git, Node 20+, dan Supabase CLI untuk urusan migrasi.

---

## 2. Persiapan VPS Ubuntu (hardening dasar)

Login pertama sebagai root:

```bash
ssh root@IP_VPS_ANDA
```

### 2.1 Update sistem

```bash
apt update && apt upgrade -y
```

### 2.2 Buat user non-root dengan sudo (best practice: jangan kerja sebagai root)

```bash
adduser deploy
usermod -aG sudo deploy
```

### 2.3 Salin SSH key ke user baru & matikan login password (opsional tapi disarankan)

```bash
rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy
```

Nonaktifkan login password SSH (setelah memastikan key work):

```bash
sudo sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/' /etc/ssh/sshd_config
sudo systemctl restart ssh
```

### 2.4 Tambah swap (penting bila RAM ≤ 4 GB — mencegah build gagal / OOM)

```bash
sudo fallocate -l 2G /swapfile
sudo chmod 600 /swapfile
sudo mkswap /swapfile
sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
free -h   # verifikasi swap aktif
```

### 2.5 Firewall (UFW)

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 8000/tcp      # port dashboard Coolify
sudo ufw --force enable
sudo ufw status
```

### 2.6 Set timezone (opsional, memudahkan baca log)

```bash
sudo timedatectl set-timezone Asia/Makassar   # WITA, sesuaikan
```

> Coolify akan meng-install Docker sendiri. **Jangan** install Docker manual lebih
> dulu kecuali Anda tahu persis yang dilakukan.

---

## 3. Install Coolify

Jalankan installer resmi (sebagai `deploy` dengan sudo, atau root):

```bash
curl -fsSL https://cdn.coollabs.io/coolify/install.sh | sudo bash
```

Installer akan: memasang Docker, menyiapkan jaringan & volume, lalu menjalankan
Coolify. Setelah selesai, akses dashboard:

```
http://IP_VPS_ANDA:8000
```

### 3.1 Buat akun admin

Halaman pertama meminta Anda membuat **akun admin pertama** (email + password).
Lakukan segera — begitu ada 1 admin, pendaftaran publik ditutup otomatis.

### 3.2 Onboarding server

Coolify otomatis mendaftarkan server tempat ia berjalan sebagai **"localhost"
(Server Anda sendiri)**. Di onboarding:

1. **Server** → pastikan "localhost" tampil **Validated / Reachable** (hijau).
2. Pilih **"Deploy to this server"**.

### 3.3 Update Coolify (sesekali)

```bash
# Dari dashboard: Settings → Check for updates
# Atau CLI:
curl -fsSL https://cdn.coollabs.io/coolify/upgrade.sh | sudo bash
```

---

## 4. Hubungkan GitHub (fondasi CI/CD)

Agar setiap `git push` otomatis build & deploy (CI/CD), hubungkan Coolify ke GitHub
lewat **GitHub App** (cara paling aman — bukan personal access token).

1. Di Coolify: **Sources** → **+ Add** → **GitHub App**.
2. Beri nama (mis. `github-bepadah`), biarkan default, klik **Register Now /
   Create**. Coolify mengarahkan Anda ke GitHub untuk membuat GitHub App.
3. Di GitHub: pilih akun/organisasi pemilik repo, klik **Install & Authorize**.
4. Pilih **Only select repositories** → centang repo aplikasi Anda → **Install**.
5. Anda kembali ke Coolify dan Source berstatus terhubung.

> **Webhook otomatis**: dengan GitHub App, Coolify memasang webhook sendiri. Jadi
> push ke branch produksi → Coolify menerima event → build & deploy. Tidak perlu
> GitHub Actions. (Alternatif Actions ada di [§9](#9-cicd-detail--alur-otomatis).)

---

## 5. Buat Resource Aplikasi (Frontend) di Coolify

1. **Project** → **+ Add** → beri nama project (mis. `bepadah`) → pilih
   environment **production**.
2. **+ New Resource** → **Application** → **Public/Private Repository (via GitHub App)**.
3. Pilih **Source** GitHub yang tadi, lalu pilih **repository** dan **branch**
   (`main`).
4. **Build Pack**: pilih **Dockerfile** (lihat alasan di bawah).

### 5.1 Kenapa Dockerfile, bukan Nixpacks?

Nixpacks bisa, tapi untuk SPA statis, **multi-stage Dockerfile → Nginx** memberi:
kontrol penuh atas `try_files` (SPA fallback untuk React Router), header keamanan,
caching, dan gzip. Lebih deterministik.

### 5.2 Tambahkan file deployment ke repo Anda **(jalankan di komputer lokal)**

Buat 3 file berikut di root repo, commit, dan push.

**`Dockerfile`**

```dockerfile
# ---------- Stage 1: build ----------
FROM node:20-alpine AS builder
WORKDIR /app

# Dependencies (manfaatkan cache layer)
COPY package.json package-lock.json ./
RUN npm ci

# Build args untuk variabel VITE_* (dibakar saat build)
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ARG VITE_SITE_URL
ARG VITE_SUPERADMIN_EMAIL
ARG GEMINI_API_KEY
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY \
    VITE_SITE_URL=$VITE_SITE_URL \
    VITE_SUPERADMIN_EMAIL=$VITE_SUPERADMIN_EMAIL \
    GEMINI_API_KEY=$GEMINI_API_KEY

COPY . .
RUN npm run build          # hasilnya di /app/dist

# ---------- Stage 2: serve ----------
FROM nginx:1.27-alpine
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/app.conf
COPY --from=builder /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/ >/dev/null 2>&1 || exit 1
CMD ["nginx", "-g", "daemon off;"]
```

**`nginx.conf`** (SPA fallback + cache + header keamanan)

```nginx
server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    # Gzip
    gzip on;
    gzip_vary on;
    gzip_min_length 1024;
    gzip_types text/plain text/css application/javascript application/json
               image/svg+xml font/woff2;

    # Aset ber-hash boleh di-cache lama
    location ~* \.(?:js|css|woff2|png|svg|ico|jpg|jpeg|gif|webp)$ {
        expires 1y;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }

    # Service worker & manifest jangan di-cache agresif (PWA)
    location = /sw.js            { add_header Cache-Control "no-cache"; }
    location = /manifest.webmanifest { add_header Cache-Control "no-cache"; }

    # SPA fallback: semua route non-file -> index.html (React Router)
    location / {
        try_files $uri $uri/ /index.html;
    }

    # Header keamanan dasar
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
}
```

**`.dockerignore`**

```
node_modules
dist
dev-dist
coverage
.git
.env
*.local
```

> File ini menggantikan peran `vercel.json` (yang juga mem-fallback semua route ke
> `index.html`). `vercel.json` boleh dibiarkan — tidak mengganggu.

---

## 6. Environment Variables di Coolify

Di halaman aplikasi → tab **Environment Variables**. Tambahkan satu per satu.

**Kritis:** karena `VITE_*` dibakar saat build, centang opsi **"Build Variable? /
Available at Buildtime"** untuk tiap variabel agar diteruskan sebagai `ARG` ke
Docker build.

| Key | Contoh nilai | Build-time? |
|---|---|---|
| `VITE_SUPABASE_URL` | `https://xxxx.supabase.co` (Opsi A) atau URL VPS (Opsi B) | ✅ |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_...` / anon key | ✅ |
| `VITE_SITE_URL` | `https://bepadah.domainanda.go.id` | ✅ |
| `VITE_SUPERADMIN_EMAIL` | `admin@domainanda.go.id` | ✅ |
| `GEMINI_API_KEY` | kunci Google AI | ✅ |

> **Jangan commit `.env` asli ke Git** (sudah di-`.gitignore`). Nilai rahasia hanya
> hidup di Coolify. `VITE_SUPABASE_PUBLISHABLE_KEY`/anon key memang aman di sisi
> klien (dilindungi RLS), tapi `GEMINI_API_KEY` sebaiknya **tidak** dipakai
> langsung di frontend untuk produksi — pertimbangkan memindahkannya ke Edge
> Function. (Catatan keamanan, bukan penghalang deploy.)

---

## 7. Database & Migrasi di Coolify

### OPSI A — Tetap pakai Supabase Cloud (disarankan)

Tidak ada yang perlu dibuat di Coolify. Cukup:

1. Isi `VITE_SUPABASE_URL` & `VITE_SUPABASE_PUBLISHABLE_KEY` (§6) dengan nilai
   project Supabase Cloud Anda.
2. **Migrasi** tetap dijalankan dari lokal ke Supabase Cloud seperti biasa
   **(jalankan di komputer lokal)**:

   ```bash
   # sekali saja: hubungkan folder ke project cloud
   supabase login
   supabase link --project-ref REF_PROJECT_ANDA

   # dorong migrasi di supabase/migrations/ ke cloud
   supabase db push

   # deploy edge functions
   supabase functions deploy notify-new-complaint
   supabase functions deploy public-api
   supabase functions deploy bajalanan

   # secret integrasi Bajalanan (layer ruas jalan & jembatan di Peta Sebaran).
   # WAJIB diset di Supabase, BUKAN di env Coolify: frontend statis tidak boleh
   # memegang key ini, Edge Function `bajalanan` yang memakainya.
   supabase secrets set BAJALANAN_KEY=isi_key_anda
   ```

3. Di Supabase Dashboard → **Authentication → URL Configuration**, tambahkan domain
   VPS baru ke **Site URL** & **Redirect URLs** (mis.
   `https://bepadah.domainanda.go.id`). **Langkah ini wajib** agar login/magic link
   tidak tertolak setelah pindah domain.

Lanjut ke [§8 Domain](#8-domain--https).

---

### OPSI B — Self-host Supabase di Coolify (lanjutan)

Aplikasi butuh Supabase **penuh**, jadi self-host berarti menjalankan stack
Supabase (Postgres, GoTrue/Auth, PostgREST, Storage, Realtime, Kong, Studio),
bukan sekadar Postgres.

#### 7B.1 Buat service Supabase

1. Di project Coolify → **+ New Resource** → **Services** → cari **Supabase** →
   **Deploy**.
2. Coolify membuat stack Supabase lengkap dengan secret (JWT secret, anon key,
   service_role key, password Postgres) yang di-*generate* otomatis. **Catat dan
   simpan** nilai-nilai ini (tab Environment Variables service).
3. Tunggu semua kontainer **healthy**.
4. Supabase Studio bisa diakses lewat domain/port yang diberikan Coolify
   (amankan dengan Basic Auth — lihat §8.4).

> **Alternatif minimalis** jika Anda tidak butuh Auth/Storage/Edge: buat
> **+ New Resource → Database → PostgreSQL** saja. Tapi aplikasi ini akan rusak
> tanpa Auth/RLS, jadi untuk Bepadah tetap gunakan service Supabase penuh.

#### 7B.2 Dapatkan connection string Postgres

Dari service Supabase di Coolify, ambil:

- Host (internal: nama service; eksternal: domain/port yang di-expose)
- Port (default internal 5432)
- User `postgres`, password (dari secret yang dicatat tadi)
- Database `postgres`

Connection string (contoh, akses dari luar):

```
postgresql://postgres:PASSWORD@IP_VPS:PORT_POSTGRES/postgres
```

> Ekspos port Postgres **hanya** bila migrasi dijalankan dari lokal. Lebih aman:
> jalankan migrasi dari dalam VPS (SSH) sehingga pakai jaringan internal Docker.

#### 7B.3 Jalankan migrasi ke Supabase self-host

**Cara 1 — Supabase CLI dengan `--db-url`** (paling rapi, pakai folder
`supabase/migrations/` yang sudah ada) **(jalankan di komputer lokal / di VPS)**:

```bash
supabase db push \
  --db-url "postgresql://postgres:PASSWORD@IP_VPS:PORT_POSTGRES/postgres"
```

**Cara 2 — `psql` langsung** (bila CLI tidak tersedia). Install klien lalu jalankan
tiap file migrasi berurutan:

```bash
sudo apt install -y postgresql-client

# urutkan berdasar nama file (prefix timestamp sudah urut)
for f in $(ls supabase/migrations/*.sql | sort); do
  echo ">> menjalankan $f"
  psql "postgresql://postgres:PASSWORD@IP_VPS:PORT_POSTGRES/postgres" -f "$f"
done
```

**Cara 3 — Import dump** bila Anda mengekspor data dari Supabase Cloud lama:

```bash
# (lokal) ekspor dari cloud lama
supabase db dump --db-url "postgresql://...CLOUD..." -f backup.sql
# impor ke self-host
psql "postgresql://postgres:PASSWORD@IP_VPS:PORT_POSTGRES/postgres" -f backup.sql
```

#### 7B.4 Deploy Edge Functions (self-host)

Pada self-host, Edge Functions dijalankan oleh kontainer `functions` (Deno).
Pendekatan paling mudah: mount folder `supabase/functions/` ke kontainer functions
dan set secret-nya. Tahap ini bergantung versi template Supabase Coolify — buka
Studio → **Edge Functions**, atau gunakan CLI yang menunjuk ke endpoint self-host.
Jika rumit, pertimbangkan tetap memakai Edge Functions di Supabase Cloud (hybrid)
sampai stabil.

#### 7B.5 Set env aplikasi untuk self-host

Kembali ke §6 dan ganti:

- `VITE_SUPABASE_URL` → URL API gateway (Kong) Supabase self-host Anda
  (mis. `https://supabase-api.domainanda.go.id`)
- `VITE_SUPABASE_PUBLISHABLE_KEY` → **anon key** dari secret service Supabase

Lalu **redeploy** aplikasi agar nilai baru dibakar ke bundle.

---

## 8. Domain & HTTPS

### 8.1 Arahkan DNS

Di penyedia DNS domain Anda, buat **A record**:

| Type | Name | Value |
|---|---|---|
| A | `bepadah` (atau `@`) | `IP_VPS_ANDA` |

Verifikasi propagasi:

```bash
dig +short bepadah.domainanda.go.id
```

### 8.2 Set domain di Coolify

Di aplikasi → tab **Domains** → isi:

```
https://bepadah.domainanda.go.id
```

Gunakan `https://` agar Coolify (via Traefik) otomatis meminta sertifikat
**Let's Encrypt**. Simpan.

### 8.3 Deploy & tunggu SSL

Klik **Deploy**. Setelah build selesai, Traefik otomatis menerbitkan sertifikat TLS
(butuh DNS sudah mengarah ke VPS + port 80/443 terbuka). Buka domain di browser.

### 8.4 Amankan Supabase Studio (khusus Opsi B)

Jangan biarkan Studio terbuka publik. Di service Supabase → Domains, batasi dengan
Basic Auth / IP allowlist, atau akses hanya via SSH tunnel:

```bash
ssh -L 8080:localhost:PORT_STUDIO deploy@IP_VPS
# lalu buka http://localhost:8080 di browser lokal
```

---

## 9. CI/CD Detail — Alur Otomatis

### 9.1 Auto-deploy via webhook (default, cukup untuk mayoritas)

Karena GitHub App sudah terpasang (§4):

1. Di aplikasi → **Settings** → aktifkan **"Automatic Deployment"** dan set
   **branch** = `main`.
2. Sekarang alurnya:

   ```
   git push origin main  ──►  GitHub webhook  ──►  Coolify build (Docker)  ──►  deploy  ──►  live
   ```

3. **(Lokal)** uji:

   ```bash
   git add .
   git commit -m "chore: test auto-deploy coolify"
   git push origin main
   ```

   Lihat progres di Coolify → aplikasi → tab **Deployments** (log real-time).

> **Preview deployment (opsional):** aktifkan di Settings agar setiap Pull Request
> dapat URL preview sendiri — mirip Vercel.

### 9.2 Alternatif: GitHub Actions memicu Coolify

Bila Anda ingin menjalankan test/lint dulu di CI, baru deploy. Ambil **Deploy
Webhook URL** dari Coolify (aplikasi → Settings → Webhooks) dan **API Token**
(Settings → Keys & Tokens). Simpan di **GitHub → Settings → Secrets** sebagai
`COOLIFY_WEBHOOK` dan `COOLIFY_TOKEN`.

**`.github/workflows/deploy.yml`**

```yaml
name: CI & Deploy ke Coolify
on:
  push:
    branches: [main]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: npm
      - run: npm ci
      - run: npm run lint          # tsc --noEmit
      - run: npm run test:run      # vitest
      - run: npm run build         # pastikan build lolos

  deploy:
    needs: test
    runs-on: ubuntu-latest
    steps:
      - name: Trigger Coolify deploy
        run: |
          curl -fsSL -X GET "${{ secrets.COOLIFY_WEBHOOK }}" \
            -H "Authorization: Bearer ${{ secrets.COOLIFY_TOKEN }}"
```

Dengan pola ini, matikan "Automatic Deployment" bawaan agar tidak dobel-deploy.

---

## 10. Verifikasi Aplikasi Berjalan

1. Buka `https://bepadah.domainanda.go.id` — landing page tampil.
2. **Login** sebagai superadmin (email dari `VITE_SUPERADMIN_EMAIL`). Jika gagal,
   cek Redirect URL di Supabase (§7A.3) / Kong (Opsi B).
3. Buat **aduan** uji → cek data masuk ke tabel (Supabase Studio / cloud).
4. Cek **Public API** Edge Function (contoh):

   ```bash
   curl -s https://ENDPOINT_SUPABASE/functions/v1/public-api/... \
     -H "apikey: ANON_KEY"
   ```

5. **PWA**: buka di HP, pastikan muncul prompt "Add to Home Screen" dan offline
   page bekerja.
6. Cek **health**: Coolify menandai kontainer **Healthy** (dari `HEALTHCHECK`).

---

## 11. Operasional: Log, Rollback, Backup

### 11.1 Log

- Dashboard: aplikasi → **Logs** (runtime) dan **Deployments** (build).
- CLI di VPS:

  ```bash
  docker ps                       # lihat kontainer
  docker logs -f NAMA_KONTAINER   # ikuti log
  ```

### 11.2 Rollback

Di tab **Deployments**, tiap deploy tersimpan. Klik deploy lama yang sehat →
**Rollback / Redeploy**. Inilah keunggulan dibanding build manual.

### 11.3 Backup database (Opsi B — wajib dijadwalkan)

Coolify punya fitur **Scheduled Backups** untuk resource database (ke S3-compatible
atau local). Aktifkan untuk Postgres Supabase Anda. Manual:

```bash
docker exec -t SUPABASE_DB_CONTAINER \
  pg_dump -U postgres postgres | gzip > ~/backup-$(date +%F).sql.gz
```

### 11.4 Resource & disk

```bash
df -h            # sisa disk (build Docker boros; bersihkan berkala)
docker system df
docker system prune -af --volumes   # HATI-HATI: hapus image/volume tak terpakai
```

---

## 12. Troubleshooting

| Gejala | Kemungkinan sebab | Solusi |
|---|---|---|
| Halaman putih / env Supabase `undefined` | `VITE_*` tidak diset sebagai **Build Variable** | §6 — centang "Build Variable", lalu **redeploy** (bukan restart) |
| Refresh di route dalam → 404 | SPA fallback tak aktif | Pastikan `nginx.conf` `try_files ... /index.html` terpasang |
| Build OOM / terbunuh | RAM kurang | Tambah swap (§2.4) atau upgrade VPS |
| SSL tidak terbit | DNS belum mengarah / port 443 tertutup | `dig` domain, buka 80/443, deploy ulang |
| Login gagal setelah pindah domain | Redirect URL Supabase belum diupdate | §7A.3 |
| Push tak memicu deploy | Webhook/branch salah | §9.1, cek GitHub App terpasang di repo & branch = `main` |
| Deploy dobel | Actions + Auto-deploy keduanya aktif | Matikan salah satu (§9.2) |

---

## 13. Ringkasan Checklist

- [ ] VPS siap: user non-root, firewall, swap (§2)
- [ ] Coolify terpasang + akun admin (§3)
- [ ] GitHub App terhubung (§4)
- [ ] Aplikasi dibuat, Build Pack = Dockerfile (§5)
- [ ] `Dockerfile`, `nginx.conf`, `.dockerignore` di-commit ke repo (§5.2)
- [ ] Env `VITE_*` + `GEMINI_API_KEY` diset **build-time** (§6)
- [ ] Database: Opsi A (cloud) **atau** B (self-host) + migrasi dijalankan (§7)
- [ ] Domain diarahkan + HTTPS aktif (§8)
- [ ] Redirect URL Supabase diupdate ke domain baru (§7A.3)
- [ ] Auto-deploy diuji dengan `git push` (§9)
- [ ] Verifikasi fungsional: login, aduan, API, PWA (§10)
- [ ] Backup database terjadwal (§11.3, khusus Opsi B)

---

*Dokumen ini disesuaikan dengan stack aktual repo: Vite + React 19 (SPA) + Supabase
(migrasi di `supabase/migrations/`, Edge Functions `notify-new-complaint` &
`public-api`).*
