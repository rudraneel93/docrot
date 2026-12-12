// docrot Pro licensing. Keys are offline-verifiable Ed25519-signed tokens bound to a
// GitHub owner (user or org). No network calls, no telemetry.
import crypto from 'node:crypto';
import fs from 'node:fs';

export const PRO_URL = 'https://github.com/rudraneel93/docrot#pricing';

// Public half of the signing key. The private half never lives in this repo.
const PUBLIC_KEY_DER_B64 = 'MCowBQYDK2VwAyEAwEf/Ufsn2n48EjG+PNZGqDcLdu6AL9CYiSyaDeHRSt4=';

const b64u = (s) => Buffer.from(s, 'base64url');

export function verifyLicense(key, owner, now = new Date(), publicKeyB64 = PUBLIC_KEY_DER_B64) {
  if (!key) return { ok: false, reason: 'no license key' };
  const m = String(key).trim().match(/^docrot_([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/);
  if (!m) return { ok: false, reason: 'malformed license key' };
  let payload;
  try {
    const pub = crypto.createPublicKey({ key: Buffer.from(publicKeyB64, 'base64'), format: 'der', type: 'spki' });
    if (!crypto.verify(null, Buffer.from(m[1]), pub, b64u(m[2]))) return { ok: false, reason: 'invalid signature' };
    payload = JSON.parse(b64u(m[1]).toString('utf8'));
  } catch {
    return { ok: false, reason: 'invalid license key' };
  }
  if (payload.exp && new Date(payload.exp) < now) return { ok: false, reason: `license expired on ${payload.exp}`, payload };
  const subs = [].concat(payload.sub || []).map((s) => String(s).toLowerCase());
  if (owner && !subs.includes('*') && !subs.includes(String(owner).toLowerCase())) {
    return { ok: false, reason: `license is for ${subs.join(', ')}, not ${owner}`, payload };
  }
  return { ok: true, payload };
}

// Private repositories running in CI need Pro; everything else is free.
export function licenseGate(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true' && env.CI !== 'true') return { required: false };
  let isPrivate = null;
  if (env.DOCROT_REPO_PRIVATE === 'true' || env.DOCROT_REPO_PRIVATE === 'false') isPrivate = env.DOCROT_REPO_PRIVATE === 'true';
  if (isPrivate === null && env.GITHUB_EVENT_PATH) {
    try { isPrivate = JSON.parse(fs.readFileSync(env.GITHUB_EVENT_PATH, 'utf8')).repository?.private ?? null; } catch {}
  }
  if (!isPrivate) return { required: false };
  const owner = env.GITHUB_REPOSITORY_OWNER || (env.GITHUB_REPOSITORY || '').split('/')[0];
  const result = verifyLicense(env.DOCROT_LICENSE, owner);
  return { required: true, licensed: result.ok, reason: result.reason, owner };
}
