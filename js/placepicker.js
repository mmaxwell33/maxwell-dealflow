// js/placepicker.js
// The two dropdowns on the get-together form (js/gatherings.js): what kind of
// event it is, and a restaurant in Newfoundland and Labrador. Picking one fills
// the ordinary fields below, which stay editable.
//
// The restaurants are js/restaurants-nl.json, built by
// scripts/build-restaurants.py from OpenStreetMap. It is a snapshot: places
// close and move, and many have no street address, so the form says to check.
// Tested in tests/unit/placepicker.test.js.

const PlacePicker = {
  TYPES: ['Holiday dinner', 'Client appreciation dinner', 'Dinner', 'Lunch', 'Brunch', 'Coffee', 'Drinks', 'Housewarming', 'Summer barbecue', 'Family day'],
  HOME: "St. John's",
  esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },

  // ── Event type ───────────────────────────────────────────────────────────
  // #gt-title stays the field that is saved; it shows only for "Something else".
  typeHTML(title) {
    const known = PlacePicker.TYPES.includes(title), e = PlacePicker.esc;
    return `<div class="form-group"><label class="form-label" for="gt-type">Event type</label>
        <select class="form-input" id="gt-type" onchange="PlacePicker.pickType(this.value)">
          ${PlacePicker.TYPES.map(t => `<option ${t === title ? 'selected' : ''}>${e(t)}</option>`).join('')}
          <option value="" ${known ? '' : 'selected'}>Something else</option></select>
        <input class="form-input" id="gt-title" maxlength="80" aria-label="Event name" placeholder="Type the event name" value="${e(title)}" style="margin-top:8px;${known ? 'display:none;' : ''}"></div>`;
  },
  pickType(v) {
    const t = document.getElementById('gt-title');
    t.value = v; t.style.display = v ? 'none' : '';
    if (!v) t.focus();
  },

  // ── Restaurant ───────────────────────────────────────────────────────────
  restaurantHTML() {
    return `<div class="form-group"><label class="form-label" for="gt-town">Pick a restaurant</label>
        <div style="display:grid;gap:8px;"><select class="form-input" id="gt-town" aria-label="Town" onchange="PlacePicker.fillPlaces()"><option>Loading...</option></select>
        <select class="form-input" id="gt-rest" aria-label="Restaurant" onchange="PlacePicker.pickPlace(this.value)"><option value="">Loading...</option></select></div>
        <div class="gth-sub" id="gt-rest-msg">Not on the list? Type it below.</div>
        <div class="gth-sub" style="font-size:11px;">List from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener" style="color:inherit;">© OpenStreetMap contributors</a></div></div>`;
  },

  towns(rows) {
    const n = {};
    rows.forEach(r => { n[r[1]] = (n[r[1]] || 0) + 1; });
    return Object.keys(n).sort((a, b) => (b === PlacePicker.HOME) - (a === PlacePicker.HOME) || a.localeCompare(b)).map(t => ({ t, n: n[t] }));
  },
  // The street tells two branches apart; the town is already picked
  label(r) { return r[2] ? `${r[0]}, ${r[2].split(',')[0]}` : r[0]; },

  async mount() {
    const town = document.getElementById('gt-town');
    if (!town) return;
    try {
      if (!PlacePicker._rows) {
        const res = await fetch('js/restaurants-nl.json?v=2');
        if (!res.ok) throw new Error(res.status);
        PlacePicker._rows = await res.json();
      }
      const e = PlacePicker.esc;
      town.innerHTML = PlacePicker.towns(PlacePicker._rows).map(x => `<option value="${e(x.t)}">${e(x.t)} (${x.n})</option>`).join('');
      PlacePicker.fillPlaces();
    } catch (_) {
      const box = town.closest('.form-group');
      if (box) box.innerHTML = '<div class="gth-sub">The restaurant list did not load. Type the place below.</div>';
    }
  },
  fillPlaces() {
    const t = document.getElementById('gt-town').value, e = PlacePicker.esc;
    document.getElementById('gt-rest').innerHTML = '<option value="">Choose a restaurant</option>'
      + PlacePicker._rows.map((r, i) => (r[1] === t ? `<option value="${i}">${e(PlacePicker.label(r))}</option>` : '')).join('');
  },
  pickPlace(i) {
    const r = i === '' ? null : PlacePicker._rows[+i], msg = document.getElementById('gt-rest-msg');
    if (!r) { msg.textContent = 'Not on the list? Type it below.'; return; }
    const place = document.getElementById('gt-place'), addr = document.getElementById('gt-address');
    place.value = r[0]; addr.value = r[2];      // never leave the last place's address behind
    place.classList.add('gth-filled'); addr.classList.toggle('gth-filled', !!r[2]);
    const map = `<a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${r[0]}, ${r[1]}, NL`)}" target="_blank" rel="noopener" style="color:var(--accent2);">Look it up</a>`;
    msg.innerHTML = r[2] ? `Check it is still open and the address is right. ${map}` : `<strong>The street address is not on the list.</strong> ${map}, then add it below.`;
  },
};

if (typeof window !== 'undefined') window.PlacePicker = PlacePicker;
