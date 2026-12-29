// js/sharerules.js
// The check before a post can be saved (js/share.js). All the wording is here,
// in one place, so it can be changed without touching anything else.
//
// Each item: text   what the checklist says
//            when   which posts it is for
//            auto   true or false when DealFlow can see the answer; leave it out
//                   when only Maxwell knows, and he ticks it
//            fix    what to do when DealFlow can see it is not done
// Tested in tests/unit/share.test.js.
//
// c: { type, settings, caption, hasPhoto, mls, noMls, mine, brokerage,
//      brokeragePhone, yesDate, yesHow, today, stage, open, fromDeal }

const ShareRules = {
  BLANK: '[Add one real thing about this client\'s journey]',
  CLAIM: /#\s?1(?!\d)|\bno\.?\s?1\b|\bnumber one\b|\btop\b|\bbest\b|\bmost\b/i,
  SOLD: /\bsold\b|\bclosed\b/i,
  YES_HOW: ['Text message', 'Email', 'In person', 'Phone call'],
  has(text, bit) {
    const n = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
    return !!n(bit) && n(text).includes(n(bit));
  },
  home(c) { return c.type !== 'thanks'; },      // a thank you post advertises no home

  ITEMS: [
    { id: 'photo', text: 'The picture has a photo', when: () => true,
      auto: c => !!c.hasPhoto, fix: 'Pick a photo above.' },
    { id: 'brokerage', text: 'My brokerage name is on the post', when: () => true,
      auto: c => ShareRules.has(c.caption, c.settings.brokerage), fix: 'Add your brokerage name to the caption.' },
    { id: 'mls', text: 'The MLS® number is in the caption', when: c => ShareRules.home(c) && !c.noMls,
      auto: c => ShareRules.has(c.caption, c.mls), fix: 'Type the MLS® number above, or tick that this home was not on MLS®.' },
    { id: 'listing', text: 'The listing brokerage and its phone number are in the caption', when: c => ShareRules.home(c) && !c.mine && !c.noMls,
      auto: c => ShareRules.has(c.caption, c.brokerage) && ShareRules.has(c.caption, c.brokeragePhone), fix: 'Type the listing brokerage and phone number above.' },
    { id: 'yes', text: 'The client said yes to sharing', when: () => true,
      auto: c => !!c.yesDate && c.yesDate <= c.today && !!c.yesHow, fix: 'Add the date they said yes and how.' },
    { id: 'photo_ok', text: 'I took this photo, or its owner gave me permission to use it', when: () => true },
    { id: 'listing_ok', text: 'The listing brokerage is OK with this post', when: c => ShareRules.home(c) && !c.mine },
    { id: 'honest', text: 'It says "Offer accepted", never "Sold", until the deal closes', when: c => c.type === 'accepted',
      auto: c => !ShareRules.SOLD.test(c.caption), fix: 'Take "sold" or "closed" out of the caption. This deal has not closed.' },
    { id: 'closed', text: 'The deal has closed and no conditions are open', when: c => c.type === 'closed' && c.fromDeal,
      auto: c => ['Closed', 'Done'].includes(c.stage) && !c.open, fix: 'Mark the deal closed first, or make an Offer accepted post.' },
    { id: 'closed_self', text: 'The deal has closed and no conditions are open', when: c => c.type === 'closed' && !c.fromDeal },
    { id: 'blank', text: 'The blank in the caption is filled in or taken out', when: () => true,
      auto: c => !!String(c.caption || '').trim() && !/\[[^\]]*\]/.test(c.caption), fix: 'Fill in the part in [brackets], or delete it.' },
    { id: 'claim', text: 'Any claim can be proved', when: c => ShareRules.CLAIM.test(c.caption || ''),
      auto: c => /(^|\n)\s*source:\s*\S{3,}/i.test(c.caption), fix: 'Can you prove this? Add the source or take it out. For example: "Source: ..." on its own line.' },
  ],

  // [{ id, text, auto: true|false|null, done, fix }]
  check(c, ticks) {
    return ShareRules.ITEMS.filter(i => i.when(c)).map(i => {
      const auto = i.auto ? !!i.auto(c) : null;
      return { id: i.id, text: i.text, auto, done: auto === null ? !!(ticks || {})[i.id] : auto, fix: auto === false ? i.fix : '' };
    });
  },
  ready(list) { return list.length > 0 && list.every(i => i.done); },
};

if (typeof window !== 'undefined') window.ShareRules = ShareRules;
