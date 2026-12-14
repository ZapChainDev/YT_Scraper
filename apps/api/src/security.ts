import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

export const SESSION_COOKIE_NAME = "truckerreach_session";
export const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export function accessKeyMatches(provided: string, expected: string): boolean {
  const providedHash = createHash("sha256").update(provided).digest();
  const expectedHash = createHash("sha256").update(expected).digest();
  return timingSafeEqual(providedHash, expectedHash);
}

export function createSessionToken(
  accessKey: string,
  now = Date.now(),
): string {
  const expiresAt = now + SESSION_MAX_AGE_MS;
  const nonce = randomBytes(24).toString("base64url");
  const payload = `${expiresAt}.${nonce}`;
  const signature = createHmac("sha256", accessKey).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

export function verifySessionToken(
  token: string,
  accessKey: string,
  now = Date.now(),
): boolean {
  const [expiresText, nonce, signature, extra] = token.split(".");
  if (!expiresText || !nonce || !signature || extra !== undefined) return false;

  const expiresAt = Number(expiresText);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  if (!/^[\w-]{32}$/.test(nonce) || !/^[a-f\d]{64}$/i.test(signature)) return false;

  const payload = `${expiresText}.${nonce}`;
  const expected = createHmac("sha256", accessKey).update(payload).digest();
  const actual = Buffer.from(signature, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function extractSessionCookie(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  for (const cookie of cookieHeader.split(";")) {
    const [name, ...valueParts] = cookie.trim().split("=");
    if (name === SESSION_COOKIE_NAME) return valueParts.join("=");
  }
  return null;
}
