// The sales year (January) and the eXp cap year (May 1) are separate clocks.
// Made-up figures only.
import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
let els, Y, C, box;
const load = today => {
  els = {};
  class Day extends Date { constructor(...a) { a.length ? super(...a) : super(today + 'T12:00:00'); } static now() { return new Date(today + 'T12:00:00').getTime(); } }
  box = { console, Date: Day, document: { getElementById: id => (els[id] = els[id] || { style: {}, innerHTML: '', textContent: '' }) }, localStorage: { getItem: () => null },
    App: { fmtMoney: v => v ? '$' + Number(v).toLocaleString('en-CA') : '(blank)', escAttr: x => x, esc: x => x, fmtDate: x => x } };
  box.currentAgent = { tax_set_aside_pct: 30 };
  const src = readFileSync('js/extras.js', 'utf8'), a = src.indexOf('const Commission = {');
  runInNewContext(readFileSync('js/taxsetaside.js', 'utf8') + readFileSync('js/dealyear.js', 'utf8') + src.slice(a, src.indexOf('\n};\n', a) + 3) + ';this.Y = DealYear; this.C = Commission;', box);
  Y = box.Y; C = box.C; C.cap = 16000; C.anniversary = '2025-05-01';
};
const deal = (status, close_date, gross = 10000) => ({ id: close_date, status, close_date, client_name: 'Sam', property_address: '1 Sample St', sale_price: gross * 40, gross_commission: gross, hst_collected: gross * .15, brokerage_fee_rate: 20, created_at: '2026-01-02' });
const tile = l => els['commissions-summary'].innerHTML.split('<div class="stat2"').find(t => t.includes(l)) || '';
const show = list => { C.all = list; C.applyCap(list); C.renderSummary(list); C.render(list); };
beforeEach(() => load('2027-01-01'));

describe('which year a deal counts in', () => {
  it('by closing date, not acceptance', () => {
    expect(Y.commission(deal('Paid', '2026-12-31'))).toBe(2026);
    expect(Y.commission(deal('Pending', '2027-02-02'))).toBe(2027);
    expect(Y.commission(deal('Pending', '2028-03-01'))).toBe(2028);
  });
  it('a deal still open past its date, or with none, is not left in a past year', () => {
    expect(Y.commission(deal('Pending', '2026-12-20'))).toBe(2027);
    expect(Y.commission(deal('Pending', null))).toBe(2027);
  });
  it('an open deal never drops out of the pipeline view', () => {
    for (const closing_date of ['2026-12-01', '2027-04-30', '2028-06-01', null]) expect(Y.pipeline({ stage: 'Conditions', closing_date })).toBe(2027);
    expect(Y.pipeline({ stage: 'Closed', closing_date: '2026-11-18' })).toBe(2026);
    expect(Y.pipeline({ stage: 'Fell Through', closing_date: '2026-10-30' })).toBe(2026);
  });
});

describe('the new year starts by itself', () => {
  const list = () => [deal('Paid', '2026-03-31'), deal('Paid', '2026-11-18'), deal('Pending', '2027-02-02'), deal('Archived', '2026-09-15')];
  it('opens on 2027 at $0, with pending apart', () => {
    show(list());
    expect(els['comm-net-display'].textContent).toBe('$0');
    expect(tile('Total Volume Sold')).toContain('>$0<'); expect(tile('Brokerage Fees')).toContain('>$0<');
    expect(tile('Pending, Not Sold Yet')).toContain('$400,000');
    expect(els['commissions-list'].innerHTML).toContain('(1 record)');
    expect(els['commissions-summary'].innerHTML).not.toContain('(blank)');
  });
  it('2026 and all years are one tap away', () => {
    show(list()); Y.pick(2026);
    expect(tile('Closed Deals')).toContain('>2<'); expect(tile('Pending')).toBe('');
    expect(els['commissions-list'].innerHTML).toContain('(3 records)');
    Y.pick('all'); expect(tile('Closed Deals')).toContain('>2<'); expect(els['commissions-list'].innerHTML).toContain('(4 records)');
  });
  it("last year's tax and HST are still there at filing time", () => {
    show(list()); const el = () => els['comm-setaside'].innerHTML.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    expect(el()).toContain('Set aside so far this year: tax $0 + HST $0');
    Y.pick(2026); expect(el()).toContain('To have set aside for 2026: tax $4,800 + HST $3,000');
  });
  it('and again in 2028, with no change to the code', () => { load('2028-01-01'); expect(Y.year()).toBe(2028); });
  it('the year by year table keeps whole cap years', () => {
    show(list()); Y.pick(2026);
    expect(els['comm-breakdown'].innerHTML).toContain('2025/26'); expect(els['comm-breakdown'].innerHTML).toContain('2026/27');
  });
});

describe('the cap keeps its own year', () => {
  it('January changes nothing, whichever year is picked', () => {
    const list = [deal('Paid', '2026-11-18', 50000), deal('Pending', '2027-02-02', 50000)];
    show(list); const before = JSON.stringify(C.capInfo()); Y.pick(2026);
    expect(JSON.stringify(C.capInfo())).toBe(before);
    expect(C.capInfo()).toMatchObject({ paid: 10000, remaining: 6000, resetDate: '2027-05-01' });
  });
  it('starts again from zero on May 1', () => {
    load('2027-04-30'); show([deal('Paid', '2026-11-18', 90000)]); expect(C.capInfo().remaining).toBe(0);
    load('2027-05-01'); show([deal('Paid', '2026-11-18', 90000)]); expect(C.capInfo()).toMatchObject({ paid: 0, remaining: 16000, resetDate: '2028-05-01' });
  });
  it('warns when slipping past the reset costs money, by the right amount', () => {
    const late = deal('Pending', '2027-04-30'), list = [deal('Paid', '2026-11-18', 90000), late, deal('Pending', '2027-02-02')];
    show(list); const was = late._net, { cost } = C.lateCost(late);
    expect(C.lateCost(list[2])).toBe(null);
    expect(C.resetWarning(C.capInfo())).toContain('take home about');
    late.close_date = '2027-05-03'; C.applyCap(list);
    expect(was - late._net).toBeCloseTo(cost, 2);
  });
  it('stays quiet when slipping would cost nothing', () => { const d = deal('Pending', '2027-04-30'); show([d]); expect(C.lateCost(d)).toBe(null); });
});
