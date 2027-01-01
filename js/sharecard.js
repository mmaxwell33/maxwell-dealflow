// js/sharecard.js
// Draws the Share picture (js/share.js) in the browser, from Maxwell's own
// "Post Maker" template: house photo, address tag, see-through band with the
// headshot, beds, baths and square feet, name and REALTOR®, eXp logo.
//   post   1080 x 1350      story  1080 x 1920
// The MLS® number sits at the bottom left, as on his own posts. The price and
// client name are never drawn. A story keeps clear of the top and bottom, where Instagram puts its own buttons.

const ShareCard = {
  W: 1080,
  SIZES: { post: { h: 1350, tag: 40, end: 10 }, story: { h: 1920, tag: 260, end: -270 } },
  TITLES: { accepted: ['OFFER', 'Accepted', 84, 128], closed: ['SOLD', '& Closed', 92, 140], listed: ['JUST', 'Listed', 92, 140], thanks: ['THANK', 'You', 88, 104] },
  ICON: {
    bed: 'M3 18v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6M3 15h18M3 18v2M21 18v2M6 10V7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v3',
    bath: 'M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4v-3zM6 12V6a2 2 0 0 1 4 0M7 19l-1 2M17 19l1 2',
    area: 'M4 4h16v16H4zM8 16l8-8M12 8h4v4',
    pin: 'M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5z',
  },
  FONTS: [['Post Serif', 500, 'post-serif-500'], ['Post Numbers', 500, 'post-serif-num-500'], ['Post Script', 400, 'post-script-400'], ['Post Sans', 500, 'post-sans-500'], ['Post Sans', 600, 'post-sans-600'], ['Post Sans', 700, 'post-sans-700']],

  // ── Words on the picture ─────────────────────────────────────────────────
  street(a) { return String(a || '').split(',')[0].replace(/\s+/g, ' ').trim(); },
  dots(p) { const d = String(p || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, ''); return d.length === 10 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}` : String(p || '').trim(); },
  specs(f) {
    const sq = String(f.sqft || '').replace(/[^\d.]/g, '').split('.')[0];
    return [f.beds && ['bed', `${String(f.beds).trim()} BED`], f.baths && ['bath', `${String(f.baths).trim()} BATH`],
      sq && ['area', `${sq.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} SQ FT`]].filter(Boolean);
  },
  // Everything written on the picture, as a list, so a test can read it
  words(o) {
    const s = o.settings, thanks = o.type === 'thanks';
    // The year cards bring their own title and line (js/yearreview.js)
    if (o.words) return { tag: '', specs: [], mls: '', name: s.name || '', phone: ShareCard.dots(s.phone), email: s.email || '', brokerage: s.brokerage || '', ...o.words };
    return { tag: thanks ? '' : ShareCard.street(o.address), specs: thanks ? [] : ShareCard.specs(o), title: ShareCard.TITLES[o.type],
      mls: !thanks && !o.noMls && String(o.mls || '').trim() ? `MLS® #${String(o.mls).trim()}` : '',
      city: o.city ? `${String(o.city).trim().toUpperCase()}, NL` : '', name: s.name || '', phone: ShareCard.dots(s.phone), email: s.email || '', brokerage: s.brokerage || '' };
  },

  // How far a photo can slide: 0 to 1 each way, 0.5 is centred
  coverBox(iw, ih, w, h, zoom, fx, fy) {
    const s = Math.max(w / iw, h / ih) * zoom, dw = iw * s, dh = ih * s;
    return { dw, dh, x: (w - dw) * fx, y: (h - dh) * fy };
  },
  BORDER: { inset: 18, width: 3 },      // the thin white line around the picture
  photoH(size) { const z = ShareCard.SIZES[size]; return 790 + z.h - 1080 + z.end; },

  async loadFonts() {
    if (!ShareCard._fonts) {
      ShareCard._fonts = Promise.all(ShareCard.FONTS.map(async ([n, w, f]) => {
        const face = await new FontFace(n, `url(/fonts/${f}.woff2) format("woff2")`, { weight: String(w) }).load();
        document.fonts.add(face);
      })).catch(e => { ShareCard._fonts = null; throw e; });
    }
    return ShareCard._fonts;
  },

  // o: { type, address, city, beds, baths, sqft, settings, photo, zoom, fx, fy, headshot, logo }
  draw(canvas, o, size) {
    const Z = ShareCard.SIZES[size], W = 1080, D = Z.h - 1080 + Z.end, t = ShareCard.words(o);
    if (canvas.width !== W || canvas.height !== Z.h) { canvas.width = W; canvas.height = Z.h; }
    const g = canvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, Z.h); g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    const font = (w, s, f) => { g.font = `${w} ${s}px "${f || 'Post Sans'}", sans-serif`; };
    const wide = (s, ls) => { let w = 0; for (const c of s) w += g.measureText(c).width + ls; return s ? w - ls : 0; };
    const text = (s, x, y, ls) => { if (!ls) { g.fillText(s, x, y); return g.measureText(s).width; } let cx = x; for (const c of s) { g.fillText(c, cx, y); cx += g.measureText(c).width + ls; } return cx - ls - x; };
    const fit = (w, s, max, str, f, ls = 0) => { do { font(w, s, f); } while (wide(str, ls) > max && --s > 12); return s; };
    const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
    const icon = (n, x, y, s, stroke) => { g.save(); g.translate(x, y); g.scale(s / 24, s / 24); const p = new Path2D(ShareCard.ICON[n]); if (stroke) { g.lineWidth = 1.6; g.lineCap = g.lineJoin = 'round'; g.strokeStyle = '#fff'; g.stroke(p); } else { g.fillStyle = '#fff'; g.fill(p, 'evenodd'); } g.restore(); };
    const L = o.headshot ? 370 : 60, ph = ShareCard.photoH(size), bandH = Z.h - ph;

    // Photo
    if (o.photo) {
      const b = ShareCard.coverBox(o.photo.width, o.photo.height, W, ph, o.zoom || 1, o.fx ?? .5, o.fy ?? .5);
      g.save(); g.beginPath(); g.rect(0, 0, W, ph); g.clip(); g.drawImage(o.photo, b.x, b.y, b.dw, b.dh); g.restore();
    } else {
      g.fillStyle = '#C9D2E3'; g.fillRect(0, 0, W, ph); g.fillStyle = '#58637E'; font(600, 34); g.textAlign = 'center'; g.fillText('Add the photo', 540, ph / 2); g.textAlign = 'left';
    }
    // Band: a soft mirrored reflection of the photo under a brown tint
    const s1 = document.createElement('canvas'); s1.width = 54; s1.height = 13;
    const q = s1.getContext('2d'); q.imageSmoothingQuality = 'high'; q.drawImage(canvas, 0, ph - 250, W, 250, 0, 0, 54, 13);
    g.fillStyle = '#857A71'; g.fillRect(0, ph, W, bandH);
    g.save(); g.beginPath(); g.rect(0, ph, W, bandH); g.clip(); g.translate(0, ph + bandH); g.scale(1, -1); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(s1, -40, -10, 1160, bandH + 20); g.restore();
    g.fillStyle = 'rgba(98,88,80,0.70)'; g.fillRect(0, ph, W, bandH);
    // Address tag
    g.textBaseline = 'middle';
    if (t.tag) {
      fit(600, 27, 820, t.tag); const pw = 18 + 26 + 10 + g.measureText(t.tag).width + 26, px = W - 40 - pw;
      g.fillStyle = '#0F1A3C'; rr(px, Z.tag, pw, 62, 10); g.fill(); icon('pin', px + 18, Z.tag + 18, 26); g.fillStyle = '#fff'; g.fillText(t.tag, px + 54, Z.tag + 32);
    }
    g.save(); g.translate(0, D);
    // Beds, baths, square feet: only the ones he has
    if (t.specs.length) {
      font(600, 19); const SW = 1040 - L, ws = t.specs.map(i => 44 + wide(i[1], 3)), n = t.specs.length;
      const gap = (SW - ws.reduce((a, b) => a + b, 0) - 1.5 * (n - 1)) / (n * 2);
      g.fillStyle = 'rgba(18,22,32,0.50)'; rr(L, 712, SW, 60, 10); g.fill(); g.strokeStyle = 'rgba(255,255,255,0.8)'; g.lineWidth = 1.5; rr(L + .75, 712.75, SW - 1.5, 58.5, 10); g.stroke();
      let x = L + gap;
      t.specs.forEach((it, i) => { icon(it[0], x, 726, 32, true); g.fillStyle = '#fff'; font(600, 19); text(it[1], x + 44, 743, 3); x += ws[i] + gap; if (i < n - 1) { g.fillStyle = 'rgba(255,255,255,0.7)'; g.fillRect(x, 729, 1.5, 26); x += 1.5 + gap; } });
    }
    // Headshot
    if (o.headshot) {
      const im = o.headshot, circle = (r, c) => { g.fillStyle = c; g.beginPath(); g.arc(185, 835, r, 0, Math.PI * 2); g.fill(); };
      g.save(); g.shadowColor = 'rgba(0,0,0,0.28)'; g.shadowBlur = 28; g.shadowOffsetY = 10; circle(148, '#264598'); g.restore(); circle(145, '#fff');
      g.save(); g.beginPath(); g.arc(185, 835, 138, 0, Math.PI * 2); g.clip();
      const b = ShareCard.coverBox(im.width, im.height, 276, 276, 1, .5, .08); g.drawImage(im, 47 + b.x, 697 + b.y, b.dw, b.dh); g.restore();
    }
    // Title
    const T = [...t.title]; g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    const long = () => { font(500, T[2], 'Post Serif'); const a = wide(T[0], 3); font(400, T[3], 'Post Script'); const m = g.measureText(T[1]); return a + 17 + Math.max(m.width, m.actualBoundingBoxRight || 0); };
    while (long() > 1040 - L && T[2] > 40) { T[2] -= 2; T[3] -= 3; }
    font(500, T[2], 'Post Serif'); const sw = text(T[0], L, 884, 3); font(400, T[3], 'Post Script'); g.fillText(T[1], L + sw + 17, 884);
    g.fillRect(L, 924, 1040 - L, 2); g.textBaseline = 'middle';
    if (t.city) { g.fillStyle = '#F6F1EC'; font(600, 18); text(t.city, L, 947, 3); }
    // MLS® number: under the headshot, or beside the town when there is none
    if (t.mls) {
      g.fillStyle = '#F6F1EC';
      if (o.headshot) { fit(600, 20, 290, t.mls, '', 2); text(t.mls, 185 - wide(t.mls, 2) / 2, 1012, 2); }
      else { font(600, 18); text(t.mls, L + (t.city ? wide(t.city, 3) + 30 : 0), 947, 3); }
    }
    // Name, REALTOR®, brokerage logo, phone and email
    const logoW = o.logo ? Math.min(150, o.logo.width * 54 / o.logo.height) : 0, room = 1040 - L - (logoW ? logoW + 24 : 0);
    g.fillStyle = '#fff'; fit(700, 31, room - 150, t.name); const nw = g.measureText(t.name).width; g.fillText(t.name, L, 984); font(600, 22); text('REALTOR®', L + nw + 16, 985, 2);
    font(700, 22); g.fillText(t.phone, L, 1017); const pw = g.measureText(t.phone).width;
    if (t.email) { const x0 = t.phone ? pw + 30 : 0; if (t.phone) g.fillRect(L + pw + 14, 1006, 2, 22); fit(500, 21, room - x0, t.email); g.fillText(t.email, L + x0, 1017); }
    if (o.logo) { const lh = logoW * o.logo.height / o.logo.width; g.drawImage(o.logo, 1040 - logoW, 1000 - lh / 2, logoW, lh); }
    else if (t.brokerage) { font(700, 22); g.textAlign = 'right'; g.fillText(t.brokerage, 1040, 947); g.textAlign = 'left'; }
    g.restore();
    // Border line, with a soft shadow so it still shows on snow or a white sky
    const B = ShareCard.BORDER; g.save(); g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 6; g.strokeStyle = '#fff'; g.lineWidth = B.width;
    g.strokeRect(B.inset, B.inset, W - B.inset * 2, Z.h - B.inset * 2); g.restore();
    return canvas;
  },
};

if (typeof window !== 'undefined') window.ShareCard = ShareCard;
