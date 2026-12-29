// js/expenses.js
// Expenses tab on the Commissions screen (Step 5). Not a new main screen.
//
//   - Check Gmail: runs the scan-receipts function (read-only Gmail) on tap.
//   - To review: suggested expenses as cards with Log / Dismiss; tap the
//     category to change it. Nothing is counted until Maxwell taps Log.
//   - Add receipt: a photo or PDF of a paper receipt, read by the same
//     claude-chat reader the APS / MLS readers use, into a card to check.
//   - Add cash expense: a short form.
//   - This year by category, and one Export (CSV + zip of the receipts) for
//     the accountant.
//
// Receipts are kept in the PRIVATE 'receipts' bucket under the agent's own
// folder (migration 135). The pure rules (top half) are unit tested in
// tests/unit/expenses.test.js.

const Expenses = {
  // Must match migration 141 and scan-receipts/receiptrules.js
  CATEGORIES: ['brokerage_fees', 'dues_licence', 'marketing', 'client_gifts', 'client_entertainment', 'meals',
    'vehicle', 'phone_internet', 'software', 'other'],
  LABELS: {
    brokerage_fees: 'Brokerage fees', dues_licence: 'Dues and licence', marketing: 'Marketing',
    client_gifts: 'Client gifts', client_entertainment: 'Client entertainment', meals: 'Meals', vehicle: 'Vehicle', phone_internet: 'Phone and internet',
    software: 'Software', other: 'Other',
  },
  MODEL: 'claude-opus-5',
  JSZIP: 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',

  // ── Pure rules ────────────────────────────────────────────────────────────
  label(cat) { return Expenses.LABELS[cat] || 'Other'; },

  // Amount typed or read: "$1,234.50" -> 1234.5; null when not a plain amount
  amount(v) {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
    const s = String(v ?? '').replace(/(CAD|C\$|\$|\s)/gi, '');
    if (!/^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(s)) return null;
    return Math.round(Number(s.replace(/,/g, '')) * 100) / 100;
  },

  // Logged expenses in a calendar year, by category, in the category order.
  // Returns { year, rows: [{ category, label, amount, hst, count }], total, hst, count }
  yearTotals(list, year) {
    const y = String(year);
    const by = {};
    let total = 0, hst = 0, count = 0;
    for (const e of list || []) {
      if (e.status !== 'logged' || String(e.expense_date || '').slice(0, 4) !== y) continue;
      const cat = Expenses.CATEGORIES.includes(e.category) ? e.category : 'other';
      const b = by[cat] || (by[cat] = { category: cat, label: Expenses.label(cat), amount: 0, hst: 0, count: 0 });
      b.amount += Number(e.amount) || 0; b.hst += Number(e.hst_paid) || 0; b.count += 1;
      total += Number(e.amount) || 0; hst += Number(e.hst_paid) || 0; count += 1;
    }
    const r2 = n => Math.round(n * 100) / 100;
    const rows = Expenses.CATEGORIES.filter(c => by[c]).map(c => ({ ...by[c], amount: r2(by[c].amount), hst: r2(by[c].hst) }));
    return { year: y, rows, total: r2(total), hst: r2(hst), count };
  },

  // A tidy, unique file name for a receipt inside the export zip
  zipName(e, used) {
    const clean = s => String(s || '').replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
    const ext = (String(e.receipt_name || e.receipt_path || '').match(/\.(pdf|jpe?g|png|webp|heic)$/i) || ['', 'pdf'])[1].toLowerCase();
    const base = [e.expense_date || 'undated', clean(e.vendor) || 'receipt', (Number(e.amount) || 0).toFixed(2)].join('_');
    let name = `${base}.${ext}`, i = 2;
    while (used && used.has(name)) name = `${base}_${i++}.${ext}`;
    if (used) used.add(name);
    return name;
  },

  // CSV for the accountant. Quotes any field with a comma, quote or line break.
  toCsv(list, names) {
    const q = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const head = ['Date', 'Vendor', 'Category', 'Amount', 'HST paid', 'Source', 'Receipt file', 'Note'];
    const lines = (list || []).map((e, i) => [
      e.expense_date || '', e.vendor || '', Expenses.label(e.category),
      (Number(e.amount) || 0).toFixed(2), (Number(e.hst_paid) || 0).toFixed(2),
      { gmail: 'Gmail', upload: 'Photo or PDF', manual: 'Cash' }[e.source] || '',
      (names && names[i]) || '', e.note || '',
    ].map(q).join(','));
    return [head.join(','), ...lines].join('\r\n') + '\r\n';
  },

  // ── State ─────────────────────────────────────────────────────────────────
  all: [],
  year: null,
  _hidden: null,

  esc(s) { return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); },
  money(n) { return '$' + (Number(n) || 0).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); },
  today() { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`; },

  // ── Tab switch on Commissions ─────────────────────────────────────────────
  // Earnings is everything already on the screen; Expenses is #comm-expenses.
  showTab(which) {
    const screen = document.getElementById('screen-commissions');
    const box = document.getElementById('comm-expenses');
    if (!screen || !box) return;
    document.querySelectorAll('#comm-tabs .op-chip').forEach(b => b.classList.toggle('on', b.dataset.tab === which));
    const others = [...screen.children].filter(ch => ch.id !== 'comm-tabs' && ch.id !== 'comm-expenses');
    if (which === 'expenses') {
      others.forEach(ch => { if (ch.style.display !== 'none') { ch.dataset.expHide = '1'; ch.style.display = 'none'; } });
      box.style.display = '';
      Expenses.load();
    } else {
      box.style.display = 'none';
      others.forEach(ch => { if (ch.dataset.expHide) { ch.style.display = ''; delete ch.dataset.expHide; } });
    }
  },

  async load() {
    if (!currentAgent?.id) return;
    Expenses.year = Expenses.year || new Date().getFullYear();
    const { data, error } = await db.from('expenses').select('*').eq('agent_id', currentAgent.id)
      .neq('status', 'dismissed').order('expense_date', { ascending: false });
    if (error) {
      document.getElementById('comm-expenses').innerHTML = `<div class="card" style="font-size:13px;color:var(--text2);">Expenses need migration 135 in the database first.</div>`;
      return;
    }
    Expenses.all = data || [];
    Expenses.render();
  },

  // ── Render ────────────────────────────────────────────────────────────────
  render() {
    const el = document.getElementById('comm-expenses');
    if (!el) return;
    const e = Expenses.esc, m = Expenses.money;
    const t = Expenses.yearTotals(Expenses.all, Expenses.year);
    const review = Expenses.all.filter(x => x.status === 'suggested');
    const logged = Expenses.all.filter(x => x.status === 'logged' && String(x.expense_date || '').slice(0, 4) === String(Expenses.year));
    const thisYear = new Date().getFullYear();
    const catSelect = (x) => `<select class="form-input form-select exp-cat" onchange="Expenses.setCategory('${e(x.id)}', this.value)" aria-label="Category">
        ${Expenses.CATEGORIES.map(c => `<option value="${c}" ${c === x.category ? 'selected' : ''}>${Expenses.label(c)}</option>`).join('')}</select>`;
    const receipt = (x) => x.receipt_path ? `<a href="#" onclick="event.preventDefault();Expenses.openReceipt('${e(x.id)}')">Receipt</a>` : '';
    el.innerHTML = `
      <div class="card" style="margin-bottom:14px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div style="font-size:15px;font-weight:800;color:var(--text1);">Expenses
            <select class="form-input form-select" style="display:inline-block;width:auto;margin-left:6px;padding:4px 28px 4px 8px;" onchange="Expenses.year=+this.value;Expenses.render()">
              ${[thisYear, thisYear - 1].map(y => `<option value="${y}" ${y === +Expenses.year ? 'selected' : ''}>${y}</option>`).join('')}
            </select></div>
          <button class="btn btn-outline btn-sm" onclick="Expenses.exportYear()" ${t.count ? '' : 'disabled'}>⬇️ Export for accountant</button>
        </div>
        ${t.count ? `
          <div class="exp-totals">
            ${t.rows.map(r => `<div><span>${e(r.label)}</span><strong>${m(r.amount)}</strong></div>`).join('')}
            <div class="exp-total"><span>Total, ${t.count} expense${t.count === 1 ? '' : 's'}</span><strong>${m(t.total)}</strong></div>
            <div><span>HST paid on these</span><strong>${m(t.hst)}</strong></div>
          </div>
          <div class="op-sub" style="margin-top:6px;">Logged expenses only. Estimate, confirm with your accountant.</div>`
          : `<div class="op-sub" style="margin-top:8px;">No logged expenses for ${e(t.year)} yet.</div>`}
      </div>

      <div class="exp-actions">
        <button class="btn btn-primary btn-sm" id="exp-scan-btn" onclick="Expenses.scanGmail()">📥 Check Gmail for receipts</button>
        <button class="btn btn-outline btn-sm" onclick="document.getElementById('exp-file').click()">📷 Add receipt</button>
        <button class="btn btn-outline btn-sm" onclick="Expenses.openManual()">✏️ Add cash expense</button>
        <input type="file" id="exp-file" accept="application/pdf,image/jpeg,image/png,image/webp" style="display:none" onchange="Expenses.addReceipt(this)">
      </div>
      <div id="exp-msg" class="op-sub" style="margin:6px 0 12px;">Gmail is only read, never changed. Last 60 days, 25 emails a check.</div>

      <div class="op-label">To review${review.length ? ` (${review.length})` : ''}</div>
      ${review.length ? review.map(x => `
        <div class="exp-card">
          <div class="exp-top"><strong>${e(x.vendor || 'Unknown vendor')}</strong><span>${m(x.amount)}</span></div>
          <div class="op-sub">${x.expense_date ? e(x.expense_date) : 'No date'} · HST ${m(x.hst_paid)} · ${{ gmail: 'From Gmail', upload: 'From a photo or PDF', manual: 'Cash' }[x.source] || ''} ${receipt(x)}${x.note ? ` · ${e(x.note)}` : ''}</div>
          <div class="exp-row">${catSelect(x)}
            <button class="btn btn-primary btn-sm" onclick="Expenses.setStatus('${e(x.id)}','logged')">Log</button>
            <button class="btn btn-outline btn-sm" onclick="Expenses.setStatus('${e(x.id)}','dismissed')">Dismiss</button></div>
        </div>`).join('') : `<div class="op-sub" style="margin-bottom:12px;">Nothing to review.</div>`}

      ${logged.length ? `
        <details class="card" style="margin-top:10px;">
          <summary style="cursor:pointer;font-weight:700;color:var(--text1);">Logged in ${e(Expenses.year)} (${logged.length})</summary>
          ${logged.map(x => `
            <div class="exp-logged">
              <div><strong>${e(x.vendor || 'Unknown vendor')}</strong><div class="op-sub">${e(x.expense_date || '')} · HST ${m(x.hst_paid)} ${receipt(x)}</div></div>
              ${catSelect(x)}
              <span style="font-weight:700;">${m(x.amount)}</span>
              <button class="btn btn-outline btn-sm" title="Move back to review" onclick="Expenses.setStatus('${e(x.id)}','suggested')">Undo</button>
            </div>`).join('')}
        </details>` : ''}`;
  },

  msg(text, color) {
    const el = document.getElementById('exp-msg');
    if (el) { el.style.color = color || 'var(--text2)'; el.textContent = text; }
  },

  // ── Actions ───────────────────────────────────────────────────────────────
  async setStatus(id, status) {
    const { error } = await db.from('expenses').update({ status, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) { App.toast('Could not save: ' + error.message, 'var(--red)'); return; }
    if (status === 'dismissed') Expenses.all = Expenses.all.filter(x => x.id !== id);
    else { const x = Expenses.all.find(r => r.id === id); if (x) x.status = status; }
    Expenses.render();
  },

  async setCategory(id, category) {
    const { error } = await db.from('expenses').update({ category, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) { App.toast('Could not save: ' + error.message, 'var(--red)'); return; }
    const x = Expenses.all.find(r => r.id === id); if (x) x.category = category;
    Expenses.render();
  },

  async scanGmail() {
    const btn = document.getElementById('exp-scan-btn');
    if (btn) btn.disabled = true;
    Expenses.msg('Checking Gmail for receipts. This can take a minute.');
    try {
      const { data, error } = await db.functions.invoke('scan-receipts', { body: {} });
      if (error) {
        let why = '';
        try { why = (await error.context?.json?.())?.error || ''; } catch (_) { /* keep generic */ }
        throw new Error(why || error.message || 'Check failed');
      }
      if (data?.error) throw new Error(data.error);
      Expenses.msg(data.found ? `Found ${data.found} new receipt${data.found === 1 ? '' : 's'} to review.`
        : data.checked ? `Checked ${data.checked} new email${data.checked === 1 ? '' : 's'}. No new receipts.`
        : 'No new receipt emails since the last check.', data.found ? 'var(--green)' : undefined);
      await Expenses.load();
      if (data.found) Expenses.msg(`Found ${data.found} new receipt${data.found === 1 ? '' : 's'} to review.`, 'var(--green)');
    } catch (e) {
      Expenses.msg('Could not check Gmail: ' + (e.message || e), 'var(--red)');
    } finally {
      const b = document.getElementById('exp-scan-btn'); if (b) b.disabled = false;
    }
  },

  async _toB64(file) {
    return new Promise((res, rej) => {
      const r = new FileReader();
      r.onload = () => res(String(r.result).split(',')[1] || '');
      r.onerror = rej;
      r.readAsDataURL(file);
    });
  },

  // A paper receipt: store the file, read it, and add a card to review
  // preset: { category, event_id } when it comes from an event card
  async addReceipt(input, preset = {}) {
    const file = input?.files?.[0];
    if (input) input.value = '';
    if (!file) return;
    const isPdf = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name);
    if (!isPdf && !/^image\/(jpeg|png|webp)$/.test(file.type)) { Expenses.msg('Choose a PDF or a JPEG / PNG photo. iPhone HEIC photos: export as JPEG first.', 'var(--yellow)'); return; }
    if (file.size > 15 * 1024 * 1024) { Expenses.msg(`${file.name} is over 15 MB.`, 'var(--red)'); return; }
    Expenses.msg('Reading the receipt...');
    const user = await App.getAuthUser();
    const folder = user?.id || currentAgent.id;
    const path = `${folder}/upload/${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const { error: upErr } = await db.storage.from('receipts').upload(path, file);
    if (upErr) { Expenses.msg('Could not save the file: ' + upErr.message, 'var(--red)'); return; }
    let read = {};
    try {
      const b64 = await Expenses._toB64(file);
      const source = isPdf
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } }
        : { type: 'image', source: { type: 'base64', media_type: file.type, data: b64 } };
      const { data, error } = await db.functions.invoke('claude-chat', {
        body: {
          model: Expenses.MODEL, max_tokens: 2000,
          system: 'You read receipts for a real estate agent in Newfoundland, Canada. Read only what the receipt says. Never guess an amount.',
          output_config: { effort: 'low', format: { type: 'json_schema', schema: Expenses.READ_SCHEMA } },
          messages: [{ role: 'user', content: [source, { type: 'text', text: 'Read this receipt.' }] }],
        },
      });
      if (!error && data?.text) read = JSON.parse(data.text);
    } catch (_) { read = {}; }
    const amount = Expenses.amount(read.total);
    const hst = Expenses.amount(read.hst);
    const row = {
      agent_id: currentAgent.id, source: 'upload', status: 'suggested',
      vendor: String(read.vendor || '').trim().slice(0, 120) || null,
      expense_date: /^\d{4}-\d{2}-\d{2}$/.test(read.date || '') ? read.date : Expenses.today(),
      amount, hst_paid: hst !== null && amount !== null && hst <= amount ? hst : 0,
      category: Expenses.CATEGORIES.includes(read.category) ? read.category : 'other',
      note: String(read.note || '').trim().slice(0, 200) || null,
      receipt_path: path, receipt_name: file.name, ...preset,
    };
    const { error } = await db.from('expenses').insert(row);
    if (error) { Expenses.msg('Could not add it: ' + error.message, 'var(--red)'); return; }
    Expenses.msg(amount === null ? 'Added. The amount could not be read, so check it in the card.' : 'Added to review. Check the amount and tap Log.', amount === null ? 'var(--yellow)' : 'var(--green)');
    await Expenses.load();
  },

  // Same fields as the Gmail reader, minus is_receipt
  READ_SCHEMA: {
    type: 'object',
    properties: {
      vendor: { type: 'string', description: 'Business that was paid. Empty if unclear.' },
      date: { type: 'string', description: 'Purchase date, YYYY-MM-DD. Empty if not shown.' },
      total: { type: 'string', description: 'Total paid including tax, digits and decimal point only. Empty if not shown.' },
      hst: { type: 'string', description: 'HST or GST/HST shown, digits only. Empty if none.' },
      category: { type: 'string', enum: ['brokerage_fees', 'dues_licence', 'marketing', 'client_gifts', 'client_entertainment', 'meals', 'vehicle', 'phone_internet', 'software', 'other'] },
      note: { type: 'string', description: 'One short line of what was bought. Empty if unclear.' },
    },
    required: ['vendor', 'date', 'total', 'hst', 'category', 'note'],
    additionalProperties: false,
  },

  openManual() {
    const opts = Expenses.CATEGORIES.map(c => `<option value="${c}">${Expenses.label(c)}</option>`).join('');
    App.openModal(`
      <div class="modal-title">Add cash expense</div>
      <div class="op-grid">
        <label>Date<input class="form-input" id="exm-date" type="date" value="${Expenses.today()}"></label>
        <label>Category<select class="form-input form-select" id="exm-cat">${opts}</select></label>
        <label style="grid-column:1/-1;">Vendor<input class="form-input" id="exm-vendor" maxlength="120" placeholder="Who you paid"></label>
        <label>Amount $<input class="form-input" id="exm-amount" inputmode="decimal" placeholder="0.00"></label>
        <label>HST $<input class="form-input" id="exm-hst" inputmode="decimal" placeholder="0.00"></label>
      </div>
      <button class="btn btn-primary btn-block" style="margin-top:12px;" onclick="Expenses.saveManual()">Log expense</button>
      <div id="exm-msg" style="text-align:center;margin-top:8px;font-size:13px;"></div>`);
  },

  async saveManual() {
    const g = id => document.getElementById(id)?.value;
    const amount = Expenses.amount(g('exm-amount'));
    const hst = g('exm-hst') ? Expenses.amount(g('exm-hst')) : 0;
    const m = document.getElementById('exm-msg');
    if (amount === null || amount <= 0) { m.style.color = 'var(--red)'; m.textContent = 'Enter the amount, like 24.99.'; return; }
    if (hst === null || hst > amount) { m.style.color = 'var(--red)'; m.textContent = 'HST must be a plain amount no larger than the total.'; return; }
    const { error } = await db.from('expenses').insert({
      agent_id: currentAgent.id, source: 'manual', status: 'logged',
      expense_date: g('exm-date') || Expenses.today(), vendor: String(g('exm-vendor') || '').trim() || null,
      amount, hst_paid: hst, category: g('exm-cat') || 'other',
    });
    if (error) { m.style.color = 'var(--red)'; m.textContent = 'Could not save: ' + error.message; return; }
    App.closeModal();
    App.toast('✅ Expense logged');
    Expenses.load();
  },

  async openReceipt(id) {
    const x = Expenses.all.find(r => r.id === id);
    if (!x?.receipt_path) return;
    const { data, error } = await db.storage.from('receipts').createSignedUrl(x.receipt_path, 300);
    if (error || !data?.signedUrl) { App.toast('Could not open the receipt', 'var(--red)'); return; }
    window.open(data.signedUrl, '_blank', 'noopener');
  },

  async _jszip() {
    if (window.JSZip) return window.JSZip;
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = Expenses.JSZIP; s.onload = res; s.onerror = () => rej(new Error('Zip tool did not load'));
      document.head.appendChild(s);
    });
    return window.JSZip;
  },

  // CSV of the year's logged expenses plus their receipt files, in one zip
  async exportYear() {
    const year = String(Expenses.year);
    const list = Expenses.all.filter(x => x.status === 'logged' && String(x.expense_date || '').slice(0, 4) === year)
      .sort((a, b) => String(a.expense_date).localeCompare(String(b.expense_date)));
    if (!list.length) return;
    Expenses.msg('Preparing the export...');
    try {
      const JSZip = await Expenses._jszip();
      const zip = new JSZip();
      const used = new Set();
      const names = list.map(x => x.receipt_path ? Expenses.zipName(x, used) : '');
      zip.file(`expenses-${year}.csv`, Expenses.toCsv(list, names));
      let missing = 0;
      for (let i = 0; i < list.length; i++) {
        if (!list[i].receipt_path) continue;
        const { data, error } = await db.storage.from('receipts').download(list[i].receipt_path);
        if (error || !data) { missing += 1; continue; }
        zip.file(`receipts/${names[i]}`, data);
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `DealFlow-expenses-${year}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      Expenses.msg(missing ? `Exported. ${missing} receipt file${missing === 1 ? '' : 's'} could not be added.` : 'Exported: the CSV and receipts are in the zip.', missing ? 'var(--yellow)' : 'var(--green)');
    } catch (e) {
      Expenses.msg('Export failed: ' + (e.message || e), 'var(--red)');
    }
  },
};

if (typeof window !== 'undefined') window.Expenses = Expenses;
