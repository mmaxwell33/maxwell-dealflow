import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// A post fills itself in from the MLS sheet he already uploaded
let box, store, calls, rows, answer;
const q = t => { const o = { select: () => o, eq: () => o, not: () => o, order: () => o, limit: async () => { calls.push(t); return { data: rows[t] || [] }; } }; return o; };
beforeEach(() => {
  store = {}; calls = []; rows = {}; answer = { bedrooms: '5', bathrooms: '3\\1', square_feet: '2800', listing_brokerage: 'Harbour Homes', listing_brokerage_phone: '(709) 555-0199' };
  box = { console, localStorage: { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } }, document: { getElementById: () => null },
    db: { from: q, storage: { from: () => ({ download: async () => ({ data: { type: 'application/pdf' } }) }) }, functions: { invoke: async () => { calls.push('read'); return { data: { text: JSON.stringify(answer) } }; } } } };
  for (const f of ['dealdates', 'mlsdrop', 'sharerules', 'sharecard', 'share']) runInNewContext(readFileSync(`js/${f}.js`, 'utf8'), box);
  runInNewContext('this.M = MLSDrop; this.S = Share; this.C = ShareCard; this.D = DealDates; MLSDrop.toBase64 = async () => "x"; Share.paint = () => {}; Share.recheck = () => []; Share.settings = {};', box);
});
const open = f => { const w = { type: 'accepted', ix: 0, text: '', written: '', auto: '', f: { mls: '1234567', beds: '', baths: '', sqft: '', brokerage: '', brokeragePhone: '', ...f } }; box.S._w = w; w.auto = w.text = box.S.caption(box.S.ctx()); return w; };

describe('the post fills itself in from the MLS sheet', () => {
  it('reads the sheet kept with the viewing, once', async () => {
    rows.viewings = [{ mls_doc_path: 'a/sheet.pdf' }];
    const w = open(); await box.S._fromSheet(w);
    expect(w.f).toMatchObject({ beds: '5', baths: '3.5', sqft: '2800', brokerage: 'Harbour Homes', brokeragePhone: '(709) 555-0199' });
    expect(w.text).toContain('Listed by Harbour Homes, (709) 555-0199');
    await box.S._fromSheet(open());
    expect(calls.filter(c => c === 'read')).toHaveLength(1);
  });
  it('uses what was read on the offer form, and that survives saving', async () => {
    rows.offers = [{ offer_terms: box.D.cleanTerms({ home: box.M.home(answer) }) }];
    const w = open(); await box.S._fromSheet(w);
    expect(w.f.baths).toBe('3.5'); expect(calls).toEqual(['offers']);
  });
  it('never replaces what he typed', async () => {
    rows.viewings = [{ mls_doc_path: 'a/sheet.pdf' }];
    const w = open({ beds: '4', brokerage: 'Other Realty' }); await box.S._fromSheet(w);
    expect(w.f).toMatchObject({ beds: '4', brokerage: 'Other Realty', sqft: '2800' });
  });
  it('says so when there is no sheet or it cannot be read', async () => {
    let w = open(); await box.S._fromSheet(w); expect(w.sheetMsg).toMatch(/no MLS sheet/);
    rows.viewings = [{ mls_doc_path: 'a/sheet.pdf' }]; answer = {};
    w = open(); await box.S._fromSheet(w); expect(w.sheetMsg).toMatch(/could not be read/);
  });
  it('ignores a slow answer after another post is opened', async () => {
    rows.viewings = [{ mls_doc_path: 'a/sheet.pdf' }];
    const w = open(), p = box.S._fromSheet(w), next = open({ mls: '7654321' }); await p;
    expect(next.f.beds).toBe('');
  });
  it('no MLS number on the picture for a home that was not on MLS, or a thank you', () => {
    expect(box.C.words({ type: 'accepted', mls: '1234567', noMls: true, settings: {} }).mls).toBe('');
    expect(box.C.words({ type: 'thanks', mls: '1234567', settings: {} }).mls).toBe('');
  });
});
