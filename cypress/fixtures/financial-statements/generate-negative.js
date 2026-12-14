/**
 * Generates deliberately FAULTY financial statements for
 * UlbValidationMessagesMutating.cy.ts (TS-1394): each one should make the
 * verification service fail a document for one specific reason, so the
 * ULB-facing message for that reason can be checked.
 *
 *   blank.pdf                         one empty page              -> "quality is poor / not clearly readable"
 *   multiple-statements.pdf           BS + I&E + Cash Flow in one -> "contains multiple financial statements"
 *   no-header-<doc>.pdf               no ULB name, no year        -> "does not show the ULB name or the financial year"
 *   other-ulb-<doc>.pdf               another ULB's name          -> "does not match your ULB"
 *   unsigned-<doc>.pdf                audited, no seal/signature  -> seal/signature message
 *
 * All are FY 2024-25 (the audited section) unless the name says otherwise.
 * Usage: node cypress/fixtures/financial-statements/generate-negative.js
 */
const fs = require('fs');
const path = require('path');
const { SECTIONS, DOCS, pdf } = require('./generate');

const OTHER_ULB = 'Amroha Nagar Palika Parishad';
const OTHER_STATE = 'UTTAR PRADESH';
const audited = SECTIONS.audited;
const dir = path.join(__dirname, 'negative');
fs.mkdirSync(dir, { recursive: true });
const write = (name, pages, opts) => fs.writeFileSync(path.join(dir, name), pdf(pages, { mark: false, signed: false, section: audited, ...opts }));

// The first five header lines carry the ULB, state, title and year.
const HEADER_LINES = 5;

write('blank.pdf', [[]]);

write('multiple-statements.pdf', [
  ...DOCS['balance-sheet'](audited),
  ...DOCS['income-expenditure'](audited),
  ...DOCS['cash-flow'](audited),
], { signed: true });

for (const doc of ['income-statement-schedules', 'balance-sheet']) {
  // Keep the title (line 3) so the type is still clear; drop the ULB, state and
  // year, and turn the year columns into neutral ones. Unsigned, because the
  // sign-off prints a dated place line.
  write(`no-header-${doc}.pdf`, DOCS[doc](audited).map((page) => [
    page[2].replace(/ (AS AT|AS ON|FOR THE YEAR ENDED|FOR THE PERIOD ENDED) .*$/, ''),
    '(Amount in Rupees)',
    '',
    ...page.slice(HEADER_LINES + 1).map((l) => l
      .replace(/FY \d{4}-\d{2}/, 'Current Yr')
      .replace(/FY \d{4}-\d{2}/, 'Prev. Yr')
      .replace(/\d{1,2}(st|th) March \d{4}/gi, 'year end')),
  ]));
}

write('other-ulb-balance-sheet.pdf', DOCS['balance-sheet'](audited).map((page) => page.map((l) => l
  .replace('TEST MUNICIPAL CORPORATION', OTHER_ULB.toUpperCase())
  .replace(/Name of ULB: Test {4}State: TEST STATE/, `Name of ULB: ${OTHER_ULB}    State: ${OTHER_STATE}`))), { signed: true });

for (const doc of ['balance-sheet-schedules', 'auditors-report']) {
  write(`unsigned-${doc}.pdf`, DOCS[doc](audited));
}

console.log(`negative: ${fs.readdirSync(dir).join(', ')}`);
