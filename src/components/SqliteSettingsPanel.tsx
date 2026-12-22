import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  Database,
  Download,
  Fingerprint,
  FolderArchive,
  KeyRound,
  Lock,
  RefreshCw,
  Share2,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  btnOutlineClass,
  btnPrimaryClass,
  btnTealClass,
  inputClass,
  SectionCard,
} from './UIPrimitives';
import type { SqliteDiagnostics, SqliteSettings } from '../storage/sqliteEngine';
import {
  AutoZipBackupEntry,
  listAvailableCloudOrLocalZipBackups,
  MAX_AUTO_BACKUPS,
  readZipBackupBytes,
  shareEncryptedZipToFilesOrICloud,
  validateAndDecryptSqliteZip,
} from '../storage/sqliteZipBackup';
import type { MortakizState } from '../types/mortakiz';
import { useSecurity } from '../context/SecurityContext';
import { verifyBiometricAndUnwrapVaultKey } from '../utils/biometricAuth';

export const SqliteSettingsPanel: React.FC<{
  sqlite?: SqliteDiagnostics;
  biometricEnrolled?: boolean;
  onVerifyPassword?: (password: string) => Promise<{ ok: boolean; error?: string }>;
  onRunIntegrityCheck?: () => Promise<{ ok: boolean; result: string; checkedAt: string }>;
  onSyncSqliteToIdb?: () => Promise<{ ok: boolean; recordsCount?: number; error?: string }>;
  onUpdateSettings?: (next: SqliteSettings) => Promise<SqliteSettings>;
  onExportAutoZipNow?: (options?: { share?: boolean; overridePassword?: string }) => Promise<{ ok: boolean; entry?: AutoZipBackupEntry; error?: string }>;
  onRestoreFromAutoZipState?: (state: MortakizState, sourceLabel: string) => Promise<{ ok: boolean; recordsCount?: number; error?: string }>;
  onTriggerExportEncryptedJson: () => void;
  onTriggerImportEncryptedJson: (file: File) => void;
}> = ({
  sqlite,
  biometricEnrolled,
  onVerifyPassword,
  onRunIntegrityCheck,
  onSyncSqliteToIdb,
  onUpdateSettings,
  onExportAutoZipNow,
  onRestoreFromAutoZipState,
  onTriggerExportEncryptedJson,
  onTriggerImportEncryptedJson,
}) => {
  const { activeKey, requestOwnerPermission } = useSecurity();
  const [checkBusy, setCheckBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [exportZipBusy, setExportZipBusy] = useState(false);

  // Auto-backup ring (last 5 encrypted SQLite ZIP copies in "مرتكز")
  const [backupsList, setBackupsList] = useState<AutoZipBackupEntry[]>([]);

  // Password / Face ID gated "استعادة من iCloud" modal state
  const [showAuthGate, setShowAuthGate] = useState(false);
  const [authPassword, setAuthPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [showRestoreDrawer, setShowRestoreDrawer] = useState(false);
  const [restoreZipPassword, setRestoreZipPassword] = useState('');
  const [pendingZipBytes, setPendingZipBytes] = useState<{ bytes: Uint8Array; name: string } | null>(null);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState('');
  const [restoreErr, setRestoreErr] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const icloudFileInputRef = useRef<HTMLInputElement | null>(null);

  const loadRing = () => {
    listAvailableCloudOrLocalZipBackups()
      .then((list) => setBackupsList(list))
      .catch(() => {});
  };

  useEffect(() => {
    loadRing();
  }, [sqlite?.lastSyncedToIdbAt, sqlite?.fileSizeBytes]);

  if (!sqlite) return null;

  const settings = sqlite.settings;

  const toggleSetting = async (key: keyof SqliteSettings) => {
    if (!onUpdateSettings) return;
    setSavingSettings(true);
    try {
      await onUpdateSettings({
        ...settings,
        [key]: !settings[key],
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCheckClick = async () => {
    if (!onRunIntegrityCheck) return;
    setCheckBusy(true);
    try {
      await onRunIntegrityCheck();
    } finally {
      setCheckBusy(false);
    }
  };

  const handleSyncClick = async () => {
    if (!onSyncSqliteToIdb) return;
    setSyncBusy(true);
    try {
      await onSyncSqliteToIdb();
    } finally {
      setSyncBusy(false);
    }
  };

  const handleExportZipNowClick = async () => {
    if (!onExportAutoZipNow) {
      onTriggerExportEncryptedJson();
      return;
    }
    setExportZipBusy(true);
    try {
      await onExportAutoZipNow({ share: true });
      loadRing();
    } finally {
      setExportZipBusy(false);
    }
  };

  // Triggered by "استعادة من iCloud" — ALWAYS gates behind Face ID or Owner Password first
  const handleOpenICloudRestoreGate = () => {
    setAuthError('');
    setAuthPassword('');
    setRestoreMsg('');
    setRestoreErr('');
    setPendingZipBytes(null);
    if (onVerifyPassword || biometricEnrolled) {
      setShowAuthGate(true);
    } else {
      requestOwnerPermission('استعادة نسخة من iCloud Drive', () => {
        loadRing();
        setShowRestoreDrawer(true);
      });
    }
  };

  const handleVerifyFaceId = async () => {
    setAuthError('');
    setAuthBusy(true);
    try {
      const res = await verifyBiometricAndUnwrapVaultKey();
      if (!res.ok) {
        setAuthError(res.error || 'تعذر التحقق ببصمة الوجه / الإصبع');
        return;
      }
      setShowAuthGate(false);
      loadRing();
      setShowRestoreDrawer(true);
    } finally {
      setAuthBusy(false);
    }
  };

  const handleVerifyPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onVerifyPassword) return;
    setAuthError('');
    setAuthBusy(true);
    try {
      const res = await onVerifyPassword(authPassword);
      if (!res.ok) {
        setAuthError(res.error || 'كلمة المرور غير صحيحة.');
        return;
      }
      setShowAuthGate(false);
      setAuthPassword('');
      loadRing();
      setShowRestoreDrawer(true);
    } finally {
      setAuthBusy(false);
    }
  };

  const executeZipRestore = async (bytes: Uint8Array, sourceName: string, overridePassword?: string) => {
    if (!onRestoreFromAutoZipState) return;
    setRestoreBusy(true);
    setRestoreErr('');
    setRestoreMsg('');
    try {
      const decrypted = await validateAndDecryptSqliteZip(bytes, activeKey, overridePassword);
      if (!decrypted.valid || !decrypted.snapshot) {
        if (decrypted.needsPassword) {
          setPendingZipBytes({ bytes, name: sourceName });
        }
        setRestoreErr(decrypted.error || 'تعذر التحقق من النسخة المشفرة.');
        return;
      }
      const res = await onRestoreFromAutoZipState(decrypted.snapshot.state, sourceName);
      if (!res.ok) {
        setRestoreErr(res.error || 'تعذرت الاستعادة إلى SQLite.');
        return;
      }
      setPendingZipBytes(null);
      setRestoreZipPassword('');
      setRestoreMsg(`تمت استعادة ${res.recordsCount || 0} سجل إلى SQLite بنجاح ✓`);
      loadRing();
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleRestoreFromEntry = async (entry: AutoZipBackupEntry) => {
    const bytes = await readZipBackupBytes(entry);
    if (!bytes) {
      setRestoreErr('تعذر قراءة ملف النسخة من مجلد "مرتكز".');
      return;
    }
    await executeZipRestore(bytes, entry.fileName);
  };

  const handleICloudFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.name.toLowerCase().endsWith('.json')) {
      onTriggerImportEncryptedJson(file);
      setShowRestoreDrawer(false);
      return;
    }
    const buf = new Uint8Array(await file.arrayBuffer());
    const decrypted = await validateAndDecryptSqliteZip(buf, activeKey);
    if (
      !decrypted.valid &&
      (decrypted.manifest?.app as string | undefined) === 'MortakizZipBackup'
    ) {
      onTriggerImportEncryptedJson(file);
      setShowRestoreDrawer(false);
      return;
    }
    if (!decrypted.valid || !decrypted.snapshot) {
      if (decrypted.needsPassword) {
        setPendingZipBytes({ bytes: buf, name: file.name });
      }
      setRestoreErr(decrypted.error || 'تعذر التحقق من النسخة المشفرة.');
      return;
    }
    if (!onRestoreFromAutoZipState) return;
    setRestoreBusy(true);
    setRestoreErr('');
    setRestoreMsg('');
    try {
      const res = await onRestoreFromAutoZipState(decrypted.snapshot.state, file.name);
      if (!res.ok) {
        setRestoreErr(res.error || 'تعذرت الاستعادة إلى SQLite.');
        return;
      }
      setPendingZipBytes(null);
      setRestoreZipPassword('');
      setRestoreMsg(`تمت استعادة ${res.recordsCount || 0} سجل إلى SQLite بنجاح ✓`);
      loadRing();
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) {
      onTriggerImportEncryptedJson(file);
    }
  };

  return (
    <SectionCard
      title="قاعدة البيانات الأساسية SQLite (المخطط v1) والنسخ التلقائي إلى الملفات / iCloud"
      subtitle="نسخ احتياطي ZIP مشفر AES-256-GCM تلقائي عند كل تعديل داخل مجلد «مرتكز» مع الاحتفاظ بآخر 5 نسخ"
      actions={
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={exportZipBusy}
            onClick={handleExportZipNowClick}
            className={btnPrimaryClass}
          >
            <FolderArchive className="h-4 w-4 text-amber-300" />
            <span>{exportZipBusy ? 'جاري التشفير...' : 'تصدير نسخة الآن'}</span>
          </button>
          <button
            type="button"
            onClick={handleOpenICloudRestoreGate}
            className={btnTealClass}
          >
            <CloudDownload className="h-4 w-4" />
            <span>استعادة من iCloud</span>
          </button>
          {onRunIntegrityCheck && (
            <button
              type="button"
              disabled={checkBusy}
              onClick={handleCheckClick}
              className={btnOutlineClass}
            >
              <ShieldCheck className={`h-4 w-4 text-teal-600 ${checkBusy ? 'animate-spin' : ''}`} />
              <span>{checkBusy ? 'جاري الفحص...' : 'فحص سلامة SQLite'}</span>
            </button>
          )}
          {onSyncSqliteToIdb && (
            <button
              type="button"
              disabled={syncBusy}
              onClick={handleSyncClick}
              className={btnOutlineClass}
            >
              <RefreshCw className={`h-4 w-4 text-[#0F2537] dark:text-teal-300 ${syncBusy ? 'animate-spin' : ''}`} />
              <span>{syncBusy ? 'جاري المزامنة...' : 'مزامنة SQLite ← IndexedDB'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onTriggerExportEncryptedJson}
            className={btnOutlineClass}
          >
            <Download className="h-4 w-4 text-amber-600" />
            <span>تصدير JSON مشفر</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className={btnOutlineClass}
          >
            <Upload className="h-4 w-4 text-teal-600" />
            <span>استيراد JSON مشفر</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      }
    >
      {/* Migration success banner (exact required Arabic wording) */}
      {sqlite.migrated && sqlite.migrationMessage && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50/80 p-3 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/35 dark:text-emerald-200">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{sqlite.migrationMessage}</span>
          </div>
          {sqlite.migratedAt && (
            <span className="font-mono text-[11px] opacity-80">
              {sqlite.migratedAt.slice(0, 16).replace('T', ' ')}
            </span>
          )}
        </div>
      )}

      {/* Status grid */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Database className="h-3.5 w-3.5 text-teal-600" />
            <span>محرك SQLite النشط</span>
          </div>
          <p className="mt-1 text-xs font-bold text-[#0F2537] dark:text-white">
            {sqlite.driverLabelAr}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-500">
            {sqlite.dbName} · {(sqlite.fileSizeBytes / 1024).toFixed(1)} KB
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <p className="text-xs text-slate-500">مخطط SQLite v{sqlite.schemaVersion}</p>
          <p
            className={`mt-1 font-mono text-sm font-bold tabular-nums ${
              sqlite.schemaHealthy
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            {sqlite.tablesCount}/{sqlite.expectedTablesCount} جدول · {sqlite.indexesCount}/
            {sqlite.expectedIndexesCount} فهرس
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {sqlite.schemaHealthy ? 'المخطط مطابق بالكامل ✓' : 'قيد التهيئة أو المراجعة'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <KeyRound className="h-3.5 w-3.5 text-amber-600" />
            <span>التشفير ومخزن المفاتيح</span>
          </div>
          <p className="mt-1 text-xs font-bold text-[#0F2537] dark:text-white">
            {sqlite.keyStorageLabelAr}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            {sqlite.encryptionActive ? 'مفعل (AES-256-GCM)' : 'بانتظار مفتاح التشفير'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <p className="text-xs text-slate-500">سلامة SQLite + النسخ التلقائية (مرتكز)</p>
          <p
            className={`mt-1 text-xs font-bold ${
              sqlite.integrityOk
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-amber-700 dark:text-amber-400'
            }`}
          >
            PRAGMA: {sqlite.integrityResult}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-500">
            نسخ ZIP المشفرة المحفوظة: {backupsList.length} / {MAX_AUTO_BACKUPS}
          </p>
        </div>
      </div>

      {/* Settings toggles */}
      {onUpdateSettings && (
        <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-100">
            <input
              type="checkbox"
              disabled={savingSettings}
              checked={settings.integrityCheckOnBoot}
              onChange={() => toggleSetting('integrityCheckOnBoot')}
            />
            <span>فحص سلامة SQLite عند كل تشغيل</span>
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-100">
            <input
              type="checkbox"
              disabled={savingSettings}
              checked={settings.autoSyncToIdbMirror}
              onChange={() => toggleSetting('autoSyncToIdbMirror')}
            />
            <span>مزامنة تلقائية SQLite ← IndexedDB (قراءة فقط)</span>
          </label>
          <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-100">
            <input
              type="checkbox"
              disabled={savingSettings}
              checked={settings.encryptRecordsAtRest}
              onChange={() => toggleSetting('encryptRecordsAtRest')}
            />
            <span className="inline-flex items-center gap-1">
              <Lock className="h-3.5 w-3.5 text-amber-600" />
              تشفير سجلات وملف SQLite (AES-GCM)
            </span>
          </label>
        </div>
      )}

      {/* Last 5 automatic encrypted SQLite ZIP backups */}
      {backupsList.length > 0 && (
        <div className="mt-4 rounded-xl border border-slate-200 p-3 dark:border-slate-700">
          <p className="mb-2 text-xs font-bold text-[#0F2537] dark:text-white">
            آخر {backupsList.length} نسخ ZIP مشفرة (مجلد «مرتكز» — يُحتفظ بآخر {MAX_AUTO_BACKUPS} تلقائياً)
          </p>
          <div className="space-y-1.5">
            {backupsList.map((b) => (
              <div
                key={b.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px] dark:bg-slate-800/50"
              >
                <div className="min-w-0">
                  <p className="truncate font-mono font-semibold text-[#0F2537] dark:text-white">
                    {b.fileName}
                  </p>
                  <p className="text-slate-500">
                    {b.recordsCount} سجل · {(b.sizeBytes / 1024).toFixed(1)} KB ·{' '}
                    {b.storageTarget === 'ios-documents-icloud' ? 'الملفات / iCloud (مرتكز)' : 'OPFS محلي'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => shareEncryptedZipToFilesOrICloud(b)}
                  className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-200"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  <span>حفظ في iCloud</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Honest runtime note */}
      <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3 text-[11px] leading-relaxed text-slate-600 dark:border-slate-700 dark:bg-slate-800/30 dark:text-slate-300">
        <strong>ملاحظة التغليف بـ Capacitor iOS:</strong> في تطبيق iOS الأصلي (بعد تنفيذ{' '}
        <span className="font-mono">npx cap add ios</span> على macOS مع Node 24 و Xcode وتطبيق ملفات{' '}
        <span className="font-mono">ios-config/</span>)، يعمل <strong>SQLite Native + Apple Keychain</strong> وتُحفظ
        النسخ تلقائياً في مجلد <strong>«مرتكز»</strong> داخل تطبيق الملفات و iCloud Drive مع عزل تام عن Safari. داخل
        المتصفح/PWA تُحفظ آخر 5 نسخ ZIP مشفرة في OPFS مع إمكانية مشاركتها فوراً لـ iCloud عبر زر{' '}
        <strong>«تصدير نسخة الآن»</strong>.
      </div>

      {sqlite.lastError && (
        <div className={`${inputClass} mt-3 border-amber-300 bg-amber-50 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-200`}>
          ملاحظة محرك SQLite: {sqlite.lastError}
        </div>
      )}

      {/* Password / Face ID Authentication Gate BEFORE "استعادة من iCloud" */}
      {showAuthGate && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="التحقق قبل الاستعادة من iCloud"
        >
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 text-right shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-100 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#0F2537] dark:text-white">
                    تحقق الهوية قبل الاستعادة من iCloud
                  </h3>
                  <p className="text-xs text-slate-500">
                    أدخل كلمة المرور أو استخدم Face ID للمتابعة
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAuthGate(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {biometricEnrolled && (
              <button
                type="button"
                disabled={authBusy}
                onClick={handleVerifyFaceId}
                className={`${btnTealClass} mt-4 w-full justify-center`}
              >
                <Fingerprint className="h-4 w-4" />
                <span>{authBusy ? 'جاري التحقق...' : 'التحقق عبر Face ID / البصمة'}</span>
              </button>
            )}

            <form onSubmit={handleVerifyPasswordSubmit} className="mt-4 space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  كلمة مرور صاحب التطبيق
                </label>
                <input
                  type="password"
                  required
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="أدخل كلمة المرور..."
                  className={inputClass}
                />
              </div>
              {authError && <p className="text-xs font-semibold text-red-600">{authError}</p>}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAuthGate(false)}
                  className={btnOutlineClass}
                >
                  إلغاء
                </button>
                <button type="submit" disabled={authBusy} className={btnPrimaryClass}>
                  <KeyRound className="h-4 w-4 text-amber-300" />
                  <span>{authBusy ? 'جاري التحقق...' : 'تحقق ومتابعة'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Authenticated "استعادة من iCloud" Picker Modal */}
      {showRestoreDrawer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="استعادة من iCloud"
        >
          <div className="max-h-[88dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-right shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3 dark:border-slate-800">
              <div>
                <h3 className="text-sm font-bold text-[#0F2537] dark:text-white">
                  استعادة نسخة SQLite مشفرة من iCloud / مجلد «مرتكز»
                </h3>
                <p className="text-xs text-slate-500">
                  اختر إحدى آخر 5 نسخ محفوظة أو حدد ملف .enc.zip من تطبيق الملفات / iCloud Drive
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRestoreDrawer(false)}
                className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="إغلاق"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <button
                type="button"
                disabled={restoreBusy}
                onClick={() => icloudFileInputRef.current?.click()}
                className={`${btnTealClass} w-full justify-center`}
              >
                <CloudDownload className="h-4 w-4" />
                <span>اختيار ملف نسخة (.enc.zip / .json) من iCloud Drive أو الملفات</span>
              </button>
              <input
                ref={icloudFileInputRef}
                type="file"
                accept=".zip,.json,application/zip,application/json"
                onChange={handleICloudFilePicked}
                className="hidden"
              />
            </div>

            {backupsList.length > 0 && (
              <div className="mt-4 space-y-2">
                <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                  النسخ التلقائية الموجودة في مجلد «مرتكز»:
                </p>
                {backupsList.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 text-xs dark:border-slate-700"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono font-bold text-[#0F2537] dark:text-white">
                        {entry.fileName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {entry.recordsCount} سجل · {(entry.sizeBytes / 1024).toFixed(1)} KB
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={restoreBusy}
                      onClick={() => handleRestoreFromEntry(entry)}
                      className={btnPrimaryClass}
                    >
                      <span>{restoreBusy ? 'جاري الاستعادة...' : 'استعادة الآن'}</span>
                    </button>
                  </div>
                ))}
              </div>
            )}

            {pendingZipBytes && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  executeZipRestore(pendingZipBytes.bytes, pendingZipBytes.name, restoreZipPassword);
                }}
                className="mt-4 space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-800 dark:bg-amber-950/30"
              >
                <p className="text-xs font-bold text-amber-900 dark:text-amber-200">
                  أدخل كلمة مرور فك تشفير الملف ({pendingZipBytes.name}):
                </p>
                <input
                  type="password"
                  required
                  value={restoreZipPassword}
                  onChange={(e) => setRestoreZipPassword(e.target.value)}
                  className={inputClass}
                  placeholder="كلمة مرور النسخة المشفرة..."
                />
                <button type="submit" disabled={restoreBusy} className={btnTealClass}>
                  <span>فك التشفير والاستعادة إلى SQLite</span>
                </button>
              </form>
            )}

            {restoreErr && <p className="mt-3 text-xs font-semibold text-red-600">{restoreErr}</p>}
            {restoreMsg && (
              <p className="mt-3 flex items-center gap-1.5 text-xs font-bold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4" />
                <span>{restoreMsg}</span>
              </p>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
};
