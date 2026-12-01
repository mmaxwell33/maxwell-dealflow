// js/dealchecklist.js
// The task list for a newly accepted buy-side deal (deal_checklist rows).
//
// Pure: no database, no DOM. Pipeline.generateChecklist (js/offers.js) calls
// DealChecklist.tasks() and inserts the result. Kept separate so the rules can
// be unit tested (tests/unit/dealchecklist.test.js loads this exact file).
//
// Rules:
//   - inspection tasks only when inspection was NOT skipped (offer.inspection_skipped)
//   - the sale-of-property task only when there is a sale condition date
//   - walk-through tasks only when the walk-through is not skipped; an
//     appliance check when appliances are included and a survey / RPR task
//     when chosen (offer.offer_terms, Step 4)
//   - dates are local calendar days (YYYY-MM-DD), never shifted through UTC

const DealChecklist = {
  // 'YYYY-MM-DD' + n days → 'YYYY-MM-DD'. Works on the calendar date itself,
  // so a daylight-saving change can never move the answer by a day (the old
  // inline helper went through toISOString and could land a day early in spring).
  addDays(base, n) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(base || ''));
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + n));
    return d.toISOString().slice(0, 10);
  },

  // defaults: optional { inspection_days, financing_days,
  // closing_days_no_inspection, closing_days_with_inspection } from
  // DealDates.defaultsFor (js/dealdates.js). When given, dates the offer does
  // not carry fall back to that shared rule (closing 21 / 28 days, walk-through
  // on closing day). Without it the original fixed fallbacks apply.
  tasks(offer, acceptDate, defaults = null) {
    const o = offer || {};
    const add = (base, n) => DealChecklist.addDays(base, n);
    const day = v => (v ? String(v).slice(0, 10) : null);
    const noInspection = !!o.inspection_skipped;
    const dd = defaults && typeof defaults === 'object' ? defaults : null;
    const closingFallback = dd
      ? add(acceptDate, noInspection ? dd.closing_days_no_inspection : dd.closing_days_with_inspection)
      : null;
    const closing = day(o.closing_date) || closingFallback;
    // Offer terms (js/offerprep.js): tasks only for what was chosen
    const terms = (o.offer_terms && typeof o.offer_terms === 'object') ? o.offer_terms : {};
    const noWalkthrough = !!o.walkthrough_skipped;
    const applianceShown = !terms.is_new_build || !!terms.builder_includes_appliances;
    const hasAppliances = applianceShown && Array.isArray(terms.appliances) && terms.appliances.length > 0;
    const walkDue = day(o.walkthrough_date) || closingFallback || add(acceptDate, 28);

    return [
      // Legal
      { title: 'Retain a real estate lawyer / notary', category: 'Legal', due: add(acceptDate, 2) },
      { title: 'Send accepted offer documents to lawyer', category: 'Legal', due: add(acceptDate, 3) },
      { title: 'Confirm deposit payment to listing brokerage', category: 'Legal', due: add(acceptDate, 5) },
      { title: 'Review lawyer\'s title search and insurance', category: 'Legal', due: add(acceptDate, 10) },
      // Financing
      { title: 'Confirm client has submitted mortgage application', category: 'Financing', due: add(acceptDate, 3) },
      { title: 'Provide all required documents to mortgage lender', category: 'Financing', due: add(acceptDate, 5) },
      { title: 'Confirm mortgage approval with lender', category: 'Financing', due: add(acceptDate, 8) },
      { title: 'Ensure financing condition is waived or extended', category: 'Financing', due: day(o.financing_date) || add(acceptDate, dd ? dd.financing_days : 10) },
      // Inspection, only when there is one
      ...(noInspection ? [] : [
        { title: 'Book home inspection appointment', category: 'Inspection', due: add(acceptDate, 3) },
        { title: 'Attend home inspection with client', category: 'Inspection', due: add(acceptDate, 7) },
        { title: 'Review inspection report and negotiate repairs if needed', category: 'Inspection', due: add(acceptDate, 9) },
        { title: 'Ensure inspection condition is waived or resolved', category: 'Inspection', due: day(o.inspection_date) || add(acceptDate, dd ? dd.inspection_days : 10) },
      ]),
      // Sale of the buyer's own home (Schedule A). Only when it is a condition.
      ...(o.sale_condition_date ? [
        { title: 'Ensure the sale-of-property condition is met or waived in writing', category: 'Legal', due: day(o.sale_condition_date) },
      ] : []),
      // Insurance & Utilities
      { title: 'Remind client to arrange home insurance', category: 'General', due: add(acceptDate, 14) },
      { title: 'Remind client to transfer utilities (hydro, water, gas, internet)', category: 'General', due: add(acceptDate, 21) },
      // Moving
      { title: 'Remind client to book a moving company', category: 'Moving', due: add(acceptDate, 14) },
      { title: 'Confirm moving date and logistics with client', category: 'Moving', due: add(acceptDate, 28) },
      // Walkthrough & Closing
      ...(noWalkthrough ? [] : [
        { title: 'Schedule final walkthrough with client', category: 'General', due: walkDue },
        { title: 'Conduct final walkthrough of the property', category: 'General', due: walkDue },
      ]),
      ...(hasAppliances ? [
        { title: 'Check the included appliances are in place', category: 'General', due: noWalkthrough ? (closing || add(acceptDate, 28)) : walkDue },
      ] : []),
      ...(terms.survey_rpr ? [
        { title: 'Confirm the seller has provided the survey and real property report', category: 'Legal', due: closing ? add(closing, -7) : add(acceptDate, 14) },
      ] : []),
      { title: 'Confirm all conditions have been met and waived', category: 'Legal', due: add(acceptDate, 12) },
      { title: 'Confirm closing costs with lawyer (client must prepare bank draft)', category: 'Legal', due: closing ? add(closing, -3) : add(acceptDate, 25) },
      { title: 'Coordinate key handover with listing agent', category: 'General', due: closing || add(acceptDate, 30) },
      { title: 'Post-closing: send congratulations and request Google review', category: 'General', due: closing ? add(closing, 3) : add(acceptDate, 33) },
    ];
  }
};

if (typeof window !== 'undefined') window.DealChecklist = DealChecklist;
