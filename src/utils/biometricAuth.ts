import {
  b64ToBytes,
  bytesToB64,
  deriveAesKey,
  idbDelete,
  idbGet,
  idbPut,
  readPrimaryVaultRecord,
  STORAGE_KEYS,
} from '../storage/vaultStorage';

export interface BiometricEnrollmentMeta {
  credentialIdB64: string;
  enrolledAt: string;
  label: string;
  rpId: string;
}

interface WrappedVaultPayload {
  ivB64: string;
  wrappedB64: string;
  createdAt: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToB64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function isBiometricPlatformSupported(): Promise<{
  supported: boolean;
  platformAvailable: boolean;
  reason?: string;
}> {
  try {
    if (
      typeof window === 'undefined' ||
      typeof window.PublicKeyCredential === 'undefined' ||
      typeof navigator === 'undefined' ||
      !navigator.credentials
    ) {
      return {
        supported: false,
        platformAvailable: false,
        reason: 'المتصفح الحالي لا يدعم واجهة WebAuthn للبصمة.',
      };
    }
    const isSecure =
      window.isSecureContext ||
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (!isSecure) {
      return {
        supported: false,
        platformAvailable: false,
        reason: 'تتطلب البصمة (Face ID / Touch ID) تشغيل التطبيق عبر رابط HTTPS آمن.',
      };
    }
    let timeoutId: number | undefined;
    const probeResult = await Promise.race<boolean | 'timeout'>([
      PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
      new Promise<'timeout'>((resolve) => {
        timeoutId = window.setTimeout(() => resolve('timeout'), 2500);
      }),
    ]).finally(() => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
    });
    if (probeResult === 'timeout') {
      return {
        supported: true,
        platformAvailable: false,
        reason: 'انتهت مهلة فحص مستشعر البصمة في هذه النافذة — افتح التطبيق مباشرة عبر HTTPS.',
      };
    }
    return {
      supported: true,
      platformAvailable: probeResult,
      reason: probeResult ? undefined : 'لا يتوفر مستشعر بصمة أو رمز جهاز مفعل في هذا المتصفح.',
    };
  } catch (err) {
    const isPermError =
      err instanceof DOMException && (err.name === 'SecurityError' || err.name === 'NotAllowedError');
    return {
      supported: isPermError,
      platformAvailable: false,
      reason: isPermError
        ? 'تم تقييد فحص البصمة بسياسة الأمان (افتح التطبيق مباشرة خارج الإطار عبر HTTPS).'
        : 'تعذر فحص دعم المصادقة الحيوية في الجهاز.',
    };
  }
}

export async function getBiometricEnrollmentStatus(): Promise<{
  enrolled: boolean;
  meta: BiometricEnrollmentMeta | null;
}> {
  try {
    const [metaRaw, wrapKey, wrappedRaw] = await Promise.all([
      idbGet<string>('kv', STORAGE_KEYS.BIOMETRIC_META),
      idbGet<CryptoKey>('kv', STORAGE_KEYS.BIOMETRIC_WRAP_KEY),
      idbGet<string>('kv', STORAGE_KEYS.BIOMETRIC_WRAPPED_VAULT_KEY),
    ]);
    if (!metaRaw || !wrapKey || !wrappedRaw) {
      return { enrolled: false, meta: null };
    }
    const meta = JSON.parse(metaRaw) as BiometricEnrollmentMeta;
    return { enrolled: Boolean(meta?.credentialIdB64), meta };
  } catch {
    return { enrolled: false, meta: null };
  }
}

export async function clearBiometricEnrollment(): Promise<void> {
  await Promise.allSettled([
    idbDelete('kv', STORAGE_KEYS.BIOMETRIC_META),
    idbDelete('kv', STORAGE_KEYS.BIOMETRIC_WRAP_KEY),
    idbDelete('kv', STORAGE_KEYS.BIOMETRIC_WRAPPED_VAULT_KEY),
  ]);
}

export async function enrollBiometricUnlock(
  verifiedPassword: string,
  ownerLabel = 'مالك نظام مرتكز'
): Promise<{ ok: boolean; error?: string; meta?: BiometricEnrollmentMeta }> {
  const support = await isBiometricPlatformSupported();
  if (!support.supported || !support.platformAvailable) {
    return { ok: false, error: support.reason || 'البصمة غير متاحة على هذا الجهاز أو المتصفح.' };
  }

  const saltB64 = await readPrimaryVaultRecord(STORAGE_KEYS.SALT);
  if (!saltB64) {
    return { ok: false, error: 'يجب تفعيل كلمة مرور الخزنة أولاً قبل ربط البصمة.' };
  }

  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const userId = crypto.getRandomValues(new Uint8Array(16));
    const rpId = window.location.hostname || 'localhost';

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: {
          name: 'نظام مرتكز',
          ...(rpId !== 'localhost' && !rpId.includes(':') ? { id: rpId } : {}),
        },
        user: {
          id: userId,
          name: ownerLabel,
          displayName: ownerLabel,
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!credential || !credential.rawId) {
      return { ok: false, error: 'تم إلغاء تسجيل البصمة أو لم يُكمل المتصفح العملية.' };
    }

    // Wrap vault encryption key with a non-extractable AES-GCM CryptoKey stored in IndexedDB
    const exportableVaultKey = await deriveAesKey(verifiedPassword.trim(), b64ToBytes(saltB64), true);
    const wrapKey = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      false,
      ['wrapKey', 'unwrapKey']
    );
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const wrappedBuf = await crypto.subtle.wrapKey('raw', exportableVaultKey, wrapKey, {
      name: 'AES-GCM',
      iv,
    });

    const meta: BiometricEnrollmentMeta = {
      credentialIdB64: bytesToB64(new Uint8Array(credential.rawId)),
      enrolledAt: new Date().toISOString(),
      label: ownerLabel,
      rpId,
    };

    const wrappedPayload: WrappedVaultPayload = {
      ivB64: bytesToB64(iv),
      wrappedB64: bytesToB64(new Uint8Array(wrappedBuf)),
      createdAt: new Date().toISOString(),
    };

    const [ok1, ok2, ok3] = await Promise.all([
      idbPut('kv', STORAGE_KEYS.BIOMETRIC_META, JSON.stringify(meta)),
      idbPut('kv', STORAGE_KEYS.BIOMETRIC_WRAP_KEY, wrapKey),
      idbPut('kv', STORAGE_KEYS.BIOMETRIC_WRAPPED_VAULT_KEY, JSON.stringify(wrappedPayload)),
    ]);

    if (!ok1 || !ok2 || !ok3) {
      await clearBiometricEnrollment();
      return { ok: false, error: 'تعذر حفظ مفاتيح الحماية الحيوية في IndexedDB.' };
    }

    return { ok: true, meta };
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      return { ok: false, error: 'تم إلغاء التحقق بالبصمة أو انتهت المهلة.' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'تعذر تفعيل القفل بالبصمة (Face ID / Touch ID).',
    };
  }
}

export async function verifyBiometricAndUnwrapVaultKey(): Promise<{
  ok: boolean;
  key?: CryptoKey;
  error?: string;
}> {
  const support = await isBiometricPlatformSupported();
  if (!support.supported || !support.platformAvailable) {
    return { ok: false, error: support.reason || 'البصمة غير مدعومة في هذا الوضع.' };
  }

  const [metaRaw, wrapKey, wrappedRaw] = await Promise.all([
    idbGet<string>('kv', STORAGE_KEYS.BIOMETRIC_META),
    idbGet<CryptoKey>('kv', STORAGE_KEYS.BIOMETRIC_WRAP_KEY),
    idbGet<string>('kv', STORAGE_KEYS.BIOMETRIC_WRAPPED_VAULT_KEY),
  ]);

  if (!metaRaw || !wrapKey || !wrappedRaw) {
    return { ok: false, error: 'لم يتم ربط البصمة بهذه الخزنة بعد.' };
  }

  try {
    const meta = JSON.parse(metaRaw) as BiometricEnrollmentMeta;
    const wrapped = JSON.parse(wrappedRaw) as WrappedVaultPayload;
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const expectedChallenge = bytesToBase64Url(challenge);
    const credIdBytes = b64ToBytes(meta.credentialIdB64);

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [
          {
            id: credIdBytes as BufferSource,
            type: 'public-key',
            transports: ['internal'],
          },
        ],
        userVerification: 'required',
        timeout: 60000,
      },
    })) as PublicKeyCredential | null;

    if (!assertion || !assertion.response) {
      return { ok: false, error: 'لم يتم التحقق من البصمة.' };
    }

    const assertResp = assertion.response as AuthenticatorAssertionResponse;
    const clientJson = JSON.parse(new TextDecoder().decode(assertResp.clientDataJSON)) as {
      type?: string;
      challenge?: string;
    };

    if (clientJson.type !== 'webauthn.get' || clientJson.challenge !== expectedChallenge) {
      return { ok: false, error: 'فشل التحقق الأمني من تحدي المصادقة الحيوية.' };
    }

    const authData = new Uint8Array(assertResp.authenticatorData);
    const flags = authData[32] ?? 0;
    const userPresent = (flags & 0x01) !== 0;
    const userVerified = (flags & 0x04) !== 0;
    if (!userPresent || !userVerified) {
      return { ok: false, error: 'لم يؤكد الجهاز التحقق الحيوي من هوية المالك.' };
    }

    const unwrappedVaultKey = await crypto.subtle.unwrapKey(
      'raw',
      b64ToBytes(wrapped.wrappedB64) as BufferSource,
      wrapKey,
      { name: 'AES-GCM', iv: b64ToBytes(wrapped.ivB64) as BufferSource },
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );

    return { ok: true, key: unwrappedVaultKey };
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'AbortError')) {
      return { ok: false, error: 'تم إلغاء التحقق بالبصمة.' };
    }
    return {
      ok: false,
      error: 'تعذر فك تشفير الخزنة عبر البصمة — يمكنك الدخول بكلمة المرور.',
    };
  }
}
