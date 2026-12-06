// Maxwell DealFlow CRM — Welcome Home package
//
// What Maxwell hands a buyer on closing day: one printed package and the same
// thing emailed as a PDF. Built from what the app already knows about the deal
// and the client, plus the few details only Maxwell can fill in.
//
//   From the app → client names (and co-buyer), address, postal code, closing
//                  date, MLS #, lawyer / broker / inspector, Maxwell's contact.
//   From Maxwell → shut-off locations, filter size, mailbox, garbage day,
//                  codes, things to watch, a personal note, and documents to
//                  include (house plan, survey, MLS sheet, manuals).
//   Prep list    → Maxwell's own "collect before closing day" ticks.
//
//   📄 Make PDF       → the guide (html2pdf) with the chosen PDF / JPG / PNG
//                       documents appended (pdf-lib), opened to print or save.
//   📧 Email client   → the same PDF, queued in Approvals. Never sent directly.
//
// Requires migration 139. Without it the modal says so and nothing else breaks.
// Pure helpers (postalCode, municipality, guideHTML...) take plain data so they
// can be tested without a browser.

const WelcomeHome = {

  PDFLIB: 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
  MAX_EMAIL_BYTES: 20 * 1024 * 1024,   // Gmail allows 25 MB; leave room for encoding

  // Maxwell's checklist: things to collect before closing day. [key, label]
  PREP: [
    ['keys',     'All keys from the listing agent: doors, mailbox, garage remotes, sheds'],
    ['mls',      'MLS listing sheet (added to the package automatically when it is on file)'],
    ['plan',     'House plan, floor plan or survey uploaded'],
    ['manuals',  'Appliance manuals and warranties from the sellers'],
    ['codes',    'Alarm and garage door codes from the sellers'],
    ['shutoffs', 'Location of the water shut-off, electrical panel and heating system'],
    ['heat',     'Heating type and the oil or propane company the sellers used'],
    ['garbage',  'Garbage and recycling day for the street'],
    ['watch',    'Things to watch from the inspection and walkthrough written up'],
    ['gift',     'Closing gift ready'],
  ],

  // Details form. [key, label, placeholder, kind]
  FIELDS: [
    ['water',    'Main water shut-off',              'e.g. Basement, behind the furnace', 'text'],
    ['panel',    'Electrical panel',                 'e.g. Basement laundry room', 'text'],
    ['heat',     'Heating system',                   'e.g. Oil furnace, tank in the basement; electric baseboards upstairs', 'text'],
    ['fuel',     'Oil / propane company',            'Company name and phone, if the home uses oil or propane', 'text'],
    ['filter',   'Furnace filter size',              'e.g. 16 x 25 x 1', 'text'],
    ['hotwater', 'Hot water tank',                   'e.g. Electric, 2019, basement. Owned or rented', 'text'],
    ['sump',     'Sump pump',                        'Location, or leave blank if none', 'text'],
    ['mailbox',  'Mailbox',                          'e.g. Community mailbox at the corner, box 12', 'text'],
    ['garbage',  'Garbage and recycling day',        'e.g. Garbage every Tuesday, recycling every second Tuesday', 'text'],
    ['town',     'Town or city office phone',        'Filled in for St. John\'s. Add it for other towns', 'text'],
    ['internet', 'Internet / phone providers in the area', 'e.g. Bell Aliant, Rogers, Eastlink', 'text'],
    ['codes',    'Alarm and garage codes',           'Goes in the client package only, nowhere else in the app', 'text'],
    ['watch',    'Things to watch out for',          'One per line. e.g. Clean the gutters on the north side each fall', 'area'],
    ['note',     'Your personal note to them',       'A few lines from you. Leave blank for the standard note', 'area'],
  ],

  // Verified December 2026 on each organisation's own site.
  NUMBERS: [
    ['Emergency (police, fire, ambulance)', '911'],
    ['HealthLine (nurse advice, 24 hours)', '811 (or 1-888-709-2929)'],
    ['Newfoundland Power (island electricity)', '1-800-663-2802'],
    ['NL Hydro (Labrador and some rural areas)', '1-888-737-1296'],
    ['MCP (health card address change)', '709-758-1600 or 1-866-449-4459'],
    ['Canada Revenue Agency', '1-800-959-8281'],
  ],

  SEASONS: [
    ['Every month', ['Check the furnace filter and change it when dirty', 'Test smoke and carbon monoxide alarms', 'Run water in any sink or shower you do not use often']],
    ['Fall',   ['Clean the gutters and downspouts', 'Have the furnace or heat pump serviced', 'Turn off and drain outdoor taps before the first frost', 'Book chimney cleaning if you have a wood stove or fireplace']],
    ['Winter', ['Keep vents, the oil tank fill pipe and exits clear of snow', 'Watch for ice building up along the roof edge', 'Keep the home heated if you travel, so pipes do not freeze', 'Keep a flashlight and batteries handy for power outages']],
    ['Spring', ['Test the sump pump before the snow melts', 'Check the roof and siding for winter damage', 'Make sure the ground slopes away from the foundation', 'Clean the dryer vent all the way to the outside']],
    ['Summer', ['Touch up exterior paint and caulking around windows', 'Check the deck and steps for loose boards', 'Trim trees and shrubs back from the house', 'Replace smoke alarm batteries if they are not hardwired']],
  ],

  FIRST_WEEK: [
    'Change or rekey the exterior locks',
    'Test every smoke and carbon monoxide alarm',
    'Find the water shut-off and the electrical panel so you can reach them quickly',
    'Confirm your electricity, internet and heating fuel accounts are in your name',
    'Check that your mail forwarding has started and your mailbox key works',
    'Put the garbage and recycling day in your phone calendar',
    'Photograph each room and the serial numbers of major appliances for your insurance records',
  ],

  ADDRESS_LIST: [
    ['Canada Post mail forwarding', 'canadapost.ca/mailforwarding'],
    ['Driver\'s licence and vehicle registration', 'MyGovNL at my.gov.nl.ca'],
    ['MCP health card', 'MyGovNL, or call 709-758-1600'],
    ['Canada Revenue Agency', 'CRA My Account, or call 1-800-959-8281'],
    ['Elections Canada voter registration', 'elections.ca'],
    ['Your bank, credit cards and employer', ''],
    ['Car and life insurance, phone, subscriptions', ''],
    ['Doctor, dentist, pharmacy and children\'s schools', ''],
  ],

  // ── Pure helpers ──────────────────────────────────────────────────────────
  esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  },

  postalCode(address) {
    const m = String(address || '').toUpperCase().match(/\b([ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z])\s?(\d[ABCEGHJ-NPRSTV-Z]\d)\b/);
    return m ? `${m[1]} ${m[2]}` : '';
  },

  // Only St. John's has a number filled in for it. Every other town is left to
  // Maxwell, so the package never prints a wrong number.
  municipality(address) {
    const a = String(address || '').toLowerCase().replace(/\s+/g, ' ');
    if (/st\.? ?john'?s\b/.test(a)) return { name: "City of St. John's", phone: "311 or 709-754-2489 (Access St. John's)" };
    return null;
  },

  firstNames(clientName, coBuyerName) {
    const f = n => String(n || '').trim().split(/\s+/)[0] || '';
    const a = f(clientName), b = f(coBuyerName);
    return a && b && a !== b ? `${a} and ${b}` : (a || 'there');
  },

  fmtLong(d) {
    if (!d) return '';
    const s = String(d).slice(0, 10);
    const dt = new Date(s + 'T12:00:00');
    if (isNaN(dt)) return '';
    return dt.toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  },

  lines(text) {
    return String(text || '').split(/\r?\n/).map(s => s.replace(/^[\s•\-*]+/, '').trim()).filter(Boolean);
  },

  // The guide as a self-contained HTML fragment (fixed 794px wide = A4 at 96dpi).
  // data: { clientName, coBuyerName, address, closingDate, mlsNumber, info, team:[{role,name,phone,email}], docs:[names], agent:{name,role,phone,email,website} }
  guideHTML(data) {
    const W = WelcomeHome, e = W.esc;
    const info = data.info || {};
    const addr = data.address || '';
    const postal = W.postalCode(addr);
    const muni = W.municipality(addr);
    const townPhone = info.town || (muni ? muni.phone : '');
    const names = W.firstNames(data.clientName, data.coBuyerName);
    const agent = data.agent || {};
    const closing = W.fmtLong(data.closingDate);
    const watch = W.lines(info.watch);
    const note = (info.note || '').trim() ||
      `Congratulations on your new home. It has been a privilege to help you find it. This package has everything you need to settle in: who to call, where things are, and how to look after the place through the seasons. Keep it somewhere handy, and call me any time, whether it is a question about the house or a recommendation for a trusted tradesperson.`;

    const row = (k, v) => v ? `<tr><td class="k">${e(k)}</td><td>${e(v)}</td></tr>` : '';
    const homeRows = [
      ['Main water shut-off', info.water], ['Electrical panel', info.panel], ['Heating', info.heat],
      ['Oil / propane company', info.fuel], ['Furnace filter size', info.filter], ['Hot water tank', info.hotwater],
      ['Sump pump', info.sump], ['Mailbox', info.mailbox], ['Garbage and recycling', info.garbage],
      ['Internet / phone providers', info.internet], ['Alarm and garage codes', info.codes],
    ].map(([k, v]) => row(k, v)).join('');

    const team = (data.team || []).filter(t => t && t.name).map(t =>
      `<tr><td class="k">${e(t.role)}</td><td>${e(t.name)}${t.phone ? `<br><span class="m">${e(t.phone)}</span>` : ''}${t.email ? `<br><span class="m">${e(t.email)}</span>` : ''}</td></tr>`).join('');

    const numbers = [
      ...W.NUMBERS,
      ...(townPhone ? [[muni && !info.town ? muni.name : 'Town or city office', townPhone]] : []),
      [`${agent.name || 'Your REALTOR®'} (your REALTOR®)`, [agent.phone, agent.email].filter(Boolean).join(' · ')],
    ].map(([k, v]) => row(k, v)).join('');

    const list = items => `<ul>${items.map(i => `<li><span class="box"></span>${e(i)}</li>`).join('')}</ul>`;

    return `<div class="wh">
<style>
.wh{font-family:Georgia,'Times New Roman',serif;color:#1f2937;width:794px;background:#fff;}
.wh *{box-sizing:border-box;}
.wh .page{padding:56px 64px;min-height:1090px;page-break-after:always;break-after:page;}
.wh .page:last-child{page-break-after:auto;break-after:auto;}
.wh .cover{height:1090px;display:flex;flex-direction:column;justify-content:center;text-align:center;background:#1e2a4a;color:#fff;}
.wh .cover .mark{width:64px;height:64px;margin:0 auto 28px;border:2px solid #fff;border-radius:50%;display:flex;align-items:center;justify-content:center;font:700 20px/1 -apple-system,'Segoe UI',sans-serif;letter-spacing:1px;}
.wh .cover h1{font-size:46px;font-weight:400;margin:0 0 10px;}
.wh .cover .who{font-size:22px;font-style:italic;margin-bottom:36px;}
.wh .cover .addr{font:600 16px/1.5 -apple-system,'Segoe UI',sans-serif;letter-spacing:.3px;}
.wh .cover .date{font:400 14px/1.5 -apple-system,'Segoe UI',sans-serif;opacity:.8;margin-top:6px;}
.wh .cover .from{margin-top:80px;font:400 13px/1.6 -apple-system,'Segoe UI',sans-serif;opacity:.85;}
.wh h2{font-size:24px;font-weight:400;color:#1e2a4a;margin:0 0 6px;padding-bottom:8px;border-bottom:2px solid #c9a96e;}
.wh h3{font:700 12px/1 -apple-system,'Segoe UI',sans-serif;text-transform:uppercase;letter-spacing:1.2px;color:#6b7280;margin:26px 0 10px;}
.wh p,.wh li,.wh td{font:400 13.5px/1.6 -apple-system,'Segoe UI',sans-serif;}
.wh .note{font:italic 16px/1.7 Georgia,serif;color:#374151;margin:18px 0 28px;}
.wh table{width:100%;border-collapse:collapse;margin-top:4px;}
.wh td{padding:8px 10px;border-bottom:1px solid #e5e7eb;vertical-align:top;}
.wh td.k{width:38%;font-weight:600;color:#374151;}
.wh .m{color:#6b7280;font-size:12.5px;}
.wh ul{list-style:none;padding:0;margin:6px 0 0;}
.wh li{display:flex;gap:10px;align-items:flex-start;padding:4px 0;}
.wh .box{flex:0 0 13px;height:13px;border:1.5px solid #9ca3af;border-radius:3px;margin-top:4px;}
.wh .grid{display:grid;grid-template-columns:1fr 1fr;gap:6px 28px;}
.wh .season{break-inside:avoid;page-break-inside:avoid;}
.wh .foot{margin-top:30px;font:400 11px/1.5 -apple-system,'Segoe UI',sans-serif;color:#9ca3af;text-align:center;}
</style>

<div class="page cover">
  <div class="mark">${e((agent.name || 'MD').split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase())}</div>
  <h1>Welcome Home</h1>
  <div class="who">${e(names)}</div>
  <div class="addr">${e(addr)}</div>
  ${closing ? `<div class="date">Closing day: ${e(closing)}</div>` : ''}
  <div class="from">Prepared for you by ${e(agent.name || '')}<br>REALTOR® · eXp Realty</div>
</div>

<div class="page">
  <h2>A note for you</h2>
  <div class="note">${e(note).replace(/\n/g, '<br>')}</div>

  <h3>Your home at a glance</h3>
  <table>
    ${row('Address', addr)}
    ${row('Postal code', postal)}
    ${row('Closing day', closing)}
    ${row('MLS® number', data.mlsNumber)}
  </table>

  ${team ? `<h3>Your closing team</h3><table>${team}</table>` : ''}
</div>

<div class="page">
  <h2>Where things are</h2>
  ${homeRows ? `<table>${homeRows}</table>` : `<p>Ask me for anything you cannot find. I am happy to walk through the home with you.</p>`}

  ${watch.length ? `<h3>Things to keep an eye on</h3>${list(watch)}` : ''}

  <h3>Your first week</h3>
  ${list(W.FIRST_WEEK)}
</div>

<div class="page">
  <h2>Who to call</h2>
  <table>${numbers}</table>

  <h3>Update your address with</h3>
  <table>${W.ADDRESS_LIST.map(([k, v]) => `<tr><td class="k"><span class="box" style="display:inline-block;width:13px;vertical-align:-2px;margin-right:8px;"></span>${e(k)}</td><td>${e(v)}</td></tr>`).join('')}</table>
</div>

<div class="page">
  <h2>Looking after your home</h2>
  <div class="grid">
    ${W.SEASONS.map(([t, items]) => `<div class="season"><h3>${e(t)}</h3>${list(items)}</div>`).join('')}
  </div>

  ${(data.docs || []).length ? `<h3>Included in this package</h3>${list(data.docs)}` : ''}

  <p style="margin-top:34px;">Thank you for trusting me with one of the biggest moves of your life. I am always a call away.</p>
  <p style="margin-top:14px;">${e(agent.name || '')}<br><span class="m">REALTOR® · eXp Realty${agent.phone ? ' · ' + e(agent.phone) : ''}${agent.email ? ' · ' + e(agent.email) : ''}</span></p>
  <div class="foot">Phone numbers checked December 2026. Please confirm with each provider, as numbers can change.</div>
</div>
</div>`;
  },

  // ── State ─────────────────────────────────────────────────────────────────
  deal: null, pkg: null, docs: [], client: null, coBuyer: null, team: [], _missing: false,

  async open(dealId) {
    const W = WelcomeHome;
    App.openModal(`<div class="modal-title">🏡 Welcome Home Package</div><div style="padding:24px;text-align:center;color:var(--text2);">Loading…</div>`);
    try {
      const { data: deal, error } = await db.from('pipeline').select('*').eq('id', dealId).single();
      if (error || !deal) throw new Error('Deal not found');
      W.deal = deal;

      const [pkgRes, docsRes, clientRes, coRes, stakeRes, contactsRes] = await Promise.all([
        db.from('welcome_packages').select('*').eq('pipeline_id', dealId).maybeSingle(),
        db.from('deal_documents').select('id, doc_type, file_name, file_path, file_size_bytes, created_at').eq('pipeline_id', dealId).order('created_at'),
        deal.client_id ? db.from('clients').select('id, full_name, email, phone').eq('id', deal.client_id).maybeSingle() : Promise.resolve({ data: null }),
        deal.client_id ? db.from('client_contacts').select('name').eq('client_id', deal.client_id).eq('role', 'co_buyer').maybeSingle() : Promise.resolve({ data: null }),
        db.from('deal_stakeholders').select('role, name, email').eq('pipeline_id', dealId).is('revoked_at', null).neq('role', 'client'),
        deal.client_id ? db.from('client_contacts').select('role, name, email, phone').eq('client_id', deal.client_id) : Promise.resolve({ data: [] }),
      ]);

      W._missing = !!(pkgRes.error && /welcome_packages|relation|schema cache/i.test(pkgRes.error.message || ''));
      W.pkg = pkgRes.data || { info: {}, prep: {}, doc_ids: null };
      W.docs = docsRes.data || [];
      W.client = clientRes.data || { full_name: deal.client_name, email: deal.client_email };
      W.coBuyer = coRes.data || null;

      // Team: deal stakeholders first, then the client's saved contacts for any role missing.
      const LABEL = { lawyer: 'Lawyer', mortgage_broker: 'Mortgage broker', inspector: 'Home inspector', lender: 'Lender' };
      const byRole = {};
      (stakeRes.data || []).forEach(s => { if (LABEL[s.role] && !byRole[s.role]) byRole[s.role] = { ...s }; });
      (contactsRes.data || []).forEach(c => {
        if (!LABEL[c.role]) return;
        if (!byRole[c.role]) byRole[c.role] = { ...c };
        else if (!byRole[c.role].phone && c.phone) byRole[c.role].phone = c.phone;
      });
      W.team = Object.keys(LABEL).filter(r => byRole[r]).map(r => ({ role: LABEL[r], name: byRole[r].name, email: byRole[r].email, phone: byRole[r].phone }));

      // Default document picks: MLS sheet + anything uploaded as a Welcome Home doc.
      if (!Array.isArray(W.pkg.doc_ids) || W.pkg.doc_ids === null) {
        W.pkg.doc_ids = W.docs.filter(d => d.doc_type === 'mls_listing' || d.doc_type === 'welcome_home').map(d => d.id);
      }
      // Pre-fill the town phone for St. John's addresses.
      W.pkg.info = W.pkg.info || {};
      W.pkg.prep = W.pkg.prep || {};
      W.render();
    } catch (e) {
      App.openModal(`<div class="modal-title">🏡 Welcome Home Package</div><div style="color:var(--red);padding:16px;">⚠️ ${App.esc(e.message || String(e))}</div><button class="btn btn-outline btn-block" onclick="App.closeModal()">Close</button>`);
    }
  },

  render() {
    const W = WelcomeHome, d = W.deal, p = W.pkg, e = App.esc;
    const hasMls = W.docs.some(x => x.doc_type === 'mls_listing');
    const prepDone = W.PREP.filter(([k]) => p.prep[k] || (k === 'mls' && hasMls)).length;
    const muni = W.municipality(d.property_address);
    const postal = W.postalCode(d.property_address);

    const prep = W.PREP.map(([k, label]) => {
      const auto = k === 'mls' && hasMls;
      const on = !!p.prep[k] || auto;
      return `<label style="display:flex;gap:8px;align-items:flex-start;padding:5px 0;font-size:13px;color:var(--text);cursor:pointer;">
        <input type="checkbox" ${on ? 'checked' : ''} ${auto ? 'disabled' : ''} onchange="WelcomeHome.tick('${k}', this.checked)" style="margin-top:3px;">
        <span>${e(label)}${auto ? ' <span style="color:var(--green);font-size:11px;">on file</span>' : ''}</span></label>`;
    }).join('');

    const fields = W.FIELDS.map(([k, label, ph, kind]) => {
      const v = p.info[k] || '';
      const placeholder = k === 'town' && muni ? muni.phone : ph;
      const input = kind === 'area'
        ? `<textarea class="form-input" id="wh-f-${k}" rows="3" placeholder="${e(placeholder)}">${e(v)}</textarea>`
        : `<input class="form-input" id="wh-f-${k}" value="${e(v)}" placeholder="${e(placeholder)}">`;
      return `<div class="form-group" style="margin-bottom:10px;"><label class="form-label" style="font-size:11px;">${e(label.toUpperCase())}</label>${input}</div>`;
    }).join('');

    const docs = W.docs.map(doc => {
      const on = p.doc_ids.includes(doc.id);
      const kb = doc.file_size_bytes ? Math.round(doc.file_size_bytes / 1024) : 0;
      const label = (Pipeline.DOC_TYPE_LABELS || {})[doc.doc_type] || (doc.doc_type === 'welcome_home' ? '🏡 Welcome Home' : doc.doc_type);
      return `<label style="display:flex;gap:8px;align-items:flex-start;padding:6px 8px;background:var(--surface);border:1px solid var(--border);border-radius:8px;margin-bottom:6px;cursor:pointer;">
        <input type="checkbox" ${on ? 'checked' : ''} onchange="WelcomeHome.toggleDoc('${doc.id}', this.checked)" style="margin-top:3px;">
        <span style="flex:1;min-width:0;"><span style="font-size:12px;font-weight:700;color:var(--text);">${e(label)}</span><br>
        <span style="font-size:11px;color:var(--text2);word-break:break-all;">${e(doc.file_name || '')} · ${kb} KB</span></span></label>`;
    }).join('');

    const status = [p.printed_at ? `📄 PDF made ${App.fmtDate(p.printed_at)}` : '', p.sent_at ? `📧 Emailed ${App.fmtDate(p.sent_at)}` : ''].filter(Boolean).join(' · ');

    App.openModal(`
      <div class="modal-title">🏡 Welcome Home Package</div>
      <div style="font-size:13px;color:var(--text2);margin-bottom:12px;">
        For <strong>${e(W.firstNames(W.client?.full_name || d.client_name, W.coBuyer?.name))}</strong> · ${e(d.property_address || '')}${postal ? '' : ' <span style="color:var(--yellow);">(no postal code in the address)</span>'}
        ${d.closing_date ? `<br>Closing ${e(App.fmtDate(d.closing_date))}` : ''}${status ? `<br><span style="color:var(--green);">${status}</span>` : ''}
      </div>
      ${W._missing ? `<div style="background:rgba(245,158,11,.12);border:1px solid var(--yellow);border-radius:8px;padding:10px;font-size:12px;color:var(--text);margin-bottom:12px;">⚠️ Migration 139 has not been run yet, so your details will not be saved. You can still make the PDF.</div>` : ''}

      <details open style="margin-bottom:12px;">
        <summary style="font-size:12px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;cursor:pointer;">☑️ Before closing day (${prepDone}/${W.PREP.length})</summary>
        <div style="margin-top:6px;">${prep}</div>
      </details>

      <details open style="margin-bottom:12px;">
        <summary style="font-size:12px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;cursor:pointer;">📎 Documents to include</summary>
        <div style="margin-top:8px;">
          ${docs || '<div style="font-size:12px;color:var(--text3);padding:6px 0;">No documents on this deal yet.</div>'}
          <div style="font-size:11px;color:var(--text2);margin:6px 0;">PDF, JPG and PNG files are added to the package. Other files are listed but not added.</div>
          <input type="file" id="wh-file" accept=".pdf,.jpg,.jpeg,.png" style="font-size:12px;color:var(--text2);margin-bottom:6px;">
          <button class="btn btn-outline btn-sm" onclick="WelcomeHome.upload()">📤 Upload house plan, survey or other document</button>
          <div id="wh-up-msg" style="font-size:12px;margin-top:6px;"></div>
        </div>
      </details>

      <details open style="margin-bottom:12px;">
        <summary style="font-size:12px;font-weight:700;color:var(--accent);text-transform:uppercase;letter-spacing:1px;cursor:pointer;">🏠 Home details</summary>
        <div style="font-size:11px;color:var(--text2);margin:6px 0 10px;">Blank lines are left out of the package.${W.team.length ? ` Closing team filled in from the deal: ${e(W.team.map(t => t.role).join(', '))}.` : ''}</div>
        ${fields}
      </details>

      <div id="wh-msg" style="font-size:12px;text-align:center;margin:8px 0;"></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" style="flex:1;" onclick="WelcomeHome.save(true)">💾 Save</button>
        <button class="btn btn-primary" style="flex:1;" onclick="WelcomeHome.makePdf()">📄 Make PDF</button>
        <button class="btn btn-green" style="flex:1;" onclick="WelcomeHome.emailClient()">📧 Email client</button>
      </div>
      <button class="btn btn-outline btn-block" style="margin-top:8px;" onclick="App.closeModal()">Close</button>
    `);
  },

  msg(text, color) {
    const el = document.getElementById('wh-msg');
    if (el) { el.style.color = color || 'var(--text2)'; el.textContent = text; }
  },

  readForm() {
    const W = WelcomeHome;
    W.FIELDS.forEach(([k]) => {
      const el = document.getElementById('wh-f-' + k);
      if (el) { const v = el.value.trim(); if (v) W.pkg.info[k] = v; else delete W.pkg.info[k]; }
    });
  },

  tick(key, on) { WelcomeHome.pkg.prep[key] = !!on; WelcomeHome.save(false); },

  toggleDoc(id, on) {
    const p = WelcomeHome.pkg;
    p.doc_ids = on ? [...new Set([...p.doc_ids, id])] : p.doc_ids.filter(x => x !== id);
    WelcomeHome.save(false);
  },

  async save(announce, extra = {}) {
    const W = WelcomeHome;
    W.readForm();
    if (W._missing) { if (announce) W.msg('⚠️ Run migration 139 to save details.', 'var(--yellow)'); return false; }
    const row = {
      agent_id: currentAgent.id, pipeline_id: W.deal.id, client_id: W.deal.client_id || null,
      info: W.pkg.info, prep: W.pkg.prep, doc_ids: W.pkg.doc_ids,
      updated_at: new Date().toISOString(), ...extra,
    };
    const { data, error } = await db.from('welcome_packages').upsert(row, { onConflict: 'pipeline_id' }).select().single();
    if (error) { W.msg('⚠️ ' + error.message, 'var(--red)'); return false; }
    W.pkg = { ...W.pkg, ...data };
    if (announce) W.msg('✅ Saved', 'var(--green)');
    return true;
  },

  async upload() {
    const W = WelcomeHome;
    const file = document.getElementById('wh-file')?.files?.[0];
    const m = document.getElementById('wh-up-msg');
    const say = (t, c) => { if (m) { m.style.color = c; m.textContent = t; } };
    if (!file) return say('⚠️ Pick a file first', 'var(--red)');
    if (file.size > 25 * 1024 * 1024) return say('⚠️ File too large (max 25 MB)', 'var(--red)');
    W.readForm();
    say('Uploading…', 'var(--text2)');
    const safe = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
    const path = `${currentAgent.id}/${W.deal.id}/${Date.now()}-${safe}`;
    const { error: upErr } = await db.storage.from('deal-docs').upload(path, file, { cacheControl: '3600', upsert: false });
    if (upErr) return say('⚠️ ' + upErr.message, 'var(--red)');
    // Client-only: these are the buyer's own papers, not for the lawyer or broker portals.
    const { data: doc, error } = await db.from('deal_documents').insert({
      pipeline_id: W.deal.id, agent_id: currentAgent.id, doc_type: 'welcome_home',
      file_path: path, file_name: file.name, file_size_bytes: file.size, visible_to_roles: ['client'],
    }).select('id, doc_type, file_name, file_path, file_size_bytes, created_at').single();
    if (error) return say('⚠️ ' + error.message, 'var(--red)');
    W.docs.push(doc);
    W.pkg.doc_ids = [...W.pkg.doc_ids, doc.id];
    if (/plan|survey|floor/i.test(file.name)) W.pkg.prep.plan = true;
    await W.save(false);
    W.render();
    W.msg(`✅ ${file.name} added to the package`, 'var(--green)');
  },

  guideData() {
    const W = WelcomeHome, d = W.deal;
    const a = (typeof EmailFormat !== 'undefined' && EmailFormat._agent) ? EmailFormat._agent(currentAgent) : (currentAgent || {});
    const chosen = W.docs.filter(x => W.pkg.doc_ids.includes(x.id));
    return {
      clientName: W.client?.full_name || d.client_name, coBuyerName: W.coBuyer?.name,
      address: d.property_address, closingDate: d.closing_date, mlsNumber: d.mls_number,
      info: W.pkg.info, team: W.team,
      docs: chosen.map(x => x.file_name || x.doc_type),
      agent: { name: a.name, phone: a.phone, email: a.email },
    };
  },

  async _pdfLib() {
    if (window.PDFLib) return window.PDFLib;
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = WelcomeHome.PDFLIB; s.onload = res; s.onerror = () => rej(new Error('PDF tool did not load'));
      document.head.appendChild(s);
    });
    return window.PDFLib;
  },

  // Guide → PDF bytes. Same off-screen pattern as Reports.toPDF: the captured
  // element stays in normal flow inside a zero-height clipped host.
  async _guidePdf(html) {
    if (!window.html2pdf) throw new Error('PDF library not loaded. Reload the page and try again.');
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:794px;height:0;overflow:hidden;z-index:-1;pointer-events:none;';
    const page = document.createElement('div');
    page.style.cssText = 'width:794px;background:#fff;';
    page.innerHTML = html;
    host.appendChild(page);
    document.body.appendChild(host);
    try {
      const blob = await window.html2pdf().set({
        margin: 0, image: { type: 'jpeg', quality: 0.95 },
        html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false },
        jsPDF: { unit: 'px', format: [794, 1123], orientation: 'portrait', compress: true, hotfixes: ['px_scaling'] },
        pagebreak: { mode: ['css'] },
      }).from(page).outputPdf('blob');
      return new Uint8Array(await blob.arrayBuffer());
    } finally { host.remove(); }
  },

  // Guide + chosen documents in one PDF. Returns { bytes, filename, skipped[] }.
  async build() {
    const W = WelcomeHome;
    const guide = await W._guidePdf(W.guideHTML(W.guideData()));
    const { PDFDocument } = await W._pdfLib();
    const out = await PDFDocument.load(guide);
    const skipped = [];
    for (const doc of W.docs.filter(x => W.pkg.doc_ids.includes(x.id))) {
      const name = doc.file_name || doc.file_path;
      try {
        const { data: blob, error } = await db.storage.from('deal-docs').download(doc.file_path);
        if (error || !blob) throw new Error('download failed');
        const buf = new Uint8Array(await blob.arrayBuffer());
        const ext = (name.split('.').pop() || '').toLowerCase();
        if (ext === 'pdf' || blob.type === 'application/pdf') {
          const src = await PDFDocument.load(buf, { ignoreEncryption: true });
          (await out.copyPages(src, src.getPageIndices())).forEach(pg => out.addPage(pg));
        } else if (['jpg', 'jpeg', 'png'].includes(ext)) {
          const img = ext === 'png' ? await out.embedPng(buf) : await out.embedJpg(buf);
          // A4 points, image fitted inside 36pt margins.
          const pg = out.addPage([595.28, 841.89]);
          const s = Math.min((595.28 - 72) / img.width, (841.89 - 72) / img.height, 1);
          const w = img.width * s, h = img.height * s;
          pg.drawImage(img, { x: (595.28 - w) / 2, y: (841.89 - h) / 2, width: w, height: h });
        } else { skipped.push(name); }
      } catch (e) { skipped.push(name); }
    }
    const bytes = await out.save();
    const street = String(W.deal.property_address || 'Home').split(',')[0].replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '');
    return { bytes, filename: `Welcome-Home-${street}.pdf`, skipped };
  },

  async makePdf() {
    const W = WelcomeHome;
    // Open the tab now, while the click still counts as a user gesture, or
    // Safari blocks it once the PDF is ready.
    const tab = window.open('', '_blank');
    W.msg('⏳ Building your package…');
    try {
      await W.save(false);
      const { bytes, skipped } = await W.build();
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
      if (tab) tab.location.href = url; else window.open(url, '_blank');
      await W.save(false, { printed_at: new Date().toISOString() });
      W.msg(`✅ Package opened in a new tab. Print or save it from there.${skipped.length ? ` Not added: ${skipped.join(', ')}.` : ''}`, 'var(--green)');
    } catch (e) {
      if (tab) tab.close();
      W.msg('⚠️ ' + (e.message || e), 'var(--red)');
    }
  },

  async emailClient() {
    const W = WelcomeHome, d = W.deal;
    const to = W.client?.email || d.client_email;
    if (!to) { W.msg('⚠️ This client has no email address on file.', 'var(--red)'); return; }
    W.msg('⏳ Building the package and adding it to Approvals…');
    try {
      await W.save(false);
      let { bytes, filename, skipped } = await W.build();
      let note = '';
      if (bytes.length > W.MAX_EMAIL_BYTES) {
        // Too big to email with the documents: send the guide alone.
        const { PDFDocument } = await W._pdfLib();
        const guide = await W._guidePdf(W.guideHTML({ ...W.guideData(), docs: [] }));
        bytes = await (await PDFDocument.load(guide)).save();
        note = ' The documents made the file too big to email, so only the guide is attached. Hand them over on paper or share them separately.';
      }
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      const base64 = btoa(bin);

      const first = W.firstNames(W.client?.full_name || d.client_name, W.coBuyer?.name);
      const subject = `Welcome Home - ${d.property_address}`;
      const body = `Hi ${first},

Congratulations on your new home! Attached is your Welcome Home package for ${d.property_address}.

It has everything to help you settle in: where the shut-offs are, who to call for utilities, who to give your new address to, and a simple guide to looking after the home through the seasons.

Keep it handy, and please call me any time. I am always happy to help.

${EmailFormat.signaturePlain(currentAgent)}`;

      await Notify.queue('Welcome Home Package', d.client_id, W.client?.full_name || d.client_name, to, subject, body, d.id,
        null, null, null, [{ filename, mime_type: 'application/pdf', data: base64 }]);
      await W.save(false, { sent_at: new Date().toISOString() });
      App.toast('📧 Welcome Home package waiting in Approvals', 'var(--green)');
      W.render();
      W.msg(`✅ Waiting in Approvals for your review.${skipped.length ? ` Not added: ${skipped.join(', ')}.` : ''}${note}`, 'var(--green)');
    } catch (e) {
      W.msg('⚠️ ' + (e.message || e), 'var(--red)');
    }
  },
};

if (typeof window !== 'undefined') window.WelcomeHome = WelcomeHome;
