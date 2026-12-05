-- ════════════════════════════════════════════════════════════════════════════
-- API Keys — token akses untuk Public API data aduan (edge function `public-api`)
--
-- • Plain key TIDAK disimpan. Hanya SHA-256 hash (key_hash) + prefix untuk tampilan.
-- • scopes membatasi endpoint mana yang boleh diakses oleh sebuah key.
-- • Pengelolaan (CRUD) hanya untuk role yang namanya mengandung "admin"
--   atau role yang punya izin API_KEYS_<ACTION> di tabel permissions.
-- ════════════════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS public.api_keys (
  id                uuid        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  name              text        NOT NULL,
  description       text,
  key_prefix        text        NOT NULL,
  key_hash          text        NOT NULL UNIQUE,
  scopes            text[]      NOT NULL DEFAULT '{}',
  is_active         boolean     NOT NULL DEFAULT true,
  expires_at        timestamptz,
  last_used_at      timestamptz,
  request_count     bigint      NOT NULL DEFAULT 0,
  created_by        uuid        REFERENCES auth.users(id) ON DELETE SET NULL,
  created_by_email  text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  revoked_at        timestamptz,
  CONSTRAINT api_keys_scopes_valid CHECK (
    scopes <@ ARRAY[
      'jalan_tidak_diterima',
      'jembatan_tidak_diterima',
      'jalan_selesai',
      'jembatan_selesai'
    ]::text[]
  ),
  CONSTRAINT api_keys_scopes_not_empty CHECK (cardinality(scopes) > 0)
);

CREATE INDEX IF NOT EXISTS api_keys_created_at_idx ON public.api_keys (created_at DESC);

-- ── Helper: apakah user saat ini boleh mengelola API key? ─────────────────────
CREATE OR REPLACE FUNCTION public.can_manage_api_keys(p_action text DEFAULT 'READ')
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    LEFT JOIN public.roles r ON r.id = u.role_id
    WHERE u.id = auth.uid()
      AND COALESCE(u.is_banned, false) = false
      AND (
        lower(COALESCE(r.name, '')) LIKE '%admin%'
        OR EXISTS (
          SELECT 1
          FROM public.role_permissions rp
          JOIN public.permissions p ON p.id = rp.permission_id
          WHERE rp.role_id = u.role_id
            AND p.code = 'API_KEYS_' || upper(p_action)
        )
      )
  );
$$;

REVOKE ALL ON FUNCTION public.can_manage_api_keys(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_api_keys(text) TO authenticated;

-- ── Row Level Security ────────────────────────────────────────────────────────
ALTER TABLE public.api_keys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "api_keys_select" ON public.api_keys;
DROP POLICY IF EXISTS "api_keys_insert" ON public.api_keys;
DROP POLICY IF EXISTS "api_keys_update" ON public.api_keys;
DROP POLICY IF EXISTS "api_keys_delete" ON public.api_keys;

CREATE POLICY "api_keys_select" ON public.api_keys
  FOR SELECT TO authenticated
  USING (public.can_manage_api_keys('READ'));

CREATE POLICY "api_keys_insert" ON public.api_keys
  FOR INSERT TO authenticated
  WITH CHECK (public.can_manage_api_keys('CREATE'));

CREATE POLICY "api_keys_update" ON public.api_keys
  FOR UPDATE TO authenticated
  USING (public.can_manage_api_keys('UPDATE'))
  WITH CHECK (public.can_manage_api_keys('UPDATE'));

CREATE POLICY "api_keys_delete" ON public.api_keys
  FOR DELETE TO authenticated
  USING (public.can_manage_api_keys('DELETE'));

-- ── Pencatatan pemakaian (dipanggil edge function dengan service role) ────────
CREATE OR REPLACE FUNCTION public.api_key_touch(p_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  UPDATE public.api_keys
     SET last_used_at = now(),
         request_count = request_count + 1
   WHERE id = p_id;
$$;

REVOKE ALL ON FUNCTION public.api_key_touch(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.api_key_touch(uuid) TO service_role;

-- ── Seed izin RBAC untuk fitur API_KEYS ───────────────────────────────────────
INSERT INTO public.permissions (feature, action, code, name, description)
SELECT v.feature, v.action, v.code, v.name, v.description
FROM (VALUES
  ('API_KEYS', 'read',   'API_KEYS_READ',   'Melihat Data - API Key',     'Izin untuk melihat data pada fitur API Key'),
  ('API_KEYS', 'create', 'API_KEYS_CREATE', 'Menambahkan Data - API Key', 'Izin untuk menambahkan data pada fitur API Key'),
  ('API_KEYS', 'update', 'API_KEYS_UPDATE', 'Update/Edit Data - API Key', 'Izin untuk update/edit data pada fitur API Key'),
  ('API_KEYS', 'delete', 'API_KEYS_DELETE', 'Menghapus Data - API Key',   'Izin untuk menghapus data pada fitur API Key')
) AS v(feature, action, code, name, description)
WHERE NOT EXISTS (SELECT 1 FROM public.permissions p WHERE p.code = v.code);
