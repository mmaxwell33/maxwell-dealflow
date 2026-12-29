import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
const ctx = {};
runInNewContext(readFileSync('js/dealfile.js', 'utf8') + '\n;this.X = DealFile;', ctx);
const F = ctx.X, T = '2027-03-10';
const names = (d, done = [], up = []) => Array.from(F.missing({ stage: 'Conditions', deal_side: 'buy', deal_type: 'existing_home', closing_date: '2027-06-30', ...d }, done, up, T), x => x.short);

describe('missing for the brokerage file', () => {
  it('uses the same required list as the Transaction Room', () => {
    const src = readFileSync('js/offers.js', 'utf8');
    const room = [...src.matchAll(/\{ name: '([^']+)',\s*req: true/g)].map(m => m[1]);
    expect(Array.from(F.REQUIRED, r => r.name)).toEqual(room);
  });
  it('drops what is ticked or already uploaded', () => {
    expect(names({})).toContain('accepted offer');
    expect(names({}, [], ['accepted_offer'])).not.toContain('accepted offer');
    expect(names({}, ['Home Inspection Report'])).not.toContain('inspection report');
  });
  it('closing papers are only asked for near closing', () => {
    expect(names({})).not.toContain('deed');
    expect(names({ closing_date: '2027-03-24' })).toContain('deed');
    expect(names({ closing_date: '2027-03-25' })).not.toContain('deed');
    expect(names({ stage: 'Closed' })).toContain('deed');
  });
  it('only asks for what applies', () => {
    expect(names({ inspection_skipped: true }).join()).not.toMatch(/inspection/);
    expect(names({ deal_type: 'new_build' }).join()).not.toMatch(/inspection/);
    expect(names({ deal_side: 'sell' })).not.toContain('pre-approval letter');
    expect(names({ stage: 'Fell Through' })).toEqual([]);
  });
  it('turning a document on names who gets it and asks for the eXp yes', () => {
    const w = F.shareWarning({ file_name: 'a.pdf', doc_type: 'mls_listing', visible_to_roles: ['lawyer', 'inspector'] });
    expect(w).toMatch(/the lawyer and the inspector/); expect(w).toMatch(/eXp has said yes in writing/); expect(w).toMatch(/client copy/);
  });
});

it('two loads at the same moment do not double the lender count', async () => {
  const rows = { deal_room: [], lender_uploads: [{ pipeline_id: 'a' }] };
  ctx.db = { from: t => ({ select: () => ({ in: async () => ({ data: rows[t] }) }) }) };
  await Promise.all([F.load([{ id: 'a' }]), F.load([{ id: 'a' }])]);
  expect(F._lender.a).toBe(1);
});
