// Automatic Encrypted SQLite ZIP Backup Engine (retains last 5 copies)
// - On native iOS Capacitor: writes encrypted AES-256-GCM ZIP containing the full SQLite DB
//   directly to Directory.Documents/مرتكز/ (visible in iPhone "Files" app & iCloud Drive when entitlements are enabled).
// - On Web / Safari PWA: saves encrypted ZIP binaries to OPFS (mortakiz-sqlite/backups/) — independent of localStorage —
//   and supports one-tap export/share via Web Share API / download into Files / iCloud Drive.

import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import JSZip from 'jszip';
import { CURRENT_APP_VERSION } from '../data/initialState';
import { BackupSnapshot, MortakizState } from '../types/mortakiz';
import {
  b64ToBytes,
  bytesToB64,
  createBackupSnapshot,
  decryptStringWithKey,
  deriveAesKey,
  encryptStringWithKey,
  getTotalRecordsCount,
  hydrateArchiveBlobs,
  sha256Hex,
  validateBackupFile,
} from './vaultStorage';
import { encryptBytesAesGcm, decryptBytesAesGcm, isEncryptedSqliteBlob } from './keychainAdapter';
import { opfsDeleteBinary, opfsGetBinary, opfsPutBinary } from './opfsStorage';
import { sqliteEngine } from './sqliteEngine';
import { EXPECTED_INDEXES_COUNT, EXPECTED_TABLES_COUNT, SQLITE_DB_NAME, SQLITE_SCHEMA_VERSION } from './sqliteSchema';

export const BACKUP_FOLDER_NAME = 'مرتكز';
export const MAX_AUTO_BACKUPS = 5;
const AUTO_BACKUP_INDEX_KEY = 'mortakiz_auto_zip_ring_v1';

export interface AutoZipBackupEntry {
  id: string;
  fileName: string;
  createdAt: string;
  sizeBytes: number;
  recordsCount: number;
  checksum: string;
  encryptedWith: 'vault-key' | 'password';
  storageTarget: 'ios-documents-icloud' | 'opfs';
  includesSqliteBinary: boolean;
  reason: string;
  saltB64?: string;
  uri?: string;
}

export interface AutoZipManifest {
  app: 'MortakizEncryptedSqliteZip';
  v: 1;
  appVersion: string;
  sqliteDbName: string;
  sqliteSchemaVersion: number;
  expectedTablesCount: number;
  expectedIndexesCount: number;
  createdAt: string;
  recordsCount: number;
  databaseChecksum: string;
  encryptedWith: 'vault-key' | 'password';
  saltB64?: string;
  sqliteEntryName?: string;
  sqliteFormat?: 'sqlite-binary' | 'capacitor-sqlite-json';
  reason: string;
}

function sanitizeBackupFileName(name: string): string {
  const base = (name || 'backup.enc.zip').split(/[\\/]/).pop() || 'backup.enc.zip';
  const cleaned = base.replace(/[^a-zA-Z0-9._\u0600-\u06FF-]/g, '_');
  if (cleaned.includes('..')) return 'mortakiz_backup.enc.zip';
  return cleaned;
}

function formatBackupTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
}

export function getAutoZipBackupRing(): AutoZipBackupEntry[] {
  try {
    const raw = localStorage.getItem(AUTO_BACKUP_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AutoZipBackupEntry[]) : [];
  } catch {
    return [];
  }
}

function saveAutoZipBackupRing(list: AutoZipBackupEntry[]): void {
  try {
    localStorage.setItem(AUTO_BACKUP_INDEX_KEY, JSON.stringify(list.slice(0, MAX_AUTO_BACKUPS)));
  } catch {
    // Ignore tiny metadata pref failure
  }
}

async function ensureNativeBackupFolder(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Filesystem.mkdir({
      path: BACKUP_FOLDER_NAME,
      directory: Directory.Documents,
      recursive: true,
    });
  } catch {
    // Already exists
  }
}

/**
 * Generates a real AES-256-GCM encrypted ZIP containing:
 *  - Full SQLite database dump (mortakiz_primary_v1.sqlite.enc or capacitor_sqlite_export.json.enc)
 *  - Lossless encrypted BackupSnapshot (database.enc.json)
 *  - Manifest with SHA-256 checksum & schema counts
 */
export async function buildEncryptedSqliteZip(
  state: MortakizState,
  activeKey: CryptoKey | null,
  options: { reason: string; overridePassword?: string }
): Promise<{ bytes: Uint8Array; entry: AutoZipBackupEntry; manifest: AutoZipManifest }> {
  const trimPass = (options.overridePassword || '').trim();
  const usePassword = trimPass.length >= 6;
  const salt = usePassword ? crypto.getRandomValues(new Uint8Array(16)) : null;
  const encKey = usePassword && salt ? await deriveAesKey(trimPass, salt) : activeKey;

  if (!encKey) {
    throw new Error('يلزم تفعيل كلمة مرور الخزنة أو إدخال كلمة مرور التشفير لإنشاء نسخة ZIP مشفرة.');
  }

  const hydrated = await hydrateArchiveBlobs(state, activeKey);
  const snapshot = await createBackupSnapshot(hydrated);
  const recordsCount = getTotalRecordsCount(hydrated);
  const now = new Date();
  const createdAt = now.toISOString();
  const fileName = sanitizeBackupFileName(`mortakiz_sqlite_${formatBackupTimestamp(now)}.enc.zip`);

  const zip = new JSZip();

  // 1. Encrypt & pack the lossless database snapshot JSON
  const encryptedDbJson = await encryptStringWithKey(JSON.stringify(snapshot), encKey);
  zip.file('database.enc.json', encryptedDbJson);

  // 2. Export, encrypt & pack the full SQLite database binary / native export
  const sqliteExport = await sqliteEngine.exportDatabaseBinary();
  let sqliteEntryName: string | undefined;
  let sqliteFormat: AutoZipManifest['sqliteFormat'];
  if (sqliteExport && sqliteExport.bytes.byteLength > 0) {
    sqliteFormat = sqliteExport.format;
    sqliteEntryName =
      sqliteExport.format === 'sqlite-binary'
        ? `${SQLITE_DB_NAME}.sqlite.enc`
        : 'capacitor_sqlite_export.json.enc';
    const encSqliteBytes = await encryptBytesAesGcm(sqliteExport.bytes, encKey);
    zip.file(sqliteEntryName, encSqliteBytes);
  }

  // 3. Manifest
  const manifest: AutoZipManifest = {
    app: 'MortakizEncryptedSqliteZip',
    v: 1,
    appVersion: CURRENT_APP_VERSION,
    sqliteDbName: SQLITE_DB_NAME,
    sqliteSchemaVersion: SQLITE_SCHEMA_VERSION,
    expectedTablesCount: EXPECTED_TABLES_COUNT,
    expectedIndexesCount: EXPECTED_INDEXES_COUNT,
    createdAt,
    recordsCount,
    databaseChecksum: snapshot.checksum,
    encryptedWith: usePassword ? 'password' : 'vault-key',
    saltB64: salt ? bytesToB64(salt) : undefined,
    sqliteEntryName,
    sqliteFormat,
    reason: options.reason,
  };
  zip.file('manifest.json', JSON.stringify(manifest, null, 2));

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  const entry: AutoZipBackupEntry = {
    id: `azip_${Date.now().toString(36)}`,
    fileName,
    createdAt,
    sizeBytes: bytes.byteLength,
    recordsCount,
    checksum: snapshot.checksum,
    encryptedWith: manifest.encryptedWith,
    storageTarget: Capacitor.isNativePlatform() ? 'ios-documents-icloud' : 'opfs',
    includesSqliteBinary: Boolean(sqliteEntryName),
    reason: options.reason,
    saltB64: manifest.saltB64,
  };

  return { bytes, entry, manifest };
}

/**
 * Saves the encrypted SQLite ZIP into:
 *  - Native iOS: Directory.Documents/مرتكز/<fileName> (visible in Files app & synced with iCloud Drive)
 *  - Web / PWA: OPFS mortakiz-sqlite/<fileName>
 * Automatically prunes older backups to keep STRICTLY the last 5 copies.
 */
export async function saveAutoEncryptedSqliteZipBackup(
  state: MortakizState,
  activeKey: CryptoKey | null,
  options: { reason: string; overridePassword?: string }
): Promise<{ ok: boolean; entry?: AutoZipBackupEntry; bytes?: Uint8Array; error?: string }> {
  try {
    const { bytes, entry } = await buildEncryptedSqliteZip(state, activeKey, options);
    const safeName = sanitizeBackupFileName(entry.fileName);

    if (Capacitor.isNativePlatform()) {
      await ensureNativeBackupFolder();
      const base64Data = bytesToB64(bytes);
      const writeRes = await Filesystem.writeFile({
        path: `${BACKUP_FOLDER_NAME}/${safeName}`,
        directory: Directory.Documents,
        data: base64Data,
        recursive: true,
      });
      entry.uri = writeRes.uri;
      entry.storageTarget = 'ios-documents-icloud';
    } else {
      await opfsPutBinary(`zip_${safeName}`, bytes);
      entry.storageTarget = 'opfs';
    }

    // Rotate ring — keep strictly last 5 encrypted ZIP backups
    const current = getAutoZipBackupRing().filter((b) => b.fileName !== entry.fileName);
    const next = [entry, ...current];
    const toKeep = next.slice(0, MAX_AUTO_BACKUPS);
    const toPrune = next.slice(MAX_AUTO_BACKUPS);

    for (const old of toPrune) {
      const oldSafe = sanitizeBackupFileName(old.fileName);
      if (Capacitor.isNativePlatform()) {
        try {
          await Filesystem.deleteFile({
            path: `${BACKUP_FOLDER_NAME}/${oldSafe}`,
            directory: Directory.Documents,
          });
        } catch {
          // Ignore if already deleted by user in Files app
        }
      } else {
        await opfsDeleteBinary(`zip_${oldSafe}`);
      }
    }

    saveAutoZipBackupRing(toKeep);
    return { ok: true, entry, bytes };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر إنشاء وحفظ النسخة الاحتياطية المشفرة ZIP.',
    };
  }
}

/**
 * Lists encrypted ZIP backups present in the iOS "مرتكز" folder (Files / iCloud Drive) or local OPFS ring.
 */
export async function listAvailableCloudOrLocalZipBackups(): Promise<AutoZipBackupEntry[]> {
  const ring = getAutoZipBackupRing();
  if (!Capacitor.isNativePlatform()) {
    return ring;
  }
  try {
    await ensureNativeBackupFolder();
    const res = await Filesystem.readdir({
      path: BACKUP_FOLDER_NAME,
      directory: Directory.Documents,
    });
    const fileNames = new Set(
      (res.files || [])
        .map((f) => (typeof f === 'string' ? f : f.name))
        .filter((n) => n.endsWith('.zip'))
    );
    const merged: AutoZipBackupEntry[] = ring.filter((r) => fileNames.has(r.fileName));
    for (const name of fileNames) {
      if (!merged.some((m) => m.fileName === name)) {
        merged.push({
          id: `ext_${name}`,
          fileName: name,
          createdAt: new Date().toISOString(),
          sizeBytes: 0,
          recordsCount: 0,
          checksum: '',
          encryptedWith: 'vault-key',
          storageTarget: 'ios-documents-icloud',
          includesSqliteBinary: true,
          reason: 'ملف محفوظ في مجلد مرتكز (Files / iCloud)',
        });
      }
    }
    return merged.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).slice(0, MAX_AUTO_BACKUPS);
  } catch {
    return ring;
  }
}

export async function readZipBackupBytes(entry: AutoZipBackupEntry): Promise<Uint8Array | null> {
  const safeName = sanitizeBackupFileName(entry.fileName);
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await Filesystem.readFile({
        path: `${BACKUP_FOLDER_NAME}/${safeName}`,
        directory: Directory.Documents,
      });
      if (typeof res.data === 'string') {
        return b64ToBytes(res.data);
      }
      if (res.data instanceof Blob) {
        return new Uint8Array(await res.data.arrayBuffer());
      }
      return null;
    }
    return await opfsGetBinary(`zip_${safeName}`);
  } catch {
    return null;
  }
}

export async function shareEncryptedZipToFilesOrICloud(
  entry: AutoZipBackupEntry,
  bytesOverride?: Uint8Array
): Promise<{ ok: boolean; error?: string }> {
  try {
    if (Capacitor.isNativePlatform()) {
      let uri = entry.uri;
      if (!uri) {
        const res = await Filesystem.getUri({
          path: `${BACKUP_FOLDER_NAME}/${sanitizeBackupFileName(entry.fileName)}`,
          directory: Directory.Documents,
        });
        uri = res.uri;
      }
      await Share.share({
        title: `نسخة مرتكز المشفرة (${entry.fileName})`,
        text: `نسخة احتياطية مشفرة AES-256-GCM لقاعدة SQLite (${entry.recordsCount} سجل)`,
        url: uri,
        dialogTitle: 'حفظ في الملفات / iCloud Drive',
      });
      return { ok: true };
    }

    const bytes = bytesOverride || (await readZipBackupBytes(entry));
    if (!bytes) {
      return { ok: false, error: 'تعذر قراءة ملف النسخة المشفرة من ذاكرة الجهاز.' };
    }
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'application/zip' });
    const file = new File([blob], sanitizeBackupFileName(entry.fileName), { type: 'application/zip' });

    if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        title: 'نسخة احتياطية مشفرة - مرتكز',
        files: [file],
      });
      return { ok: true };
    }

    // Clean download fallback for desktop / unsupported Web Share contexts
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeBackupFileName(entry.fileName);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { ok: true };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: true };
    }
    return { ok: false, error: err instanceof Error ? err.message : 'تعذرت مشاركة ملف النسخة.' };
  }
}

/**
 * Decrypts and validates a MortakizEncryptedSqliteZip archive using either the active vault key
 * or a user-supplied password. Verifies SHA-256 checksum & returns the full MortakizState snapshot.
 */
export async function validateAndDecryptSqliteZip(
  zipBytes: Uint8Array,
  activeKey: CryptoKey | null,
  password?: string
): Promise<{
  valid: boolean;
  needsPassword?: boolean;
  error?: string;
  snapshot?: BackupSnapshot;
  manifest?: AutoZipManifest;
  sqliteVerified?: boolean;
}> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipBytes);
  } catch {
    return { valid: false, error: 'تعذر قراءة ملف ZIP — تأكد من أنه ملف أرشيف ZIP سليم.' };
  }

  let manifest: AutoZipManifest;
  try {
    const manifestFile = zip.file('manifest.json');
    if (!manifestFile) {
      return { valid: false, error: 'أرشيف ZIP لا يحتوي على ملف manifest.json المعتمد.' };
    }
    manifest = JSON.parse(await manifestFile.async('string')) as AutoZipManifest;
  } catch {
    return { valid: false, error: 'ملف manifest.json داخل الأرشيف تالف أو غير صالح.' };
  }

  if (manifest.app !== 'MortakizEncryptedSqliteZip') {
    return {
      valid: false,
      manifest,
      error: 'هذا الملف ليس أرشيف SQLite مشفر خاص بنظام مرتكز.',
    };
  }

  const isPasswordEncrypted = manifest.encryptedWith === 'password' && Boolean(manifest.saltB64);

  try {
    let decryptKey: CryptoKey | null = null;
    if (isPasswordEncrypted && manifest.saltB64) {
      if (!password || !password.trim()) {
        return {
          valid: false,
          needsPassword: true,
          manifest,
          error: 'هذه النسخة مشفرة بكلمة مرور مستقلة. يرجى إدخالها لفك التشفير.',
        };
      }
      decryptKey = await deriveAesKey(password.trim(), b64ToBytes(manifest.saltB64));
    } else {
      decryptKey = activeKey;
    }

    if (!decryptKey) {
      return {
        valid: false,
        needsPassword: isPasswordEncrypted,
        manifest,
        error: isPasswordEncrypted
          ? 'يرجى إدخال كلمة مرور النسخة المشفرة.'
          : 'هذا الأرشيف مشفر بمفتاح الخزنة الحالية — يرجى فتح الخزنة بنفس كلمة المرور الأصلية.',
      };
    }

    const dbEntry = zip.file('database.enc.json');
    if (!dbEntry) {
      return { valid: false, error: 'الأرشيف يفتقر إلى قاعدة البيانات المشفرة (database.enc.json).' };
    }
    const encDbJson = await dbEntry.async('string');
    const plainSnapshotJson = await decryptStringWithKey(encDbJson, decryptKey);
    const validated = await validateBackupFile(plainSnapshotJson);
    if (!validated.valid || !validated.snapshot) {
      return { valid: false, error: validated.error || 'فشل التحقق من سلامة النسخة المستعادة.' };
    }

    if (manifest.databaseChecksum && manifest.databaseChecksum !== validated.snapshot.checksum) {
      return { valid: false, error: 'فشل مطابقة بصمة SHA-256 للنسخة المشفرة.' };
    }

    // Also confirm the bundled SQLite binary decrypts cleanly if present
    let sqliteVerified = false;
    if (manifest.sqliteEntryName) {
      const sqFile = zip.file(manifest.sqliteEntryName);
      if (sqFile) {
        const encSqBytes = await sqFile.async('uint8array');
        if (isEncryptedSqliteBlob(encSqBytes)) {
          const decBytes = await decryptBytesAesGcm(encSqBytes, decryptKey);
          sqliteVerified = decBytes.byteLength > 0;
        }
      }
    }

    return {
      valid: true,
      snapshot: validated.snapshot,
      manifest,
      sqliteVerified,
    };
  } catch {
    return {
      valid: false,
      needsPassword: isPasswordEncrypted,
      manifest,
      error: isPasswordEncrypted
        ? 'تعذر فك التشفير: تأكد من صحة كلمة مرور النسخة المشفرة.'
        : 'تعذر فك التشفير بمفتاح الخزنة الحالية — قد تكون النسخة من جهاز أو كلمة مرور مختلفة أو الملف تالف.',
    };
  }
}

export async function verifyZipChecksumSummary(state: MortakizState): Promise<string> {
  const snap = await createBackupSnapshot(state);
  return sha256Hex(snap.checksum);
}
