// tests/unit/reviewcard.test.js
//
// The Signature Quote review card and email (js/reviewcard.js). Loads the real
// file. Made-up names and addresses only.

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ctx = {};
runInNewContext(readFileSync(new URL('../../js/reviewcard.js', import.meta.url), 'utf8') + '\n;this.R = ReviewCard;', ctx);
const R = ctx.R;
const plain = v => JSON.parse(JSON.stringify(v));
const chars = s => s.length * 10;   // stub measurer: 10px a character

describe('names and lines', () => {
  test('first name and last initial; a stored display name wins', () => {
    expect(R.displayName('Jordan Q Sample')).toBe('Jordan S.');
    expect(R.displayName('Jordan')).toBe('Jordan');
    expect(R.displayName('', '')).toBe('A happy client');
    expect(R.displayName('Jordan Sample', 'J. and P.')).toBe('J. and P.');
  });
  test('town from the address, role line in capitals', () => {
    expect(R.town("12 Example St, St. John's, NL A1A 1A1")).toBe("St. John's");
    expect(R.town('3 Sample Rd, Paradise, Newfoundland and Labrador')).toBe('Paradise');
    expect(R.town('no commas here')).toBe('');
    expect(R.roleLine("St. John's", '2026-12-15T15:00:00Z')).toBe("CLIENT · ST. JOHN'S, NL · DECEMBER 2026");
    expect(R.roleLine('', null)).toBe('CLIENT');
  });
  test('stars are 1 to 5, default 5', () => {
    expect(R.stars(4)).toBe('★★★★');
    expect(R.stars(9)).toBe('★★★★★');
    expect(R.stars(null)).toBe('★★★★★');
  });
});

describe('the quote', () => {
  test('their own words, tidied, no long dashes', () => {
    expect(R.quote({ comments: '  Great   work \u2014 thank you!  ' })).toBe('Great work, thank you!');
  });
  test('no words: a sentence from their answers', () => {
    expect(R.quote({ communication: 'Excellent', knowledge: 'Excellent', negotiation: 'Good', would_refer: 'Yes' }))
      .toBe('Excellent communication and knowledge of the market. I would absolutely refer Maxwell to friends and family.');
    expect(R.quote({ communication: 'Excellent' })).toBe('Excellent communication from start to finish.');
    expect(R.quote({ would_refer: 'Absolutely' })).toBe('I would absolutely refer Maxwell to friends and family.');
    expect(R.quote({})).toBe('A wonderful experience from start to finish.');
    expect(R.quote({ communication: 'Yes', knowledge: 'Excellent' })).toBe('Excellent communication and knowledge of the market from start to finish.');
    expect(R.quote({ communication: 'Maybe' })).toBe('A wonderful experience from start to finish.');
  });
});

describe('fitting the quote on the card', () => {
  test('wrap breaks on words within the width', () => {
    expect(plain(R.wrap('aaa bbb ccc', 70, chars))).toEqual(['aaa bbb', 'ccc']);
  });
  test('short reviews stay large; long ones get smaller', () => {
    const big = R.fitQuote('Short and sweet.', 870, 7, (s, fs) => s.length * fs * 0.5);
    expect(big.fs).toBe(46);
    const long = 'word '.repeat(160).trim();
    const fit = R.fitQuote(long, 870, 7, (s, fs) => s.length * fs * 0.5);
    expect(fit.fs).toBeLessThan(46);
    expect(fit.lines.length).toBeLessThanOrEqual(7);
  });
  test('too long even at the smallest size: trimmed with an ellipsis', () => {
    const fit = R.fitQuote('word '.repeat(600).trim(), 870, 7, (s, fs) => s.length * fs * 0.5);
    expect(fit.fs).toBe(28);
    expect(fit.lines).toHaveLength(7);
    expect(fit.lines[6].endsWith('\u2026')).toBe(true);
  });
});

describe('request email', () => {
  const html = R.emailHtml({ firstName: 'Jordan', link: 'https://example.com/review.html?t=abc', agentName: 'Maxwell Midodzi', phone: '709-555-0100', email: 'agent@example.com' });
  test('greets them, links the form, signs as eXp Realty', () => {
    expect(html).toContain('How did I do, Jordan?');
    expect(html).toContain('href="https://example.com/review.html?t=abc"');
    expect(html).toContain('Share your experience');
    expect(html).toContain('eXp Realty');
    expect(html).toContain('709-555-0100');
  });
  test('names are escaped and there are no long dashes', () => {
    const h = R.emailHtml({ firstName: '<b>J</b>', link: 'x', agentName: 'M', phone: '', email: '' });
    expect(h).toContain('&lt;b&gt;J&lt;/b&gt;');
    expect(html).not.toMatch(/[\u2013\u2014]/);
  });
});

describe('settled in, or not yet', () => {
  const addr = "65 Example Crescent, St. John's, NL A1A 1A1";
  test('settled: thanks them now that they have moved in, street only', () => {
    const c = R.requestCopy(true, 'Jordan', addr);
    expect(c.subject).toBe('How was your experience, Jordan? 🏡');
    expect(c.intro).toContain("settled into your new home at 65 Example Crescent,");
    expect(c.intro).not.toContain('A1A');
  });
  test('not yet: no "settled in", talks about getting it ready', () => {
    const c = R.requestCopy(false, 'Jordan', addr);
    expect(c.subject).toBe('Jordan, how did the buying process go? 🔑');
    expect(c.heading).toBe('Congratulations again, Jordan!');
    expect(c.intro).toContain('getting it ready to move in');
    expect(JSON.stringify(c)).not.toMatch(/settled/i);
  });
  test('the branded email uses the chosen wording', () => {
    const copy = R.requestCopy(false, 'Jordan', addr);
    const h = R.emailHtml({ firstName: 'Jordan', link: 'x', agentName: 'M', phone: '', email: '', copy });
    expect(h).toContain('Congratulations again, Jordan!');
    expect(h).toContain('Enjoy making it your own!');
    expect(h).not.toContain('How did I do');
  });
  test('no address: the wording still reads well', () => {
    expect(R.requestCopy(true, '', '').intro.startsWith("Now that you're settled into your new home, ")).toBe(true);
    expect(R.requestCopy(false, '', '').intro.startsWith('Your home is officially yours.')).toBe(true);
  });
});
