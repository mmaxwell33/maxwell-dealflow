// js/portalnext.js
// "What happens next" on the private deal links (stakeholder.html), plus the
// documents, the lender's upload box and who to call (Step 10, Part 1).
//
// js/stakeholder-portal-v2.js loads the deal and calls these. What each role
// may see is decided in the database (stakeholder_resolve, migration 142);
// this file only words it. Dates are plain calendar days, never UTC times.
// The rules are tested in tests/unit/portalnext.test.js.

const PortalNext = {
  esc(s) { return String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])); },
  day(v) { return v ? String(v).slice(0, 10) : null; },
  today() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },
  daysTo(ymd, today) {
    const n = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000;
    return n(ymd) - n(today);
  },
  nice(ymd) { return new Date(`${ymd}T12:00:00`).toLocaleDateString('en-CA', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); },
  when(ymd, today) {
    const n = PortalNext.daysTo(ymd, today);
    return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n > 1 ? `In ${n} days` : '';
  },

  // The wording for each open step, by who is reading. act: what the one
  // button does ('call', 'upload', 'docs'). No act means nothing to do.
  WORDS: {
    buyer: {
      deposit:     ['Send your deposit', 'Your deposit is due by this date. Call Maxwell if you would like a hand with how to send it.', 'call'],
      inspection:  ['Your home inspection', 'The inspection needs to be done by this date. Maxwell will confirm the time with you.'],
      financing:   ['Your financing approval', 'Send your lender anything they ask for as soon as you can, so the approval arrives before this date.', 'call'],
      sale:        ['The sale of your current home', 'Your own home needs to be sold by this date. Maxwell will keep you posted.'],
      walkthrough: ['Your final walkthrough', 'One last look at the home before closing. Maxwell will confirm the time with you.'],
      closing:     ['Closing day', 'The day you get your keys. Maxwell will confirm the time with you.'],
    },
    seller: {
      inspection:  ["The buyer's home inspection", 'The buyer has until this date to finish their inspection. Maxwell will arrange access with you.'],
      financing:   ["The buyer's financing", 'The buyer has until this date to confirm their financing. Nothing needed from you.'],
      sale:        ["The sale of the buyer's home", 'The buyer has until this date to sell their own home. Nothing needed from you.'],
      walkthrough: ["The buyer's final walkthrough", 'The buyer takes one last look before closing. Maxwell will arrange the time with you.'],
      closing:     ['Closing day', 'The day your sale completes and you hand over the keys. Maxwell will confirm the time with you.'],
    },
    mortgage_broker: {
      financing:   ['Confirm the financing', 'Please send the approval letter before this date. You can upload it below.', 'upload'],
      closing:     ['Closing day', 'Financing is confirmed. Please have the funds ready for closing.'],
    },
    lawyer: {
      inspection:  ['Conditions are still open', 'The inspection condition runs to this date. Maxwell will update this page once it is settled.'],
      financing:   ['Conditions are still open', 'The financing condition runs to this date. Maxwell will update this page once it is settled.'],
      sale:        ['Conditions are still open', "The sale of the buyer's home runs to this date. Maxwell will update this page once it is settled."],
      closing:     ['Prepare for closing', 'All conditions on file are settled.', 'docs'],
    },
    inspector: {
      inspection:  ['Complete the inspection', 'Please finish the inspection by this date. Call Maxwell to arrange access.', 'call'],
    },
    other: { closing: ['Closing day', 'Maxwell will contact you if anything is needed before then.'] },
  },
  THING: { deposit: 'deposit', inspection: 'inspection', financing: 'financing', sale: 'home sale', walkthrough: 'walkthrough', closing: 'closing' },
  BUILD: {
    'Pre-construction': 'Plans, permits and selections are being finalized.',
    Financing: 'The financing is being finalized.',
    Construction: 'The home is being built.',
    Conditions: 'The final conditions and paperwork are being settled.',
    Possession: 'The home is nearly ready to hand over.',
  },

  // Who is reading: a client on the selling side reads the seller's words
  reader(d) {
    if (d.role === 'client') return d.side === 'sell' ? 'seller' : 'buyer';
    return PortalNext.WORDS[d.role] ? d.role : 'other';
  },

  // The one next step: { title, text, date, act }. buildLabel is the current
  // build stage on a new build ('Construction'), or empty.
  next(d, today, buildLabel) {
    const P = PortalNext, who = P.reader(d);
    const client = d.role === 'client';
    if (d.stage === 'Fell Through') return { title: 'This deal is not going ahead', text: 'Nothing is needed from you. Call Maxwell if you have any questions.', date: null, act: client ? 'call' : null };
    if (d.stage === 'Closed' || d.stage === 'Done') {
      return { title: who === 'buyer' ? 'All done. Welcome home!' : who === 'seller' ? 'All done. Your sale is complete!' : 'This deal has closed', text: client ? 'Congratulations. Maxwell is a call away if you need anything.' : 'Nothing more is needed. Thank you.', date: P.day(d.closing_date), act: null };
    }
    if (d.role === 'inspector' && d.inspection_done) return { title: d.inspection_skipped ? 'No inspection is needed' : 'The inspection is complete', text: 'Nothing more is needed. Thank you.', date: null, act: null };

    const dates = { deposit: d.deposit_due, inspection: d.inspection_deadline, financing: d.financing_deadline, sale: d.sale_deadline, walkthrough: d.walkthrough_date, closing: d.closing_date };
    const isDone = { deposit: d.deposit_done, inspection: d.inspection_done || d.inspection_skipped, financing: d.financing_done, sale: d.sale_done, walkthrough: d.walkthrough_done || d.walkthrough_skipped };
    const words = P.WORDS[who];
    const open = Object.keys(words).filter(k => P.day(dates[k]) && !isDone[k])
      .map(k => ({ k, date: P.day(dates[k]) }))
      .sort((a, b) => (a.k === 'closing') - (b.k === 'closing') || a.date.localeCompare(b.date));
    const step = open[0];

    // New build: with nothing else open before closing, say where the build is
    if (buildLabel && P.BUILD[buildLabel] && (!step || step.k === 'closing' && P.daysTo(step.date, today) > 14)) {
      return { title: `${client ? 'Your build' : 'The build'}: ${buildLabel.toLowerCase()}`, text: `${P.BUILD[buildLabel]} ${step ? 'This is the expected closing date.' : 'Maxwell will add the closing date once it is known.'}`, date: step ? step.date : null, act: null };
    }
    if (!step) return { title: 'Nothing needed from you right now', text: 'Maxwell will be in touch when the next step is ready.', date: null, act: null };
    // The date has gone by without a confirmation. Never call it done, and
    // never tell the reader they are late: it may only need recording.
    if (P.daysTo(step.date, today) < 0) {
      const lender = who === 'mortgage_broker' && step.k === 'financing';
      return { title: `Confirming the ${P.THING[step.k]}`, text: lender ? 'Maxwell does not have the approval letter on file yet. You can upload it below.' : 'Maxwell is confirming this step and will update this page.', date: step.date, past: true, act: lender ? 'upload' : null };
    }
    const w = words[step.k];
    // A lawyer's button only makes sense when there is something to open
    const act = w[2] === 'docs' && !(d.documents || []).length ? null : w[2] || null;
    return { title: w[0], text: w[1], date: step.date, act };
  },

  // ── Page pieces ──────────────────────────────────────────────────────────
  BUTTONS: { call: 'Call Maxwell', upload: 'Upload the letter', docs: 'See the documents' },
  tel(p) { const m = String(p || '').match(/(?:\+?1[\s.-]*)?\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}(?!\d)/); return m ? m[0].replace(/\D/g, '') : ''; },

  boxHTML(d, today, buildLabel) {
    const P = PortalNext, n = P.next(d, today, buildLabel);
    const href = n.act === 'call' ? `tel:${P.tel(d.agent_phone) || '7093250545'}` : n.act === 'upload' ? '#pn-upload' : '#pn-docs';
    return `<section class="pn-next" aria-label="What happens next">
      <div class="pn-tag">What happens next</div>
      <h2>${P.esc(n.title)}</h2>
      ${n.date ? `<div class="pn-date">${n.past ? 'Was due ' : ''}${P.esc(P.nice(n.date))}${!n.past && P.when(n.date, today) && !['Closed', 'Done'].includes(d.stage) ? `<span>${P.when(n.date, today)}</span>` : ''}</div>` : ''}
      <p>${P.esc(n.text)}</p>
      ${n.act ? `<a class="pn-btn" href="${href}">${P.BUTTONS[n.act]}</a>` : ''}
    </section>`;
  },

  accessHTML(d) {
    return d.role === 'inspector' && String(d.access_notes || '').trim()
      ? `<div class="card pn-gap"><h3>Access details</h3><div class="pn-text">${PortalNext.esc(d.access_notes.trim()).replace(/\n/g, '<br>')}</div></div>` : '';
  },

  DOC: { accepted_offer: 'Signed offer', amendment: 'Signed amendment', mls_listing: 'Listing sheet', welcome_home: 'Welcome Home guide', other: 'Document' },
  docsHTML(d) {
    const P = PortalNext, docs = d.documents || [];
    if (!docs.length) return '';
    return `<div class="card pn-gap" id="pn-docs"><h3>Documents</h3>${docs.map(x =>
      `<button class="pn-doc" data-doc="${P.esc(x.id)}"><span><strong>${P.esc(P.DOC[x.doc_type] || 'Document')}</strong><small>${P.esc(x.file_name)}</small></span><b>Open</b></button>`).join('')}</div>`;
  },

  uploadHTML(d) {
    if (d.role !== 'mortgage_broker' || d.v !== 2 || ['Closed', 'Done', 'Fell Through'].includes(d.stage)) return '';
    return `<div class="card pn-gap" id="pn-upload"><h3>Send a document to Maxwell</h3>
      <p class="pn-text">The approval or commitment letter, as a PDF up to 10 MB. Only Maxwell can see it.</p>
      <label class="pn-btn" for="pn-file" id="pn-pick">Choose a PDF</label><input type="file" id="pn-file" accept="application/pdf" class="pn-hide">
      <div id="pn-msg" role="status" class="pn-text"></div></div>`;
  },

  contactsHTML(d) {
    const P = PortalNext;
    const line = (role, name, contact) => {
      const t = P.tel(contact), mail = !t && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(contact || '').trim()) ? String(contact).trim() : '';
      return `<div class="row"><span><small class="label">${P.esc(role)}</small><br><strong>${P.esc(name)}</strong></span>${t ? `<a class="pn-call" href="tel:${t}">Call</a>` : mail ? `<a class="pn-call" href="mailto:${P.esc(mail)}">Email</a>` : `<span class="label">${P.esc(contact || '')}</span>`}</div>`;
    };
    return `<div class="card pn-gap"><h3>Who to call</h3>${line('Your agent on this deal, eXp Realty', d.agent_name || 'Maxwell Delali Midodzi', d.agent_phone || '(709) 325-0545')
      .replace('Your agent on this deal', d.role === 'client' ? 'Your agent' : 'The agent')}${(d.people || []).map(x => line(x.role, x.name, x.contact)).join('')}</div>`;
  },

  // ── Actions ──────────────────────────────────────────────────────────────
  // A file only opens through the portal-docs function, which checks the link
  // again and returns an address that stops working after two minutes.
  bind(token, d) {
    const url = `${SUPABASE_URL}/functions/v1/portal-docs`;
    const head = { apikey: SUPABASE_ANON_KEY };
    document.querySelectorAll('[data-doc]').forEach(b => b.onclick = async () => {
      const tab = window.open('', '_blank');     // opened inside the tap, or Safari blocks it
      const label = b.querySelector('b'); label.textContent = 'Opening';
      try {
        const r = await fetch(url, { method: 'POST', headers: { ...head, 'Content-Type': 'application/json' }, body: JSON.stringify({ token, doc_id: b.dataset.doc }) });
        const j = await r.json();
        if (!r.ok || !j.url) throw new Error(j.error);
        if (tab) { tab.opener = null; tab.location = j.url; } else location.href = j.url;
        label.textContent = 'Open';
      } catch (_) { if (tab) tab.close(); label.textContent = 'Try again'; }
    });
    const f = document.getElementById('pn-file');
    if (f) f.onchange = async () => {
      const file = f.files[0], msg = document.getElementById('pn-msg'), pick = document.getElementById('pn-pick');
      if (!file) return;
      const bad = PortalNext.checkUpload(file);
      if (bad) { msg.textContent = bad; f.value = ''; return; }
      msg.textContent = 'Sending...'; f.disabled = true; pick.style.opacity = '.5';
      try {
        const form = new FormData(); form.append('token', token); form.append('file', file);
        const r = await fetch(url, { method: 'POST', headers: head, body: form });
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || '');
        msg.textContent = `Sent. Maxwell has ${file.name}.`;
      } catch (e) { msg.textContent = e.message && !/fetch|load/i.test(e.message) ? e.message : 'That did not go through. Please try again.'; }
      f.disabled = false; f.value = ''; pick.style.opacity = '';
    };
  },
  checkUpload(file) {
    if (!/\.pdf$/i.test(file.name || '')) return 'Please choose a PDF.';
    if (file.size > 10 * 1024 * 1024) return 'That file is over 10 MB. Please send a smaller PDF.';
    return '';
  },

  CSS: `.pn-next{background:var(--card);border:2px solid var(--accent);border-radius:18px;padding:22px;margin-bottom:14px;box-shadow:var(--shadow-md)}
    .pn-tag{font-size:12px;font-weight:700;color:var(--accent-dark);text-transform:uppercase;letter-spacing:.08em}
    .pn-next h2{font-size:24px;line-height:1.25;margin:6px 0 8px;color:var(--text1)} .pn-next p{margin:8px 0 0;font-size:16px;color:var(--text2)}
    .pn-date{font-size:17px;font-weight:700;color:var(--text1)} .pn-date span{display:inline-block;margin-left:8px;padding:2px 10px;border-radius:20px;background:var(--card2);font-size:13px;color:var(--accent-dark)}
    .pn-btn{display:block;text-align:center;background:var(--accent-dark);color:#fff;text-decoration:none;font-size:16px;font-weight:700;padding:14px;border-radius:12px;margin-top:16px;cursor:pointer}
    .pn-gap{margin-bottom:14px} .pn-text{font-size:15px;color:var(--text2);margin:0;overflow-wrap:anywhere} #pn-msg{margin-top:10px}
    .pn-hide{position:absolute;width:1px;height:1px;opacity:0} .pn-hide:focus-visible{outline:none}
    .pn-doc{display:flex;width:100%;justify-content:space-between;align-items:center;gap:12px;background:none;border:0;border-bottom:1px solid var(--border);padding:13px 0;text-align:left;font:inherit;color:var(--text1);cursor:pointer} .pn-doc:last-child{border:0}
    .pn-doc span{min-width:0} .pn-doc small{display:block;color:var(--text2);font-size:12.5px;overflow-wrap:anywhere} .pn-doc b,.pn-call{color:var(--accent-dark);font-weight:700;text-decoration:none;font-size:15px;white-space:nowrap}
    .pn-call{border:1.5px solid var(--accent-dark);border-radius:10px;padding:8px 16px}
    .pn-more{margin-bottom:14px} .pn-more>summary{cursor:pointer;font-weight:700;color:var(--text2);padding:12px 4px;font-size:15px}`,
};

if (typeof window !== 'undefined') window.PortalNext = PortalNext;
