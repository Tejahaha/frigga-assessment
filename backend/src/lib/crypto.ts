/**
 * Hash passwords, seal data and sign/check access tokens.
 *
 * Takes: Passwords, keys, tokens or plaintext plus the required context.
 * Returns: Hashes, random tokens, sealed data, verified claims or decrypted bytes.
 * Expected: Reject invalid signatures/context; encrypted values stay bound to their purpose.
 */
// Small crypto helpers on node:crypto: password hashing (scrypt), opaque tokens, AES-256-GCM, HS256 JWTs.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  scrypt,
  timingSafeEqual,
} from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: object,
) => Promise<Buffer>;

/** "scrypt$N$r$p$salt$hash": parameters travel with the hash so the cost can rise later. */
export async function hashPassword(password: string, cost: number): Promise<string> {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password.normalize("NFKC"), salt, 32, {
    N: cost,
    r: 8,
    p: 1,
    maxmem: 256 * cost * 8 + 1024 * 1024,
  });
  return ["scrypt", cost, 8, 1, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [kind, n, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) {
    return false;
  }
  const N = Number(n),
    R = Number(r),
    P = Number(p);
  const expected = Buffer.from(hash, "base64url");
  const actual = await scryptAsync(
    password.normalize("NFKC"),
    Buffer.from(salt, "base64url"),
    expected.length,
    { N, r: R, p: P, maxmem: 256 * N * R + 1024 * 1024 },
  );
  return timingSafeEqual(actual, expected);
}

/** A precomputed hash so unknown emails cost the same time as wrong passwords. */
export const dummyHash = (cost: number) => hashPassword("timing-equaliser-not-a-password", cost);
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

export function encrypt(key: Buffer, plain: string | Buffer, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((part) => part.toString("base64url")).join(".");
}

export function decrypt(key: Buffer, sealed: string, context: string): Buffer {
  const [iv, tag, body] = sealed.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(Buffer.from(context));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

// Design note: hand-written HS256 (one algorithm, fixed header); switch to `jose` if keys rotate or RS256 is needed.
export type AccessClaims = {
  sub: string;
  ver: number;
  iss: string;
  iat: number;
  exp: number;
};

const HEADER = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");

export function signJwt(
  secret: Buffer,
  claims: Omit<AccessClaims, "iat" | "exp">,
  ttlMs: number,
  now = Date.now(),
): string {
  const iat = Math.floor(now / 1000);
  const payload = Buffer.from(
    JSON.stringify({ ...claims, iat, exp: iat + Math.floor(ttlMs / 1000) }),
  ).toString("base64url");
  const signature = createHmac("sha256", secret).update(`${HEADER}.${payload}`).digest("base64url");
  return `${HEADER}.${payload}.${signature}`;
}

/** Returns the claims, or null for a wrong algorithm, bad signature, wrong issuer or expired token. */
export function verifyJwt(
  secret: Buffer,
  token: string,
  issuer: string,
  now = Date.now(),
): AccessClaims | null {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const [header, payload, signature] = parts;
  try {
    const decoded = JSON.parse(Buffer.from(header, "base64url").toString("utf8"));
    if (decoded?.alg !== "HS256" || decoded?.typ !== "JWT" || Object.keys(decoded).length !== 2) {
      return null;
    }
    const expected = createHmac("sha256", secret).update(`${header}.${payload}`).digest();
    const actual = Buffer.from(signature, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
      return null;
    }
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as AccessClaims;
    if (claims.iss !== issuer || typeof claims.sub !== "string" || !Number.isInteger(claims.ver)) {
      return null;
    }
    if (!Number.isInteger(claims.exp) || claims.exp * 1000 <= now) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}
