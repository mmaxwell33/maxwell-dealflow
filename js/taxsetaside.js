// Maxwell DealFlow CRM: "Set aside so far this year" on Commissions
//
// One line at the top of the Commissions screen:
//   Set aside so far this year: tax $X + HST $Y
//   Estimate, confirm with your accountant.
//
// "This year" is the CRA tax year, January to December, NOT the eXp cap year.
// It counts commissions that closed this year up to today. Fallen-through
// (Archived) deals and future closings are left out.
//   HST $Y = HST collected on those commissions.
//   tax $X = rate x (commission minus the brokerage fee), never below zero.
//            The fee is the cap-allocated one (Commission.feeOf), so a capped
//            deal is taxed on what was actually kept.
// The rate is agents.tax_set_aside_pct (migration 131), 30% when not set.
//
// Dates are plain local YYYY-MM-DD strings (Commission.ymd / Commission.today),
// never UTC instants. yearTotals is pure so the tests run it unchanged.

const TaxSetAside = {
  DEFAULT_PCT: 30,
  MAX_PCT: 60,

  // The agent's rate, or 30% when missing or not a sensible number.
  pctFor(agent) {
    const n = Number(agent && agent.tax_set_aside_pct);
    return (agent && agent.tax_set_aside_pct != null && Number.isFinite(n) && n >= 0 && n <= TaxSetAside.MAX_PCT)
      ? n : TaxSetAside.DEFAULT_PCT;
  },

  // list: commission rows. opts: { today: 'YYYY-MM-DD', pct, feeOf(c), statusOf(c) }
  // Returns { year, pct, count, hst, taxable, tax }.
  yearTotals(list, opts) {
    const today = String(opts.today || '').slice(0, 10);
    const year = today.slice(0, 4);
    const pct = Number(opts.pct) || 0;
    const feeOf = opts.feeOf || (c => Number(c.brokerage_fees) || 0);
    const statusOf = opts.statusOf || (c => c.status);
    let count = 0, hst = 0, taxable = 0;
    for (const c of list || []) {
      const d = String(c.close_date || '').slice(0, 10);
      if (!d || d.slice(0, 4) !== year || d > today) continue;
      if (statusOf(c) === 'Archived') continue;
      count += 1;
      hst += Number(c.hst_collected) || 0;
      taxable += Math.max(0, (Number(c.gross_commission) || 0) - (Number(feeOf(c)) || 0));
    }
    const round = n => Math.round(n * 100) / 100;
    return { year, pct, count, hst: round(hst), taxable: round(taxable), tax: round(taxable * pct / 100) };
  },

  // Draw the line into #comm-setaside. Called from Commission.renderSummary.
  render(list) {
    const el = document.getElementById('comm-setaside');
    if (!el || typeof Commission === 'undefined') return;
    // A past year picked on this screen (js/dealyear.js) shows that whole year,
    // so last year's figures are there at filing time.
    const picked = typeof DealYear !== 'undefined' ? DealYear.year() : 'all', now = Commission.today(), past = picked !== 'all' && String(picked) < now.slice(0, 4);
    const t = TaxSetAside.yearTotals(list, {
      today: past ? `${picked}-12-31` : now,
      pct: TaxSetAside.pctFor(currentAgent),
      feeOf: c => Commission.feeOf(c),
      statusOf: c => Commission.statusFrom(c),
    });
    const m = n => n > 0.005 ? Commission.money(n) : '$0';
    el.innerHTML = `
      <div style="display:flex;align-items:baseline;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div style="font-size:14px;font-weight:700;color:var(--text1);">
          ${past ? `To have set aside for ${t.year}` : 'Set aside so far this year'}: tax <span style="color:var(--yellow);">${m(t.tax)}</span>
          + HST <span style="color:var(--yellow);">${m(t.hst)}</span>
        </div>
        <button type="button" onclick="TaxSetAside.openRate()" title="Change the income tax rate"
          style="background:none;border:none;color:var(--accent2);font-size:12px;cursor:pointer;padding:0;">
          Tax at ${t.pct}% · Change
        </button>
      </div>
      <div style="font-size:11.5px;color:var(--text2);margin-top:4px;line-height:1.5;">
        Estimate, confirm with your accountant. ${t.year}, January to December, ${t.count} closed deal${t.count === 1 ? '' : 's'}${past ? '' : ' so far'}.
      </div>`;
  },

  openRate() {
    const pct = TaxSetAside.pctFor(currentAgent);
    App.openModal(`
      <div class="modal-title">Income tax set-aside rate</div>
      <div style="font-size:13px;color:var(--text2);line-height:1.55;margin-bottom:12px;">
        The share of each commission (after the brokerage fee) to put aside for income tax and CPP.
        30% is a common rule of thumb for self-employed agents in Newfoundland. Use the figure your accountant gives you.
      </div>
      <div class="form-group">
        <label class="form-label" for="tsa-pct">Rate (%)</label>
        <input class="form-input" id="tsa-pct" type="number" min="0" max="${TaxSetAside.MAX_PCT}" step="0.5" value="${pct}">
      </div>
      <button class="btn btn-primary btn-block" onclick="TaxSetAside.saveRate()">Save</button>
      <div id="tsa-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>`);
  },

  async saveRate() {
    const msg = document.getElementById('tsa-msg');
    const val = parseFloat(document.getElementById('tsa-pct')?.value);
    if (!Number.isFinite(val) || val < 0 || val > TaxSetAside.MAX_PCT) {
      if (msg) { msg.style.color = 'var(--red)'; msg.textContent = `Enter a rate from 0 to ${TaxSetAside.MAX_PCT}.`; }
      return;
    }
    const { error } = await db.from('agents').update({ tax_set_aside_pct: val }).eq('id', currentAgent.id);
    if (error) {
      const missing = /tax_set_aside_pct/.test(error.message || '');
      if (msg) {
        msg.style.color = 'var(--red)';
        msg.textContent = missing
          ? 'Could not save: migration 131 has not been applied to the database yet.'
          : 'Could not save: ' + error.message;
      }
      return;
    }
    currentAgent.tax_set_aside_pct = val;
    App.closeModal();
    TaxSetAside.render(Commission.all);
    App.toast('✅ Tax rate saved');
  },
};
