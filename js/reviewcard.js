// js/reviewcard.js
// "Signature Quote" look for client reviews, in Maxwell's brand colours
// (navy, champagne gold, ivory; the serif and script from his SOLD & Closed posts).
//   • ReviewCard.draw()       the 1080 x 1080 image he posts
//   • ReviewCard.emailHtml()  the branded review request email (still goes
//                             through Notify.queue and Approvals, never sent directly)
// A review can only become a post when the client ticked the public-sharing
// box (consent_to_publish). Names are shown as first name + last initial.
// No long dashes anywhere. Pure helpers are tested in tests/unit/reviewcard.test.js.

const ReviewCard = {
  GOLD: '#D4B47A', GOLD_DK: '#C9A24E', NAVY: '#0F1626', IVORY: '#F6F2EA',
  SERIF: 'Didot, "Bodoni 72", "Bodoni MT", "Playfair Display", Georgia, serif',
  SCRIPT: '"Snell Roundhand", "Savoye LET", "Apple Chancery", "Brush Script MT", "Segoe Script", cursive',
  SANS: '"Helvetica Neue", "Avenir Next", Arial, sans-serif',
  HEADSHOT: 'site/img/maxwell-835.webp',              // same site, so the canvas can draw it
  EMAIL_HEADSHOT: 'https://maxwellmidodzi.com/site/img/maxwell-email.jpg',

  // ── Pure helpers ──────────────────────────────────────────────────────────
  // 'Jordan Q Sample' -> 'Jordan S.'; a stored display_name wins
  displayName(fullName, stored) {
    if (stored && String(stored).trim()) return String(stored).trim();
    const p = String(fullName || '').trim().split(/\s+/).filter(Boolean);
    if (!p.length) return 'A happy client';
    return p.length > 1 ? `${p[0]} ${p[p.length - 1][0].toUpperCase()}.` : p[0];
  },

  // Their own words if they wrote any, otherwise a sentence built from their answers
  quote(r) {
    const c = String(r?.comments || '').replace(/\s+/g, ' ').trim();
    if (c) return c.replace(/\s*[\u2013\u2014]\s*/g, ', ');
    const good = v => /^yes$|excellent|outstanding|great|very/i.test(String(v || '').trim());
    const bits = [];
    if (good(r?.communication)) bits.push('communication');
    if (good(r?.knowledge)) bits.push('knowledge of the market');
    if (good(r?.negotiation)) bits.push('negotiation');
    const list = bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0];
    const refer = /yes|absolutely|definitely/i.test(String(r?.would_refer || ''));
    if (list && refer) return `Excellent ${list}. I would absolutely refer Maxwell to friends and family.`;
    if (list) return `Excellent ${list} from start to finish.`;
    if (refer) return 'I would absolutely refer Maxwell to friends and family.';
    return 'A wonderful experience from start to finish.';
  },

  stars(n) { const k = Math.max(1, Math.min(5, Math.round(+n || 5))); return '\u2605'.repeat(k); },

  // 'CLIENT · ST. JOHN'S, NL · DECEMBER 2026'
  roleLine(area, when) {
    const d = when ? new Date(when) : null;
    const month = d && !isNaN(d) ? d.toLocaleString('en-CA', { month: 'long', year: 'numeric' }) : '';
    return ['Client', area ? `${String(area).trim()}, NL` : '', month].filter(Boolean).join(' \u00B7 ').toUpperCase();
  },

  // Town from an address like '12 Example St, St. John's, NL A1A 1A1'
  town(addr) {
    const parts = String(addr || '').split(',').map(s => s.trim()).filter(Boolean);
    if (parts.length < 2) return '';
    return parts[1].replace(/\b(NL|Newfoundland( and Labrador)?)\b.*$/i, '').trim();
  },

  // Word wrap with any measuring function (canvas in the app, a stub in tests)
  wrap(text, maxW, measure) {
    const out = []; let line = '';
    for (const w of String(text || '').split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${w}` : w;
      if (measure(t) > maxW && line) { out.push(line); line = w; } else line = t;
    }
    if (line) out.push(line);
    return out;
  },

  // Biggest quote size (46 down to 28) that fits in maxLines; longer reviews
  // are trimmed at a sentence or word with an ellipsis
  fitQuote(text, maxW, maxLines, measureAt) {
    for (let fs = 46; fs >= 28; fs -= 2) {
      const lines = ReviewCard.wrap(text, maxW, s => measureAt(s, fs));
      if (lines.length <= maxLines) return { fs, lines };
    }
    const lines = ReviewCard.wrap(text, maxW, s => measureAt(s, 28)).slice(0, maxLines);
    lines[maxLines - 1] = lines[maxLines - 1].replace(/[,.;:!?]?\s*\S*$/, '') + '\u2026';
    return { fs: 28, lines };
  },

  // '65 Example Cres, St. John's, NL A1A 1A1' -> '65 Example Cres'
  street(addr) { return String(addr || '').split(',')[0].replace(/\s+/g, ' ').trim(); },

  // Request wording. settled = true: they have moved in. false: closed, but
  // still renovating or getting ready to move in.
  requestCopy(settled, firstName, address) {
    const st = ReviewCard.street(address);
    const first = String(firstName || '').trim() || 'there';
    if (settled) return {
      subject: `How was your experience, ${first}? 🏡`,
      heading: `How did I do, ${first}?`,
      intro: `Now that you're settled into your new home${st ? ` at ${st}` : ''}, I'd be grateful for a minute of your time. Your feedback helps me look after every client the way I looked after you.`,
      closing: 'Thank you again for trusting me with such an important move.',
    };
    return {
      subject: `${first}, how did the buying process go? 🔑`,
      heading: `Congratulations again, ${first}!`,
      intro: `Your home${st ? ` at ${st}` : ''} is officially yours. I know you're busy getting it ready to move in, so whenever you have a minute, I'd be grateful for your honest feedback on how the buying process went. It helps me look after every client the way I looked after you.`,
      closing: 'Thank you again for trusting me with this purchase. Enjoy making it your own!',
    };
  },

  esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },

  // The request email in his colours. Table layout + inline styles so it holds
  // up in Gmail, Apple Mail and Outlook.
  emailHtml({ firstName, link, agentName, phone, email, copy }) {
    copy = copy || ReviewCard.requestCopy(true, firstName, '');
    const e = ReviewCard.esc, G = ReviewCard.GOLD, N = ReviewCard.NAVY;
    const serif = "Didot,'Bodoni 72',Georgia,'Times New Roman',serif";
    const sans = "-apple-system,'Helvetica Neue',Arial,sans-serif";
    return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#ECE7DC;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ECE7DC;padding:24px 12px;"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${ReviewCard.IVORY};border-radius:8px;overflow:hidden;">
  <tr><td style="background:${N};padding:22px 30px;border-bottom:3px solid ${G};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td style="font-family:${serif};font-size:22px;color:#ffffff;">${e(agentName)}</td>
      <td align="right" style="font-family:${sans};font-size:11px;letter-spacing:3px;color:${G};">REALTOR&reg; &middot; eXp REALTY</td>
    </tr></table></td></tr>
  <tr><td style="padding:30px 34px 8px;font-family:${sans};font-size:15px;line-height:1.6;color:#1a1d24;">
    <div style="font-family:${serif};font-size:28px;color:${N};margin:0 0 14px;">${e(copy.heading)}</div>
    <p style="margin:0 0 6px;">${e(copy.intro)}</p>
    <div style="color:${ReviewCard.GOLD_DK};font-size:26px;letter-spacing:4px;margin:8px 0 10px;">&#9733;&#9733;&#9733;&#9733;&#9733;</div>
    <table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${N};border:1px solid ${G};border-radius:6px;">
      <a href="${e(link)}" style="display:inline-block;padding:14px 28px;font-family:${sans};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">Share your experience</a>
    </td></tr></table>
    <p style="margin:8px 0 0;font-size:12.5px;color:#6b6f78;">About 60 seconds. Tap a few answers, add a line if you'd like.</p>
    <p style="margin:18px 0 0;">${e(copy.closing)}</p>
  </td></tr>
  <tr><td style="padding:18px 34px 28px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #E2DCCF;padding-top:16px;"><tr>
      <td width="68" valign="middle" style="padding-top:16px;"><img src="${ReviewCard.EMAIL_HEADSHOT}" width="58" height="58" alt="${e(agentName)}" style="display:block;border-radius:50%;border:2px solid ${G};"></td>
      <td valign="middle" style="padding-top:16px;font-family:${sans};font-size:14px;color:#1a1d24;">
        <b>${e(agentName)}</b><br>
        <span style="font-size:12.5px;color:#6b6f78;">REALTOR&reg; &middot; eXp Realty &middot; St. John's, NL<br>${e(phone)} &middot; <a href="mailto:${e(email)}" style="color:#6b6f78;">${e(email)}</a></span>
      </td></tr></table>
  </td></tr>
</table>
<div style="font-family:${sans};font-size:11px;color:#8a8577;margin-top:12px;">eXp Realty, 33 Pippy Pl, Suite 101, St. John's, NL A1B 3X2 &middot; maxwellmidodzi.com</div>
</td></tr></table></body></html>`;
  },

  // ── Drawing ───────────────────────────────────────────────────────────────
  _head: null,
  loadHeadshot() {
    if (ReviewCard._head) return Promise.resolve(ReviewCard._head);
    return new Promise(res => {
      const img = new Image();
      img.onload = () => { ReviewCard._head = img; res(img); };
      img.onerror = () => res(null);
      img.src = ReviewCard.HEADSHOT;
    });
  },

  // o = { quote, name, role, stars, agentName, phone, headshot, logo }
  draw(ctx, o) {
    const W = 1080, G = ReviewCard.GOLD, S = ReviewCard;
    const g = ctx.createLinearGradient(0, 0, W, W);
    g.addColorStop(0, '#141c30'); g.addColorStop(1, '#0a0f1a');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, W);
    ctx.strokeStyle = G; ctx.lineWidth = 2.5; ctx.strokeRect(28, 28, W - 56, W - 56);

    // CLIENT REVIEW + stars
    ctx.fillStyle = G; ctx.font = `600 22px ${S.SANS}`; ctx.textAlign = 'left';
    let cx = 90; [...'CLIENT REVIEW'].forEach(ch => { ctx.fillText(ch, cx, 120); cx += ctx.measureText(ch).width + 6; });
    ctx.font = `46px ${S.SANS}`; ctx.textAlign = 'right'; ctx.fillText(o.stars || '\u2605\u2605\u2605\u2605\u2605', 990, 128); ctx.textAlign = 'left';

    // Quote mark + the review
    ctx.fillStyle = 'rgba(212,180,122,.55)'; ctx.font = `300 260px ${S.SERIF}`; ctx.fillText('\u201C', 72, 370);
    const fit = S.fitQuote(o.quote, 870, 7, (s, fs) => { ctx.font = `400 ${fs}px ${S.SERIF}`; return ctx.measureText(s).width; });
    const lh = Math.round(fit.fs * 1.4);
    ctx.fillStyle = '#fff'; ctx.font = `400 ${fit.fs}px ${S.SERIF}`;
    let y = 330; fit.lines.forEach(l => { ctx.fillText(l, 110, y); y += lh; });

    // Who said it
    ctx.fillStyle = G; ctx.font = `400 54px ${S.SCRIPT}`; ctx.fillText(o.name, 110, y + 46);
    ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = `500 21px ${S.SANS}`;
    let rx = 110; [...(o.role || '')].forEach(ch => { ctx.fillText(ch, rx, y + 92); rx += ctx.measureText(ch).width + 1.5; });

    // Rule + headshot, name, phone, eXp logo
    ctx.fillStyle = 'rgba(212,180,122,.6)'; ctx.fillRect(90, 880, 900, 1.5);
    const hx = 120, hy = 960, hr = 62;
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(hx, hy, hr + 6, 0, Math.PI * 2); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.arc(hx, hy, hr, 0, Math.PI * 2); ctx.clip();
    if (o.headshot) {
      const im = o.headshot, s = Math.min(im.width, im.height * 0.75);
      ctx.drawImage(im, (im.width - s) / 2, im.height * 0.03, s, s, hx - hr, hy - hr, hr * 2, hr * 2);
    } else { ctx.fillStyle = '#2b3242'; ctx.fillRect(hx - hr, hy - hr, hr * 2, hr * 2); }
    ctx.restore();
    ctx.fillStyle = '#fff'; ctx.font = `700 34px ${S.SANS}`; ctx.fillText(o.agentName || 'Maxwell Midodzi', 212, hy - 8);
    ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.font = `500 22px ${S.SANS}`;
    const d = String(o.phone || '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
    ctx.fillText(`REALTOR\u00AE  |  ${d.length === 10 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}` : (o.phone || '')}`, 212, hy + 28);
    const logo = o.logo && o.logo.complete && o.logo.naturalWidth ? o.logo : null;
    if (logo) {
      const lw = 120, lh2 = lw * logo.naturalHeight / logo.naturalWidth;
      ctx.save(); ctx.filter = 'invert(1)'; ctx.drawImage(logo, W - 70 - lw, hy - lh2 / 2, lw, lh2); ctx.restore();
    }
  },
};

if (typeof window !== 'undefined') window.ReviewCard = ReviewCard;
