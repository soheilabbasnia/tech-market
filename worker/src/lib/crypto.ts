import type { JWTPayload } from '../types';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function base64UrlEncode(data: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < data.length; i++) {
    binary += String.fromCharCode(data[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str: string): Uint8Array | null {
  try {
    const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Constant-time comparison for two byte arrays.
 */
export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/**
 * Constant-time comparison for two strings (encoded as UTF-8).
 */
export function constantTimeEqualString(a: string, b: string): boolean {
  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  if (bytesA.length !== bytesB.length) {
    return false;
  }
  return constantTimeEqualBytes(bytesA, bytesB);
}

/**
 * Generates a cryptographically secure random hex string.
 */
export function generateRandomSecret(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Generates a high-entropy random password (alphanumeric + safe symbols).
 */
export function generateRandomPassword(length = 16): string {
  const charset = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_+';
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let password = '';
  for (let i = 0; i < length; i++) {
    password += charset[bytes[i]! % charset.length];
  }
  return password;
}

/**
 * Hashes a password with Web Crypto PBKDF2-SHA256 (100,000 iterations by default).
 */
export async function hashPasswordPbkdf2(password: string, iterations = 100_000): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    encoder.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );

  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return `pbkdf2_sha256$${iterations}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derivedBits))}`;
}

/**
 * Resolves JWT_SECRET from Wrangler Secret env binding or D1 `system_secrets` fallback.
 */
export async function resolveJwtSecret(env: {
  DB: D1Database;
  JWT_SECRET?: string;
}): Promise<string | null> {
  if (env.JWT_SECRET && env.JWT_SECRET.trim()) {
    return env.JWT_SECRET.trim();
  }
  const row = await env.DB.prepare("SELECT value FROM system_secrets WHERE key = 'jwt_secret'")
    .first<{ value: string }>();
  return row?.value ?? null;
}

/**
 * Verifies a password against a stored hash.
 * Supported formats:
 *   1. `pbkdf2_sha256$<iterations>$<salt_hex>$<hash_hex>` (recommended)
 *   2. `sha256$<hash_hex>` or raw 64-char hex SHA-256
 */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) {
    return false;
  }

  if (storedHash.startsWith('pbkdf2_sha256$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 4) {
      return false;
    }
    const iterations = Number(parts[1]);
    const saltBytes = hexToBytes(parts[2] ?? '');
    const expectedHash = hexToBytes(parts[3] ?? '');

    if (!Number.isInteger(iterations) || iterations < 10000 || iterations > 1_000_000) {
      return false;
    }
    if (!saltBytes || !expectedHash || expectedHash.length !== 32) {
      return false;
    }

    const keyMaterial = await crypto.subtle.importKey(
      'raw',
      encoder.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveBits']
    );

    const derivedBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: saltBytes,
        iterations,
        hash: 'SHA-256',
      },
      keyMaterial,
      256
    );

    return constantTimeEqualBytes(new Uint8Array(derivedBits), expectedHash);
  }

  const rawHex = storedHash.startsWith('sha256$') ? storedHash.slice(7) : storedHash;
  const expectedHash = hexToBytes(rawHex);
  if (!expectedHash || expectedHash.length !== 32) {
    return false;
  }

  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(password));
  return constantTimeEqualBytes(new Uint8Array(digest), expectedHash);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

/**
 * Signs an HMAC-SHA256 JWT with a 24-hour default TTL.
 */
export async function signJwt(
  subject: { sub: number; username: string },
  secret: string,
  ttlSeconds = 86400
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: JWTPayload = {
    sub: subject.sub,
    username: subject.username,
    iat: now,
    exp: now + ttlSeconds,
  };

  const headerPart = base64UrlEncode(encoder.encode(JSON.stringify(header)));
  const payloadPart = base64UrlEncode(encoder.encode(JSON.stringify(payload)));
  const signingInput = `${headerPart}.${payloadPart}`;

  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  const signaturePart = base64UrlEncode(new Uint8Array(signature));

  return `${signingInput}.${signaturePart}`;
}

/**
 * Verifies an HMAC-SHA256 JWT and checks expiration.
 */
export async function verifyJwt(token: string, secret: string): Promise<JWTPayload | null> {
  if (!token || !secret) {
    return null;
  }

  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) {
    return null;
  }

  const headerBytes = base64UrlDecode(headerPart);
  if (!headerBytes) {
    return null;
  }
  try {
    const header = JSON.parse(decoder.decode(headerBytes)) as { alg?: unknown; typ?: unknown };
    if (header.alg !== 'HS256') {
      return null;
    }
  } catch {
    return null;
  }

  const signatureBytes = base64UrlDecode(signaturePart);
  if (!signatureBytes) {
    return null;
  }

  const key = await importHmacKey(secret);
  const signingInput = `${headerPart}.${payloadPart}`;
  const isValid = await crypto.subtle.verify(
    'HMAC',
    key,
    signatureBytes,
    encoder.encode(signingInput)
  );

  if (!isValid) {
    return null;
  }

  const payloadBytes = base64UrlDecode(payloadPart);
  if (!payloadBytes) {
    return null;
  }

  try {
    const payload = JSON.parse(decoder.decode(payloadBytes)) as JWTPayload;
    const now = Math.floor(Date.now() / 1000);
    if (
      typeof payload.sub !== 'number' ||
      typeof payload.username !== 'string' ||
      typeof payload.exp !== 'number' ||
      payload.exp <= now
    ) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Masks a Telegram bot token for safe display (e.g., `123456:ABC...XYZ`).
 */
export function maskBotToken(token: string | null): string | null {
  if (!token) {
    return null;
  }

  const colonIdx = token.indexOf(':');
  if (colonIdx !== -1) {
    const prefix = token.slice(0, colonIdx);
    const secret = token.slice(colonIdx + 1);
    if (secret.length <= 6) {
      return `${prefix}:***`;
    }
    return `${prefix}:${secret.slice(0, 3)}...${secret.slice(-3)}`;
  }

  if (token.length <= 8) {
    return '***';
  }
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}
