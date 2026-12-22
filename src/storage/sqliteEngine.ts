// Mortakiz Primary SQLite v1 Engine
// Supports:
//   1. Native iOS / Android via @capacitor-community/sqlite + Apple Keychain (when wrapped with Capacitor/Xcode)
//   2. Real offline SQLite 3 WASM (sql.js) persisted to OPFS (mortakiz-sqlite/mortakiz_primary_v1.sqlite)
//      completely separate from Safari localStorage and WebView Cache API, with AES-256-GCM encryption at rest.
//
// Security guarantees:
//   - All SQL DML uses strictly parameterized placeholders (?) — zero string interpolation of record data.
//   - Full-state writes run inside atomic SQL transactions (BEGIN ... COMMIT / ROLLBACK).
//   - PRAGMA integrity_check runs on every launch when enabled.
//   - One-way sync: SQLite -> IndexedDB read-only mirror (never IndexedDB -> SQLite after initial migration).

import { Capacitor } from '@capacitor/core';
import { CapacitorSQLite, SQLiteConnection, SQLiteDBConnection } from '@capacitor-community/sqlite';
import initSqlJs, { Database as SqlJsDatabase, SqlValue } from 'sql.js';
import {
  EXPECTED_INDEXES_COUNT,
  EXPECTED_TABLES_COUNT,
  SQLITE_DB_NAME,
  SQLITE_SCHEMA_VERSION,
  SQLITE_V1_INDEX_DDLS,
  SQLITE_V1_TABLE_DDLS,
} from './sqliteSchema';
import {
  decryptBytesAesGcm,
  detectKeychainCapabilities,
  encryptBytesAesGcm,
  getOrCreateNativeKeychainAesKey,
  isEncryptedSqliteBlob,
  KeyStorageMode,
} from './keychainAdapter';
import { opfsGetBinary, opfsPutBinary } from './opfsStorage';
import { MortakizState } from '../types/mortakiz';

export const SQLITE_OPFS_FILENAME = `${SQLITE_DB_NAME}.sqlite`;
export const SQLITE_PREFS_KEY = 'mortakiz_sqlite_settings_v1';
export const SQLITE_MIGRATION_ID = 'v1_initial_migration';
const SQLITE_IDB_FALLBACK_KEY = '__mortakiz_sqlite_binary_v1__';
const SQLITE_IDB_FALLBACK_DB = 'SharnamahVaultDB';
const SQLITE_IDB_FALLBACK_VERSION = 4;

export type SqliteDriverKind = 'capacitor-sqlite' | 'sqlite-wasm-opfs' | 'sqlite-wasm-idb' | 'unavailable';

export interface SqliteSettings {
  integrityCheckOnBoot: boolean;
  autoSyncToIdbMirror: boolean;
  encryptRecordsAtRest: boolean;
}

export const DEFAULT_SQLITE_SETTINGS: SqliteSettings = {
  integrityCheckOnBoot: true,
  autoSyncToIdbMirror: true,
  encryptRecordsAtRest: true,
};

export interface SqliteDiagnostics {
  initialized: boolean;
  driver: SqliteDriverKind;
  driverLabelAr: string;
  dbName: string;
  schemaVersion: number;
  tablesCount: number;
  indexesCount: number;
  expectedTablesCount: number;
  expectedIndexesCount: number;
  schemaHealthy: boolean;
  integrityOk: boolean;
  integrityResult: string;
  lastIntegrityCheckAt: string | null;
  encryptionActive: boolean;
  keyStorageMode: KeyStorageMode;
  keyStorageLabelAr: string;
  fileSizeBytes: number;
  migrated: boolean;
  migratedRecordsCount: number;
  migrationMessage: string | null;
  migratedAt: string | null;
  lastSyncedToIdbAt: string | null;
  lastSyncedRecordsCount: number;
  settings: SqliteSettings;
  lastError: string | null;
}

// ---------- Self-contained helpers (no circular import with vaultStorage) ----------

function bytesToB64Local(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function b64ToBytesLocal(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function encryptPayload(plainJson: string, key: CryptoKey | null, enabled: boolean): Promise<{ payload: string; encrypted: number }> {
  if (!key || !enabled) {
    return { payload: plainJson, encrypted: 0 };
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const buf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plainJson)
  );
  return {
    payload: JSON.stringify({
      v: 2,
      iv: bytesToB64Local(iv),
      data: bytesToB64Local(new Uint8Array(buf)),
    }),
    encrypted: 1,
  };
}

async function decryptPayload(rawPayload: string, encryptedFlag: number, key: CryptoKey | null): Promise<string> {
  if (!encryptedFlag) return rawPayload;
  if (!key) {
    throw new Error('البيانات مشفرة بـ AES-GCM ولا يتوفر مفتاح فك التشفير حالياً.');
  }
  const parsed = JSON.parse(rawPayload) as { iv: string; data: string };
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBytesLocal(parsed.iv) as BufferSource },
    key,
    b64ToBytesLocal(parsed.data) as BufferSource
  );
  return new TextDecoder().decode(plainBuf);
}

function countAllStateRecords(state: MortakizState): number {
  return (
    state.villages.length +
    state.censusRecords.length +
    state.residents.length +
    state.figures.length +
    state.schools.length +
    state.teachers.length +
    state.educationPrograms.length +
    state.mosques.length +
    state.facilities.length +
    state.units.length +
    state.tasks.length +
    state.projects.length +
    state.studies.length +
    state.dailyActivities.length +
    state.councils.length +
    state.fieldVisits.length +
    state.meetings.length +
    state.courses.length +
    state.reportsAndIssues.length +
    state.socialAffairs.length +
    state.safetyIncidents.length +
    state.catalogItems.length +
    state.archive.length +
    state.customSections.length +
    (state.structuredReports || []).length
  );
}

// ---------- Fallback binary store in IndexedDB blobs (only when OPFS unavailable) ----------

function openFallbackIdb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(SQLITE_IDB_FALLBACK_DB, SQLITE_IDB_FALLBACK_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('blobs')) {
          db.createObjectStore('blobs');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbReadSqliteBinary(): Promise<Uint8Array | null> {
  const db = await openFallbackIdb();
  if (!db) return null;
  try {
    return await new Promise<Uint8Array | null>((resolve) => {
      const tx = db.transaction('blobs', 'readonly');
      const req = tx.objectStore('blobs').get(SQLITE_IDB_FALLBACK_KEY);
      req.onsuccess = () => {
        const val = req.result;
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    });
  } catch {
    db.close();
    return null;
  }
}

async function idbWriteSqliteBinary(bytes: Uint8Array): Promise<boolean> {
  const db = await openFallbackIdb();
  if (!db) return false;
  try {
    return await new Promise<boolean>((resolve) => {
      const tx = db.transaction('blobs', 'readwrite');
      tx.objectStore('blobs').put(bytes, SQLITE_IDB_FALLBACK_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    });
  } catch {
    db.close();
    return false;
  }
}

// ---------- Settings persistence ----------

export function loadSqliteSettings(): SqliteSettings {
  try {
    const raw = localStorage.getItem(SQLITE_PREFS_KEY);
    if (!raw) return { ...DEFAULT_SQLITE_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SqliteSettings>;
    return {
      integrityCheckOnBoot:
        typeof parsed.integrityCheckOnBoot === 'boolean' ? parsed.integrityCheckOnBoot : true,
      autoSyncToIdbMirror:
        typeof parsed.autoSyncToIdbMirror === 'boolean' ? parsed.autoSyncToIdbMirror : true,
      encryptRecordsAtRest:
        typeof parsed.encryptRecordsAtRest === 'boolean' ? parsed.encryptRecordsAtRest : true,
    };
  } catch {
    return { ...DEFAULT_SQLITE_SETTINGS };
  }
}

export function saveSqliteSettings(next: SqliteSettings): SqliteSettings {
  const sanitized: SqliteSettings = {
    integrityCheckOnBoot: Boolean(next.integrityCheckOnBoot),
    autoSyncToIdbMirror: Boolean(next.autoSyncToIdbMirror),
    encryptRecordsAtRest: Boolean(next.encryptRecordsAtRest),
  };
  try {
    localStorage.setItem(SQLITE_PREFS_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage pref failure
  }
  if (engineInstance) {
    engineInstance.diagnostics.settings = sanitized;
    engineInstance.writeKvInternal('sqlite_settings_v1', JSON.stringify(sanitized), false).catch(() => {});
  }
  return sanitized;
}

// ---------- Unified Driver Interface ----------

interface UnifiedSqliteBackend {
  driver: SqliteDriverKind;
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<void>;
  queryAll(sql: string, params?: SqlValue[]): Promise<Array<Record<string, unknown>>>;
  persist(activeKey: CryptoKey | null, encryptFile: boolean): Promise<number>;
  exportBinary(): Promise<Uint8Array | null>;
}

class SqlJsBackend implements UnifiedSqliteBackend {
  driver: SqliteDriverKind;
  private db: SqlJsDatabase;
  private useOpfs: boolean;

  constructor(db: SqlJsDatabase, useOpfs: boolean) {
    this.db = db;
    this.useOpfs = useOpfs;
    this.driver = useOpfs ? 'sqlite-wasm-opfs' : 'sqlite-wasm-idb';
  }

  async exec(sql: string): Promise<void> {
    this.db.run(sql);
  }

  async run(sql: string, params: SqlValue[] = []): Promise<void> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.run(params);
    } finally {
      stmt.free();
    }
  }

  async queryAll(sql: string, params: SqlValue[] = []): Promise<Array<Record<string, unknown>>> {
    const stmt = this.db.prepare(sql);
    const rows: Array<Record<string, unknown>> = [];
    try {
      stmt.bind(params);
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as Record<string, unknown>);
      }
    } finally {
      stmt.free();
    }
    return rows;
  }

  async persist(activeKey: CryptoKey | null, encryptFile: boolean): Promise<number> {
    const rawBytes = this.db.export();
    const toStore =
      activeKey && encryptFile ? await encryptBytesAesGcm(rawBytes, activeKey) : rawBytes;
    if (this.useOpfs) {
      const ok = await opfsPutBinary(SQLITE_OPFS_FILENAME, toStore);
      if (ok) return toStore.byteLength;
      this.useOpfs = false;
      this.driver = 'sqlite-wasm-idb';
    }
    await idbWriteSqliteBinary(toStore);
    return toStore.byteLength;
  }

  async exportBinary(): Promise<Uint8Array | null> {
    try {
      return this.db.export();
    } catch {
      return null;
    }
  }
}

class CapacitorSqliteBackend implements UnifiedSqliteBackend {
  driver: SqliteDriverKind = 'capacitor-sqlite';
  private conn: SQLiteDBConnection;

  constructor(conn: SQLiteDBConnection) {
    this.conn = conn;
  }

  async exec(sql: string): Promise<void> {
    await this.conn.execute(sql, false);
  }

  async run(sql: string, params: SqlValue[] = []): Promise<void> {
    await this.conn.run(sql, params as unknown[], false);
  }

  async queryAll(sql: string, params: SqlValue[] = []): Promise<Array<Record<string, unknown>>> {
    const res = await this.conn.query(sql, params as unknown[]);
    return Array.isArray(res.values) ? (res.values as Array<Record<string, unknown>>) : [];
  }

  async persist(): Promise<number> {
    // Native Capacitor SQLite writes directly to iOS Library/CapacitorDatabase on disk.
    try {
      const sizeRows = await this.queryAll(
        'SELECT (page_count * page_size) AS size_bytes FROM pragma_page_count(), pragma_page_size()'
      );
      return Number(sizeRows[0]?.size_bytes || 0);
    } catch {
      return 0;
    }
  }

  async exportBinary(): Promise<Uint8Array | null> {
    try {
      const exported = await this.conn.exportToJson('full');
      const jsonStr = JSON.stringify(exported.export || exported);
      return new TextEncoder().encode(jsonStr);
    } catch {
      return null;
    }
  }
}

// ---------- Singleton Engine ----------

class MortakizSqliteEngine {
  private backend: UnifiedSqliteBackend | null = null;
  private initPromise: Promise<SqliteDiagnostics> | null = null;
  private activeNativeKey: CryptoKey | null = null;
  private awaitingPasswordForBinary = false;
  private pendingEncryptedBinary: Uint8Array | null = null;
  public diagnostics: SqliteDiagnostics;

  constructor() {
    const caps = detectKeychainCapabilities();
    const settings = loadSqliteSettings();
    this.diagnostics = {
      initialized: false,
      driver: 'unavailable',
      driverLabelAr: 'قيد التهيئة...',
      dbName: SQLITE_DB_NAME,
      schemaVersion: SQLITE_SCHEMA_VERSION,
      tablesCount: 0,
      indexesCount: 0,
      expectedTablesCount: EXPECTED_TABLES_COUNT,
      expectedIndexesCount: EXPECTED_INDEXES_COUNT,
      schemaHealthy: false,
      integrityOk: false,
      integrityResult: 'لم يُفحص بعد',
      lastIntegrityCheckAt: null,
      encryptionActive: false,
      keyStorageMode: caps.keyStorageMode,
      keyStorageLabelAr: caps.labelAr,
      fileSizeBytes: 0,
      migrated: false,
      migratedRecordsCount: 0,
      migrationMessage: null,
      migratedAt: null,
      lastSyncedToIdbAt: null,
      lastSyncedRecordsCount: 0,
      settings,
      lastError: null,
    };
  }

  private resolveKey(callerKey: CryptoKey | null): CryptoKey | null {
    return callerKey || this.activeNativeKey;
  }

  public isReady(): boolean {
    return Boolean(this.backend && this.diagnostics.initialized);
  }

  public isAwaitingPassword(): boolean {
    return this.awaitingPasswordForBinary && Boolean(this.pendingEncryptedBinary);
  }

  public getDiagnostics(): SqliteDiagnostics {
    return { ...this.diagnostics, settings: { ...this.diagnostics.settings } };
  }

  public async init(callerKey: CryptoKey | null = null): Promise<SqliteDiagnostics> {
    if (this.backend && this.diagnostics.initialized && !this.awaitingPasswordForBinary) {
      if (callerKey) this.diagnostics.encryptionActive = true;
      return this.getDiagnostics();
    }
    if (this.initPromise && !callerKey) {
      return this.initPromise;
    }

    const runInit = async (): Promise<SqliteDiagnostics> => {
      const caps = detectKeychainCapabilities();
      this.diagnostics.keyStorageMode = caps.keyStorageMode;
      this.diagnostics.keyStorageLabelAr = caps.labelAr;
      this.diagnostics.settings = loadSqliteSettings();

      try {
        // 1. Native iOS / Android Capacitor SQLite Plugin path
        if (Capacitor.isNativePlatform()) {
          const keychainRes = await getOrCreateNativeKeychainAesKey();
          this.activeNativeKey = keychainRes.key;
          const sqliteConn = new SQLiteConnection(CapacitorSQLite);
          const db = await sqliteConn.createConnection(
            SQLITE_DB_NAME,
            Boolean(keychainRes.rawSecretB64),
            keychainRes.rawSecretB64 ? 'secret' : 'no-encryption',
            SQLITE_SCHEMA_VERSION,
            false
          );
          await db.open();
          this.backend = new CapacitorSqliteBackend(db);
          this.diagnostics.driver = 'capacitor-sqlite';
          this.diagnostics.driverLabelAr =
            caps.platform === 'ios'
              ? 'Capacitor SQLite (iOS أصلي مستقل عن Safari)'
              : 'Capacitor SQLite (أصلي مستقل)';
          this.diagnostics.encryptionActive = Boolean(keychainRes.key || callerKey);
        } else {
          // 2. Real SQLite 3 WASM (sql.js) persisted to OPFS (or IDB binary fallback)
          const SQL = await initSqlJs({
            locateFile: () => '/sql-wasm.wasm',
          });

          let existingBytes: Uint8Array | null = await opfsGetBinary(SQLITE_OPFS_FILENAME);
          let useOpfs = true;
          if (!existingBytes) {
            existingBytes = await idbReadSqliteBinary();
            if (!existingBytes) {
              // Probe OPFS write support safely with null/check via opfsGetBinary succeeded/failed
              useOpfs = typeof navigator !== 'undefined' && Boolean(navigator.storage?.getDirectory);
            } else {
              useOpfs = false;
            }
          }

          if (existingBytes && isEncryptedSqliteBlob(existingBytes)) {
            const keyToUse = this.resolveKey(callerKey);
            if (!keyToUse) {
              // Database file is AES-GCM encrypted — wait cleanly for password unlock before opening!
              this.pendingEncryptedBinary = existingBytes;
              this.awaitingPasswordForBinary = true;
              this.diagnostics.encryptionActive = true;
              this.diagnostics.driver = useOpfs ? 'sqlite-wasm-opfs' : 'sqlite-wasm-idb';
              this.diagnostics.driverLabelAr = useOpfs
                ? 'SQLite 3 WASM (OPFS — مقفل ومشفر بـ AES-GCM)'
                : 'SQLite 3 WASM (مخزن الجهاز — مقفل ومشفر)';
              this.diagnostics.fileSizeBytes = existingBytes.byteLength;
              this.diagnostics.lastError = null;
              return this.getDiagnostics();
            }
            existingBytes = await decryptBytesAesGcm(existingBytes, keyToUse);
            this.awaitingPasswordForBinary = false;
            this.pendingEncryptedBinary = null;
          }

          const db = existingBytes && existingBytes.byteLength > 0 ? new SQL.Database(existingBytes) : new SQL.Database();
          this.backend = new SqlJsBackend(db, useOpfs);
          this.diagnostics.driver = this.backend.driver;
          this.diagnostics.driverLabelAr =
            this.backend.driver === 'sqlite-wasm-opfs'
              ? 'SQLite 3 WASM (OPFS — مستقل عن localStorage و Cache)'
              : 'SQLite 3 WASM (ملف ثنائي مشفر على الجهاز)';
          this.diagnostics.encryptionActive = Boolean(this.resolveKey(callerKey));
          this.diagnostics.fileSizeBytes = existingBytes ? existingBytes.byteLength : 0;
        }

        await this.ensureSchemaV1();
        await this.refreshSchemaAndMigrationStats();

        if (this.diagnostics.settings.integrityCheckOnBoot) {
          await this.runIntegrityCheck();
        }

        this.diagnostics.initialized = true;
        this.diagnostics.lastError = null;
        return this.getDiagnostics();
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'تعذر تهيئة محرك SQLite المحلي.';
        this.diagnostics.initialized = false;
        this.diagnostics.driver = 'unavailable';
        this.diagnostics.driverLabelAr = 'SQLite غير متاح — احتياطي IndexedDB';
        this.diagnostics.lastError = msg;
        return this.getDiagnostics();
      } finally {
        this.initPromise = null;
      }
    };

    this.initPromise = runInit();
    return this.initPromise;
  }

  public async unlockWithKey(key: CryptoKey): Promise<SqliteDiagnostics> {
    this.diagnostics.encryptionActive = true;
    if (this.awaitingPasswordForBinary && this.pendingEncryptedBinary) {
      this.initPromise = null;
      return this.init(key);
    }
    if (!this.backend) {
      return this.init(key);
    }
    return this.getDiagnostics();
  }

  private async ensureSchemaV1(): Promise<void> {
    if (!this.backend) return;
    await this.backend.exec('PRAGMA foreign_keys = ON;');
    for (const ddl of SQLITE_V1_TABLE_DDLS) {
      await this.backend.exec(ddl);
    }
    for (const idxDdl of SQLITE_V1_INDEX_DDLS) {
      await this.backend.exec(idxDdl);
    }
  }

  public async refreshSchemaAndMigrationStats(): Promise<void> {
    if (!this.backend) return;
    const tableRows = await this.backend.queryAll(
      "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
    );
    const indexRows = await this.backend.queryAll(
      "SELECT COUNT(*) AS cnt FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'"
    );
    const tablesCount = Number(tableRows[0]?.cnt || 0);
    const indexesCount = Number(indexRows[0]?.cnt || 0);
    this.diagnostics.tablesCount = tablesCount;
    this.diagnostics.indexesCount = indexesCount;
    this.diagnostics.schemaHealthy =
      tablesCount === EXPECTED_TABLES_COUNT && indexesCount === EXPECTED_INDEXES_COUNT;

    const migRows = await this.backend.queryAll(
      'SELECT * FROM db_migrations WHERE id = ?',
      [SQLITE_MIGRATION_ID]
    );
    if (migRows.length > 0) {
      const m = migRows[0];
      const count = Number(m.records_count || 0);
      this.diagnostics.migrated = m.status === 'completed';
      this.diagnostics.migratedRecordsCount = count;
      this.diagnostics.migratedAt = String(m.applied_at || '');
      this.diagnostics.migrationMessage =
        m.status === 'completed'
          ? `تم النقل إلى SQLite بنجاح - عدد السجلات: ${count}`
          : null;
    }

    const syncRows = await this.backend.queryAll(
      'SELECT value, updated_at FROM vault_kv WHERE key = ?',
      ['idb_mirror_meta_v1']
    );
    if (syncRows.length > 0) {
      try {
        const meta = JSON.parse(String(syncRows[0].value || '{}')) as {
          syncedAt?: string;
          recordsCount?: number;
        };
        this.diagnostics.lastSyncedToIdbAt = meta.syncedAt || String(syncRows[0].updated_at || '');
        this.diagnostics.lastSyncedRecordsCount = Number(meta.recordsCount || 0);
      } catch {
        // Ignore parse error
      }
    }
  }

  public async runIntegrityCheck(): Promise<{ ok: boolean; result: string; checkedAt: string }> {
    const checkedAt = new Date().toISOString();
    if (!this.backend) {
      return { ok: false, result: 'محرك SQLite غير مفعّل', checkedAt };
    }
    try {
      const rows = await this.backend.queryAll('PRAGMA integrity_check;');
      const firstVal = rows.length > 0 ? String(Object.values(rows[0])[0] || '') : 'unknown';
      const ok = firstVal.toLowerCase() === 'ok';
      this.diagnostics.integrityOk = ok;
      this.diagnostics.integrityResult = ok ? 'ok (سليمة 100%)' : firstVal;
      this.diagnostics.lastIntegrityCheckAt = checkedAt;
      return { ok, result: this.diagnostics.integrityResult, checkedAt };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'فشل فحص سلامة SQLite';
      this.diagnostics.integrityOk = false;
      this.diagnostics.integrityResult = msg;
      this.diagnostics.lastIntegrityCheckAt = checkedAt;
      return { ok: false, result: msg, checkedAt };
    }
  }

  public async writeKvInternal(key: string, value: string, encrypted = false): Promise<void> {
    if (!this.backend) return;
    await this.backend.run(
      'INSERT OR REPLACE INTO vault_kv (key, value, encrypted, updated_at) VALUES (?, ?, ?, ?)',
      [key, value, encrypted ? 1 : 0, new Date().toISOString()]
    );
  }

  public async markIdbMirrorSynced(recordsCount: number, activeKey: CryptoKey | null): Promise<void> {
    if (!this.backend) return;
    const syncedAt = new Date().toISOString();
    await this.writeKvInternal(
      'idb_mirror_meta_v1',
      JSON.stringify({ syncedAt, recordsCount }),
      false
    );
    this.diagnostics.lastSyncedToIdbAt = syncedAt;
    this.diagnostics.lastSyncedRecordsCount = recordsCount;
    const key = this.resolveKey(activeKey);
    this.diagnostics.fileSizeBytes = await this.backend.persist(
      key,
      this.diagnostics.settings.encryptRecordsAtRest
    );
  }

  /**
   * Saves the complete MortakizState across all relational SQLite v1 tables in ONE atomic transaction.
   * All values are parameterized (?). Payloads are encrypted with AES-256-GCM when a key is active.
   */
  public async saveFullState(
    state: MortakizState,
    callerKey: CryptoKey | null,
    migrationInfo?: { source: string }
  ): Promise<{ ok: boolean; recordsCount: number; message?: string; error?: string }> {
    const key = this.resolveKey(callerKey);
    if (!this.backend || this.awaitingPasswordForBinary) {
      await this.init(key);
    }
    if (!this.backend) {
      return { ok: false, recordsCount: 0, error: this.diagnostics.lastError || 'SQLite غير متاح' };
    }

    const encryptEnabled = Boolean(key && this.diagnostics.settings.encryptRecordsAtRest);
    const now = new Date().toISOString();
    const totalCount = countAllStateRecords(state);
    const b = this.backend;

    const enc = (obj: unknown) => encryptPayload(JSON.stringify(obj), key, encryptEnabled);

    try {
      await b.exec('BEGIN TRANSACTION;');

      // 1. meta
      const metaEnc = await enc(state.meta);
      await b.run('DELETE FROM meta');
      await b.run(
        'INSERT INTO meta (id, schema_version, system_name, uzlah, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        ['main', state.meta.schemaVersion || 1, state.meta.systemName || '', state.meta.uzlah || '', metaEnc.encrypted, metaEnc.payload, now]
      );

      // 2. central_info (scalar fields only)
      const centralScalar = {
        uzlahInfo: state.central.uzlahInfo,
        managerName: state.central.managerName,
        managerPhone: state.central.managerPhone,
        managerNotes: state.central.managerNotes,
        extraFields: state.central.extraFields,
      };
      const centralEnc = await enc(centralScalar);
      await b.run('DELETE FROM central_info');
      await b.run(
        'INSERT INTO central_info (id, manager_name, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?)',
        ['main', state.central.managerName || '', centralEnc.encrypted, centralEnc.payload, now]
      );

      // 3-5. org_structure, committees, decisions
      await b.run('DELETE FROM org_structure');
      for (const item of state.central.orgStructure || []) {
        const e = await enc(item);
        await b.run(
          'INSERT INTO org_structure (id, role, status, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          [item.id, item.role || '', item.status || '', e.encrypted, e.payload, now]
        );
      }
      await b.run('DELETE FROM committees');
      for (const item of state.central.committees || []) {
        const e = await enc(item);
        await b.run(
          'INSERT INTO committees (id, name, status, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
          [item.id, item.name || '', item.status || '', e.encrypted, e.payload, now]
        );
      }
      await b.run('DELETE FROM decisions');
      for (const item of state.central.decisions || []) {
        const e = await enc(item);
        await b.run(
          'INSERT INTO decisions (id, date, title, status, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [item.id, item.date || '', item.title || '', item.status || '', e.encrypted, e.payload, now]
        );
      }

      // 6. units
      await b.run('DELETE FROM units');
      for (const u of state.units) {
        const e = await enc(u);
        await b.run(
          'INSERT INTO units (id, name, parent_id, village_id, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [u.id, u.name || '', u.parentId || '', u.villageId || '', u.status || '', u.archived ? 1 : 0, e.encrypted, e.payload, u.updatedAt || now]
        );
      }

      // 7. villages
      await b.run('DELETE FROM villages');
      for (const v of state.villages) {
        const e = await enc(v);
        await b.run(
          'INSERT INTO villages (id, code, name, uzlah, pop, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [v.id, v.code || '', v.name || '', v.uzlah || '', Number(v.pop || 0), v.archived ? 1 : 0, e.encrypted, e.payload, v.updatedAt || now]
        );
      }

      // 8. census_records
      await b.run('DELETE FROM census_records');
      for (const c of state.censusRecords) {
        const e = await enc(c);
        await b.run(
          'INSERT INTO census_records (id, village_id, census_date, period_label, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [c.id, c.villageId || '', c.censusDate || '', c.periodLabel || '', c.archived ? 1 : 0, e.encrypted, e.payload, c.updatedAt || now]
        );
      }

      // 9. residents
      await b.run('DELETE FROM residents');
      for (const r of state.residents) {
        const e = await enc(r);
        await b.run(
          'INSERT INTO residents (id, village_id, name, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [r.id, r.villageId || '', r.name || '', r.archived ? 1 : 0, e.encrypted, e.payload, r.updatedAt || now]
        );
      }

      // 10. figures
      await b.run('DELETE FROM figures');
      for (const f of state.figures) {
        const e = await enc(f);
        await b.run(
          'INSERT INTO figures (id, village_id, category, name, scope, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [f.id, f.villageId || '', f.category || '', f.name || '', f.scope || '', f.archived ? 1 : 0, e.encrypted, e.payload, f.updatedAt || now]
        );
      }

      // 11. schools
      await b.run('DELETE FROM schools');
      for (const s of state.schools) {
        const e = await enc(s);
        await b.run(
          'INSERT INTO schools (id, village_id, name, sector_type, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [s.id, s.villageId || '', s.name || '', s.sectorType || '', s.archived ? 1 : 0, e.encrypted, e.payload, s.updatedAt || now]
        );
      }

      // 12. teachers
      await b.run('DELETE FROM teachers');
      for (const t of state.teachers) {
        const e = await enc(t);
        await b.run(
          'INSERT INTO teachers (id, school_id, village_id, name, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [t.id, t.schoolId || '', t.villageId || '', t.name || '', t.archived ? 1 : 0, e.encrypted, e.payload, t.updatedAt || now]
        );
      }

      // 13. education_programs
      await b.run('DELETE FROM education_programs');
      for (const ep of state.educationPrograms) {
        const e = await enc(ep);
        await b.run(
          'INSERT INTO education_programs (id, village_id, school_id, sub_type, date, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [ep.id, ep.villageId || '', ep.schoolId || '', ep.subType || '', ep.date || '', ep.archived ? 1 : 0, e.encrypted, e.payload, ep.updatedAt || now]
        );
      }

      // 14. mosques
      await b.run('DELETE FROM mosques');
      for (const m of state.mosques) {
        const e = await enc(m);
        await b.run(
          'INSERT INTO mosques (id, village_id, name, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [m.id, m.villageId || '', m.name || '', m.archived ? 1 : 0, e.encrypted, e.payload, m.updatedAt || now]
        );
      }

      // 15. facilities
      await b.run('DELETE FROM facilities');
      for (const f of state.facilities) {
        const e = await enc(f);
        await b.run(
          'INSERT INTO facilities (id, village_id, category, name, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [f.id, f.villageId || '', f.category || '', f.name || '', f.status || '', f.archived ? 1 : 0, e.encrypted, e.payload, f.updatedAt || now]
        );
      }

      // 16. tasks
      await b.run('DELETE FROM tasks');
      for (const t of state.tasks) {
        const e = await enc(t);
        await b.run(
          'INSERT INTO tasks (id, unit_id, village_id, project_id, due_date, priority, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [t.id, t.unitId || '', t.villageId || '', t.projectId || '', t.dueDate || '', t.priority || '', t.status || '', t.archived ? 1 : 0, e.encrypted, e.payload, t.updatedAt || now]
        );
      }

      // 17. projects
      await b.run('DELETE FROM projects');
      for (const p of state.projects) {
        const e = await enc(p);
        await b.run(
          'INSERT INTO projects (id, village_id, type, status, start_date, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [p.id, p.villageId || '', p.type || '', p.status || '', p.startDate || '', p.archived ? 1 : 0, e.encrypted, e.payload, p.updatedAt || now]
        );
      }

      // 18. studies
      await b.run('DELETE FROM studies');
      for (const st of state.studies) {
        const e = await enc(st);
        await b.run(
          'INSERT INTO studies (id, village_id, sector, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [st.id, st.villageId || '', st.sector || '', st.status || '', st.archived ? 1 : 0, e.encrypted, e.payload, st.updatedAt || now]
        );
      }

      // 19. daily_activities
      await b.run('DELETE FROM daily_activities');
      for (const a of state.dailyActivities) {
        const e = await enc(a);
        await b.run(
          'INSERT INTO daily_activities (id, village_id, date, type, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [a.id, a.villageId || '', a.date || '', a.type || '', a.status || '', a.archived ? 1 : 0, e.encrypted, e.payload, a.updatedAt || now]
        );
      }

      // 20. councils
      await b.run('DELETE FROM councils');
      for (const c of state.councils) {
        const e = await enc(c);
        await b.run(
          'INSERT INTO councils (id, village_id, date, session_type, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [c.id, c.villageId || '', c.date || '', c.sessionType || '', c.archived ? 1 : 0, e.encrypted, e.payload, c.updatedAt || now]
        );
      }

      // 21. field_visits
      await b.run('DELETE FROM field_visits');
      for (const v of state.fieldVisits) {
        const e = await enc(v);
        await b.run(
          'INSERT INTO field_visits (id, village_id, date, follow_up_status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [v.id, v.villageId || '', v.date || '', v.followUpStatus || '', v.archived ? 1 : 0, e.encrypted, e.payload, v.updatedAt || now]
        );
      }

      // 22. meetings
      await b.run('DELETE FROM meetings');
      for (const m of state.meetings) {
        const e = await enc(m);
        await b.run(
          'INSERT INTO meetings (id, village_id, date, title, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [m.id, m.villageId || '', m.date || '', m.title || '', m.archived ? 1 : 0, e.encrypted, e.payload, m.updatedAt || now]
        );
      }

      // 23. courses
      await b.run('DELETE FROM courses');
      for (const c of state.courses) {
        const e = await enc(c);
        await b.run(
          'INSERT INTO courses (id, date, title, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [c.id, c.date || '', c.title || '', c.archived ? 1 : 0, e.encrypted, e.payload, c.updatedAt || now]
        );
      }

      // 24. reports_and_issues
      await b.run('DELETE FROM reports_and_issues');
      for (const ri of state.reportsAndIssues) {
        const e = await enc(ri);
        await b.run(
          'INSERT INTO reports_and_issues (id, village_id, date, priority, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [ri.id, ri.villageId || '', ri.date || '', ri.priority || '', ri.status || '', ri.archived ? 1 : 0, e.encrypted, e.payload, ri.updatedAt || now]
        );
      }

      // 25. social_affairs
      await b.run('DELETE FROM social_affairs');
      for (const sa of state.socialAffairs) {
        const e = await enc(sa);
        await b.run(
          'INSERT INTO social_affairs (id, village_id, date, category, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [sa.id, sa.villageId || '', sa.date || '', sa.category || '', sa.status || '', sa.archived ? 1 : 0, e.encrypted, e.payload, sa.updatedAt || now]
        );
      }

      // 26. safety_incidents
      await b.run('DELETE FROM safety_incidents');
      for (const si of state.safetyIncidents) {
        const e = await enc(si);
        await b.run(
          'INSERT INTO safety_incidents (id, village_id, date, severity, status, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [si.id, si.villageId || '', si.date || '', si.severity || '', si.status || '', si.archived ? 1 : 0, e.encrypted, e.payload, si.updatedAt || now]
        );
      }

      // 27. catalog_items
      await b.run('DELETE FROM catalog_items');
      for (const ci of state.catalogItems) {
        const e = await enc(ci);
        await b.run(
          'INSERT INTO catalog_items (id, code, category, title, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [ci.id, ci.code || '', ci.category || '', ci.title || '', ci.archived ? 1 : 0, e.encrypted, e.payload, ci.updatedAt || now]
        );
      }

      // 28. archive
      await b.run('DELETE FROM archive');
      for (const doc of state.archive) {
        const e = await enc(doc);
        await b.run(
          'INSERT INTO archive (id, village_id, unit_id, category, date, blob_id, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [doc.id, doc.villageId || '', doc.unitId || '', doc.category || '', doc.date || '', doc.blobId || '', doc.archived ? 1 : 0, e.encrypted, e.payload, doc.updatedAt || now]
        );
      }

      // 29. operations_log
      await b.run('DELETE FROM operations_log');
      for (const op of state.operationsLog || []) {
        const e = await enc(op);
        await b.run(
          'INSERT INTO operations_log (id, timestamp, action, module_key, result, encrypted, payload) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [op.id, op.timestamp || '', op.action || '', op.moduleKey || '', op.result || '', e.encrypted, e.payload]
        );
      }

      // 30. unit_configs
      await b.run('DELETE FROM unit_configs');
      for (const uc of state.unitConfigs || []) {
        await b.run(
          'INSERT INTO unit_configs (key, sort_order, visible, payload) VALUES (?, ?, ?, ?)',
          [uc.key, Number(uc.order || 0), uc.visible ? 1 : 0, JSON.stringify(uc)]
        );
      }

      // 31-32. custom_sections & custom_section_records
      await b.run('DELETE FROM custom_section_records');
      await b.run('DELETE FROM custom_sections');
      for (const cs of state.customSections || []) {
        const secMeta = {
          id: cs.id,
          name: cs.name,
          desc: cs.desc,
          icon: cs.icon,
          order: cs.order,
          visible: cs.visible,
          extraFields: cs.extraFields,
          updatedAt: cs.updatedAt,
        };
        const e = await enc(secMeta);
        await b.run(
          'INSERT INTO custom_sections (id, name, sort_order, visible, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [cs.id, cs.name || '', Number(cs.order || 0), cs.visible === false ? 0 : 1, e.encrypted, e.payload, cs.updatedAt || now]
        );
        for (const rec of cs.records || []) {
          const re = await enc(rec);
          await b.run(
            'INSERT INTO custom_section_records (id, section_id, village_id, date, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [rec.id, cs.id, rec.villageId || '', rec.date || '', rec.archived ? 1 : 0, re.encrypted, re.payload, rec.updatedAt || now]
          );
        }
      }

      // 33. custom_fields
      await b.run('DELETE FROM custom_fields');
      for (const cf of state.customFields || []) {
        const e = await enc(cf);
        await b.run(
          'INSERT INTO custom_fields (id, target_section, field_type, visible, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [cf.id, cf.targetSection || '', cf.type || '', cf.visible ? 1 : 0, e.encrypted, e.payload, cf.updatedAt || now]
        );
      }

      // 34. trash_bin
      await b.run('DELETE FROM trash_bin');
      for (const tr of state.trashBin || []) {
        const e = await enc(tr);
        await b.run(
          'INSERT INTO trash_bin (id, source_type, collection, deleted_at, encrypted, payload) VALUES (?, ?, ?, ?, ?, ?)',
          [tr.id, tr.sourceType || '', tr.collection || '', tr.deletedAt || '', e.encrypted, e.payload]
        );
      }

      // 35. structured_reports
      await b.run('DELETE FROM structured_reports');
      for (const sr of state.structuredReports || []) {
        const e = await enc(sr);
        await b.run(
          'INSERT INTO structured_reports (id, report_date, village_id, uzlah, report_type, archived, encrypted, payload, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [sr.id, sr.reportDate || '', sr.villageId || '', sr.uzlah || '', sr.reportType || '', sr.archived ? 1 : 0, e.encrypted, e.payload, sr.updatedAt || now]
        );
      }

      // 36. report_memory
      await b.run('DELETE FROM report_memory');
      if (state.reportMemory) {
        const e = await enc(state.reportMemory);
        await b.run(
          'INSERT INTO report_memory (id, encrypted, payload, updated_at) VALUES (?, ?, ?, ?)',
          ['main', e.encrypted, e.payload, now]
        );
      }

      // 38. db_migrations (only mark initial migration if requested and not yet recorded)
      let migrationMessage: string | undefined;
      if (migrationInfo) {
        await b.run(
          'INSERT OR REPLACE INTO db_migrations (id, version, status, records_count, source, integrity_result, details, applied_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [
            SQLITE_MIGRATION_ID,
            SQLITE_SCHEMA_VERSION,
            'completed',
            totalCount,
            migrationInfo.source,
            this.diagnostics.integrityResult || 'ok',
            `تم نقل بيانات العزلة (مدارس: ${state.schools.length}، مساجد: ${state.mosques.length}، مجالس: ${state.councils.length}، قرى: ${state.villages.length}) بالكامل إلى SQLite`,
            now,
          ]
        );
        migrationMessage = `تم النقل إلى SQLite بنجاح - عدد السجلات: ${totalCount}`;
        this.diagnostics.migrated = true;
        this.diagnostics.migratedRecordsCount = totalCount;
        this.diagnostics.migratedAt = now;
        this.diagnostics.migrationMessage = migrationMessage;
      }

      await b.exec('COMMIT;');

      this.diagnostics.encryptionActive = Boolean(key);
      this.diagnostics.fileSizeBytes = await b.persist(key, this.diagnostics.settings.encryptRecordsAtRest);
      return { ok: true, recordsCount: totalCount, message: migrationMessage };
    } catch (err) {
      try {
        await b.exec('ROLLBACK;');
      } catch {
        // Ignore rollback failure
      }
      const msg = err instanceof Error ? err.message : 'فشل الحفظ داخل SQLite';
      this.diagnostics.lastError = msg;
      return { ok: false, recordsCount: 0, error: msg };
    }
  }

  /**
   * Reconstructs the complete MortakizState from SQLite v1 tables (decrypting AES-GCM rows when needed).
   * Returns null if SQLite has not been migrated/populated yet.
   */
  public async loadFullState(callerKey: CryptoKey | null): Promise<MortakizState | null> {
    const key = this.resolveKey(callerKey);
    if (!this.backend || this.awaitingPasswordForBinary) return null;

    const b = this.backend;
    const decodeRows = async <T>(table: string, orderBy = ''): Promise<T[]> => {
      const rows = await b.queryAll(`SELECT payload, encrypted FROM ${table}${orderBy ? ` ${orderBy}` : ''}`);
      const out: T[] = [];
      for (const row of rows) {
        const plain = await decryptPayload(String(row.payload || ''), Number(row.encrypted || 0), key);
        out.push(JSON.parse(plain) as T);
      }
      return out;
    };

    try {
      const metaRows = await b.queryAll('SELECT payload, encrypted FROM meta WHERE id = ?', ['main']);
      if (metaRows.length === 0) return null;

      const meta = JSON.parse(
        await decryptPayload(String(metaRows[0].payload), Number(metaRows[0].encrypted || 0), key)
      ) as MortakizState['meta'];

      const centralRows = await b.queryAll('SELECT payload, encrypted FROM central_info WHERE id = ?', ['main']);
      const centralScalar =
        centralRows.length > 0
          ? (JSON.parse(
              await decryptPayload(String(centralRows[0].payload), Number(centralRows[0].encrypted || 0), key)
            ) as Omit<MortakizState['central'], 'orgStructure' | 'committees' | 'decisions'>)
          : { uzlahInfo: '', managerName: '', managerPhone: '', managerNotes: '' };

      const [
        orgStructure,
        committees,
        decisions,
        units,
        villages,
        censusRecords,
        residents,
        figures,
        schools,
        teachers,
        educationPrograms,
        mosques,
        facilities,
        tasks,
        projects,
        studies,
        dailyActivities,
        councils,
        fieldVisits,
        meetings,
        courses,
        reportsAndIssues,
        socialAffairs,
        safetyIncidents,
        catalogItems,
        archive,
        operationsLog,
        customFields,
        trashBin,
        structuredReports,
      ] = await Promise.all([
        decodeRows<MortakizState['central']['orgStructure'][number]>('org_structure'),
        decodeRows<MortakizState['central']['committees'][number]>('committees'),
        decodeRows<MortakizState['central']['decisions'][number]>('decisions'),
        decodeRows<MortakizState['units'][number]>('units'),
        decodeRows<MortakizState['villages'][number]>('villages'),
        decodeRows<MortakizState['censusRecords'][number]>('census_records'),
        decodeRows<MortakizState['residents'][number]>('residents'),
        decodeRows<MortakizState['figures'][number]>('figures'),
        decodeRows<MortakizState['schools'][number]>('schools'),
        decodeRows<MortakizState['teachers'][number]>('teachers'),
        decodeRows<MortakizState['educationPrograms'][number]>('education_programs'),
        decodeRows<MortakizState['mosques'][number]>('mosques'),
        decodeRows<MortakizState['facilities'][number]>('facilities'),
        decodeRows<MortakizState['tasks'][number]>('tasks'),
        decodeRows<MortakizState['projects'][number]>('projects'),
        decodeRows<MortakizState['studies'][number]>('studies'),
        decodeRows<MortakizState['dailyActivities'][number]>('daily_activities'),
        decodeRows<MortakizState['councils'][number]>('councils'),
        decodeRows<MortakizState['fieldVisits'][number]>('field_visits'),
        decodeRows<MortakizState['meetings'][number]>('meetings'),
        decodeRows<MortakizState['courses'][number]>('courses'),
        decodeRows<MortakizState['reportsAndIssues'][number]>('reports_and_issues'),
        decodeRows<MortakizState['socialAffairs'][number]>('social_affairs'),
        decodeRows<MortakizState['safetyIncidents'][number]>('safety_incidents'),
        decodeRows<MortakizState['catalogItems'][number]>('catalog_items'),
        decodeRows<MortakizState['archive'][number]>('archive'),
        decodeRows<MortakizState['operationsLog'][number]>('operations_log'),
        decodeRows<MortakizState['customFields'][number]>('custom_fields'),
        decodeRows<NonNullable<MortakizState['trashBin']>[number]>('trash_bin'),
        decodeRows<MortakizState['structuredReports'][number]>('structured_reports'),
      ]);

      const unitConfigRows = await b.queryAll('SELECT payload FROM unit_configs ORDER BY sort_order ASC');
      const unitConfigs = unitConfigRows.map((r) => JSON.parse(String(r.payload))) as MortakizState['unitConfigs'];

      const secRows = await b.queryAll('SELECT id, payload, encrypted FROM custom_sections ORDER BY sort_order ASC');
      const recRows = await b.queryAll('SELECT section_id, payload, encrypted FROM custom_section_records');
      const recordsBySec = new Map<string, MortakizState['customSections'][number]['records']>();
      for (const rr of recRows) {
        const secId = String(rr.section_id || '');
        const recPlain = await decryptPayload(String(rr.payload), Number(rr.encrypted || 0), key);
        const list = recordsBySec.get(secId) || [];
        list.push(JSON.parse(recPlain));
        recordsBySec.set(secId, list);
      }
      const customSections: MortakizState['customSections'] = [];
      for (const sr of secRows) {
        const metaPlain = await decryptPayload(String(sr.payload), Number(sr.encrypted || 0), key);
        const secObj = JSON.parse(metaPlain) as Omit<MortakizState['customSections'][number], 'records'>;
        customSections.push({
          ...secObj,
          records: recordsBySec.get(secObj.id) || [],
        });
      }

      const memRows = await b.queryAll('SELECT payload, encrypted FROM report_memory WHERE id = ?', ['main']);
      const reportMemory =
        memRows.length > 0
          ? (JSON.parse(
              await decryptPayload(String(memRows[0].payload), Number(memRows[0].encrypted || 0), key)
            ) as MortakizState['reportMemory'])
          : undefined;

      return {
        meta,
        central: {
          ...centralScalar,
          orgStructure,
          committees,
          decisions,
        },
        units,
        villages,
        censusRecords,
        residents,
        figures,
        schools,
        teachers,
        educationPrograms,
        mosques,
        facilities,
        tasks,
        projects,
        studies,
        dailyActivities,
        councils,
        fieldVisits,
        meetings,
        courses,
        reportsAndIssues,
        socialAffairs,
        safetyIncidents,
        catalogItems,
        archive,
        operationsLog,
        unitConfigs,
        customSections,
        customFields,
        trashBin,
        structuredReports,
        reportMemory,
      };
    } catch (err) {
      this.diagnostics.lastError = err instanceof Error ? err.message : 'تعذر القراءة من SQLite';
      return null;
    }
  }

  /**
   * Exports the full underlying SQLite database (raw .sqlite binary on WASM, or full SQLite JSON export on native iOS).
   */
  public async exportDatabaseBinary(): Promise<{ bytes: Uint8Array; format: 'sqlite-binary' | 'capacitor-sqlite-json' } | null> {
    if (!this.backend || this.awaitingPasswordForBinary) return null;
    const bytes = await this.backend.exportBinary();
    if (!bytes || bytes.byteLength === 0) return null;
    return {
      bytes,
      format: this.backend.driver === 'capacitor-sqlite' ? 'capacitor-sqlite-json' : 'sqlite-binary',
    };
  }

  /**
   * Verifies SQLite schema (38 tables / 21 indexes) and runs PRAGMA integrity_check
   * before confirming migration safety or allowing legacy mirror cleanup.
   */
  public async verifyMigrationIntegrity(): Promise<{
    ok: boolean;
    integrityOk: boolean;
    schemaOk: boolean;
    tablesCount: number;
    indexesCount: number;
    integrityResult: string;
  }> {
    if (!this.backend) {
      return {
        ok: false,
        integrityOk: false,
        schemaOk: false,
        tablesCount: 0,
        indexesCount: 0,
        integrityResult: 'SQLite غير مفعّل',
      };
    }
    await this.refreshSchemaAndMigrationStats();
    const check = await this.runIntegrityCheck();
    const schemaOk = this.diagnostics.schemaHealthy;
    return {
      ok: check.ok && schemaOk,
      integrityOk: check.ok,
      schemaOk,
      tablesCount: this.diagnostics.tablesCount,
      indexesCount: this.diagnostics.indexesCount,
      integrityResult: check.result,
    };
  }
}

const engineInstance = new MortakizSqliteEngine();

export const sqliteEngine = engineInstance;
export type { SqliteDiagnostics as MortakizSqliteDiagnostics };
