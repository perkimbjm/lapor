import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useOutletContext, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import {
  KeyRound, Plus, Copy, Check, Trash2, Power, PowerOff, X, AlertTriangle,
  BookOpen, Loader2, RefreshCw, ShieldCheck, Clock,
} from 'lucide-react';
import { supabase } from '../../src/supabase';
import { useAuth } from '../../components/AuthContext';
import { TEXT_COLOR, ICON_COLOR } from '../../src/lib/colors';
import { logAuditActivity, AuditAction } from '../../src/lib/auditLogger';
import {
  API_ENDPOINTS, ApiScope, generateApiKey, sha256Hex, getKeyDisplayPrefix, getApiBaseUrl,
} from '../../src/lib/apiEndpoints';

interface ApiKeyRow {
  id: string;
  name: string;
  description: string | null;
  key_prefix: string;
  scopes: ApiScope[];
  is_active: boolean;
  expires_at: string | null;
  last_used_at: string | null;
  request_count: number;
  created_by_email: string | null;
  created_at: string;
  revoked_at: string | null;
}

const EXPIRY_OPTIONS = [
  { value: '30', label: '30 hari' },
  { value: '90', label: '90 hari' },
  { value: '180', label: '180 hari' },
  { value: '365', label: '1 tahun' },
  { value: 'never', label: 'Tanpa batas waktu' },
];

const formatDateTime = (iso: string | null) => {
  if (!iso) return '-';
  return new Date(iso).toLocaleString('id-ID', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
};

const scopeLabel = (scope: string) => API_ENDPOINTS.find((e) => e.scope === scope)?.label ?? scope;

const getKeyStatus = (k: ApiKeyRow): { label: string; className: string } => {
  if (!k.is_active) return { label: 'Nonaktif', className: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' };
  if (k.expires_at && new Date(k.expires_at).getTime() <= Date.now()) {
    return { label: 'Kedaluwarsa', className: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300' };
  }
  return { label: 'Aktif', className: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300' };
};

const CopyButton: React.FC<{ value: string; label?: string }> = ({ value, label }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Gagal menyalin. Salin secara manual.');
    }
  };
  return (
    <button
      type="button"
      onClick={handleCopy}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors flex-shrink-0"
    >
      {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />}
      {label ?? (copied ? 'Tersalin' : 'Salin')}
    </button>
  );
};

const CodeBlock: React.FC<{ code: string }> = ({ code }) => (
  <div className="relative group">
    <pre className="bg-slate-900 text-slate-100 text-xs rounded-xl p-4 overflow-x-auto leading-relaxed"><code>{code}</code></pre>
    <div className="absolute top-2 right-2 opacity-80 group-hover:opacity-100">
      <CopyButton value={code} />
    </div>
  </div>
);

// ─────────────────────────────────────────────────────────────────────────────

const ApiKeyManagement: React.FC = () => {
  const { setPageTitle } = useOutletContext<{ setPageTitle: (t: string) => void }>();

  const { user, hasPermission } = useAuth();
  const canCreate = hasPermission('API_KEYS_CREATE');
  const canUpdate = hasPermission('API_KEYS_UPDATE');
  const canDelete = hasPermission('API_KEYS_DELETE');

  // Sub menu tersinkron dengan URL: /admin/api-keys (daftar) & /admin/api-keys/docs (dokumentasi)
  const location = useLocation();
  const navigate = useNavigate();
  const tab: 'keys' | 'docs' = location.pathname.replace(/\/+$/, '').endsWith('/docs') ? 'docs' : 'keys';
  const setTab = (t: 'keys' | 'docs') => navigate(t === 'docs' ? '/admin/api-keys/docs' : '/admin/api-keys');
  useEffect(() => { setPageTitle(tab === 'docs' ? 'API Key — Dokumentasi' : 'API Key'); }, [setPageTitle, tab]);
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Create form
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDescription, setFormDescription] = useState('');
  const [formScopes, setFormScopes] = useState<ApiScope[]>([]);
  const [formExpiry, setFormExpiry] = useState('365');
  const [isSaving, setIsSaving] = useState(false);

  // Plain key (ditampilkan sekali)
  const [newPlainKey, setNewPlainKey] = useState<string | null>(null);

  // Hapus
  const [deleteTarget, setDeleteTarget] = useState<ApiKeyRow | null>(null);

  const fetchKeys = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('api_keys')
      .select('id, name, description, key_prefix, scopes, is_active, expires_at, last_used_at, request_count, created_by_email, created_at, revoked_at')
      .order('created_at', { ascending: false });
    if (error) {
      console.error('Gagal memuat API key:', error);
      toast.error('Gagal memuat API key. Pastikan migration api_keys sudah dijalankan dan Anda punya akses.');
    } else {
      setKeys((data ?? []) as ApiKeyRow[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => { fetchKeys(); }, [fetchKeys]);

  const resetForm = () => {
    setFormName('');
    setFormDescription('');
    setFormScopes([]);
    setFormExpiry('365');
  };

  const toggleScope = (scope: ApiScope) => {
    setFormScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) { toast.error('Nama API key wajib diisi'); return; }
    if (formScopes.length === 0) { toast.error('Pilih minimal satu endpoint'); return; }

    setIsSaving(true);
    try {
      const plainKey = generateApiKey();
      const keyHash = await sha256Hex(plainKey);
      const expiresAt = formExpiry === 'never'
        ? null
        : new Date(Date.now() + Number(formExpiry) * 24 * 60 * 60 * 1000).toISOString();

      const { error } = await supabase.from('api_keys').insert({
        name: formName.trim(),
        description: formDescription.trim() || null,
        key_prefix: getKeyDisplayPrefix(plainKey),
        key_hash: keyHash,
        scopes: formScopes,
        expires_at: expiresAt,
        created_by: user?.id ?? null,
        created_by_email: user?.email ?? null,
      });
      if (error) throw error;

      await logAuditActivity(AuditAction.CREATE, 'API Key', `Membuat API key "${formName.trim()}" (${formScopes.join(', ')})`);
      setIsCreateOpen(false);
      resetForm();
      setNewPlainKey(plainKey);
      fetchKeys();
    } catch (err) {
      console.error('Gagal membuat API key:', err);
      toast.error('Gagal membuat API key');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (k: ApiKeyRow) => {
    const nextActive = !k.is_active;
    const { error } = await supabase
      .from('api_keys')
      .update({ is_active: nextActive, revoked_at: nextActive ? null : new Date().toISOString() })
      .eq('id', k.id);
    if (error) {
      console.error(error);
      toast.error('Gagal mengubah status API key');
      return;
    }
    await logAuditActivity(AuditAction.UPDATE, 'API Key', `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} API key "${k.name}"`);
    toast.success(nextActive ? 'API key diaktifkan' : 'API key dinonaktifkan');
    fetchKeys();
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    const { error } = await supabase.from('api_keys').delete().eq('id', target.id);
    if (error) {
      console.error(error);
      toast.error('Gagal menghapus API key');
      return;
    }
    await logAuditActivity(AuditAction.DELETE, 'API Key', `Menghapus API key "${target.name}"`);
    toast.success('API key dihapus');
    setDeleteTarget(null);
    fetchKeys();
  };

  const stats = useMemo(() => ({
    total: keys.length,
    active: keys.filter((k) => getKeyStatus(k).label === 'Aktif').length,
    requests: keys.reduce((sum, k) => sum + (k.request_count ?? 0), 0),
  }), [keys]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 className={`text-xl font-black ${TEXT_COLOR.PRIMARY}`}>API Key</h2>
          <p className={`text-sm ${TEXT_COLOR.SECONDARY}`}>
            Kelola token akses untuk berbagi data aduan (tidak diterima &amp; selesai dikerjakan) ke sistem lain.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={fetchKeys}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            <RefreshCw size={16} /> Muat Ulang
          </button>
          {canCreate && (
            <button
              onClick={() => { resetForm(); setIsCreateOpen(true); }}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold shadow-lg shadow-blue-600/20"
            >
              <Plus size={16} /> Buat API Key
            </button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800">
        {[
          { id: 'keys' as const, label: 'Daftar API Key', icon: <KeyRound size={16} /> },
          { id: 'docs' as const, label: 'Dokumentasi API', icon: <BookOpen size={16} /> },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-bold border-b-2 -mb-px transition-colors ${
              tab === t.id
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : `border-transparent ${TEXT_COLOR.TERTIARY} hover:text-slate-700 dark:hover:text-slate-200`
            }`}
          >
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {tab === 'keys' ? (
        <>
          {/* Ringkasan */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {[
              { label: 'Total API Key', value: stats.total, icon: <KeyRound size={18} className="text-blue-600" /> },
              { label: 'Aktif', value: stats.active, icon: <ShieldCheck size={18} className="text-emerald-600" /> },
              { label: 'Total Request', value: stats.requests.toLocaleString('id-ID'), icon: <Clock size={18} className="text-indigo-600" /> },
            ].map((s) => (
              <div key={s.label} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center gap-4">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800">{s.icon}</div>
                <div>
                  <div className={`text-xl font-black ${TEXT_COLOR.PRIMARY}`}>{s.value}</div>
                  <div className={`text-xs font-bold uppercase tracking-wider ${TEXT_COLOR.TERTIARY}`}>{s.label}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Tabel */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
            {loading ? (
              <div className="flex items-center justify-center py-16">
                <Loader2 className="animate-spin text-blue-600" size={28} />
              </div>
            ) : keys.length === 0 ? (
              <div className="text-center py-16 px-4">
                <KeyRound size={36} className={`mx-auto mb-3 ${ICON_COLOR.SECONDARY}`} />
                <p className={`font-bold ${TEXT_COLOR.PRIMARY}`}>Belum ada API key</p>
                <p className={`text-sm ${TEXT_COLOR.TERTIARY}`}>Buat API key untuk mulai membagikan data aduan.</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-800/50">
                    <tr className={`text-left text-xs font-bold uppercase tracking-wider ${TEXT_COLOR.TERTIARY}`}>
                      <th className="px-4 py-3">Nama</th>
                      <th className="px-4 py-3">Key</th>
                      <th className="px-4 py-3">Akses Endpoint</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Pemakaian</th>
                      <th className="px-4 py-3">Kedaluwarsa</th>
                      {(canUpdate || canDelete) && <th className="px-4 py-3 text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {keys.map((k) => {
                      const status = getKeyStatus(k);
                      return (
                        <tr key={k.id} className="align-top">
                          <td className="px-4 py-3">
                            <div className={`font-bold ${TEXT_COLOR.PRIMARY}`}>{k.name}</div>
                            {k.description && <div className={`text-xs ${TEXT_COLOR.TERTIARY} max-w-xs`}>{k.description}</div>}
                            <div className={`text-[11px] mt-1 ${TEXT_COLOR.TERTIARY}`}>
                              Dibuat {formatDateTime(k.created_at)}{k.created_by_email ? ` · ${k.created_by_email}` : ''}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <code className="text-xs bg-slate-100 dark:bg-slate-800 px-2 py-1 rounded-lg text-slate-700 dark:text-slate-200">{k.key_prefix}…</code>
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1 max-w-xs">
                              {k.scopes.map((s) => (
                                <span key={s} className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
                                  {scopeLabel(s)}
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className={`text-xs font-bold px-2 py-1 rounded-lg ${status.className}`}>{status.label}</span>
                          </td>
                          <td className={`px-4 py-3 text-xs ${TEXT_COLOR.SECONDARY}`}>
                            <div>{(k.request_count ?? 0).toLocaleString('id-ID')} request</div>
                            <div className={TEXT_COLOR.TERTIARY}>Terakhir: {formatDateTime(k.last_used_at)}</div>
                          </td>
                          <td className={`px-4 py-3 text-xs ${TEXT_COLOR.SECONDARY}`}>
                            {k.expires_at ? formatDateTime(k.expires_at) : 'Tanpa batas'}
                          </td>
                          {(canUpdate || canDelete) && (
                            <td className="px-4 py-3">
                              <div className="flex justify-end gap-1">
                                {canUpdate && (
                                  <button
                                    onClick={() => handleToggleActive(k)}
                                    title={k.is_active ? 'Nonaktifkan' : 'Aktifkan'}
                                    className={`p-2 rounded-lg transition-colors ${k.is_active ? 'text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-900/20' : 'text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/20'}`}
                                  >
                                    {k.is_active ? <PowerOff size={16} /> : <Power size={16} />}
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    onClick={() => setDeleteTarget(k)}
                                    title="Hapus"
                                    className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        <ApiDocumentation />
      )}

      {/* ── Modal: Buat API Key ── */}
      {isCreateOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <form onSubmit={handleCreate} className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className={`text-lg font-black ${TEXT_COLOR.PRIMARY}`}>Buat API Key</h3>
              <button type="button" onClick={() => setIsCreateOpen(false)} className={`p-1 rounded-lg ${ICON_COLOR.SECONDARY} hover:bg-slate-100 dark:hover:bg-slate-800`}>
                <X size={20} />
              </button>
            </div>
            <div className="px-6 py-5 space-y-4">
              <div>
                <label className={`block text-sm font-bold mb-1 ${TEXT_COLOR.SECONDARY}`}>Nama / Pengguna Key *</label>
                <input
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  maxLength={100}
                  placeholder="mis. Dashboard Bappeda"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                  required
                />
              </div>
              <div>
                <label className={`block text-sm font-bold mb-1 ${TEXT_COLOR.SECONDARY}`}>Keterangan</label>
                <textarea
                  value={formDescription}
                  onChange={(e) => setFormDescription(e.target.value)}
                  maxLength={300}
                  rows={2}
                  placeholder="Tujuan penggunaan, kontak penanggung jawab, dll."
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className={`text-sm font-bold ${TEXT_COLOR.SECONDARY}`}>Akses Endpoint *</label>
                  <button
                    type="button"
                    onClick={() => setFormScopes(formScopes.length === API_ENDPOINTS.length ? [] : API_ENDPOINTS.map((e) => e.scope))}
                    className="text-xs font-bold text-blue-600 hover:underline"
                  >
                    {formScopes.length === API_ENDPOINTS.length ? 'Hapus semua' : 'Pilih semua'}
                  </button>
                </div>
                <div className="space-y-2">
                  {API_ENDPOINTS.map((ep) => (
                    <label key={ep.scope} className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <input
                        type="checkbox"
                        checked={formScopes.includes(ep.scope)}
                        onChange={() => toggleScope(ep.scope)}
                        className="mt-0.5 h-4 w-4 accent-blue-600"
                      />
                      <div>
                        <div className={`text-sm font-bold ${TEXT_COLOR.PRIMARY}`}>{ep.label}</div>
                        <code className={`text-xs ${TEXT_COLOR.TERTIARY}`}>GET {ep.path}</code>
                      </div>
                    </label>
                  ))}
                </div>
              </div>
              <div>
                <label className={`block text-sm font-bold mb-1 ${TEXT_COLOR.SECONDARY}`}>Masa Berlaku</label>
                <select
                  value={formExpiry}
                  onChange={(e) => setFormExpiry(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm text-slate-900 dark:text-white"
                >
                  {EXPIRY_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              </div>
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-200 dark:border-slate-800">
              <button type="button" onClick={() => setIsCreateOpen(false)} className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">
                Batal
              </button>
              <button type="submit" disabled={isSaving} className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-bold">
                {isSaving && <Loader2 size={16} className="animate-spin" />} Buat Key
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ── Modal: Key baru (sekali tampil) ── */}
      {newPlainKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="w-full max-w-lg bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800">
            <div className="px-6 py-5 space-y-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-900/30"><KeyRound className="text-emerald-600" size={20} /></div>
                <h3 className={`text-lg font-black ${TEXT_COLOR.PRIMARY}`}>API Key Berhasil Dibuat</h3>
              </div>
              <div className="flex gap-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800">
                <AlertTriangle size={18} className="text-amber-600 flex-shrink-0 mt-0.5" />
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  Salin dan simpan key ini sekarang. Key <b>hanya ditampilkan sekali</b> dan tidak dapat dilihat lagi.
                  Bagikan hanya melalui saluran aman.
                </p>
              </div>
              <div className="flex items-center gap-2 p-3 rounded-xl bg-slate-100 dark:bg-slate-800">
                <code className="text-xs break-all flex-1 text-slate-800 dark:text-slate-100">{newPlainKey}</code>
                <CopyButton value={newPlainKey} />
              </div>
            </div>
            <div className="flex justify-end px-6 py-4 border-t border-slate-200 dark:border-slate-800">
              <button onClick={() => setNewPlainKey(null)} className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-bold">
                Saya sudah menyimpannya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Modal: Konfirmasi hapus ── */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h3 className={`text-lg font-black ${TEXT_COLOR.PRIMARY}`}>Hapus API Key?</h3>
            <p className={`text-sm ${TEXT_COLOR.SECONDARY}`}>
              Key <b>{deleteTarget.name}</b> ({deleteTarget.key_prefix}…) akan dihapus permanen dan aplikasi yang
              memakainya langsung kehilangan akses. Gunakan <b>Nonaktifkan</b> jika ingin bisa diaktifkan kembali.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDeleteTarget(null)} className="px-4 py-2.5 rounded-xl text-sm font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800">
                Batal
              </button>
              <button onClick={handleDelete} className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-bold">
                Hapus
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

// ── Tab Dokumentasi ──────────────────────────────────────────────────────────

const Section: React.FC<{ id?: string; title: string; children: React.ReactNode }> = ({ id, title, children }) => (
  <section id={id} className="scroll-mt-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
    <h3 className={`text-base font-black ${TEXT_COLOR.PRIMARY}`}>{title}</h3>
    {children}
  </section>
);



const ApiDocumentation: React.FC = () => {
  const baseUrl = getApiBaseUrl();
  const sampleEndpoint = API_ENDPOINTS[2].path;

  const curlExample = `curl -X GET "${baseUrl}${sampleEndpoint}?page=1&limit=50&start_date=2026-01-01&end_date=2026-12-31" \\
  -H "X-API-Key: lpr_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"`;

  const jsExample = `const res = await fetch("${baseUrl}${sampleEndpoint}?page=1&limit=50", {
  headers: { "X-API-Key": process.env.LAPOR_API_KEY }
});
const json = await res.json();
if (!json.success) throw new Error(json.error.message);
console.log(json.pagination.total, json.data);`;

  const responseExample = `{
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
}`;

  const pythonExample = `import os, requests

BASE = "${baseUrl}"
headers = {"X-API-Key": os.environ["LAPOR_API_KEY"]}

r = requests.get(f"{BASE}/aduan/jalan/tidak-diterima",
                 headers=headers, params={"page": 1, "limit": 100}, timeout=30)
body = r.json()
if not body["success"]:
    raise RuntimeError(body["error"])
print(body["pagination"]["total"], len(body["data"]))`;

  const phpExample = `$ch = curl_init("${baseUrl}/aduan/jembatan/selesai?limit=100");
curl_setopt_array($ch, [
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HTTPHEADER => ["X-API-Key: " . getenv("LAPOR_API_KEY")],
]);
$body = json_decode(curl_exec($ch), true);
curl_close($ch);`;

  const errorExample = `{
  "success": false,
  "error": { "code": "INVALID_API_KEY", "message": "API key tidak valid." }
}`;

  const th = `px-3 py-2 text-left text-xs font-bold uppercase tracking-wider ${TEXT_COLOR.TERTIARY}`;
  const td = `px-3 py-2 text-xs ${TEXT_COLOR.SECONDARY}`;

  const toc = [
    ['doc-ringkasan', 'Ringkasan'], ['doc-auth', 'Autentikasi'], ['doc-endpoint', 'Endpoint'],
    ['doc-param', 'Query Parameter'], ['doc-contoh', 'Contoh Request'], ['doc-respons', 'Respons'],
    ['doc-field', 'Field Data'], ['doc-header', 'Header & Rate Limit'], ['doc-error', 'Kode Error'],
    ['doc-admin', 'Panduan Admin'], ['doc-batasan', 'Batasan'],
  ];

  return (
    <div className="space-y-4">
      <nav className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
        <div className={`text-xs font-bold uppercase tracking-wider mb-2 ${TEXT_COLOR.TERTIARY}`}>Daftar Isi</div>
        <div className="flex flex-wrap gap-2">
          {toc.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="text-xs font-bold px-3 py-1.5 rounded-lg bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50"
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      <Section id="doc-ringkasan" title="Ringkasan">
        <p className={`text-sm ${TEXT_COLOR.SECONDARY}`}>
          Public API menyediakan data aduan jalan dan jembatan berstatus <b>Tidak diterima</b> dan <b>Selesai dikerjakan</b>
          dalam format JSON. Semua endpoint bersifat <b>read-only</b> (GET) dan membutuhkan API key.
        </p>
        <div>
          <div className={`text-xs font-bold uppercase tracking-wider mb-1 ${TEXT_COLOR.TERTIARY}`}>Base URL</div>
          <div className="flex items-center gap-2 p-3 rounded-xl bg-slate-100 dark:bg-slate-800">
            <code className="text-xs break-all flex-1 text-slate-800 dark:text-slate-100">{baseUrl}</code>
            <CopyButton value={baseUrl} />
          </div>
        </div>
      </Section>

      <Section id="doc-auth" title="Autentikasi">
        <p className={`text-sm ${TEXT_COLOR.SECONDARY}`}>
          Kirim API key melalui header <code className="px-1 rounded bg-slate-100 dark:bg-slate-800">X-API-Key</code>.
          Jangan mengirim key lewat query string, dan jangan menaruh key di kode frontend/browser yang dapat dilihat publik.
        </p>
        <CodeBlock code={`X-API-Key: lpr_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx`} />
      </Section>

      <Section id="doc-endpoint" title="Endpoint">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/50">
              <tr><th className={th}>Method &amp; Path</th><th className={th}>Kategori</th><th className={th}>Status</th><th className={th}>Scope</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {API_ENDPOINTS.map((ep) => (
                <tr key={ep.scope}>
                  <td className={td}><code>GET {ep.path}</code></td>
                  <td className={td}>{ep.category}</td>
                  <td className={td}>{ep.status}</td>
                  <td className={td}><code>{ep.scope}</code></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={`text-xs ${TEXT_COLOR.TERTIARY}`}>Sebuah API key hanya dapat mengakses endpoint yang dicentang saat key dibuat.</p>
      </Section>

      <Section id="doc-param" title="Query Parameter (opsional)">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/50">
              <tr><th className={th}>Parameter</th><th className={th}>Tipe</th><th className={th}>Default</th><th className={th}>Keterangan</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr><td className={td}><code>page</code></td><td className={td}>integer ≥ 1</td><td className={td}>1</td><td className={td}>Nomor halaman</td></tr>
              <tr><td className={td}><code>limit</code></td><td className={td}>integer 1–100</td><td className={td}>50</td><td className={td}>Jumlah data per halaman</td></tr>
              <tr><td className={td}><code>start_date</code></td><td className={td}>YYYY-MM-DD</td><td className={td}>-</td><td className={td}>Filter tanggal aduan masuk (date_submitted) mulai tanggal ini</td></tr>
              <tr><td className={td}><code>end_date</code></td><td className={td}>YYYY-MM-DD</td><td className={td}>-</td><td className={td}>Filter tanggal aduan masuk sampai tanggal ini (inklusif)</td></tr>
              <tr><td className={td}><code>order</code></td><td className={td}>asc | desc</td><td className={td}>desc</td><td className={td}>Urutan berdasarkan tanggal aduan masuk</td></tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="doc-contoh" title="Contoh Request">
        <div className={`text-xs font-bold ${TEXT_COLOR.TERTIARY}`}>cURL</div>
        <CodeBlock code={curlExample} />
        <div className={`text-xs font-bold ${TEXT_COLOR.TERTIARY}`}>JavaScript (server-side)</div>
        <CodeBlock code={jsExample} />
        <div className={`text-xs font-bold ${TEXT_COLOR.TERTIARY}`}>Python</div>
        <CodeBlock code={pythonExample} />
        <div className={`text-xs font-bold ${TEXT_COLOR.TERTIARY}`}>PHP</div>
        <CodeBlock code={phpExample} />
      </Section>

      <Section id="doc-respons" title="Contoh Respons Sukses (200)">
        <CodeBlock code={responseExample} />
        <p className={`text-xs ${TEXT_COLOR.TERTIARY}`}>
          Endpoint <i>tidak-diterima</i> menyertakan <code>rejection_reason</code>; endpoint <i>selesai</i> menyertakan
          <code> completion_date</code> dan <code>photo_after</code>. Nama dan nomor HP pelapor tidak pernah dibagikan.
        </p>
      </Section>

      <Section id="doc-field" title="Field Data">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/50">
              <tr><th className={th}>Field</th><th className={th}>Endpoint</th><th className={th}>Keterangan</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {[
                ['ticket_number', 'semua', 'Nomor tiket aduan'],
                ['category', 'semua', 'Jalan atau Jembatan'],
                ['status', 'semua', 'Tidak diterima atau Selesai dikerjakan'],
                ['priority', 'semua', 'low, medium, high, critical, atau null'],
                ['description', 'semua', 'Uraian kerusakan dari pelapor'],
                ['location', 'semua', 'Alamat/lokasi'],
                ['landmark', 'semua', 'Patokan lokasi (bisa null)'],
                ['lat, lng', 'semua', 'Koordinat WGS84 (bisa null)'],
                ['date_submitted', 'semua', 'Tanggal aduan masuk'],
                ['date_updated', 'semua', 'Waktu terakhir data diperbarui'],
                ['image_url', 'semua', 'URL foto kondisi awal (bisa null)'],
                ['rejection_reason', 'tidak-diterima', 'Alasan aduan tidak diterima'],
                ['completion_date', 'selesai', 'Tanggal selesai dikerjakan'],
                ['photo_after', 'selesai', 'URL foto setelah dikerjakan (bisa null)'],
              ].map(([f, ep, desc]) => (
                <tr key={f}><td className={td}><code>{f}</code></td><td className={td}>{ep}</td><td className={td}>{desc}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="doc-header" title="Header Respons & Rate Limit">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/50">
              <tr><th className={th}>Header</th><th className={th}>Keterangan</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              <tr><td className={td}><code>X-RateLimit-Limit</code></td><td className={td}>Batas request per menit per key (60)</td></tr>
              <tr><td className={td}><code>X-RateLimit-Remaining</code></td><td className={td}>Sisa kuota pada jendela saat ini</td></tr>
              <tr><td className={td}><code>X-RateLimit-Reset</code></td><td className={td}>Detik hingga kuota direset</td></tr>
              <tr><td className={td}><code>Retry-After</code></td><td className={td}>Hanya pada respons 429</td></tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section id="doc-error" title="Kode Error">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead className="bg-slate-50 dark:bg-slate-800/50">
              <tr><th className={th}>HTTP</th><th className={th}>Kode</th><th className={th}>Penyebab</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {[
                ['400', 'INVALID_PARAMETER', 'Query parameter tidak valid'],
                ['401', 'MISSING_API_KEY', 'Header X-API-Key tidak dikirim'],
                ['401', 'INVALID_API_KEY', 'API key tidak dikenal'],
                ['401', 'API_KEY_REVOKED', 'API key dinonaktifkan'],
                ['401', 'API_KEY_EXPIRED', 'API key melewati masa berlaku'],
                ['403', 'FORBIDDEN_SCOPE', 'API key tidak punya akses ke endpoint tersebut'],
                ['404', 'NOT_FOUND', 'Path endpoint salah'],
                ['405', 'METHOD_NOT_ALLOWED', 'Metode selain GET'],
                ['429', 'RATE_LIMITED', 'Melebihi ±60 request/menit per key'],
                ['500', 'INTERNAL_ERROR', 'Kesalahan server'],
              ].map(([http, code, desc]) => (
                <tr key={code}><td className={td}>{http}</td><td className={td}><code>{code}</code></td><td className={td}>{desc}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
        <CodeBlock code={errorExample} />
      </Section>

      <Section id="doc-admin" title="Panduan Admin: Mengelola API Key">
        <ol className={`list-decimal pl-5 space-y-1.5 text-sm ${TEXT_COLOR.SECONDARY}`}>
          <li>Klik <b>Buat API Key</b>, isi nama pengguna key (instansi/aplikasi), keterangan, centang endpoint yang boleh diakses, dan pilih masa berlaku.</li>
          <li>Salin key yang muncul. Key <b>hanya tampil sekali</b>; server hanya menyimpan hash-nya. Kirim ke penerima lewat saluran aman.</li>
          <li>Pantau kolom <b>Pemakaian</b> (jumlah request dan waktu terakhir dipakai).</li>
          <li><b>Nonaktifkan</b> untuk menghentikan akses sementara; <b>Hapus</b> untuk mencabut permanen.</li>
          <li>Jika key bocor: nonaktifkan/hapus segera, lalu buat key baru.</li>
        </ol>
        <p className={`text-xs ${TEXT_COLOR.TERTIARY}`}>
          Akses menu diatur izin <code>API_KEYS_READ</code>, <code>API_KEYS_CREATE</code>, <code>API_KEYS_UPDATE</code>,
          <code> API_KEYS_DELETE</code> (juga ditegakkan RLS database). Semua aksi tercatat di Audit Log modul "API Key".
        </p>
      </Section>

      <Section id="doc-batasan" title="Batasan & Catatan Penting">
        <ul className={`list-disc pl-5 space-y-1.5 text-sm ${TEXT_COLOR.SECONDARY}`}>
          <li>Rate limit 60 request/menit disimpan di memori instance edge function, sehingga hanya perkiraan, bukan jaminan.</li>
          <li>Nama dan nomor HP pelapor tidak dibagikan, tetapi deskripsi, lokasi, koordinat, dan foto tetap bisa memuat informasi identitas (wajah, plat nomor, alamat). Pastikan pembagian sesuai UU No. 27 Tahun 2022 tentang Pelindungan Data Pribadi dan kebijakan keterbukaan informasi instansi.</li>
          <li>URL foto mengarah ke storage; jika bucket publik, URL dapat dibuka tanpa API key.</li>
          <li>Filter tanggal memakai <code>date_submitted</code> (tanggal aduan masuk), bukan tanggal selesai/ditolak.</li>
          <li>Panggil API dari server, bukan dari browser, agar key tidak terekspos.</li>
        </ul>
      </Section>
    </div>
  );
};

export default ApiKeyManagement;
