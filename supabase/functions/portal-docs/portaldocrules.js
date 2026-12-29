// The rules for portal-docs, shared with the vitest tests.
export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 20;   // per deal

// s: the link's deal_stakeholders row. d: the deal_documents row.
export function mayOpen(s, d) {
  return !!(s && d && d.file_path && d.share_on_link === true
    && d.pipeline_id === s.pipeline_id && (d.visible_to_roles || []).includes(s.role));
}
export function mayUpload(s, deal) {
  return !!(s && deal && s.role === 'mortgage_broker' && !['Closed', 'Done', 'Fell Through'].includes(deal.stage));
}
// By content, not by name
export function isPdf(bytes) {
  return bytes?.length > 4 && [0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => bytes[i] === b);
}
export function safeName(n) {
  const base = String(n || '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N}._ ()-]/gu, '').trim().slice(-120);
  return /[\p{L}\p{N}]/u.test(base.replace(/\.pdf$/i, '')) ? base : 'document.pdf';
}
