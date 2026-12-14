/**
 * Compares the ULB-facing messages captured on dev by
 * UlbValidationMessagesMutating.cy.ts (cypress/tmp/ts1394-report.json) with the
 * "Manual Review Messages" copy document (cypress/fixtures/ts1394-copy-messages.json).
 *
 * For each message shown on dev it finds the closest copy-document message and grades it:
 *   EXACT        same text (ignoring curly vs straight quotes, dash style, the FY years and
 *                the ULB names, which differ per document)
 *   SAME (ABBR.) same text once I&E / R&P are spelled out and "Balance Sheet Statement" =
 *                "Balance Sheet" (the copy document mixes both forms)
 *   SAME TEMPLATE same sentence with other document names (the copy document lists examples)
 *   CLOSE        ≥ 80 % of the words in the same order
 *   PARTIAL      ≥ 55 %
 *   NOT IN DOC   nothing similar in the copy document
 *
 * Usage: node cypress/support/compare-ts1394-copy.js  → prints and writes cypress/tmp/ts1394-copy-comparison.md
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const report = JSON.parse(fs.readFileSync(process.env.TS1394_REPORT || path.join(root, 'cypress/tmp/ts1394-report.json'), 'utf8'));
const copy = JSON.parse(fs.readFileSync(path.join(root, 'cypress/fixtures/ts1394-copy-messages.json'), 'utf8')).messages;

const light = (s) => s
  .replace(/[’‘`]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-')
  .replace(/\bFY ?\d{4}-(\d{2}|\d{4})\b/gi, 'FY <year>')
  .replace(/"[^"]*"/g, '"<name>"')
  .replace(/\s+/g, ' ').trim().toLowerCase();
const abbr = (s) => light(s)
  .replace(/\bi&e\b/g, 'income and expenditure')
  .replace(/\br&p\b/g, 'receipts and payments')
  .replace(/\bincome & expenditure\b/g, 'income and expenditure')
  .replace(/\bbalance sheet statement\b/g, 'balance sheet');
// Document names, longest first, so one copy-document sentence stands for every
// slot/document pair ("This section requires the <doc>. You uploaded the <doc> instead.").
const DOC_NAMES = [
  'grant received and utilization certificate', 'grant received and grant utilization certificate',
  'income and expenditure statement', 'income and expenditure schedules', 'income and expenditure schedule',
  'receipts and payments statement', 'balance sheet schedules', 'balance sheet schedule',
  'cash flow statement', "independent auditor's report", "auditor's report", 'trial balance',
  'income and expenditure', 'receipts and payments', 'balance sheet',
];
const template = (s) => DOC_NAMES.reduce((t, d) => t.split(d).join('<doc>'), abbr(s));
const words = (s) => abbr(s).replace(/[^a-z0-9<> ]/g, ' ').split(/\s+/).filter(Boolean);

/** 2·LCS / (|a|+|b|) over words. */
function similarity(a, b) {
  const x = words(a), y = words(b);
  const dp = Array(y.length + 1).fill(0);
  for (let i = 1; i <= x.length; i++) {
    let prev = 0;
    for (let j = 1; j <= y.length; j++) {
      const tmp = dp[j];
      dp[j] = x[i - 1] === y[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return (2 * dp[y.length]) / (x.length + y.length || 1);
}

function grade(msg) {
  let best = null;
  for (const c of copy) {
    const score = similarity(msg, c.text);
    if (!best || score > best.score) best = { ...c, score };
  }
  const exact = copy.find((c) => light(c.text) === light(msg));
  if (exact) return { grade: 'EXACT', ...exact, score: 1 };
  const same = copy.find((c) => abbr(c.text) === abbr(msg));
  if (same) return { grade: 'SAME (ABBR.)', ...same, score: 1 };
  const tpl = copy.find((c) => template(c.text) === template(msg));
  if (tpl) return { grade: 'SAME TEMPLATE', ...tpl, score: 1 };
  return { ...best, grade: best.score >= 0.8 ? 'CLOSE' : best.score >= 0.55 ? 'PARTIAL' : 'NOT IN DOC' };
}

const lines = ['| # | Case | Shown on dev | Closest in copy document | Match |', '|---|---|---|---|---|'];
const tally = {};
let n = 0;
for (const r of report) {
  if (r.outcome !== 'checked') {
    lines.push(`| – | ${r.case} | _skipped: ${r.reason}_ | | |`);
    continue;
  }
  if (!r.messages?.length) {
    lines.push(`| – | ${r.case} | _no messages (verdict ${r.verdict})_ | | |`);
    continue;
  }
  for (const m of r.messages) {
    const g = grade(m);
    tally[g.grade] = (tally[g.grade] || 0) + 1;
    const pct = g.score === 1 ? '' : ` (${Math.round(g.score * 100)} %)`;
    lines.push(`| ${++n} | ${r.case} | ${m} | ${g.grade === 'NOT IN DOC' ? '—' : `${g.text} _[${g.section}]_`} | **${g.grade}**${pct} |`);
  }
}
const summary = Object.entries(tally).map(([k, v]) => `${k}: ${v}`).join(' · ');
const out = `# TS-1394 — dev messages vs copy document\n\n${summary}\n\n${lines.join('\n')}\n`;
if (!process.env.TS1394_REPORT) fs.writeFileSync(path.join(root, 'cypress/tmp/ts1394-copy-comparison.md'), out);
console.log(out);
