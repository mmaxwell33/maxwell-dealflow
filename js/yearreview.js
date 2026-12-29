// js/yearreview.js
// Year in review (Step 10, Part 3): matching cards in the Marketing tab, each
// its own picture. The counting is in js/yearrules.js and only uses records
// saved in DealFlow. Drawn on Maxwell's own post template (js/sharecard.js).
// DealFlow never posts anything: it saves the pictures and copies the caption.

const YearReview = {
  _w: null,
  num(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ','); },
  one(n, a, b) { return n === 1 ? a : b; },

  // ── What each card says ──────────────────────────────────────────────────
  // so far: the year is not over yet
  words(id, c, year, soFar) {
    const N = YearReview.num, one = YearReview.one, end = soFar ? 'so far this year' : `in ${year}`;
    const list = c.towns.names, names = list.length > 10 ? `${list.slice(0, 9).join(', ')} and ${list.length - 9} more` : list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join('');
    return {
      cover: { big: String(year), sub: soFar ? 'My year so far' : 'A look back at my year', title: ['MY YEAR', 'in Review', 84, 124] },
      homes: { big: N(c.homes.n), sub: `different ${one(c.homes.n, 'home', 'homes')} seen with my clients ${end}`, title: [one(c.homes.n, 'HOME', 'HOMES'), 'Toured', 92, 140] },
      towns: { big: N(c.towns.n), sub: names, title: [one(c.towns.n, 'COMMUNITY', 'COMMUNITIES'), 'Covered', 84, 128] },
      km: { big: N(c.km.n), sub: `on the road for my clients ${end}`, title: ['KILOMETRES', 'Driven', 84, 128] },
      month: { big: c.month.names.join(' & '), sub: c.month.n ? `${N(c.month.n)} ${one(c.month.n, 'home', 'homes')} toured${c.month.names.length > 1 ? ' each month' : ''}` : '', title: ['BUSIEST', c.month.names.length > 1 ? 'Months' : 'Month', 92, 140] },
      thanks: { say: 'To every client who trusted me this year', sub: '', title: ['THANK', 'You', 88, 104] },
      sold: { big: N(c.sold.n), sub: `closed with my clients ${end}`, title: [one(c.sold.n, 'HOME', 'HOMES'), 'Bought & Sold', 84, 118] },
      dollars: { big: `$${N(c.dollars.n)}`, sub: `in homes bought and sold with my clients ${end}`, title: ['TOTAL', 'Value', 92, 140] },
    }[id];
  },
  caption(on, c, year, settings, soFar) {
    const N = YearReview.num, one = YearReview.one, bits = [];
    if (on.includes('homes')) bits.push(`${N(c.homes.n)} ${one(c.homes.n, 'home', 'homes')} toured`);
    if (on.includes('towns')) bits.push(`${N(c.towns.n)} ${one(c.towns.n, 'community', 'communities')} covered`);
    if (on.includes('km')) bits.push(`${N(c.km.n)} kilometres driven`);
    if (on.includes('sold')) bits.push(`${N(c.sold.n)} ${one(c.sold.n, 'home', 'homes')} bought and sold`);
    const all = bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0];
    const m = on.includes('month') && c.month.n ? `${c.month.names.join(' and ')} kept me the busiest.` : '';
    return Share.tidy([`${soFar ? `${year} SO FAR` : `MY ${year}`} 🏡`, [all && `${all}.`, m].filter(Boolean).join(' '), 'Thank you to every client who trusted me this year. I appreciate you. 🙏', Share.tail({ type: 'thanks', settings })].filter(Boolean).join('\n\n'));
  },

  // ── Drawing ──────────────────────────────────────────────────────────────
  // The top of the card: navy, or his photo under navy, with the number on it
  art(w, year, photo) {
    const W = 1080, H = ShareCard.photoH('post'), c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = c.getContext('2d'), bg = g.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#1B2C63'); bg.addColorStop(1, '#0F1A3C'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
    if (photo) { const b = ShareCard.coverBox(photo.width, photo.height, W, H, 1, .5, .5); g.drawImage(photo, b.x, b.y, b.dw, b.dh); g.fillStyle = 'rgba(15,26,60,0.68)'; g.fillRect(0, 0, W, H); }
    const font = (wt, s, f) => { g.font = `${wt} ${s}px "${f}", sans-serif`; };
    const wrap = (t, max) => { const out = []; let line = ''; for (const x of t.split(' ')) { const next = line ? `${line} ${x}` : x; if (g.measureText(next).width > max && line) { out.push(line); line = x; } else line = next; } return line ? [...out, line] : out; };
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    font(600, 24, 'Post Sans'); if ('letterSpacing' in g) g.letterSpacing = '6px';
    g.fillText(w.title[0] === 'MY YEAR' ? 'REAL ESTATE' : `${year} IN REVIEW`, 543, 118); if ('letterSpacing' in g) g.letterSpacing = '0px';
    if (w.say) {
      font(500, 104, 'Post Serif'); const L = wrap(w.say, 840), y0 = 520 - (L.length - 1) * 58; L.forEach((t, i) => g.fillText(t, 540, y0 + i * 116));
    } else {
      let s = 380; // Post Numbers has the modern 1; the usual serif 1 looks like the letter I
      do { font(500, s, 'Post Numbers", "Post Serif'); } while (g.measureText(w.big).width > 900 && (s -= 4) > 60);
      g.textBaseline = 'alphabetic'; g.fillText(w.big, 540, 555); g.textBaseline = 'middle'; g.fillRect(480, 672, 120, 3);
      let z = 38, L; do { font(500, z, 'Post Sans'); L = wrap(w.sub, 820); } while (L.length > 4 && (z -= 2) > 24);
      L.forEach((t, i) => g.fillText(t, 540, 738 + i * z * 1.4));
    }
    return c;
  },
  draw(canvas, id) {
    const w = YearReview._w, x = YearReview.words(id, w.c, w.year, w.soFar), i = Share._img || {};
    return ShareCard.draw(canvas, { settings: Share.settings, headshot: i.headshot, logo: i.logo, photo: YearReview.art(x, w.year, w.photo), zoom: 1, fx: .5, fy: .5, words: { title: x.title, city: Share.settings.brokerage || '' } }, 'post');
  },

  // ── Loading ──────────────────────────────────────────────────────────────
  // Every page of records, or an error: a part-loaded list would count wrong
  async _all(make) {
    const out = [];
    for (let i = 0; ; i += 1000) {
      const { data, error } = await make().range(i, i + 999);
      if (error) throw error;
      out.push(...(data || []));
      if ((data || []).length < 1000) return out;
    }
  },
  async load() {
    const all = YearReview._all, me = currentAgent.id;
    const [viewings, clients, trips, deals] = await Promise.all([
      all(() => db.from('viewings').select('id, client_id, property_address, viewing_date, viewing_status').order('id')),
      all(() => db.from('clients').select('id, status').eq('agent_id', me).order('id')),
      all(() => db.from('mileage_trips').select('id, trip_date, end_address, distance_km').eq('agent_id', me).order('id')),
      all(() => db.from('pipeline').select('id, client_id, stage, archived_at, closing_date, property_address, offer_amount').eq('agent_id', me).order('id')),
    ]);
    const mine = new Set(clients.map(c => c.id));
    return { viewings: viewings.filter(v => mine.has(v.client_id)), clients, trips, deals };
  },

  async open() {
    App.openModal('<div class="modal-title sh-pop">Year in review</div><div class="sh-sub">Counting your records...</div>');
    Share.css(); YearReview.css();
    try {
      if (!Share._ok) await Share.loadAll();
      if (!Share._ok) throw new Error('settings');
      const [r] = await Promise.all([YearReview.load(), ShareCard.loadFonts(), Share._brand()]);
      const now = Share.today(), years = [...new Set([+now.slice(0, 4), ...r.viewings.map(v => +String(v.viewing_date || '').slice(0, 4)), ...r.trips.map(t => +String(t.trip_date || '').slice(0, 4))])].filter(y => y > 2000 && y <= +now.slice(0, 4)).sort((a, b) => b - a).slice(0, 5);
      // In January the year to look back on is the one that just ended
      const last = +now.slice(0, 4) - 1, year = now.slice(5, 7) === '01' && years.includes(last) ? last : +now.slice(0, 4);
      YearReview._w = { r, years, photo: null, photoOk: false };
      YearReview.setYear(year);
    } catch (e) {
      console.error('[YearReview]', e);
      App.openModal('<div class="modal-title sh-pop">Year in review</div><div class="sh-sub">Your records did not load, so nothing was counted. Please try again.</div><button class="btn btn-primary btn-block" onclick="YearReview.open()">Try again</button>');
    }
  },
  setYear(y) {
    const w = YearReview._w, now = Share.today();
    w.year = +y; w.c = YearRules.count(w.r, w.year); w.on = YearRules.start(w.c); w.soFar = String(y) === now.slice(0, 4) && now.slice(5) < '12-15';
    w.made = null; w.text = w.auto = YearReview.caption(w.on, w.c, w.year, Share.settings, w.soFar);
    YearReview.render();
  },

  value(id) {
    const c = YearReview._w.c, N = YearReview.num;
    return { homes: () => N(c.homes.n), towns: () => N(c.towns.n), km: () => `${N(c.km.n)} km`, month: () => c.month.names.join(' & ') || 'None', sold: () => N(c.sold.n), dollars: () => `$${N(c.dollars.n)}` }[id]?.() || '';
  },
  render() {
    const w = YearReview._w, e = Share.esc;
    App.openModal(`<div class="modal-title sh-pop">Year in review</div>
      <div class="sh-sub">Every number is counted from your own records. Pick 4 to 6 cards.</div>
      <div class="form-group"><label class="form-label" for="yr-year">Year</label><select class="form-input" id="yr-year" onchange="YearReview.setYear(this.value)">${w.years.map(y => `<option ${y === w.year ? 'selected' : ''}>${y}</option>`).join('')}</select></div>
      <h3 class="sh-h">1. The cards</h3><div id="yr-strip" class="yr-strip" tabindex="0" aria-label="Preview of the cards"></div>
      <div class="sh-sub" id="yr-count" role="status"></div>
      ${YearRules.CARDS.map(k => YearReview.rowHTML(k)).join('')}
      <div class="sh-two" style="margin-top:12px;"><label class="btn btn-outline" for="yr-photo">📷 ${w.photo ? 'Change the photo' : 'Photo behind them'}</label>${w.photo ? '<button class="btn btn-outline" onclick="YearReview.noPhoto()">Remove photo</button>' : ''}</div>
      <input type="file" id="yr-photo" accept="image/*" class="sh-hide" onchange="YearReview.upload(this)">
      <h3 class="sh-h">2. The caption</h3><textarea class="form-input" id="yr-caption" rows="11" aria-label="Caption" style="line-height:1.5;" oninput="YearReview._w.text=this.value;YearReview.recheck()">${e(w.text)}</textarea>
      <h3 class="sh-h">3. Check before you save</h3><div id="yr-check"></div>
      <button class="btn btn-primary btn-block" id="yr-save" style="margin-top:12px;" onclick="YearReview.save()" disabled>Save pictures and copy caption</button><div class="sh-sub" id="yr-msg" role="status"></div>`);
    YearReview.strip(); YearReview.recheck();
  },
  rowHTML(k) {
    const w = YearReview._w, e = Share.esc, tip = YearRules.advice(k.id, w.c), stop = YearRules.blocked(k.id, w.c), src = w.c[k.id];
    return `<div class="yr-row"><label class="yr-pick"><input type="checkbox" data-card="${k.id}" ${w.on.includes(k.id) ? 'checked' : ''} ${stop ? 'disabled' : ''} onchange="YearReview.toggle('${k.id}',this.checked)"><span>${k.name}</span><b>${e(YearReview.value(k.id))}</b></label>
      ${tip ? `<div class="yr-tip">${e(tip)}</div>` : ''}
      ${src ? `<details><summary>Where this came from</summary><div class="sh-sub">${e(src.note)}</div><ul>${src.rows.map(x => `<li><span>${e(x.text)}${x.date ? `<small>${App.fmtDate(x.date)}</small>` : ''}</span><em>${e(x.more)}</em></li>`).join('')}</ul></details>` : ''}</div>`;
  },
  toggle(id, on) {
    const w = YearReview._w, same = w.text === w.auto;
    w.on = YearRules.CARDS.map(k => k.id).filter(k => (k === id ? on : w.on.includes(k))); w.made = null;
    w.auto = YearReview.caption(w.on, w.c, w.year, Share.settings, w.soFar);
    if (same) { w.text = w.auto; Share.$('yr-caption').value = w.text; }        // his own edits are kept
    YearReview.strip(); YearReview.recheck();
  },
  // The cards in posting order: thank you always goes last
  order() { const on = YearReview._w.on; return [...on.filter(x => x !== 'thanks'), ...on.filter(x => x === 'thanks')]; },
  strip() {
    const box = Share.$('yr-strip'); if (!box) return;
    box.innerHTML = YearReview.order().map(id => `<canvas data-year-card="${id}" role="img" aria-label="${YearRules.CARDS.find(k => k.id === id).name} card"></canvas>`).join('');
    for (const c of box.children) YearReview.draw(c, c.dataset.yearCard);
  },
  recheck() {
    const w = YearReview._w, n = w.on.length, c = { type: 'thanks', settings: Share.settings, caption: w.text }, keep = ['brokerage', 'claim'];
    const list = ShareRules.check(c, {}).filter(i => keep.includes(i.id));
    if (w.photo) list.push({ id: 'photo_ok', text: ShareRules.ITEMS.find(i => i.id === 'photo_ok').text, auto: null, done: w.photoOk, fix: '' });
    const ok = YearRules.okCount(n) && ShareRules.ready(list);
    Share.$('yr-count').textContent = YearRules.okCount(n) ? `${n} cards picked. Swipe to see them all.` : n < YearRules.MIN ? `${n} picked. Pick at least ${YearRules.MIN}.` : `${n} picked. Turn off ${n - YearRules.MAX} to get to ${YearRules.MAX}.`;
    Share.$('yr-check').innerHTML = list.map(i => i.auto === null ? `<label class="sh-item"><input type="checkbox" ${i.done ? 'checked' : ''} onchange="YearReview._w.photoOk=this.checked;YearReview.recheck()"><span>${Share.esc(i.text)}</span></label>`
      : `<div class="sh-item ${i.done ? 'ok' : 'no'}"><b aria-hidden="true">${i.done ? '✓' : '!'}</b><span>${Share.esc(i.text)}${i.fix ? `<small>${Share.esc(i.fix)}</small>` : ''}</span></div>`).join('');
    Share.$('yr-save').disabled = !ok || !!w.saving;
    return ok;
  },

  async upload(el) {
    const f = el.files?.[0], w = YearReview._w; if (!f) return;
    const url = URL.createObjectURL(f), img = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = url; });
    if (!img) { URL.revokeObjectURL(url); App.toast('That photo could not be opened. Try a JPG or PNG.', 'var(--red)'); return; }
    const k = Math.min(1, 1800 / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
    if (YearReview._w !== w) return;
    w.photo = c; w.photoOk = false; w.made = null; YearReview.render();
  },
  noPhoto() { const w = YearReview._w; w.photo = null; w.photoOk = false; w.made = null; YearReview.render(); },

  // As in js/share.js: copy and share straight from the tap. If drawing takes
  // too long for Safari, the next tap saves the finished pictures.
  async save() {
    const w = YearReview._w;
    if (w.saving || !YearReview.recheck()) return;
    w.saving = true; Share.$('yr-save').disabled = true; Share.$('yr-msg').textContent = 'Making the pictures...';
    const copied = navigator.clipboard?.writeText ? navigator.clipboard.writeText(w.text).then(() => true, () => false) : Promise.resolve(false);
    let how = 'failed'; const n = w.on.length;
    try {
      if (!w.made) {
        const cards = [...Share.$('yr-strip').children];
        w.made = await Promise.all(cards.map(async (c, i) => { const b = await new Promise(r => c.toBlob(r, 'image/png')); if (!b) throw new Error('no picture'); return new File([b], `${w.year}-in-Review-${i + 1}-${c.dataset.yearCard}.png`, { type: 'image/png' }); }));
      }
      how = await Share.deliver(w.made);
    } catch (e) { w.made = null; console.error('[YearReview] save', e); }
    const ok = await copied; w.saving = false;
    if (YearReview._w !== w || !Share.$('yr-msg')) return;
    YearReview.recheck();
    Share.$('yr-msg').textContent = how === 'cancelled' ? 'The pictures were not saved. Tap again when you are ready.' : how === 'again' ? 'The pictures are ready. Tap the button once more to save them.' : how === 'failed' ? 'The pictures could not be saved. Please try again.'
      : `${how === 'sheet' ? `${n} pictures ready.` : `${n} pictures saved to your downloads.`} ${ok ? 'Caption copied. Paste it when you post.' : 'The caption did not copy, so select it above and copy it.'}`;
  },

  css() {
    if (Share.$('year-css')) return;
    const s = document.createElement('style'); s.id = 'year-css';
    s.textContent = `#yr-save:disabled{opacity:.45;cursor:not-allowed;} .yr-strip{display:flex;gap:10px;overflow-x:auto;scroll-snap-type:x proximity;padding:2px 0 8px;} .yr-strip canvas{width:210px;flex:0 0 210px;height:auto;border-radius:10px;scroll-snap-align:start;}
      .yr-row{border-bottom:1px solid var(--border);padding:6px 0;} .yr-pick{display:flex;align-items:center;gap:10px;min-height:40px;font-size:15px;cursor:pointer;color:var(--text);} .yr-pick input{width:20px;height:20px;margin:0;flex-shrink:0;} .yr-pick span{flex:1;} .yr-pick b{text-align:right;}
      .yr-tip{font-size:13px;color:#EAB308;margin:0 0 4px 30px;line-height:1.4;} body.theme-light .yr-tip{color:#92400E;} .yr-row details{margin-left:30px;} .yr-row summary{font-size:13px;color:var(--accent2);cursor:pointer;padding:6px 0;}
      .yr-row ul{list-style:none;margin:0 0 8px;padding:0;max-height:240px;overflow-y:auto;} .yr-row li{display:flex;justify-content:space-between;gap:10px;font-size:13px;padding:6px 0;border-top:1px solid var(--border);color:var(--text);} .yr-row li small{display:block;color:var(--text2);} .yr-row li em{font-style:normal;color:var(--text2);text-align:right;flex-shrink:0;max-width:45%;}`;
    document.head.appendChild(s);
  },
};

if (typeof window !== 'undefined') window.YearReview = YearReview;
