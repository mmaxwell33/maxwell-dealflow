// js/yearrules.js
// The numbers on the Year in review cards (js/yearreview.js), counted only from
// records saved in DealFlow. Nothing is ever rounded up: a home shown twice is
// one home, an address with no town is left out of the towns, and part of a
// kilometre is dropped. Tested in tests/unit/yearreview.test.js.

const YearRules = {
  // The two at the end are off until he turns them on
  CARDS: [
    { id: 'cover', name: 'Cover', on: true },
    { id: 'homes', name: 'Homes toured', on: true, least: 10 },
    { id: 'towns', name: 'Communities covered', on: true, least: 3 },
    { id: 'km', name: 'Kilometres driven', on: true, least: 500 },
    { id: 'month', name: 'Busiest month', on: true, least: 5 },
    { id: 'thanks', name: 'Thank you', on: true },
    { id: 'sold', name: 'Homes bought and sold', on: false, least: 3 },
    { id: 'dollars', name: 'Dollar total', on: false, least: 3 },
  ],
  MIN: 4, MAX: 6,
  MONTHS: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  TYPES: { street: 'st', road: 'rd', avenue: 'ave', av: 'ave', drive: 'dr', crescent: 'cres', cr: 'cres', place: 'pl', lane: 'ln', court: 'ct', boulevard: 'blvd', terrace: 'terr', heights: 'hts', highway: 'hwy', square: 'sq', circle: 'cir' },
  KINDS: 'st|rd|ave|dr|cres|pl|ln|ct|blvd|terr|hts|hwy|sq|cir|way|close|hill|run|path|gate|line|loop|row|trail|extension',
  // Every spelling of a town counts as that one town
  TOWNS: [["St. John's", /\bst\.?\s*john|\bgoulds\b|\bkilbride\b/], ['Mount Pearl', /\b(mount|mt)\.?\s*pearl\b/], ['Paradise', /\bparadise\b/],
    ['Conception Bay South', /\bcbs\b|\bconception bay south\b/], ['Portugal Cove-St. Philip\'s', /\bportugal cove\b|\bst\.?\s*phil+ip/],
    ...['Torbay', 'Bay Roberts', 'Holyrood', 'Logy Bay', 'Pouch Cove', 'Flatrock', 'Witless Bay', 'Bauline', 'Petty Harbour', 'Bay Bulls', 'Tors Cove', 'Ferryland', 'Clarenville', 'Carbonear',
      'Harbour Grace', 'Spaniard\'s Bay', 'Brigus', 'Cupids', 'Clarke\'s Beach', 'Whitbourne', 'Placentia', 'Conception Harbour', 'Harbour Main', 'Avondale', 'Gander', 'Grand Falls-Windsor',
      'Corner Brook', 'Deer Lake', 'Stephenville', 'Marystown', 'Bonavista', 'Lewisporte'].map(t => [t, new RegExp(`\\b${t.toLowerCase().replace(/[^a-z]+/g, '\\W*')}\\b`)])],

  words(a) { return String(a || '').toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim(); },
  // '12 Sample Street, St. John's, NL' -> { home: '12 sample st', rest: "st. john's, nl" }
  split(address) {
    let [first, ...more] = YearRules.words(address).split(',');
    if (/^\s*(unit|apt|suite|#)/.test(first) && more.length) first += more.shift();
    const w = first.replace(/\./g, '').split(' ').filter(Boolean).map(x => YearRules.TYPES[x] || x);
    // The street name ends at Street, Road and so on. The word right after the
    // number never ends it, so '12 St. Clare Avenue' stays whole.
    const kind = new RegExp(`^(${YearRules.KINDS})$`);
    let end = w.findIndex((x, i) => i >= 2 && kind.test(x));
    if (end < 0) end = w.length - 1;
    while (w[end + 1] !== 'st' && kind.test(w[end + 1] || '')) end++;         // Cedar Hill Place
    const tail = w.slice(end + 1), side = ['north', 'south', 'east', 'west', 'extension'].includes(tail[0]) ? tail.splice(0, 1) : [];
    return { home: [...w.slice(0, end + 1), ...side].join(' ').replace(/[^a-z0-9 ]/g, ''), rest: [tail.join(' '), ...more].join(', ') };
  },
  // Only what comes after the street, so Torbay Road is not Torbay
  town(address) { const { rest } = YearRules.split(address); return (YearRules.TOWNS.find(([, re]) => re.test(rest)) || [''])[0]; },
  inYear(date, year) { return /^\d{4}-\d\d-\d\d/.test(String(date || '')) && String(date).slice(0, 4) === String(year); },

  // r: { viewings, clients, trips, deals }. Archived clients are test records
  // unless they have a deal that closed; archived and collapsed deals never count.
  count(r, year) {
    const R = YearRules, closed = (r.deals || []).filter(d => ['Closed', 'Done'].includes(d.stage) && !d.archived_at);
    const real = new Set(closed.map(d => d.client_id).filter(Boolean)), gone = new Set((r.clients || []).filter(c => c.status === 'Archived' && !real.has(c.id)).map(c => c.id));
    const done = (r.viewings || []).filter(v => v.viewing_status === 'Completed' && R.inYear(v.viewing_date, year)), kept = done.filter(v => !gone.has(v.client_id));
    const by = (a, b) => String(a.date).localeCompare(String(b.date));
    const row = (date, text, more) => ({ date: String(date).slice(0, 10), text: String(text || 'No address').trim(), more: more || '' });

    const homes = new Map();
    for (const v of kept) { const k = R.split(v.property_address).home; if (k) homes.set(k, [...(homes.get(k) || []), v]); }
    const firstDay = vs => vs.map(v => v.viewing_date).sort()[0];
    const homeRows = [...homes.values()].map(vs => row(firstDay(vs), vs[0].property_address, vs.length > 1 ? `shown ${vs.length} times, counted once` : '')).sort(by);

    const towns = new Map(); let noTown = 0;
    for (const vs of homes.values()) { const t = vs.map(v => R.town(v.property_address)).find(Boolean); if (t) towns.set(t, [...(towns.get(t) || []), vs[0]]); else noTown++; }
    const names = [...towns.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

    const trips = (r.trips || []).filter(t => R.inYear(t.trip_date, year) && Number(t.distance_km) > 0);
    const km = Math.floor(trips.reduce((s, t) => s + Math.round(Number(t.distance_km) * 100), 0) / 100);

    const months = R.MONTHS.map((_, i) => new Set(kept.filter(v => +String(v.viewing_date).slice(5, 7) === i + 1).map(v => R.split(v.property_address).home).filter(Boolean)).size);
    const top = Math.max(...months), tops = top ? R.MONTHS.filter((_, i) => months[i] === top) : [];

    const sold = closed.filter(d => R.inYear(d.closing_date, year)), noDate = closed.filter(d => !d.closing_date).length;
    const priced = sold.filter(d => Number(d.offer_amount) > 0), dollars = Math.floor(priced.reduce((s, d) => s + Number(d.offer_amount), 0));
    const s = n => (n === 1 ? '' : 's'), skip = done.length - kept.length, skipNote = skip ? `${skip} viewing${s(skip)} for archived clients left out.` : '';
    return {
      homes: { n: homes.size, rows: homeRows, note: [`${kept.length} completed viewing${s(kept.length)} of ${homes.size} different home${s(homes.size)}.`, skipNote].filter(Boolean).join(' ') },
      towns: { n: names.length, names: names.map(x => x[0]), rows: names.map(([t, v]) => ({ date: '', text: t, more: `${v.length} home${s(v.length)}` })), note: ['From the homes toured.', noTown ? `${noTown} home${s(noTown)} left out because the address has no town.` : ''].filter(Boolean).join(' ') },
      km: { n: km, rows: trips.map(t => row(t.trip_date, t.end_address, `${Number(t.distance_km)} km`)).sort(by), note: `${trips.length} trip${s(trips.length)} in Mileage.` },
      month: { n: top, names: tops, rows: R.MONTHS.map((m, i) => ({ date: '', text: m, more: `${months[i]} home${s(months[i])}` })).filter((_, i) => months[i]), note: ['Different homes toured in each month.', skipNote].filter(Boolean).join(' ') },
      sold: { n: sold.length, rows: sold.map(d => row(d.closing_date, d.property_address)).sort(by), note: ['Closed deals only. Collapsed and archived deals are left out.', noDate ? `${noDate} closed deal${s(noDate)} left out with no closing date.` : ''].filter(Boolean).join(' ') },
      dollars: { n: dollars, deals: priced.length, rows: priced.map(d => row(d.closing_date, d.property_address, `$${Number(d.offer_amount).toLocaleString('en-CA')}`)).sort(by), note: 'The purchase price of each closed deal.' },
    };
  },

  // Why a card may be better left off. '' when it is fine.
  advice(id, c) {
    const card = YearRules.CARDS.find(x => x.id === id);
    if (!card.least) return '';
    if (id === 'dollars') return c.dollars.deals < card.least ? 'With so few deals, this could give away what a client paid. Try another card.' : '';
    if (!c[id].n) return 'Nothing is saved for this one yet. Try another card.';
    return c[id].n < card.least ? 'This is a small number. Another card may say more, such as Thank you.' : '';
  },
  // A card with nothing to show cannot be used, and neither can a dollar total
  // that would give a price away
  blocked(id, c) { return id === 'dollars' ? !!YearRules.advice(id, c) : !!YearRules.CARDS.find(x => x.id === id).least && !c[id].n; },
  start(c) { return YearRules.CARDS.filter(x => x.on && !YearRules.advice(x.id, c)).map(x => x.id); },
  okCount(n) { return n >= YearRules.MIN && n <= YearRules.MAX; },
};

if (typeof window !== 'undefined') window.YearRules = YearRules;
