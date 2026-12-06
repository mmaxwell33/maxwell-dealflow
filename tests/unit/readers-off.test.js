// tests/unit/readers-off.test.js
//
// The sell-side offer reader and the new-build agreement reader no longer send
// signed agreements to the AI (turned off 2026-12-06). Dropping a PDF must
// attach it and open the manual form without calling the reader.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = p => readFileSync(new URL(p, import.meta.url), 'utf8');

function load() {
  const calls = { invoke: 0, confirm: [], html: '' };
  const el = { set innerHTML(v) { calls.html = v; }, get innerHTML() { return calls.html; } };
  const sandbox = {
    db: { functions: { invoke: async () => { calls.invoke++; return { data: {} }; } } },
    document: { getElementById: () => el },
    App: { openModal: () => {}, toast: () => {} },
    console,
  };
  runInNewContext(read('../../js/offerdrop.js') + '\n' + read('../../js/apsdrop.js') +
    '\n;this.OfferDrop = OfferDrop; this.ApsDrop = ApsDrop;', sandbox);
  sandbox.OfferDrop.confirm = (...a) => calls.confirm.push(a);
  return { ...sandbox, calls };
}

const pdf = { name: 'Signed.pdf', type: 'application/pdf', size: 1000 };

describe('AI reading of signed agreements is off', () => {
  test('both switches are off', () => {
    const { OfferDrop, ApsDrop } = load();
    expect(OfferDrop.AI_READ).toBe(false);
    expect(ApsDrop.AI_READ).toBe(false);
  });

  test('offer drop opens the manual form and never calls the reader', async () => {
    const { OfferDrop, calls } = load();
    await OfferDrop.read('L1', pdf);
    expect(calls.invoke).toBe(0);
    expect(calls.confirm[0]).toEqual(['L1', pdf, null, null, true]);
  });

  test('agreement drop keeps the file and never calls the reader', async () => {
    const { ApsDrop, calls } = load();
    await ApsDrop.read(pdf);
    expect(calls.invoke).toBe(0);
    expect(ApsDrop._file).toBe(pdf);
    expect(calls.html).toMatch(/is attached/);
  });

  test('re-reading the appendix is refused', async () => {
    const { ApsDrop, calls } = load();
    await expect(ApsDrop.extract(pdf)).rejects.toThrow(/turned off/);
    expect(calls.invoke).toBe(0);
  });
});
