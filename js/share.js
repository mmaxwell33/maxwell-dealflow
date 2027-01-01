// js/share.js
// Make a post (Step 10, Part 2): inside the Marketing tab, and one button on a
// deal. The picture is drawn by js/sharecard.js, the check is js/sharerules.js.
// DealFlow never posts anything: it saves the picture and copies the caption,
// and Maxwell posts it himself.
//
// The client's name and the price are never put in a caption or sent to the
// caption writer. Needs migration 143. Tested in tests/unit/share.test.js.

const Share = {
  MODEL: 'claude-opus-5',
  TYPES: { accepted: 'Accepted offer', closed: 'Closed', listed: 'My listing', thanks: 'Thank you' },
  ACCEPTED: ['Accepted', 'Conditions', 'Under Contract', 'Closing'],
  RECENT_DAYS: 45,
  settings: null, posts: [], _ok: false, _w: null,

  esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  today() { const d = new Date(), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },
  daysAgo(ymd, today) { const n = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5; return n(today) - n(String(ymd).slice(0, 10)); },
  $(id) { return document.getElementById(id); },

  // ── Rules ────────────────────────────────────────────────────────────────
  mine(d) { return !!d && (d.deal_side === 'sell' || !!d.listing_id); },
  typeFor(d) { return ['Closed', 'Done'].includes(d?.stage) ? 'closed' : Share.ACCEPTED.includes(d?.stage) ? 'accepted' : null; },
  typesFor(d) { return ['accepted', 'closed', ...(Share.mine(d) ? ['listed'] : []), 'thanks']; },

  // The quiet line: a deal that reached Accepted or Closed lately, with no
  // post saved or hidden for that step yet
  waiting(d, posts, today) {
    const type = Share.typeFor(d);
    if (!type || d.archived_at) return null;
    const when = (type === 'closed' ? d.closing_date : d.acceptance_date) || d.updated_at;
    if (!when || Share.daysAgo(when, today) > Share.RECENT_DAYS) return null;
    return (posts || []).some(p => p.pipeline_id === d.id && p.post_type === type && p.status !== 'draft') ? null : type;
  },

  // Words that would give the client away: their names and the price
  secrets(d) {
    const names = String(d?.client_name || '').split(/[^\p{L}\p{M}'-]+/u).filter(w => w.length > 2 && !/^(and|the|mrs?)$/i.test(w));
    const n = Math.round(Number(d?.offer_amount) || 0);
    return { names, price: n >= 1000 ? String(n) : '' };
  },
  leaks(text, sec) {
    const t = String(text || ''), out = [];
    for (const w of sec.names) if (new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'iu').test(t)) out.push(w);
    if (sec.price && t.replace(/[,\s]/g, '').includes(sec.price)) out.push('price');
    if (/\$\s?\d/.test(t)) out.push('price');
    return out;
  },
  mask(text, sec) {
    let t = String(text || '');
    for (const w of sec.names) t = t.replace(new RegExp(`(^|[^\\p{L}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}])`, 'giu'), '$1my client');
    return t.replace(/(my client\s*){2,}/g, 'my client ').replace(/\$\s?[\d,.]+k?/gi, '').trim();
  },
  tidy(s) { return String(s || '').replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/^\s*[-*•]\s+/gm, '').replace(/[ \t]+\n/g, '\n').trim(); },

  // ── Caption ──────────────────────────────────────────────────────────────
  // c: { type, side, city, beds, baths, sqft, real, ix, mls, noMls, mine,
  //      brokerage, brokeragePhone, settings }
  body(c) {
    const real = String(c.real || '').trim(), sell = c.side === 'sell', city = String(c.city || '').trim(), ix = c.ix || 0;
    const pick = a => a[ix % a.length];
    const B = {
      accepted: { head: ['OFFER ACCEPTED! 🎉', 'OFFER ACCEPTED! 🏡'], lines: sell
        ? ['Happy for my sellers on this one. Congratulations, and on to the next steps. 🔑', 'Congratulations to my sellers. Good things ahead. 🔑']
        : ['Really happy for my clients on this one. Congratulations, and on to the next steps. 🔑', 'Congratulations to my clients. One step closer to the keys. 🔑'] },
      closed: { head: ['SOLD & CLOSED! 🔑', 'SOLD & CLOSED! 🎉'], lines: sell
        ? ['Congratulations to my sellers. It was a pleasure working with you. 🙌', "That's a wrap for my sellers. Congratulations, and thank you for trusting me with it. 🙌"]
        : ['The keys are in hand. Congratulations to my clients, enjoy your new home. 🏡', 'Congratulations to my clients. Welcome home. 🏡'] },
      listed: { head: ['JUST LISTED! 🏡', 'NEW LISTING! 🏡'], lines: ["Message me if you'd like to see it. 📲", 'Want a look? Send me a message. 📲'] },
      thanks: { head: ['THANK YOU! 🙏'], lines: ['Thank you to my clients for trusting me with this one. I appreciate you. 🤝', "Grateful for the clients I get to work with. If you ever need anything, I'm a call away. 🤝"] },
    }[c.type];
    const blank = c.type === 'listed' ? '[Add one real thing about this home]' : ShareRules.BLANK;
    const bits = c.type === 'listed' ? [c.beds && `${c.beds} bed`, c.baths && `${c.baths} bath`, c.sqft && ShareCard.specs({ sqft: c.sqft })[0]?.[1].toLowerCase()].filter(Boolean) : [];
    const listed = c.type === 'listed' ? `My new listing${city ? ` in ${city}` : ''}${bits.length ? `, ${bits.join(', ')}` : ''}.` : '';
    return [pick(B.head), listed, real || blank, pick(B.lines)].filter(Boolean).join('\n\n');
  },
  // Who he is, then the MLS® number and whose listing it is
  tail(c) {
    const s = c.settings || {}, home = c.type !== 'thanks';
    const me = [`${s.name || ''}, REALTOR®`, s.brokerage, ShareCard.dots(s.phone), s.email].filter(Boolean).join('\n');
    const lines = home && !c.noMls ? [c.mls && `MLS® ${String(c.mls).trim()}`,
      !c.mine && c.brokerage && `Listed by ${String(c.brokerage).trim()}${c.brokeragePhone ? `, ${String(c.brokeragePhone).trim()}` : ''}`].filter(Boolean) : [];
    return me + (lines.length ? `\n\n${lines.join('\n')}` : '');
  },
  caption(c) { return Share.tidy(`${c.written || Share.body(c)}\n\n${Share.tail(c)}`); },

  // One true line from the timeline that gives nothing away: how many homes
  // they looked at together. Below three it is not worth saying.
  suggestion(d, viewings) {
    if (!d || d.deal_side === 'sell') return '';
    const n = (viewings || []).filter(v => v.viewing_status === 'Completed').length;
    return n >= 3 ? `We looked at ${n} homes together before this one felt right.` : '';
  },

  WRITE: { type: 'object', additionalProperties: false, required: ['headline', 'lines'], properties: { headline: { type: 'string' }, lines: { type: 'array', items: { type: 'string' } } } },
  prompt(c, sec) {
    return { system: `You write one short Instagram caption for a Canadian REALTOR®, a calm, direct man. Give a short headline in capitals, then one or two personal lines, then one line of congratulations or thanks. Plain words a person would say out loud. At most three emojis in all. No lists, no hashtags, no long dashes, no hype, no "#1", "top", "best" or "most". Never state or guess a client name, a price, an address, conditions, financing or why anyone is moving. Never invent a detail: use only what is given. ${c.type === 'accepted' ? 'The deal has NOT closed. Never say sold or closed. ' : ''}Do not add his name, phone, brokerage or MLS® number; those are added after. If no personal detail is given, use exactly this as one line: ${c.type === 'listed' ? '[Add one real thing about this home]' : ShareRules.BLANK}
${c.settings.caption_rules ? `His own rules, which come first on style:\n${Share.mask(c.settings.caption_rules, sec).slice(0, 2000)}` : ''}`,
      user: JSON.stringify({ post: Share.TYPES[c.type], his_client: c.type === 'listed' ? undefined : c.side === 'sell' ? 'the seller' : 'the buyer', town: c.city || undefined, personal_detail: Share.mask(c.real, sec) || undefined }) };
  },
  // Checks what came back. Returns the text, or '' when it breaks a rule.
  accept(raw, c, sec) {
    let r; try { r = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (_) { return ''; }
    if (!r?.headline || !Array.isArray(r.lines)) return '';
    const text = Share.tidy([r.headline, ...r.lines.slice(0, 4)].map(x => String(x).trim()).filter(Boolean).join('\n\n'));
    const street = ShareCard.street(c.address);
    if (text.length > 700 || Share.leaks(text, sec).length || ShareRules.CLAIM.test(text) || (c.type === 'accepted' && ShareRules.SOLD.test(text))
      || /\bfinanc|\bcondition/i.test(text) || (street.length > 4 && ShareRules.has(text, street))) return '';
    return text;
  },

  // ── Loading ──────────────────────────────────────────────────────────────
  defaults() { return { name: currentAgent?.name || currentAgent?.full_name || '', phone: currentAgent?.phone || '', email: (typeof Marketing !== 'undefined' && Marketing.EMAIL) || currentAgent?.email || '', brokerage: 'eXp Realty', caption_rules: '' }; },
  async loadAll() {
    const quiet = q => q.then(r => r, e => ({ error: e }));
    const [s, p] = await Promise.all([
      quiet(db.from('share_settings').select('*').eq('agent_id', currentAgent.id).maybeSingle()),
      quiet(db.from('share_posts').select('id, pipeline_id, listing_id, post_type, status, fields, caption, checklist, saved_at, created_at').eq('agent_id', currentAgent.id).order('created_at', { ascending: false }).limit(200)),
    ]);
    Share._ok = !s.error && !p.error;
    if (!Share._ok) return;
    const row = s.data || {}, def = Share.defaults();
    Share.settings = { ...def, ...Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)), saved: !!s.data };
    Share.posts = p.data || [];
  },

  lineHTML(d) {
    const type = Share._ok && Share.waiting(d, Share.posts, Share.today());
    return `<div data-share-line="${d.id}">${type ? `<div style="display:flex;align-items:center;gap:8px;font-size:13px;margin:0 0 6px;">
      <button type="button" onclick="Share.open('${d.id}')" style="flex:1;text-align:left;background:none;border:0;padding:6px 0;font:inherit;color:var(--text2);cursor:pointer;">📣 <strong>Post ready to review</strong></button>
      <button type="button" aria-label="Hide this post reminder" onclick="Share.hide('${d.id}')" style="background:none;border:0;padding:6px 4px;font:inherit;font-size:12px;color:var(--text3);cursor:pointer;">Hide</button></div>` : ''}</div>`;
  },
  redrawLine(id) {
    const d = (typeof Pipeline !== 'undefined' && Pipeline.all || []).find(x => x.id === id), el = document.querySelector(`[data-share-line="${id}"]`);
    if (d && el) el.outerHTML = Share.lineHTML(d);
    if (Share.$('share-tab')?.offsetParent) Share.loadTab();
  },
  async hide(id) {
    const d = await Share._deal(id), type = Share.typeFor(d);
    const old = Share.posts.find(p => p.pipeline_id === id && p.post_type === type);
    const q = old ? db.from('share_posts').update({ status: 'hidden', updated_at: new Date().toISOString() }).eq('id', old.id) : db.from('share_posts').insert({ agent_id: currentAgent.id, pipeline_id: id, post_type: type, status: 'hidden' });
    const { data, error } = await q.select('*').single();
    if (error) { App.toast('That did not save. Please try again.', 'var(--red)'); return; }
    Share.posts = [data, ...Share.posts.filter(p => p.id !== data.id)];
    Share.redrawLine(id); App.toast('Hidden. "Make a post" is still under More.');
  },
  async _deal(id) {
    return (typeof Pipeline !== 'undefined' && Pipeline.all || []).find(x => x.id === id) || (await db.from('pipeline').select('*').eq('id', id).maybeSingle()).data;
  },

  // ── Marketing tab ────────────────────────────────────────────────────────
  async loadTab() {
    const el = Share.$('share-tab');
    if (!el) return;
    await Share.loadAll();
    Share.css();
    if (!Share._ok) { el.innerHTML = '<div class="card" style="font-size:14px;">Share needs migration 143 in the database first.</div>'; return; }
    const [{ data: deals }, { data: lst }] = await Promise.all([db.from('pipeline').select('*').eq('agent_id', currentAgent.id), db.from('listings').select('id, property_address, listing_status').eq('agent_id', currentAgent.id)]);
    const e = Share.esc, today = Share.today(), by = Object.fromEntries((deals || []).map(d => [d.id, d])), ls = Object.fromEntries((lst || []).map(l => [l.id, l]));
    const ready = (deals || []).map(d => [d, Share.waiting(d, Share.posts, today)]).filter(x => x[1]);
    const active = (lst || []).filter(l => !/sold|expired|withdrawn|cancel|terminated/i.test(l.listing_status || '') && !Share.posts.some(p => p.listing_id === l.id && p.status !== 'draft'));
    const row = (title, sub, act, label) => `<div class="sh-row"><span><strong>${e(title)}</strong><small>${e(sub)}</small></span><button class="btn btn-outline btn-sm" onclick="${act}">${label}</button></div>`;
    const done = Share.posts.filter(p => p.status === 'saved').slice(0, 8);
    el.innerHTML = `<div class="sh-two"><button class="btn btn-primary" onclick="Share.open()">📣 Make a post</button><button class="btn btn-outline" onclick="Share.openSettings()">Share settings</button></div>
      <div class="sh-sub">DealFlow saves the picture and copies the caption. You post it.</div>
      ${typeof YearReview !== 'undefined' ? row('Year in review', 'Cards with your numbers from DealFlow', 'YearReview.open()', 'Open') : ''}
      ${ready.length + active.length ? `<h3 class="sh-h">Ready to review</h3>${ready.map(([d, t]) => row(ShareCard.street(d.property_address) || 'A deal', Share.TYPES[t], `Share.open('${d.id}')`, 'Review')).join('')}${active.map(l => row(ShareCard.street(l.property_address) || 'A listing', 'My listing', `Share.open(null,'${l.id}')`, 'Review')).join('')}` : ''}
      ${done.length ? `<h3 class="sh-h">Made already</h3>${done.map(p => row(p.fields?.address ? ShareCard.street(p.fields.address) : ShareCard.street(by[p.pipeline_id]?.property_address || ls[p.listing_id]?.property_address) || 'A post', `${Share.TYPES[p.post_type]}, ${App.fmtDate(Share.localDay(p.saved_at))}`, `Share.openPost('${p.id}')`, 'Open')).join('')}` : ''}`;
  },
  localDay(ts) { const d = new Date(ts), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },

  // ── The post ─────────────────────────────────────────────────────────────
  openPost(id) { const p = Share.posts.find(x => x.id === id); if (p) Share.open(p.pipeline_id, p.listing_id, p.post_type, p); },
  async open(dealId, listingId, type, post) {
    App.openModal('<div class="modal-title sh-pop">Make a post</div><div class="sh-sub">Getting it ready...</div>');
    Share.css();
    if (!Share._ok) await Share.loadAll();
    if (!Share._ok) { App.closeModal(); App.toast('Share needs migration 143 in the database first.', 'var(--yellow)'); return; }
    const d = dealId ? await Share._deal(dealId) : null;
    const lid = listingId || d?.listing_id;
    const quiet = q => q.then(r => r.data, () => null);
    const [L, views] = await Promise.all([
      lid ? quiet(db.from('listings').select('id, property_address, bedrooms, bathrooms, sqft, mls_number').eq('id', lid).maybeSingle()) : null,
      d?.client_id ? quiet(db.from('viewings').select('viewing_status').eq('client_id', d.client_id)) : [],
    ]);
    type = type || (d ? Share.typeFor(d) || (Share.mine(d) ? 'listed' : 'accepted') : listingId ? 'listed' : 'accepted');
    const addr = d?.property_address || L?.property_address || '', mls = d?.mls_number || L?.mls_number || '';
    let sheet = {}; try { sheet = JSON.parse(localStorage.getItem('mk-specs-' + mls) || '{}') || {}; } catch (_) {}
    const w = Share._w = { d, L, type, id: null, ix: 0, ticks: {}, photo: null, zoom: 1, fx: .5, fy: .5, size: 'post', written: '', auto: '', suggest: Share.suggestion(d, views), sec: Share.secrets(d),
      f: { address: addr, city: (typeof Marketing !== 'undefined' && Marketing._area(addr)) || '', beds: L?.bedrooms || sheet.bedrooms || '', baths: L?.bathrooms || sheet.bathrooms || '', sqft: L?.sqft || sheet.square_feet || '', mls,
        noMls: !mls && d?.deal_type === 'new_build', mine: d ? Share.mine(d) : !!listingId, brokerage: d?.listing_brokerage || '', brokeragePhone: d?.listing_brokerage_phone || '', yesDate: d?.share_yes_date || '', yesHow: d?.share_yes_how || '', real: '' } };
    Share._use(post || Share._saved(type));
    Share.render();
    Share._fromSheet(w);
    Promise.all([ShareCard.loadFonts().catch(() => App.toast('The picture fonts did not load. Check your connection.', 'var(--yellow)')), Share._brand()]).then(() => { if (Share._w === w) Share.paint(); });
  },
  // Beds, baths, size and the listing brokerage come off the MLS sheet he
  // already uploaded. Only empty boxes are filled: what he typed always wins.
  SHEET: { beds: 'bedrooms', baths: 'bathrooms', sqft: 'square_feet', brokerage: 'listing_brokerage', brokeragePhone: 'listing_brokerage_phone' },
  async _fromSheet(w) {
    const gaps = () => Object.keys(Share.SHEET).filter(k => !String(w.f[k] || '').trim() && !(w.f.mine && k.startsWith('brokerage')));
    const mls = w.f.mls;
    if (!mls || w.f.noMls || !gaps().length || typeof MLSDrop === 'undefined') return;
    const say = t => { w.sheetMsg = t; const el = Share._w === w && Share.$('sh-sheet'); if (el) el.textContent = t; };
    say('Reading the MLS sheet...');
    let home = null;
    try { home = await MLSDrop.findHome(mls); } catch (e) { console.warn('[Share] sheet', e?.message || e); if (w.f.mls === mls) say('The MLS sheet could not be read. Type the missing details below.'); return; }
    if (Share._w !== w || w.f.mls !== mls) return;
    if (!home) return say('There is no MLS sheet saved for this home. Type the details below.');
    for (const k of gaps()) {
      const v = home[Share.SHEET[k]]; if (!v) continue;
      Share.set(k, v); const el = Share.$('sh-' + k); if (el) el.value = v;
    }
    say('Filled in from your MLS sheet. Check it before you save.');
  },
  _saved(type) { const w = Share._w; return Share.posts.find(p => p.post_type === type && p.status !== 'hidden' && (w.d ? p.pipeline_id === w.d.id : w.L ? p.listing_id === w.L.id : false)); },
  // Carry on from a draft. The checks start again: they are about this picture.
  _use(p) {
    const w = Share._w;
    w.id = p?.id || null; w.written = ''; w.ticks = {};
    if (p?.fields) for (const k of ['address', 'city', 'beds', 'baths', 'sqft', 'mls', 'noMls', 'brokerage', 'brokeragePhone', 'real', 'yesDate', 'yesHow']) if (p.fields[k] !== undefined && p.fields[k] !== '') w.f[k] = p.fields[k];
    if (p?.fields && !w.d && !w.L) w.f.mine = !!p.fields.mine;
    w.auto = Share.caption(Share.ctx()); w.text = p?.caption || w.auto;
  },
  ctx() {
    const w = Share._w, d = w.d;
    return { ...w.f, type: w.type, side: d?.deal_side || (w.f.mine ? 'sell' : 'buy'), ix: w.ix, written: w.written, settings: Share.settings, caption: w.text, hasPhoto: !!w.photo, today: Share.today(),
      fromDeal: !!d, stage: d?.stage, open: !!d && typeof Pipeline !== 'undefined' && !!Pipeline.mlsStatus && Pipeline.mlsStatus(d).key === 'uc' };
  },

  async _brand() {
    if (Share._img) return Share._img;
    const load = src => new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; });
    const own = async p => { if (!p) return null; const { data } = await db.storage.from('client-docs').download(p); return data ? load(URL.createObjectURL(data)) : null; };
    const [h, l] = await Promise.all([own(Share.settings.headshot_path).then(i => i || load('/site/img/maxwell-835.webp')), own(Share.settings.logo_path).then(i => i || load('/icons/exp-logo-white.png'))]);
    return (Share._img = { headshot: h, logo: l });
  },

  render() {
    const w = Share._w, f = w.f, e = Share.esc, home = w.type !== 'thanks', types = w.d ? Share.typesFor(w.d) : w.L ? ['listed'] : ['accepted', 'closed', 'listed', 'thanks'];
    const inp = (k, label, more = '') => `<div class="form-group"><label class="form-label" for="sh-${k}">${label}</label><input class="form-input" id="sh-${k}" value="${e(f[k])}" oninput="Share.set('${k}',this.value)" ${more}></div>`;
    App.openModal(`<div class="modal-title sh-pop">Make a post</div>
      <div class="sh-chips" role="group" aria-label="Type of post">${types.map(t => `<button class="cl-chip" aria-pressed="${t === w.type}" onclick="Share.setType('${t}')">${Share.TYPES[t]}</button>`).join('')}</div>

      <h3 class="sh-h">1. The picture</h3>
      <canvas id="sh-canvas" class="sh-canvas" role="img" aria-label="Preview of the picture"></canvas>
      <div class="sh-sub" style="text-align:center;" id="sh-hint">${w.photo ? 'Drag the photo to move it.' : ''}</div>
      <div class="sh-chips" style="justify-content:center;"><button class="cl-chip" id="sh-size-post" aria-pressed="${w.size === 'post'}" onclick="Share.setSize('post')">Post</button><button class="cl-chip" id="sh-size-story" aria-pressed="${w.size === 'story'}" onclick="Share.setSize('story')">Story</button></div>
      <label class="sh-zoom" for="sh-zoom">Zoom <input type="range" id="sh-zoom" min="100" max="250" value="${w.zoom * 100}" oninput="Share._w.zoom=this.value/100;Share.paint()"></label>
      <div class="sh-two"><label class="btn btn-outline" for="sh-photo">📷 Upload a photo</label>${w.d ? '<button class="btn btn-outline" onclick="Share.dealPhotos()">From this deal</button>' : ''}</div>
      <input type="file" id="sh-photo" accept="image/*" class="sh-hide" onchange="Share.upload(this)"><div id="sh-photos"></div>
      ${home ? `<div class="sh-sub" style="margin-top:12px;" id="sh-sheet" role="status">${e(w.sheetMsg)}</div><div style="margin-top:12px;">${inp('address', 'Address on the picture', 'autocomplete="off"')}<div class="sh-two">${inp('city', 'Town')}${inp('sqft', 'Square feet', 'inputmode="numeric"')}</div><div class="sh-two">${inp('beds', 'Beds', 'inputmode="numeric"')}${inp('baths', 'Baths', 'inputmode="decimal"')}</div></div>` : ''}

      <h3 class="sh-h">2. The caption</h3>
      ${home ? `${w.d || w.L ? '' : `<label class="sh-tick"><input type="checkbox" ${f.mine ? 'checked' : ''} onchange="Share.set('mine',this.checked,true)"> This is my own listing</label>`}
        <label class="sh-tick"><input type="checkbox" ${f.noMls ? 'checked' : ''} onchange="Share.set('noMls',this.checked,true)"> This home was not on MLS®</label>
        ${f.noMls ? '' : inp('mls', 'MLS® number', 'inputmode="numeric"')}
        ${f.mine || f.noMls ? '' : `<div class="sh-two">${inp('brokerage', 'Listing brokerage')}${inp('brokeragePhone', 'Their phone', 'inputmode="tel"')}</div>`}` : ''}
      <div class="form-group"><label class="form-label" for="sh-real">${w.type === 'listed' ? 'One real thing about this home' : "One real thing about this client's journey"}</label>
        <input class="form-input" id="sh-real" maxlength="200" value="${e(f.real)}" oninput="Share.set('real',this.value)">
        ${w.suggest && w.type !== 'listed' && !f.real ? `<button class="sh-link" id="sh-suggest" onclick="Share.useSuggestion()">Use this: "${e(w.suggest)}"</button>` : ''}</div>
      <textarea class="form-input" id="sh-caption" rows="13" aria-label="Caption" oninput="Share._w.text=this.value;Share.recheck()">${e(w.text)}</textarea>
      <div class="sh-two" style="margin-top:8px;"><button class="btn btn-outline btn-sm" id="sh-write" onclick="Share.write()">Write it my way</button><button class="btn btn-outline btn-sm" onclick="Share.another()">Another version</button></div>
      <div class="sh-sub" id="sh-write-msg"></div>

      <h3 class="sh-h">3. Check before you save</h3>
      <div class="sh-two"><div class="form-group"><label class="form-label" for="sh-yesDate">${w.type === 'listed' ? 'Seller said yes on' : 'Client said yes on'}</label><input class="form-input" type="date" id="sh-yesDate" max="${Share.today()}" value="${e(f.yesDate)}" onchange="Share.set('yesDate',this.value)"></div>
        <div class="form-group"><label class="form-label" for="sh-yesHow">How</label><select class="form-input" id="sh-yesHow" onchange="Share.set('yesHow',this.value)"><option value="">Choose</option>${ShareRules.YES_HOW.map(h => `<option ${h === f.yesHow ? 'selected' : ''}>${h}</option>`).join('')}</select></div></div>
      <div id="sh-check"></div>
      <label class="sh-tick"><input type="checkbox" id="sh-both" checked> Save the story size too</label>
      <button class="btn btn-primary btn-block" id="sh-save" onclick="Share.save()" disabled>Save picture and copy caption</button>
      <div class="sh-sub" id="sh-msg" role="status"></div>
      <button class="btn btn-outline btn-block" onclick="Share.later()">Finish later</button>`);
    Share._bind(); Share.paint(); Share.recheck();
  },

  setType(t) { const w = Share._w; if (t === w.type) return; w.type = t; w.ix = 0; Share._use(Share._saved(t)); Share.render(); },
  setSize(s) { Share._w.size = s; for (const k of ['post', 'story']) Share.$('sh-size-' + k).setAttribute('aria-pressed', String(k === s)); Share.paint(); },

  // A field changed. A caption he has not touched is rewritten; one he has
  // edited keeps his words, and only the lines at the end follow along.
  set(k, v, redraw) {
    const w = Share._w, before = Share.ctx(), oldTail = Share.tidy(Share.tail(before)), blank = w.type === 'listed' ? '[Add one real thing about this home]' : ShareRules.BLANK, oldReal = String(w.f.real || '').trim();
    const untouched = w.text === w.auto;
    w.f[k] = v;
    w.auto = Share.caption(Share.ctx());
    if (untouched && !(w.written && k === 'real')) w.text = w.auto;
    else {
      const real = String(w.f.real || '').trim();
      if (k === 'real') { const from = oldReal && w.text.includes(oldReal) ? oldReal : blank; if (w.text.includes(from)) w.text = w.text.replace(from, () => real || blank); }
      if (w.text.includes(oldTail)) w.text = w.text.replace(oldTail, () => Share.tidy(Share.tail(Share.ctx())));
    }
    if (redraw) { const y = Share._scroll(); Share.render(); Share._scroll(y); return; }
    const ta = Share.$('sh-caption'); if (ta) ta.value = w.text;
    if (k === 'real') Share.$('sh-suggest')?.remove();
    if (k === 'mls' && /^\d{7}$/.test(String(v).trim())) Share._fromSheet(w);
    if (['address', 'city', 'beds', 'baths', 'sqft', 'mls'].includes(k)) Share.paint();
    Share.recheck();
  },
  _scroll(y) { let el = Share.$('sh-canvas')?.parentElement; while (el && el.scrollHeight <= el.clientHeight + 1) el = el.parentElement; if (!el) return 0; if (y !== undefined) el.scrollTop = y; return el.scrollTop; },
  useSuggestion() { const s = Share._w.suggest; Share.$('sh-real').value = s; Share.set('real', s); },
  another() { const w = Share._w; w.ix++; w.written = ''; w.auto = w.text = Share.caption(Share.ctx()); Share.$('sh-caption').value = w.text; Share.recheck(); },

  async write() {
    const w = Share._w, btn = Share.$('sh-write'), msg = Share.$('sh-write-msg'), c = Share.ctx(), p = Share.prompt(c, w.sec);
    btn.disabled = true; msg.textContent = 'Writing...';
    let text = '';
    try {
      const { data, error } = await db.functions.invoke('claude-chat', { body: { model: Share.MODEL, max_tokens: 2000, system: p.system,
        output_config: { effort: 'low', format: { type: 'json_schema', schema: Share.WRITE } }, messages: [{ role: 'user', content: p.user }] } });
      if (!error) text = Share.accept(data?.text, c, w.sec);
    } catch (_) {}
    if (Share._w !== w || !Share.$('sh-write')) return;
    btn.disabled = false;
    if (!text) { msg.textContent = 'That one did not come out right, so your caption is unchanged. Try again.'; return; }
    msg.textContent = Share.settings.caption_rules ? 'Written with your caption rules.' : 'Add your caption rules in Share settings to make it sound more like you.';
    w.written = text; w.auto = w.text = Share.caption(Share.ctx()); Share.$('sh-caption').value = w.text; Share.recheck();
  },

  recheck() {
    const w = Share._w, el = Share.$('sh-check'), list = ShareRules.check(Share.ctx(), w.ticks);
    w.list = list;
    if (!el) return list;
    el.innerHTML = list.map(i => i.auto === null
      ? `<label class="sh-item"><input type="checkbox" ${i.done ? 'checked' : ''} onchange="Share._w.ticks['${i.id}']=this.checked;Share.recheck()"><span>${Share.esc(i.text)}</span></label>`
      : `<div class="sh-item ${i.done ? 'ok' : 'no'}"><b aria-hidden="true">${i.done ? '✓' : '!'}</b><span>${Share.esc(i.text)}${i.fix ? `<small>${Share.esc(i.fix)}</small>` : ''}</span></div>`).join('');
    const left = list.filter(i => !i.done).length, ok = ShareRules.ready(list);
    Share.$('sh-save').disabled = !ok || !!w.saving;
    Share.$('sh-msg').textContent = ok ? '' : `${left} thing${left === 1 ? '' : 's'} left to check.`;
    return list;
  },

  // ── Picture ──────────────────────────────────────────────────────────────
  _opts() { const w = Share._w, i = Share._img || {}; return { ...w.f, type: w.type, settings: Share.settings, photo: w.photo, zoom: w.zoom, fx: w.fx, fy: w.fy, headshot: i.headshot, logo: i.logo }; },
  paint() {
    if (Share._raf) return;
    Share._raf = requestAnimationFrame(() => { Share._raf = 0; const c = Share.$('sh-canvas'); if (c && Share._w) ShareCard.draw(c, Share._opts(), Share._w.size); });
  },
  _bind() {
    const c = Share.$('sh-canvas'), w = Share._w; let at = null;
    c.onpointerdown = e => { if (!w.photo) return; at = { x: e.clientX, y: e.clientY, fx: w.fx, fy: w.fy }; try { c.setPointerCapture(e.pointerId); } catch (_) {} };
    c.onpointermove = e => {
      if (!at) return;
      const k = 1080 / c.getBoundingClientRect().width, h = ShareCard.photoH(w.size), b = ShareCard.coverBox(w.photo.width, w.photo.height, 1080, h, w.zoom, 0, 0);
      const move = (from, px, spare) => spare > 1 ? Math.min(1, Math.max(0, from - px * k / spare)) : .5;
      w.fx = move(at.fx, e.clientX - at.x, b.dw - 1080); w.fy = move(at.fy, e.clientY - at.y, b.dh - h); Share.paint();
    };
    c.onpointerup = c.onpointercancel = () => { at = null; };
  },
  async usePhoto(blob) {
    const w = Share._w, url = URL.createObjectURL(blob);
    const img = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = url; });
    if (!img) { URL.revokeObjectURL(url); App.toast('That photo could not be opened. Try a JPG or PNG.', 'var(--red)'); return; }
    // A copy at a workable size, so dragging stays smooth on a phone
    const k = Math.min(1, 2600 / Math.max(img.width, img.height)), cv = document.createElement('canvas');
    cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k); cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
    if (Share._w !== w) return;
    w.photo = cv; w.zoom = 1; w.fx = w.fy = .5; delete w.ticks.photo_ok;      // a new photo needs its own OK
    const small = Math.min(img.width / 1080, img.height / ShareCard.photoH('post')) < .9;
    if (Share.$('sh-hint')) Share.$('sh-hint').textContent = small ? 'This photo is small and may look soft. Use the original if you can.' : 'Drag the photo to move it.';
    if (Share.$('sh-zoom')) Share.$('sh-zoom').value = 100;
    Share.paint(); Share.recheck();
  },
  // Clear the box afterwards, so picking the same photo again still counts
  async upload(el) { const f = el.files?.[0]; if (f) { await Share.usePhoto(f); el.value = ''; } },
  async dealPhotos() {
    const w = Share._w, box = Share.$('sh-photos'); box.innerHTML = '<div class="sh-sub">Looking...</div>';
    const pic = /\.(jpe?g|png|webp|heic)$/i, quiet = q => q.then(r => r.data || [], () => []);
    const [a, b] = await Promise.all([quiet(db.from('deal_documents').select('file_name, file_path').eq('pipeline_id', w.d.id)),
      w.d.client_id ? quiet(db.from('client_documents').select('file_name, file_path, category').eq('client_id', w.d.client_id)) : []]);
    w.pics = [...a.map(x => ({ ...x, b: 'deal-docs' })), ...b.filter(x => x.category !== 'marketing').map(x => ({ ...x, b: 'client-docs' }))].filter(x => pic.test(x.file_path || ''));
    box.innerHTML = w.pics.length ? `<div class="sh-sub">Pick one:</div>${w.pics.map((x, i) => `<button class="sh-link" onclick="Share.pickDealPhoto(${i})">🖼 ${Share.esc(x.file_name || 'Photo')}</button>`).join('')}` : '<div class="sh-sub">There are no photos on this deal yet. Upload one instead.</div>';
  },
  async pickDealPhoto(i) {
    const x = Share._w.pics[i], { data } = await db.storage.from(x.b).download(x.file_path);
    if (!data) { App.toast('Could not open that photo', 'var(--red)'); return; }
    Share.$('sh-photos').innerHTML = ''; await Share.usePhoto(data);
  },

  // ── Saving ───────────────────────────────────────────────────────────────
  fileName(type, address, size) { return `${{ accepted: 'Offer-Accepted', closed: 'Sold-and-Closed', listed: 'Just-Listed', thanks: 'Thank-You' }[type]}${type === 'thanks' ? '' : `-${ShareCard.street(address).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '')}`}${size === 'story' ? '-Story' : ''}.png`.replace('-.', '.'); },
  async _record(status) {
    const w = Share._w, { real, ...f } = w.f;
    const row = { agent_id: currentAgent.id, pipeline_id: w.d?.id || null, listing_id: w.d ? null : w.L?.id || null, post_type: w.type, status, fields: { ...f, real }, caption: w.text,
      checklist: (w.list || []).map(i => ({ id: i.id, text: i.text, done: i.done, by: i.auto === null ? 'ticked' : 'seen' })), updated_at: new Date().toISOString(), ...(status === 'saved' ? { saved_at: new Date().toISOString() } : {}) };
    const was = Share.posts.find(p => p.id === w.id);
    if (status === 'draft' && was?.status === 'saved') row.status = 'saved';
    const { data, error } = await (w.id ? db.from('share_posts').update(row).eq('id', w.id) : db.from('share_posts').insert(row)).select('*').single();
    if (error) throw error;
    w.id = data.id; Share.posts = [data, ...Share.posts.filter(p => p.id !== data.id)];
    if (w.d) {
      const up = { share_yes_date: f.yesDate || null, share_yes_how: f.yesHow || null, listing_brokerage: f.brokerage || null, listing_brokerage_phone: f.brokeragePhone || null };
      const r = await db.from('pipeline').update(up).eq('id', w.d.id);
      if (r.error) throw r.error;
      Object.assign(w.d, up);
    }
  },
  async later() {
    const w = Share._w;
    try { await Share._record('draft'); App.closeModal(); App.toast('Saved for later. You will pick the photo again.'); if (w.d) Share.redrawLine(w.d.id); }
    catch (_) { App.toast('That did not save. Please try again.', 'var(--red)'); }
  },

  // Everything happens inside his one tap: Safari only allows copying and the
  // share sheet straight after a tap, so the database comes last.
  async save() {
    const w = Share._w, msg = Share.$('sh-msg');
    if (w.saving || !ShareRules.ready(Share.recheck())) return;
    w.saving = true; Share.$('sh-save').disabled = true; msg.textContent = 'Making the picture...';
    const copied = navigator.clipboard?.writeText ? navigator.clipboard.writeText(w.text).then(() => true, () => false) : Promise.resolve(false);
    let how = 'failed';
    try {
      const sizes = Share.$('sh-both').checked ? ['post', 'story'] : [w.size];
      const { photo, headshot, logo, ...o } = Share._opts(), key = JSON.stringify([sizes, o]);
      const files = w.made?.key === key && w.made.photo === photo ? w.made.files : await Promise.all(sizes.map(async s => {
        const cv = ShareCard.draw(document.createElement('canvas'), Share._opts(), s);
        const b = await new Promise(r => cv.toBlob(r, 'image/png'));
        if (!b) throw new Error('no picture');
        return new File([b], Share.fileName(w.type, w.f.address, s), { type: 'image/png' });
      }));
      w.made = { key, photo, files };
      how = await Share.deliver(files);
    } catch (e) { console.error('[Share] save', e); }
    const ok = await copied;
    w.saving = false;
    if (Share._w !== w || !Share.$('sh-msg')) return;
    Share.recheck();
    if (how === 'cancelled') { Share.$('sh-msg').textContent = 'The picture was not saved. Tap again when you are ready.'; return; }
    if (how === 'again') { Share.$('sh-msg').textContent = 'The picture is ready. Tap the button once more to save it.'; return; }
    if (how === 'failed') { Share.$('sh-msg').textContent = 'The picture could not be saved. Please try again.'; return; }
    let kept = true;
    try { await Share._record('saved'); } catch (_) { kept = false; }
    Share.$('sh-msg').textContent = `${how === 'sheet' ? 'Picture ready.' : 'Picture saved to your downloads.'} ${ok ? 'Caption copied. Paste it when you post.' : 'The caption did not copy, so select it above and copy it.'}${kept ? '' : ' DealFlow could not keep a record of it, so please tap save again later.'}`;
    if (w.d) Share.redrawLine(w.d.id); else if (Share.$('share-tab')?.offsetParent) Share.loadTab();
  },
  // On a phone the share sheet has "Save Image", which puts it in Photos. A
  // plain download there only opens the picture. If drawing took so long that
  // Safari no longer counts the tap, the next tap saves the finished picture.
  // On a computer, download it.
  async deliver(files) {
    const phone = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    if (phone && navigator.canShare?.({ files })) {
      try { await navigator.share({ files }); return 'sheet'; }
      catch (e) { if (e?.name === 'AbortError') return 'cancelled'; if (e?.name === 'NotAllowedError') return 'again'; throw e; }
    }
    files.forEach((f, i) => setTimeout(() => { const a = document.createElement('a'), u = URL.createObjectURL(f); a.href = u; a.download = f.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); }, i * 400));
    return 'download';
  },

  // ── Settings ─────────────────────────────────────────────────────────────
  async openSettings() {
    Share.css();
    if (!Share._ok) await Share.loadAll();
    if (!Share._ok) { App.toast('Share needs migration 143 in the database first.', 'var(--yellow)'); return; }
    const s = Share.settings, e = Share.esc, inp = (k, l, t = 'text') => `<div class="form-group"><label class="form-label" for="ss-${k}">${l}</label><input class="form-input" type="${t}" id="ss-${k}" value="${e(s[k])}"></div>`;
    App.openModal(`<div class="modal-title sh-pop">Share settings</div><div class="sh-sub">Used on every post. You only do this once.</div>
      ${inp('name', 'Name')}${inp('phone', 'Phone', 'tel')}${inp('email', 'Email', 'email')}${inp('brokerage', 'Brokerage')}
      <div class="form-group"><label class="form-label" for="ss-head">Headshot ${s.headshot_path ? '(yours is saved)' : '(using your website photo)'}</label><input class="form-input" type="file" accept="image/*" id="ss-head"></div>
      <div class="form-group"><label class="form-label" for="ss-logo">Brokerage logo, white on clear ${s.logo_path ? '(yours is saved)' : '(using eXp Realty)'}</label><input class="form-input" type="file" accept="image/png,image/webp" id="ss-logo"></div>
      <div class="form-group"><label class="form-label" for="ss-caption_rules">My caption rules</label><textarea class="form-input" id="ss-caption_rules" rows="5" maxlength="2000" placeholder="How you like captions to sound. For example: keep it short, no hashtags, one emoji.">${e(s.caption_rules)}</textarea></div>
      <button class="btn btn-primary btn-block" id="ss-save" onclick="Share.saveSettings()">Save</button><div class="sh-sub" id="ss-msg" role="status"></div>`);
  },
  async _shrink(file, max, type) {
    const url = URL.createObjectURL(file), img = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = url; });
    if (!img) throw new Error('That picture could not be opened.');
    const k = Math.min(1, max / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    return new Promise(r => c.toBlob(r, type, .9));
  },
  async saveSettings() {
    const v = id => Share.$('ss-' + id).value.trim(), msg = Share.$('ss-msg'), btn = Share.$('ss-save');
    if (!v('name') || !v('phone') || !v('brokerage')) { msg.textContent = 'Your name, phone and brokerage go on every post.'; return; }
    btn.disabled = true; msg.textContent = 'Saving...';
    try {
      const row = { agent_id: currentAgent.id, name: v('name'), phone: v('phone'), email: v('email'), brokerage: v('brokerage'), caption_rules: v('caption_rules'), headshot_path: Share.settings.headshot_path || null, logo_path: Share.settings.logo_path || null, updated_at: new Date().toISOString() };
      for (const [id, key, type, ext] of [['head', 'headshot_path', 'image/jpeg', 'jpg'], ['logo', 'logo_path', 'image/png', 'png']]) {
        const f = Share.$('ss-' + id).files[0]; if (!f) continue;
        const path = `${currentAgent.id}/share/${id}-${Date.now()}.${ext}`, { error } = await db.storage.from('client-docs').upload(path, await Share._shrink(f, 1200, type), { contentType: type });
        if (error) throw error;
        row[key] = path;
      }
      const { error } = await db.from('share_settings').upsert(row, { onConflict: 'agent_id' });
      if (error) throw error;
      Share._img = null; Share.settings = { ...row, saved: true };
      App.closeModal(); App.toast('Share settings saved', 'var(--green)');
    } catch (e) { btn.disabled = false; msg.textContent = 'That did not save. ' + (e.message || 'Please try again.'); }
  },

  css() {
    if (Share.$('share-css')) return;
    const s = document.createElement('style'); s.id = 'share-css';
    s.textContent = `.sh-h{font-size:15px;font-weight:800;margin:20px 0 8px;color:var(--text);} .sh-sub{font-size:13px;color:var(--text2);margin:6px 0;line-height:1.45;}
      .sh-two{display:grid;grid-template-columns:1fr 1fr;gap:8px;} .sh-two>*{min-width:0;text-align:center;} .sh-two>.form-group{text-align:left;} #sh-yesDate,#sh-yesHow{width:100%;min-width:0;height:48px;box-sizing:border-box;} #sh-yesDate{-webkit-appearance:none;appearance:none;} #sh-yesDate::-webkit-date-and-time-value{text-align:left;} .sh-two>:only-child{grid-column:1/-1;}
      .sh-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0;} .sh-canvas{display:block;width:min(100%,290px);margin:0 auto;border-radius:10px;touch-action:none;cursor:grab;background:#C9D2E3;}
      .sh-zoom{display:flex;align-items:center;gap:10px;font-size:13px;color:var(--text2);margin:6px 0 10px;} .sh-zoom input{flex:1;} .sh-hide{position:absolute;width:1px;height:1px;opacity:0;}
      .sh-tick{display:flex;align-items:center;gap:10px;font-size:14px;margin:8px 0 12px;cursor:pointer;} .sh-tick input,.sh-item input{width:20px;height:20px;flex-shrink:0;margin:0;}
      .sh-item{display:flex;gap:10px;align-items:flex-start;padding:10px 0;border-bottom:1px solid var(--border);font-size:14px;line-height:1.4;color:var(--text);} .sh-item b{width:20px;height:20px;border-radius:50%;display:grid;place-items:center;font-size:12px;flex-shrink:0;color:#fff;background:#15803D;} .sh-item.no b{background:#B45309;} .sh-item small{display:block;color:#EAB308;font-size:13px;margin-top:2px;} body.theme-light .sh-item small{color:#92400E;} label.sh-item{cursor:pointer;}
      .sh-link{display:block;width:100%;text-align:left;background:none;border:0;padding:8px 0;font:inherit;font-size:14px;color:var(--accent2);cursor:pointer;} #sh-caption{line-height:1.5;} #sh-save:disabled{opacity:.45;cursor:not-allowed;}
      .sh-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:12px 14px;background:var(--card);border:1px solid var(--border);border-radius:12px;margin-bottom:8px;} .sh-row span{min-width:0;} .sh-row small{display:block;color:var(--text2);font-size:12.5px;}
      @media(max-width:768px){body:has(#modal-overlay.open .sh-pop) :is(#mobile-bottom-nav,#mobile-fab){display:none!important;}}`;
    document.head.appendChild(s);
  },
};

if (typeof window !== 'undefined') window.Share = Share;
