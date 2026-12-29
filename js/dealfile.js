// js/dealfile.js
// On Maxwell's own deal page (Step 10, Part 1):
//   - one line, "Missing for the brokerage file", from the Transaction Room list
//   - in Docs: a switch per document for the private links (off until he turns
//     it on), access details for the inspector, and what a lender sent in
// Needs migration 142 for the Docs parts; without it they simply do not show.
// The rules are tested in tests/unit/dealfile.test.js.

const DealFile = {
  _done: {},      // dealId -> ticked document names
  _lender: {},    // dealId -> number of lender uploads

  // The required documents in the Transaction Room (Pipeline.renderDocs), same
  // names. when: 'closing' ones are only asked for once closing is near.
  REQUIRED: [
    { name: 'Accepted Offer to Purchase', short: 'accepted offer', uploaded: 'accepted_offer' },
    { name: 'Buyer Representation Agreement', short: 'buyer representation agreement', buyOnly: true },
    { name: 'Mortgage Pre-Approval Letter', short: 'pre-approval letter', buyOnly: true },
    { name: 'Deposit Receipt / Proof of Funds', short: 'deposit receipt' },
    { name: 'Home Inspection Report', short: 'inspection report', buyOnly: true, inspection: true },
    { name: 'Inspection Condition Waiver', short: 'inspection waiver', inspection: true },
    { name: 'Title Search / Certificate', short: 'title search', buyOnly: true, when: 'closing' },
    { name: 'Closing Statement / Adjustment Sheet', short: 'closing statement', when: 'closing' },
    { name: 'Final Walkthrough Confirmation', short: 'walkthrough confirmation', buyOnly: true, walkthrough: true, when: 'closing' },
    { name: 'Transfer / Deed of Land', short: 'deed', when: 'closing' },
    { name: 'Home Insurance Binder / Proof', short: 'home insurance', buyOnly: true, when: 'closing' },
  ],
  CLOSING_DAYS: 14,

  today() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },

  missing(d, done, uploadedTypes, today) {
    if (!d || ['Fell Through', 'Withdrawn'].includes(d.stage)) return [];
    const day = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;
    const close = d.closing_date ? String(d.closing_date).slice(0, 10) : null;
    const near = ['Closing', 'Closed', 'Done'].includes(d.stage) || (close && day(close) - day(today) <= DealFile.CLOSING_DAYS);
    const sell = d.deal_side === 'sell';
    // A new build often has no inspection; only ask when one was planned
    const noInspection = d.inspection_skipped || (d.deal_type === 'new_build' && !d.inspection_date);
    return DealFile.REQUIRED.filter(r =>
      !(sell && r.buyOnly) && !(r.inspection && noInspection) && !(r.walkthrough && d.walkthrough_skipped)
      && !(r.when === 'closing' && !near)
      && !(done || []).includes(r.name) && !(r.uploaded && (uploadedTypes || []).includes(r.uploaded)));
  },

  // Built up first, then swapped in, so two loads at once cannot double a count
  async load(deals) {
    const ids = (deals || []).map(d => d.id), done = {}, lender = {};
    if (!ids.length) return;
    const quiet = q => q.then(r => r, () => ({ data: null }));
    const [room, up] = await Promise.all([
      quiet(db.from('deal_room').select('pipeline_id, docs_done').in('pipeline_id', ids)),
      quiet(db.from('lender_uploads').select('pipeline_id').in('pipeline_id', ids)),
    ]);
    (room.data || []).forEach(r => { done[r.pipeline_id] = r.docs_done || []; });
    (up.data || []).forEach(r => { lender[r.pipeline_id] = (lender[r.pipeline_id] || 0) + 1; });
    DealFile._ok = Array.isArray(room.data) && !room.error;
    DealFile._done = done; DealFile._lender = lender;
  },

  // The one line on the deal. If the list could not be read, say nothing
  // rather than call everything missing.
  lineHTML(d) { return `<div data-dealfile="${d.id}">${DealFile.lines(d)}</div>`; },
  refresh(id) {
    const d = (Pipeline.all || []).find(x => x.id === id), el = document.querySelector(`[data-dealfile="${id}"]`);
    if (d && el) el.innerHTML = DealFile.lines(d);
  },
  lines(d) {
    const n = DealFile._lender[d.id] || 0;
    const lender = n ? `<button type="button" onclick="Pipeline.openDocs('${d.id}')" style="${DealFile.LINE}">📥 <strong>From the lender:</strong> ${n} document${n === 1 ? '' : 's'} to review</button>` : '';
    if (!DealFile._ok) return lender;
    const m = DealFile.missing(d, (typeof DealRoom !== 'undefined' && DealRoom._state?.[d.id]?.docs_done) || DealFile._done[d.id], (Pipeline._docsByDeal?.[d.id] || []).map(x => x.doc_type), DealFile.today());
    return lender + (m.length ? `<button type="button" onclick="DealFile.openList('${d.id}')" style="${DealFile.LINE}">🗂 <strong>Missing for the brokerage file:</strong> ${m.map(x => x.short).join(', ')}</button>` : '');
  },
  async openList(id) {
    await Pipeline.openRoom(id);
    const tab = document.querySelectorAll('.room-tab')[2];
    if (tab) Pipeline.roomTab('docs', tab);
  },
  LINE: 'display:block;width:100%;text-align:left;background:none;border:0;padding:6px 0;margin:0 0 6px;font:inherit;font-size:13px;line-height:1.45;color:var(--text2);cursor:pointer;',

  // ── Inside Docs ──────────────────────────────────────────────────────────
  WHO: { client: 'the client', mortgage_broker: 'the mortgage broker', lawyer: 'the lawyer', inspector: 'the inspector' },
  who(roles) {
    const w = (roles || []).map(r => DealFile.WHO[r]).filter(Boolean);
    return w.length < 2 ? (w[0] || 'no one') : `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}`;
  },

  async mount(dealId) {
    const el = document.getElementById('dealfile-extra');
    if (!el) return;
    const [docs, up, deal] = await Promise.all([
      db.from('deal_documents').select('id, doc_type, file_name, visible_to_roles, share_on_link').eq('pipeline_id', dealId),
      db.from('lender_uploads').select('id, file_name, created_at').eq('pipeline_id', dealId).order('created_at', { ascending: false }),
      db.from('pipeline').select('access_notes').eq('id', dealId).maybeSingle(),
    ]);
    if (docs.error || up.error || deal.error || !document.body.contains(el)) return;   // before migration 142
    DealFile._docs = docs.data || [];
    DealFile._docs.forEach(DealFile.drawSwitch);
    el.innerHTML = `
      ${(up.data || []).length ? `<div style="font-size:12px;font-weight:700;color:var(--text2);margin:14px 0 6px;">From the lender (only you see these)</div>
        ${up.data.map(u => `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 10px;background:var(--surface);border:1px solid var(--border);border-radius:8px;margin-bottom:6px;">
          <span style="min-width:0;font-size:13px;overflow-wrap:anywhere;">${App.esc(u.file_name)}<br><small style="color:var(--text2);">${App.fmtDate(DealFile.localDay(u.created_at))}</small></span>
          <button class="btn btn-outline btn-sm" onclick="DealFile.openUpload('${u.id}')">Open</button></div>`).join('')}` : ''}
      <div class="form-group" style="margin-top:14px;"><label class="form-label" for="df-access">Access details for the inspector</label>
        <textarea class="form-input" id="df-access" rows="2" placeholder="Who to call for access, parking, pets">${App.esc(deal.data?.access_notes || '')}</textarea>
        <div style="font-size:12px;color:var(--text2);margin:4px 0 8px;">Shows on the inspector's link only. Please do not put a lockbox code here.</div>
        <button class="btn btn-outline btn-sm" onclick="DealFile.saveAccess('${dealId}')">Save access details</button></div>`;
  },
  localDay(ts) { const d = new Date(ts), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },

  drawSwitch(x) {
    const box = document.querySelector(`[data-share="${x.id}"]`);
    if (!box) return;
    box.innerHTML = `<label style="display:flex;align-items:center;gap:8px;margin-top:6px;font-size:12px;color:var(--text);cursor:pointer;">
      <input type="checkbox" ${x.share_on_link ? 'checked' : ''} onchange="DealFile.setShare('${x.id}', this.checked)" style="width:18px;height:18px;flex-shrink:0;">
      <span>${x.share_on_link ? `<strong>On their links:</strong> ${App.esc(DealFile.who(x.visible_to_roles))} can open it` : 'Not on anyone\'s link'}</span></label>`;
  },

  shareWarning(x) {
    return `Put "${x.file_name || 'this document'}" on the links?\n\nThis lets ${DealFile.who(x.visible_to_roles)} open it.\n\n`
      + (x.doc_type === 'mls_listing' ? 'Check first that this is the client copy, with no private agent notes on it.\n\n' : '')
      + 'Only do this once eXp has said yes in writing to sharing documents this way.';
  },
  async setShare(id, on) {
    const x = (DealFile._docs || []).find(y => y.id === id);
    if (!x) return;
    if (on && !confirm(DealFile.shareWarning(x))) { DealFile.drawSwitch(x); return; }
    const { data, error } = await db.from('deal_documents').update({ share_on_link: on }).eq('id', id).select('id');
    if (error || !data?.length) App.toast('That did not save. Please try again.', 'var(--red)');
    else { x.share_on_link = on; App.toast(on ? 'On their links' : 'Taken off all links', 'var(--green)'); }
    DealFile.drawSwitch(x);
  },
  async saveAccess(dealId) {
    const v = document.getElementById('df-access').value.trim();
    const { data, error } = await db.from('pipeline').update({ access_notes: v || null }).eq('id', dealId).select('id');
    if (error || !data?.length) App.toast('That did not save. Please try again.', 'var(--red)');
    else App.toast('Access details saved', 'var(--green)');
  },
  async openUpload(id) {
    const tab = window.open('', '_blank');
    const { data: u } = await db.from('lender_uploads').select('file_path').eq('id', id).maybeSingle();
    const { data } = u ? await db.storage.from('deal-docs').createSignedUrl(u.file_path, 300) : {};
    if (!data?.signedUrl) { if (tab) tab.close(); App.toast('Could not open that file', 'var(--red)'); return; }
    if (tab) tab.location = data.signedUrl; else location.href = data.signedUrl;
  },
};

if (typeof window !== 'undefined') window.DealFile = DealFile;
