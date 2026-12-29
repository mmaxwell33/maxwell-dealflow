// receiptrules.js: rules for turning a receipt email into an expense row.
// Plain JavaScript shared by scan-receipts (index.ts) and the vitest tests
// (tests/unit/receiptrules.test.js), so there is no second copy.

// Must match the CHECK list in migration 141 and js/expenses.js
export const CATEGORIES = [
  'brokerage_fees', 'dues_licence', 'marketing', 'client_gifts', 'client_entertainment', 'meals',
  'vehicle', 'phone_internet', 'software', 'other',
];

export const MAX_MESSAGES = 25;
export const LOOKBACK_DAYS = 60;

// Gmail search for messages that look like receipts or invoices. Sent mail
// and chats are left out; nothing outside the lookback window is read.
export function searchQuery(days = LOOKBACK_DAYS) {
  const words = ['receipt', 'invoice', '"order confirmation"', '"payment confirmation"',
    '"payment received"', '"your order"', '"tax invoice"', '"thank you for your purchase"'];
  return `newer_than:${days}d -in:sent -in:chats (${words.join(' OR ')})`;
}

// "$1,234.50", "1 234,50"? Only plain North American amounts are trusted:
// digits with optional thousands commas and up to 2 decimals. Anything else
// gives null so a doubtful amount is never stored as a number.
export function parseMoney(v) {
  if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null;
  const s = String(v ?? '').replace(/(CAD|USD|C\$|\$|\s)/gi, '');
  if (!/^\d{1,3}(,\d{3})*(\.\d{1,2})?$|^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

export function normalizeCategory(c) {
  const k = String(c || '').trim().toLowerCase().replace(/[\s/&-]+/g, '_');
  return CATEGORIES.includes(k) ? k : 'other';
}

// 'YYYY-MM-DD' or null
export function normalizeDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v || ''));
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCMonth() === +m[2] - 1 ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

// What the reader returned, turned into an expenses row (without agent_id).
// Returns { row, isReceipt }. A non-receipt still gets a row (dismissed) so
// the same email is not read again.
export function toExpenseRow(read, meta) {
  const r = read || {}, m = meta || {};
  const amount = parseMoney(r.total);
  const isReceipt = r.is_receipt === true && amount !== null && amount > 0;
  const hst = parseMoney(r.hst);
  return {
    isReceipt,
    row: {
      source: 'gmail',
      gmail_message_id: m.messageId,
      status: isReceipt ? 'suggested' : 'dismissed',
      vendor: String(r.vendor || m.fromName || '').trim().slice(0, 120) || null,
      expense_date: normalizeDate(r.date) || normalizeDate(m.emailDate),
      amount: isReceipt ? amount : null,
      hst_paid: isReceipt && hst !== null && hst <= amount ? hst : 0,
      category: normalizeCategory(r.category),
      note: isReceipt ? (String(r.note || '').trim().slice(0, 200) || null) : 'Not a receipt (checked automatically)',
    },
  };
}

// The JSON the reader must return
export const READ_SCHEMA = {
  type: 'object',
  properties: {
    is_receipt: { type: 'boolean', description: 'true only for a receipt, invoice or paid order for something bought. false for marketing, newsletters, shipping-only notices, refunds, statements or anything without a total paid.' },
    vendor: { type: 'string', description: 'Business that was paid, short, e.g. "Staples". Empty if unclear.' },
    date: { type: 'string', description: 'Purchase or invoice date, YYYY-MM-DD. Empty if not stated.' },
    total: { type: 'string', description: 'Total paid including tax, digits and decimal point only, e.g. "112.99". Empty if not stated.' },
    hst: { type: 'string', description: 'HST or GST/HST amount on the receipt, digits only. Empty if none shown.' },
    category: { type: 'string', enum: CATEGORIES, description: 'Best fit for a real estate agent: brokerage_fees, dues_licence (board/association dues, licence), marketing (ads, signs, photos, print), client_gifts, client_entertainment (hosting clients at a dinner or event), meals, vehicle (gas, parking, repairs), phone_internet, software (apps, subscriptions), other.' },
    note: { type: 'string', description: 'One short line of what was bought. Empty if unclear.' },
  },
  required: ['is_receipt', 'vendor', 'date', 'total', 'hst', 'category', 'note'],
  additionalProperties: false,
};
