import { createHash, randomBytes } from 'node:crypto';

const PEPPER = process.env.CODE_PEPPER ?? '';

export function normalizeCode(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

export function hashCode(code: string): string {
  return createHash('sha256').update(`code:${PEPPER}:${normalizeCode(code)}`).digest('hex');
}

export function hashToken(token: string): string {
  return createHash('sha256').update(`token:${PEPPER}:${token}`).digest('hex');
}

export function hashIp(ip: string): string {
  return createHash('sha256').update(`ip:${PEPPER}:${ip}`).digest('hex');
}

export function hashBrowserId(browserId: string): string {
  return createHash('sha256').update(`browser:${PEPPER}:${browserId}`).digest('hex');
}

/**
 * A session token, as the client sends it back on a later join. Only the shape is
 * checked here; whether it names a row is the database's answer.
 */
const TOKEN = /^[A-Za-z0-9_-]{16,128}$/;

export function cleanToken(value: unknown): string {
  if (typeof value !== 'string') return '';
  const candidate = value.trim();
  return TOKEN.test(candidate) ? candidate : '';
}

export function newToken(): string {
  return randomBytes(24).toString('base64url');
}

export function cleanText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}
