// js/signaturepost.js
// The "Signature" style for Create a post (js/marketing.js): copies Maxwell's
// current Instagram closing posts.
//   • listing photo edge to edge
//   • street address tag, top right (can be switched off)
//   • headshot in a white ring, bottom left
//   • a clear bar with BED | BATH | SQ FT
//   • "SOLD & Closed" (serif capitals + script), a thin rule, ST. JOHN'S, NL,
//     name + REALTOR®, phone | email, the eXp logo, MLS® number
// And a caption in his own posting voice, with "Listed by ..." when another
// brokerage had the listing. Never a client name, never a price, no dashes.
// The headshot is kept on this device only (localStorage), never uploaded.
// The pure helpers (top half) are tested in tests/unit/signaturepost.test.js.

const SignaturePost = {
  HEAD_KEY: 'mk-headshot',
  DEFAULTS: { head: 110, specs: 24, name: 36 },
  // Thin champagne-gold frame set in from the edges (like a framed print)
  FRAME: { inset: 28, width: 2.5, color: '#D4B47A' },
  SERIF: 'Didot, "Bodoni 72", "Bodoni MT", "Playfair Display", Georgia, serif',
  SCRIPT: '"Snell Roundhand", "Savoye LET", "Apple Chancery", "Brush Script MT", "Segoe Script", cursive',
  SANS: '"Helvetica Neue", "Avenir Next", Arial, sans-serif',

  TITLES: {
    sold:     { big: 'SOLD',  script: '& Closed',  caps: 'SOLD & CLOSED' },
    accepted: { big: 'OFFER', script: 'Accepted',  caps: 'OFFER ACCEPTED' },
  },

  // ── Pure helpers ──────────────────────────────────────────────────────────
  // '65 Example Crescent, St. John's, NL A1A 1A1' -> '65 Example Crescent'
  streetOnly(addr) {
    return String(addr || '').split(',')[0].replace(/\s+/g, ' ').trim();
  },

  // '3170' / '3,170' -> '3,170'
  sqft(v) {
    const d = String(v || '').replace(/[^\d]/g, '');
    return d ? d.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : '';
  },

  // The parts of the clear bar, in his order: beds, baths, square feet
  specs(f) {
    return [
      f.beds ? `${String(f.beds).trim()} BED` : '',
      f.baths ? `${String(f.baths).trim()} BATH` : '',
      SignaturePost.sqft(f.sqft) ? `${SignaturePost.sqft(f.sqft)} SQ FT` : '',
    ].filter(Boolean);
  },

  // '709-325-0545' -> '709.325.0545' (the way his posts print it)
  dotPhone(p) {
    const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    return d.length === 10 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}` : String(p || '').trim();
  },

  // "ST. JOHN'S, NL"
  placeLine(area) {
    const a = String(area || '').trim() || "St. John's";
    return `${a.toUpperCase()}, NL`;
  },

  // ' before Christmas. 🎄' from 1 to 24 December (local date), otherwise '.'
  season(ymd) {
    const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(ymd || ''));
    return m && m[1] === '12' && +m[2] <= 24 ? ' before Christmas. 🎄' : '.';
  },

  // The caption, in his voice. o = { tpl: 'sold'|'accepted', kind: 'existing'|'new',
  // address, showAddress, area, listedBy, name, phone, email, today, ix }
  caption(o) {
    const ix = Math.max(0, o.ix | 0);
    const pick = arr => arr[ix % arr.length];
    const street = o.showAddress ? SignaturePost.streetOnly(o.address) : '';
    const area = String(o.area || '').trim() || "St. John's";
    const where = street ? `at ${street}` : `in ${area}`;
    const sold = o.tpl !== 'accepted';
    const isNew = o.kind === 'new';
    const lines = [];
    if (sold) {
      lines.push(isNew ? pick(['SOLD AND CLOSED! 🏡🔑', 'SOLD & CLOSED! 🔑', 'FROM PLANS TO KEYS! 🔑']) : pick(['SOLD & CLOSED! 🔑', 'SOLD AND CLOSED! 🏡🔑', 'ANOTHER ONE SOLD & CLOSED! 🔑']));
      if (isNew) lines.push(pick([
        `It was good to see this new build finally come together. Congratulations to my clients on closing ${where}!`,
        `From the first plans to the keys. Congratulations to my clients on closing on their brand new home ${where}!`,
        `Congratulations to my clients on closing on their new build ${where}! Watching it come together was a pleasure.`,
      ]));
      else lines.push(pick([
        `Congratulations to my clients on closing ${where}! Happy to see you settled in${SignaturePost.season(o.today)}`,
        `Congratulations to my good friends on closing ${where}! Happy to see you settled in${SignaturePost.season(o.today)}`,
        `It's official! Congratulations to my clients on closing ${where}.`,
      ]));
      lines.push(pick(['Thank you for trusting me with this one. Enjoy your new place!', 'Thank you for trusting me with such a big move. Enjoy every moment in your new home!', 'Thank you for letting me be part of this. Enjoy your new place!']));
    } else {
      lines.push(pick(['OFFER ACCEPTED! 🔑', 'ACCEPTED OFFER! 🏡', 'OFFER ACCEPTED! 🎉']));
      lines.push(pick([
        `Congratulations to my clients on their accepted offer ${where}! Next stop, closing day.`,
        `We got it! Congratulations to my clients on their accepted offer ${where}.`,
        `One big step closer to the keys. Congratulations to my clients on their accepted offer ${where}!`,
      ]));
    }
    lines.push(pick([
      "Thinking of buying or selling in St. John's, Mount Pearl or Paradise? Feel free to reach out anytime.",
      "Thinking of making a move in St. John's, Mount Pearl or Paradise? I'd be glad to help. Reach out anytime.",
      "Planning a move in the new year? Feel free to reach out anytime.",
    ]));
    const by = String(o.listedBy || '').trim();
    if (by) lines.push(`Listed by ${by}`);
    const parts = String(o.name || 'Maxwell Midodzi').replace(/\s+/g, ' ').trim().split(' ');
    const signName = parts.length > 2 ? `${parts[0]} ${parts[parts.length - 1]}` : parts.join(' ');
    lines.push([`${signName}, REALTOR®`, 'eXp Realty', o.phone ? `📞 ${String(o.phone).trim()}` : '', o.email ? `📧 ${String(o.email).trim()}` : ''].filter(Boolean).join('\n'));
    // No long dashes, ever, even if one comes in through a typed field.
    return lines.join('\n\n').replace(/\s*[\u2013\u2014]\s*/g, ', ');
  },

  // ── Headshot (this device only) ───────────────────────────────────────────
  _headImg: null,
  loadHeadshot(onReady) {
    let url = null;
    try { url = localStorage.getItem(SignaturePost.HEAD_KEY); } catch (_) {}
    if (!url) { SignaturePost._headImg = null; return; }
    const img = new Image();
    img.onload = () => { SignaturePost._headImg = img; if (onReady) onReady(); };
    img.src = url;
  },
  // Shrinks the photo to a 480px square JPEG so it fits in the browser's storage.
  setHeadshot(file, onReady) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      const img = new Image();
      img.onload = () => {
        const s = Math.min(img.width, img.height);
        const c = document.createElement('canvas'); c.width = c.height = 480;
        c.getContext('2d').drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 480, 480);
        const url = c.toDataURL('image/jpeg', 0.88);
        try { localStorage.setItem(SignaturePost.HEAD_KEY, url); } catch (_) {}
        const done = new Image();
        done.onload = () => { SignaturePost._headImg = done; if (onReady) onReady(); };
        done.src = url;
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  },
  clearHeadshot() {
    try { localStorage.removeItem(SignaturePost.HEAD_KEY); } catch (_) {}
    SignaturePost._headImg = null;
  },

  // ── Drawing (1080 x 1080) ─────────────────────────────────────────────────
  // o = { tpl, f (fields), address, showAddress, name, phone, email, photo,
  //       logo, sizes, offsets }. Returns hit boxes for dragging.
  draw(ctx, o) {
    const W = 1080, hits = {};
    const SZ = Object.assign({}, SignaturePost.DEFAULTS, o.sizes || {});
    const OF = Object.assign({ head: { x: 0, y: 0 }, specs: { x: 0, y: 0 }, name: { x: 0, y: 0 } }, o.offsets || {});
    const T = SignaturePost.TITLES[o.tpl] || SignaturePost.TITLES.sold;
    const round = (x, y, w, h, r) => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h); };
    const track = (str, x, y, gap) => { let cx = x; [...str].forEach(c => { ctx.fillText(c, cx, y); cx += ctx.measureText(c).width + gap; }); return cx - gap - x; };
    const fit = (str, weight, size, family, maxW, min = 12) => {
      let s = size; ctx.font = `${weight} ${s}px ${family}`;
      while (ctx.measureText(str).width > maxW && s > min) { s -= 1; ctx.font = `${weight} ${s}px ${family}`; }
      return s;
    };

    // Photo, edge to edge
    if (o.photo) {
      const sc = Math.max(W / o.photo.width, W / o.photo.height);
      const w = o.photo.width * sc, h = o.photo.height * sc;
      ctx.drawImage(o.photo, (W - w) / 2, (W - h) / 2, w, h);
    } else {
      const g = ctx.createLinearGradient(0, 0, W, W);
      g.addColorStop(0, '#3a4150'); g.addColorStop(1, '#1c2028');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, W);
      ctx.fillStyle = 'rgba(255,255,255,.55)'; ctx.font = `300 26px ${SignaturePost.SANS}`; ctx.textAlign = 'center';
      ctx.fillText('ADD THE LISTING PHOTO', W / 2, 380); ctx.textAlign = 'left';
    }

    // Smoky panel across the lower part so white text always reads
    const PT = 670;
    const sm = ctx.createLinearGradient(0, PT - 90, 0, W);
    sm.addColorStop(0, 'rgba(28,22,18,0)');
    sm.addColorStop(0.22, 'rgba(28,22,18,.55)');
    sm.addColorStop(1, 'rgba(22,18,15,.82)');
    ctx.fillStyle = sm; ctx.fillRect(0, PT - 90, W, W - PT + 90);

    // Address tag, top right
    const street = o.showAddress ? SignaturePost.streetOnly(o.address) : '';
    if (street) {
      const fs = fit(street, 600, 28, SignaturePost.SANS, 600);
      const tw = ctx.measureText(street).width, pad = 22, pin = 26;
      const edge = o.frame ? 56 : 40;
      const bw = tw + pad * 2 + pin + 10, bh = 58, bx = W - edge - bw, by = edge;
      ctx.fillStyle = 'rgba(12,20,44,.92)'; round(bx, by, bw, bh, 10); ctx.fill();
      // map pin
      const px = bx + pad + pin / 2, py = by + bh / 2 - 3;
      ctx.fillStyle = '#fff'; ctx.beginPath();
      ctx.arc(px, py - 3, 9, Math.PI, 0); ctx.lineTo(px, py + 15); ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(12,20,44,1)'; ctx.beginPath(); ctx.arc(px, py - 3, 3.6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = `600 ${fs}px ${SignaturePost.SANS}`; ctx.textBaseline = 'middle';
      ctx.fillText(street, bx + pad + pin + 10, by + bh / 2 + 1); ctx.textBaseline = 'alphabetic';
    }

    // Headshot in a white ring, bottom left
    const hx = 205, hy = 830, hr = 152;
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 24;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hx, hy, hr + 9, 0, Math.PI * 2); ctx.fill(); ctx.restore();
    ctx.save(); ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.clip();
    if (o.headshot) ctx.drawImage(o.headshot, hx - hr, hy - hr, hr * 2, hr * 2);
    else {
      ctx.fillStyle = '#2b3242'; ctx.fillRect(hx - hr, hy - hr, hr * 2, hr * 2);
      ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.font = `500 22px ${SignaturePost.SANS}`; ctx.textAlign = 'center';
      ctx.fillText('ADD YOUR', hx, hy - 4); ctx.fillText('HEADSHOT', hx, hy + 24); ctx.textAlign = 'left';
    }
    ctx.restore();

    const X0 = 410, X1 = W - 44;

    // Clear bar: BED | BATH | SQ FT
    const specs = SignaturePost.specs(o.f || {});
    if (specs.length) {
      const fs = SZ.specs, bh = Math.round(fs * 2.3);
      const bx = X0 + 20 + OF.specs.x, by = PT - 6 + OF.specs.y, bw = X1 - X0 - 20;
      ctx.fillStyle = 'rgba(0,0,0,.28)'; round(bx, by, bw, bh, 10); ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.75)'; ctx.lineWidth = 1.6; round(bx, by, bw, bh, 10); ctx.stroke();
      ctx.font = `500 ${fs}px ${SignaturePost.SANS}`; ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle';
      const cell = bw / specs.length;
      specs.forEach((s, i) => {
        let tfs = fs; ctx.font = `500 ${tfs}px ${SignaturePost.SANS}`;
        while (ctx.measureText(s).width > cell - 24 && tfs > 12) { tfs -= 1; ctx.font = `500 ${tfs}px ${SignaturePost.SANS}`; }
        ctx.textAlign = 'center'; ctx.fillText(s, bx + cell * i + cell / 2, by + bh / 2 + 1);
        if (i) { ctx.fillStyle = 'rgba(255,255,255,.6)'; ctx.fillRect(bx + cell * i, by + bh * 0.25, 1.4, bh * 0.5); ctx.fillStyle = '#fff'; }
      });
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      hits.specs = { x: bx, y: by, w: bw, h: bh };
    }

    // "SOLD & Closed"
    const tx = X0 + 20 + OF.head.x, ty = 852 + OF.head.y;
    // Shrinks to fit between the headshot and the right edge
    const titleW = fs => {
      ctx.font = `300 ${fs}px ${SignaturePost.SERIF}`;
      const b = [...T.big].reduce((w, c) => w + ctx.measureText(c).width, 0) + Math.round(fs * 0.05) * (T.big.length - 1);
      ctx.font = `400 ${Math.round(fs * 1.08)}px ${SignaturePost.SCRIPT}`;
      return b + fs * 0.12 + ctx.measureText(T.script).width;
    };
    let bigFs = SZ.head;
    while (bigFs > 40 && titleW(bigFs) > X1 - tx) bigFs -= 2;
    const scFs = Math.round(bigFs * 1.08);
    ctx.fillStyle = '#fff';
    ctx.font = `300 ${bigFs}px ${SignaturePost.SERIF}`;
    const bigW = track(T.big, tx, ty, Math.round(bigFs * 0.05));
    ctx.font = `400 ${scFs}px ${SignaturePost.SCRIPT}`;
    const scW = ctx.measureText(T.script).width;
    ctx.fillText(T.script, tx + bigW + Math.round(bigFs * 0.12), ty);
    hits.head = { x: tx, y: ty - bigFs * 0.85, w: bigW + scW + bigFs * 0.12, h: bigFs };

    // Rule, place, name, contact, eXp logo
    const nx = X0 + 20 + OF.name.x, ny = 878 + OF.name.y;
    ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(nx, ny, X1 - X0 - 20, 2);
    ctx.font = `600 22px ${SignaturePost.SANS}`;
    track(SignaturePost.placeLine(o.f?.area), nx, ny + 44, 3);
    const logo = o.logo && o.logo.complete && o.logo.naturalWidth ? o.logo : null;
    const lw = logo ? 104 : 0, lh = logo ? lw * (logo.naturalHeight / logo.naturalWidth) : 0;
    const textMax = X1 - nx - (logo ? lw + 24 : 0);
    const name = String(o.name || 'Maxwell Midodzi').replace(/\s+/g, ' ').trim();
    ctx.font = `600 18px ${SignaturePost.SANS}`;
    const realW = ctx.measureText('  REALTOR®').width;
    const nFs = fit(name, 700, SZ.name, SignaturePost.SANS, textMax - realW, 18);
    ctx.fillText(name, nx, ny + 96);
    const nw = ctx.measureText(name).width;
    ctx.font = `600 ${Math.round(nFs * 0.5)}px ${SignaturePost.SANS}`;
    track('REALTOR®', nx + nw + 14, ny + 96, 2);
    const contact = [SignaturePost.dotPhone(o.phone), o.email].filter(Boolean).join('  |  ');
    const cFs = fit(contact, 500, Math.round(SZ.name * 0.64), SignaturePost.SANS, textMax, 12);
    ctx.fillText(contact, nx, ny + 96 + cFs + 16);
    hits.name = { x: nx, y: ny, w: X1 - nx, h: 96 + cFs + 20 };
    if (logo) {
      ctx.save(); ctx.filter = 'invert(1)';
      ctx.drawImage(logo, X1 - lw, ny + 96 - lh / 2 + 6, lw, lh);
      ctx.restore();
    }

    // MLS® number, bottom left
    const mls = String(o.f?.mls || '').trim();
    if (mls) {
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.font = `600 17px ${SignaturePost.SANS}`;
      ctx.fillText(`MLS® #${mls.replace(/^#/, '')}`, o.frame ? 52 : 40, o.frame ? W - 46 : W - 30);
    }

    // Thin gold frame, drawn last so it sits over the photo and the panel
    if (o.frame) {
      const F = SignaturePost.FRAME;
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,.25)'; ctx.shadowBlur = 4;
      ctx.strokeStyle = F.color; ctx.lineWidth = F.width;
      ctx.strokeRect(F.inset, F.inset, W - F.inset * 2, W - F.inset * 2);
      ctx.restore();
    }
    return hits;
  },
};

if (typeof window !== 'undefined') window.SignaturePost = SignaturePost;
