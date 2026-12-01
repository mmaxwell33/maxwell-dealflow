// tests/unit/keys.test.js
//
// supabase/functions/_shared/keys.ts: reading classic and new Supabase API
// keys, and recognising a service key in either header. The TypeScript is
// compiled with esbuild (installed with vitest) and run with a fake Deno.env.
// The keys below are made-up strings, not real keys.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { runInNewContext } from 'node:vm';

const TS = readFileSync(new URL('../../supabase/functions/_shared/keys.ts', import.meta.url), 'utf8');
const JS = transformSync(TS, { loader: 'ts', format: 'cjs' }).code;

function load(env) {
  const ctx = { module: { exports: {} }, exports: {}, Deno: { env: { get: k => env[k] } } };
  ctx.exports = ctx.module.exports;
  runInNewContext(JS, ctx);
  return ctx.module.exports;
}
const req = (headers) => ({ headers: { get: k => headers[k.toLowerCase()] ?? headers[k] ?? null } });

const LEGACY_SVC = 'eyJ.legacy-service.sig';
const LEGACY_ANON = 'eyJ.legacy-anon.sig';
const NEW_SECRET = 'sb_secret_example123';
const NEW_PUB = 'sb_publishable_example456';
const BOTH = {
  SUPABASE_SERVICE_ROLE_KEY: LEGACY_SVC, SUPABASE_ANON_KEY: LEGACY_ANON,
  SUPABASE_SECRET_KEYS: JSON.stringify({ default: NEW_SECRET }),
  SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: NEW_PUB }),
};

describe('reading keys', () => {
  test('new keys come from the JSON env vars, default first', () => {
    const K = load({ SUPABASE_SECRET_KEYS: JSON.stringify({ other: 'sb_secret_b', default: 'sb_secret_a' }) });
    expect([...K.newSecretKeys()]).toEqual(['sb_secret_a', 'sb_secret_b']);
  });
  test('array and plain-string formats are understood too', () => {
    expect([...load({ SUPABASE_SECRET_KEYS: JSON.stringify([{ name: 'default', api_key: 'sb_secret_x' }]) }).newSecretKeys()]).toEqual(['sb_secret_x']);
    expect([...load({ SUPABASE_SECRET_KEYS: 'sb_secret_plain' }).newSecretKeys()]).toEqual(['sb_secret_plain']);
  });
  test('while PREFER_NEW is off, outgoing calls keep the classic keys', () => {
    const K = load(BOTH);
    expect(K.secretKey()).toBe(LEGACY_SVC);
    expect(K.publicKey()).toBe(LEGACY_ANON);
  });
  test('falls back to the new keys when the classic ones are absent', () => {
    const K = load({ SUPABASE_SECRET_KEYS: JSON.stringify({ default: NEW_SECRET }), SUPABASE_PUBLISHABLE_KEYS: JSON.stringify({ default: NEW_PUB }) });
    expect(K.secretKey()).toBe(NEW_SECRET);
    expect(K.publicKey()).toBe(NEW_PUB);
  });
});

describe('recognising a service key', () => {
  const K = load(BOTH);
  test('classic or new secret key, in either header', () => {
    expect(K.hasServiceKey(req({ authorization: `Bearer ${LEGACY_SVC}` }))).toBe(true);
    expect(K.hasServiceKey(req({ apikey: NEW_SECRET }))).toBe(true);
    expect(K.hasServiceKey(req({ authorization: `Bearer ${NEW_SECRET}` }))).toBe(true);
  });
  test('public keys, user tokens, near misses and nothing are refused', () => {
    expect(K.hasServiceKey(req({ authorization: `Bearer ${LEGACY_ANON}` }))).toBe(false);
    expect(K.hasServiceKey(req({ apikey: NEW_PUB }))).toBe(false);
    expect(K.hasServiceKey(req({ apikey: NEW_SECRET + 'x' }))).toBe(false);
    expect(K.hasServiceKey(req({ apikey: NEW_SECRET.slice(0, -1) }))).toBe(false);
    expect(K.hasServiceKey(req({}))).toBe(false);
    expect(K.isServiceKey('')).toBe(false);
  });
  test('with no keys configured at all, nothing is a service key', () => {
    expect(load({}).isServiceKey('')).toBe(false);
    expect(load({}).isServiceKey('anything')).toBe(false);
  });
});

describe('outgoing headers', () => {
  const K = load(BOTH);
  test('a classic key goes in both headers, a new key in apikey only', () => {
    expect({ ...K.serviceHeaders(LEGACY_SVC) }).toEqual({ apikey: LEGACY_SVC, Authorization: `Bearer ${LEGACY_SVC}` });
    expect({ ...K.serviceHeaders(NEW_SECRET) }).toEqual({ apikey: NEW_SECRET });
  });
  test('callerToken prefers Authorization, else apikey', () => {
    expect(K.callerToken(req({ authorization: 'Bearer abc', apikey: 'def' }))).toBe('abc');
    expect(K.callerToken(req({ apikey: 'def' }))).toBe('def');
  });
});
