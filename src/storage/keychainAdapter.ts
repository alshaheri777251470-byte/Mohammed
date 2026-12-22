// AES-256-GCM encryption and Apple Keychain adapter.
// - On native iOS Capacitor builds: reads/writes the random 256-bit DB key in Apple Keychain
//   via a registered native secure-storage plugin (SecureStoragePlugin / KeychainPlugin).
// - On Web / Safari PWA: honestly uses WebCrypto AES-256-GCM with keys derived from the owner password
//   (PBKDF2-SHA256) or held only in JS memory when unlocked without password — Apple Keychain is NOT
//   exposed to JavaScript inside Safari by iOS security policy.

import { Capacitor } from '@capacitor/core';

export const KEYCHAIN_SERVICE_KEY = 'mortakiz_sqlite_aes256_master_key_v1';

export type KeyStorageMode = 'apple-keychain' | 'android-keystore' | 'webcrypto-pbkdf2';

export interface KeychainCapabilities {
  isNativeCapacitor: boolean;
  platform: string;
  nativeKeychainPluginAvailable: boolean;
  keyStorageMode: KeyStorageMode;
  labelAr: string;
}

interface NativeSecureStorageBridge {
  get(opts: { key: string }): Promise<{ value: string }>;
  set(opts: { key: string; value: string }): Promise<{ value: boolean }>;
  remove?(opts: { key: string }): Promise<{ value: boolean }>;
}

function getNativeKeychainPlugin(): NativeSecureStorageBridge | null {
  try {
    if (!Capacitor.isNativePlatform()) return null;
    const capPlugins = (Capacitor as unknown as { Plugins?: Record<string, unknown> }).Plugins;
    if (!capPlugins) return null;
    const candidate =
      capPlugins.SecureStoragePlugin ||
      capPlugins.KeychainPlugin ||
      capPlugins.BiometricAuth;
    if (
      candidate &&
      typeof (candidate as NativeSecureStorageBridge).get === 'function' &&
      typeof (candidate as NativeSecureStorageBridge).set === 'function'
    ) {
      return candidate as NativeSecureStorageBridge;
    }
    return null;
  } catch {
    return null;
  }
}

export function detectKeychainCapabilities(): KeychainCapabilities {
  const isNative = Capacitor.isNativePlatform();
  const platform = Capacitor.getPlatform();
  const plugin = getNativeKeychainPlugin();

  if (isNative && platform === 'ios' && plugin) {
    return {
      isNativeCapacitor: true,
      platform: 'ios',
      nativeKeychainPluginAvailable: true,
      keyStorageMode: 'apple-keychain',
      labelAr: 'Apple Keychain (iOS الأصلي) + AES-256-GCM',
    };
  }
  if (isNative && platform === 'android' && plugin) {
    return {
      isNativeCapacitor: true,
      platform: 'android',
      nativeKeychainPluginAvailable: true,
      keyStorageMode: 'android-keystore',
      labelAr: 'Android Keystore الأصلي + AES-256-GCM',
    };
  }
  return {
    isNativeCapacitor: isNative,
    platform,
    nativeKeychainPluginAvailable: false,
    keyStorageMode: 'webcrypto-pbkdf2',
    labelAr: isNative
      ? 'AES-256-GCM (WebCrypto — يلزم تفعيل إضافة Keychain الأصلية)'
      : 'AES-256-GCM (WebCrypto PBKDF2 — يتحول لـ Apple Keychain عند التغليف بـ Xcode)',
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Generates or retrieves a persistent 256-bit AES-GCM master key from Apple Keychain
 * (native iOS Capacitor only). Returns null on Web/PWA where Keychain is unavailable.
 */
export async function getOrCreateNativeKeychainAesKey(): Promise<{
  key: CryptoKey | null;
  rawSecretB64: string | null;
  mode: KeyStorageMode;
}> {
  const plugin = getNativeKeychainPlugin();
  const caps = detectKeychainCapabilities();
  if (!plugin) {
    return { key: null, rawSecretB64: null, mode: caps.keyStorageMode };
  }
  try {
    let rawSecretB64: string | null = null;
    try {
      const existing = await plugin.get({ key: KEYCHAIN_SERVICE_KEY });
      if (existing && typeof existing.value === 'string' && existing.value.length >= 32) {
        rawSecretB64 = existing.value;
      }
    } catch {
      rawSecretB64 = null;
    }
    if (!rawSecretB64) {
      const randomBytes = crypto.getRandomValues(new Uint8Array(32));
      rawSecretB64 = bytesToBase64(randomBytes);
      await plugin.set({ key: KEYCHAIN_SERVICE_KEY, value: rawSecretB64 });
    }
    const keyBytes = base64ToBytes(rawSecretB64);
    const key = await crypto.subtle.importKey(
      'raw',
      keyBytes as BufferSource,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
    return { key, rawSecretB64, mode: caps.keyStorageMode };
  } catch {
    return { key: null, rawSecretB64: null, mode: 'webcrypto-pbkdf2' };
  }
}

export async function encryptBytesAesGcm(plainBytes: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plainBytes as BufferSource
  );
  const cipherBytes = new Uint8Array(cipherBuf);
  // Format: 4-byte magic "MSQL" + 1-byte version (1) + 12-byte IV + ciphertext+tag
  const out = new Uint8Array(5 + iv.length + cipherBytes.length);
  out[0] = 0x4d; // M
  out[1] = 0x53; // S
  out[2] = 0x51; // Q
  out[3] = 0x4c; // L
  out[4] = 0x01; // v1
  out.set(iv, 5);
  out.set(cipherBytes, 17);
  return out;
}

export function isEncryptedSqliteBlob(bytes: Uint8Array): boolean {
  return (
    bytes.length > 33 &&
    bytes[0] === 0x4d &&
    bytes[1] === 0x53 &&
    bytes[2] === 0x51 &&
    bytes[3] === 0x4c &&
    bytes[4] === 0x01
  );
}

export async function decryptBytesAesGcm(blob: Uint8Array, key: CryptoKey): Promise<Uint8Array> {
  if (!isEncryptedSqliteBlob(blob)) return blob;
  const iv = blob.subarray(5, 17);
  const cipher = blob.subarray(17);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    cipher as BufferSource
  );
  return new Uint8Array(plainBuf);
}
