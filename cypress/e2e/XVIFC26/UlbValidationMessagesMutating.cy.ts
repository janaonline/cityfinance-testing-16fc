/**
 * TS-1394 — Simplify the Manual Review status messages (ULB side).
 *
 * The AI/OCR service (cf-fastapi-v3, build_error_messages) now writes the
 * messages a ULB sees when a document fails validation in the wording of the
 * "Manual Review Messages" copy document: what is wrong, then what to upload.
 * Nest stores them as currentUpload.ocrInfo.failedChecks AT UPLOAD TIME and the
 * upload page lists them under "Validation failed — issues found in this
 * document". So only a fresh upload shows the new wording.
 *
 * Every document slot of the Audited (FY 2024-25) and Provisional (FY 2025-26)
 * sections gets one or two deliberately faulty files — wrong document type,
 * wrong financial year, another ULB's name, no ULB name/year, blank page,
 * several statements in one file, no seal/signature — and for each the spec
 * checks every message shown:
 *   - the message for that fault is present, in the copy-document wording;
 *   - no raw check codes or matching keys leak through;
 *   - each message names what the ULB must do;
 *   - the page shows exactly the words the API stored (same words everywhere).
 * The summary line above the list (ocrInfo.validationDetails) is collected for
 * every case and checked in the last test.
 *
 * WRITES: up to two failed uploads per slot. Each counts toward that slot's
 * failed-upload limit (Request Manual Review after 3 in a row), so a slot that
 * already PASSED is never touched, and a slot that offers no Upload/Re-upload is
 * skipped. Submit, Request Manual Review and Retry are blocked. Meant for dev:
 *   DOTENV_CONFIG_PATH=.env.dev CYPRESS_BASE_URL=https://dev.cityfinance.in \
 *     npx cypress run --spec <this file> --config "excludeSpecPattern=[]"
 * A per-case report is written to cypress/tmp/ts1394-report.json.
 * Faulty fixtures: cypress/fixtures/financial-statements/generate-negative.js.
 */
import { loginAsUlb, visitWorkspacePage } from '../../support/xvifcSession';

export {}; // Own module: keeps top-level names apart from other specs.

const FIXTURES = 'cypress/fixtures/financial-statements';
const EDITABLE_STATUS_IDS = new Set([1, 2, 4, 6, 16]);
const VERIFICATION_TIMEOUT = 15 * 60 * 1000; // the page polls every 5 s
const ROWS = '.doc-row:not(.doc-row--skeleton)';
const UPLOAD_BUTTONS = '.doc-action-btn--upload, .doc-action-btn--reupload';
const VERDICT = '.failed-badge, .passed-badge, .file-chip--passed, .stale-badge';

const SECTIONS = {
  audited: { route: 'upload-audited', type: 'audited', section: 'auditedData', fy: '2024-25' },
  provisional: { route: 'upload-provisional', type: 'provisional', section: 'unauditedData', fy: '2025-26' },
} as const;
type SectionKey = keyof typeof SECTIONS;

/** Slot key -> the name the AI service uses for that document (_DOC_TYPE_LABELS). */
const LABELS: Record<string, string> = {
  'balance-sheet': 'Balance Sheet',
  'balance-sheet-schedules': 'Balance Sheet Schedule',
  'income-expenditure': 'Income and Expenditure Statement',
  'income-statement-schedules': 'Income and Expenditure Schedule',
  'cash-flow': 'Cash Flow Statement',
  'auditors-report': "Auditor's Report",
  'receipts-and-payments-statement': 'Receipts and Payments Statement',
};

/** Raw validator output that must never reach the ULB after TS-1394. */
const RAW_CODE = new RegExp(
  [
    'doc_type_mismatch', 'financial_year_mismatch', 'ulb_name_mismatch',
    'document_type is', 'ulb_name is missing', 'financial_year is missing',
    'half_cut', 'low_page_readability', 'readability_score', 'readability score',
    "expected '", "extracted '", '\\|', '\\b[A-Z]+_[A-Z_]+\\b',
  ].join('|'),
);
/** Every message must tell the ULB what to do next. */
const NAMES_ACTION = /please (re-?upload|upload|rescan|keep|lay)|no action is needed/i;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const FY = (fy: string) => `FY ${esc(fy.slice(0, 5))}(20)?${esc(fy.slice(5))}`; // 2024-25 or 2024-2025

// ------------------------------------------------ expected copy-document wording
const ANY_DOC = Object.values(LABELS).map(esc).join('|');
const docType = (slot: string) => {
  const x = esc(LABELS[slot]);
  const forms = [
    new RegExp(`^This section requires the ${x}\\. You uploaded the (${ANY_DOC}) instead\\. Please upload the ${x} here\\.$`),
    new RegExp(`^The uploaded document is not a valid ${x}\\. Please upload the ${x} in this section\\.$`),
  ];
  if (slot === 'auditors-report') {
    forms.push(/^The uploaded document is (a .+, not|not) a complete Auditor's Report\. Please upload the complete Auditor's Report in this section\.$/);
  }
  return forms;
};
const multiple = (slot: string) => [
  new RegExp(`^The uploaded document contains multiple financial statements\\. Please upload only the ${esc(LABELS[slot])} in this section\\.$`),
];
const wrongYear = (found: string, required: string) => [
  new RegExp(`^You uploaded the financial statement for ${FY(found)}\\. This section requires the financial statement for ${FY(required)}\\. Please upload the correct document\\.$`),
];
const MISSING_ULB_AND_YEAR = [
  /^The document does not show the ULB name or the financial year\. Please upload a copy that clearly mentions both\.$/,
];
const OTHER_ULB = [
  /^The document shows the ULB name as ".*Amroha.*", which does not match your ULB, "[^"|]+"\. If this is only a spelling variation, no action is needed\. Otherwise, please upload the correct financial statement for your ULB\.$/i,
];
const UNREADABLE = [
  /^The document quality is poor and the text is not clearly readable\. Please upload a clearer version\.$/,
  /^The document quality is poor\. .+\. Please rescan the full pages clearly and re-upload the document\.$/,
];
const SEAL_OR_SIGNATURE =
  /^The document you've uploaded does not include a seal or signature\. For audited financial statements, at least one of these is required\. Please upload a copy that includes either a seal or signature\.$/;
const SEAL_AND_SIGNATURE =
  /^Auditor's Reports are required to contain both a seal and a signature\. Please upload a copy that includes both\.$/;

interface Case {
  section: SectionKey;
  slot: string;
  file: string; // under FIXTURES
  fault: string;
  expect: RegExp[]; // at least one message must match one of these
}

const CASES: Case[] = [
  // ── Audited, FY 2024-25 ─────────────────────────────────────────────────────
  { section: 'audited', slot: 'balance-sheet', file: 'negative/other-ulb-balance-sheet.pdf',
    fault: "another ULB's name", expect: OTHER_ULB },
  { section: 'audited', slot: 'balance-sheet-schedules', file: 'audited/income-statement-schedules.pdf',
    fault: 'wrong document (I&E Schedule)', expect: docType('balance-sheet-schedules') },
  { section: 'audited', slot: 'balance-sheet-schedules', file: 'negative/unsigned-balance-sheet-schedules.pdf',
    fault: 'no seal or signature', expect: [SEAL_OR_SIGNATURE] },
  { section: 'audited', slot: 'income-expenditure', file: 'audited/receipts-and-payments-statement.pdf',
    fault: 'wrong document (R&P)', expect: docType('income-expenditure') },
  { section: 'audited', slot: 'income-expenditure', file: 'negative/multiple-statements.pdf',
    fault: 'several statements in one file', expect: multiple('income-expenditure') },
  { section: 'audited', slot: 'income-statement-schedules', file: 'audited/balance-sheet-schedules.pdf',
    fault: 'wrong document (BS Schedule)', expect: docType('income-statement-schedules') },
  { section: 'audited', slot: 'income-statement-schedules', file: 'negative/no-header-income-statement-schedules.pdf',
    fault: 'no ULB name, no financial year', expect: MISSING_ULB_AND_YEAR },
  { section: 'audited', slot: 'cash-flow', file: 'audited/income-expenditure.pdf',
    fault: 'wrong document (I&E Statement)', expect: docType('cash-flow') },
  { section: 'audited', slot: 'cash-flow', file: 'negative/blank.pdf',
    fault: 'blank page', expect: UNREADABLE },
  { section: 'audited', slot: 'receipts-and-payments-statement', file: 'audited/cash-flow.pdf',
    fault: 'wrong document (Cash Flow)', expect: docType('receipts-and-payments-statement') },
  { section: 'audited', slot: 'receipts-and-payments-statement', file: 'provisional/receipts-and-payments-statement.pdf',
    fault: 'wrong year (FY 2025-26)', expect: wrongYear('2025-26', '2024-25') },
  { section: 'audited', slot: 'auditors-report', file: 'audited/balance-sheet.pdf',
    fault: 'wrong document (Balance Sheet)', expect: docType('auditors-report') },
  { section: 'audited', slot: 'auditors-report', file: 'negative/unsigned-auditors-report.pdf',
    fault: 'no seal or signature', expect: [SEAL_AND_SIGNATURE, SEAL_OR_SIGNATURE] },
  // ── Provisional, FY 2025-26 ─────────────────────────────────────────────────
  { section: 'provisional', slot: 'receipts-and-payments-statement', file: 'provisional/income-expenditure.pdf',
    fault: 'wrong document (I&E Statement)', expect: docType('receipts-and-payments-statement') },
  { section: 'provisional', slot: 'receipts-and-payments-statement', file: 'audited/receipts-and-payments-statement.pdf',
    fault: 'wrong year (FY 2024-25)', expect: wrongYear('2024-25', '2025-26') },
  { section: 'provisional', slot: 'balance-sheet', file: 'provisional/balance-sheet-schedules.pdf',
    fault: 'wrong document (BS Schedule)', expect: docType('balance-sheet') },
  { section: 'provisional', slot: 'balance-sheet', file: 'negative/no-header-balance-sheet.pdf',
    fault: 'no ULB name, no financial year', expect: MISSING_ULB_AND_YEAR },
  { section: 'provisional', slot: 'balance-sheet-schedules', file: 'provisional/balance-sheet.pdf',
    fault: 'wrong document (Balance Sheet)', expect: docType('balance-sheet-schedules') },
  { section: 'provisional', slot: 'income-expenditure', file: 'provisional/income-statement-schedules.pdf',
    fault: 'wrong document (I&E Schedule)', expect: docType('income-expenditure') },
  { section: 'provisional', slot: 'income-statement-schedules', file: 'provisional/income-expenditure.pdf',
    fault: 'wrong document (I&E Statement)', expect: docType('income-statement-schedules') },
  { section: 'provisional', slot: 'cash-flow', file: 'provisional/receipts-and-payments-statement.pdf',
    fault: 'wrong document (R&P)', expect: docType('cash-flow') },
];

interface Result {
  case: string;
  outcome: 'checked' | 'skipped';
  reason?: string;
  verdict?: string;
  messages?: string[];
  summary?: string;
  problems?: string[];
}
const results: Result[] = [];
let forbidden: string[] = [];

function forbidOneWayActions() {
  forbidden = [];
  const refuse = (label: string) => (req: any) => {
    forbidden.push(`${label}: ${req.method} ${req.url}`);
    req.reply({ statusCode: 418, body: { success: false, message: 'Blocked by Cypress' } });
  };
  cy.intercept('POST', '**/api/v2/xvi-fc/annual-account/*/submit', refuse('submit'));
  cy.intercept('POST', '**/api/v2/xvi-fc/annual-account/*/documents/*/manual-review*', refuse('manual review'));
  cy.intercept('POST', '**/api/v2/xvi-fc/annual-account/*/documents/*/retry', refuse('retry'));
}

function isEditable(acct: any): boolean {
  const id = acct?.data?.form_status_id ?? 1;
  const exemption = acct?.exemptionStatus;
  return EDITABLE_STATUS_IDS.has(id) && exemption !== 'PENDING' && exemption !== 'APPROVED';
}

const titleOf = (r: Element) => (r.querySelector('.doc-title')?.textContent ?? '').replace(/\*|optional/gi, '').trim();
/** The row titled exactly `label`; a pure query chain, so it re-resolves when rows re-render. */
const rowFor = (label: string) => cy.get(ROWS).filter((_, r) => titleOf(r) === label);
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

function findDocs(node: any, out: any[] = []): any[] {
  if (!node || typeof node !== 'object') return out;
  if ('docId' in node && 'processingStatus' in node) out.push(node);
  Object.values(node).forEach((v) => findDocs(v, out));
  return out;
}

describe('XVI-FC Grant | ULB — TS-1394 validation messages for faulty uploads', () => {
  beforeEach(() => {
    loginAsUlb();
    forbidOneWayActions();
  });

  afterEach(() => {
    expect(forbidden, 'one-way actions attempted').to.be.empty;
  });

  after(() => {
    cy.writeFile('cypress/tmp/ts1394-report.json', results);
  });

  CASES.forEach((c) => {
    const name = `${c.section} | ${c.slot} ← ${c.file.split('/').pop()} (${c.fault})`;

    it(name, function () {
      const sec = SECTIONS[c.section];
      const fileName = c.file.split('/').pop()!;
      const skip = (reason: string) => {
        results.push({ case: name, outcome: 'skipped', reason });
        cy.log(`SKIPPED: ${reason}`);
        this.skip();
      };

      cy.intercept('GET', `**/api/v2/xvi-fc/annual-account/upload-config/${sec.type}?*`).as('config');
      cy.intercept('GET', `**/api/v2/xvi-fc/annual-account/by-ulb/*/*?section=${sec.section}`).as('byUlb');
      cy.intercept('POST', '**/api/v2/xvi-fc/annual-account/confirm-upload').as('confirmUpload');
      visitWorkspacePage(sec.route);
      cy.wait('@config').its('response.body').then((b: any) => {
        const doc = (b.data ?? b).data?.find((d: any) => d.key === c.slot);
        cy.wait('@byUlb').its('response.body').then((s: any) => {
          if (!isEditable(s.data)) return skip(`${c.section} section is locked or exempted`);
          if (!doc) return skip(`no "${c.slot}" slot in the ${c.section} section`);
          cy.get(ROWS, { timeout: 20000 }).should('have.length.at.least', 1);
          rowFor(doc.label).then(($row) => {
            if (!$row.length) return skip(`row "${doc.label}" not found`);
            if ($row.find('.passed-badge, .file-chip--passed').length) return skip('slot already PASSED — left alone');
            if ($row.find('.upload-blocked-note').length) return skip('uploads blocked for this slot');
            if (!$row.find(UPLOAD_BUTTONS).length) return skip('slot offers no Upload/Re-upload (Manual Review only)');

            // ── upload the faulty file ────────────────────────────────────────
            cy.wrap($row).find(UPLOAD_BUTTONS).first().click();
            cy.get('input[type="file"][accept=".pdf"]').selectFile(`${FIXTURES}/${c.file}`, { force: true });
            cy.wait('@confirmUpload').then(({ response }) => {
              expect(response!.statusCode, 'confirm-upload').to.be.oneOf([200, 201]);
              const body = response!.body.data ?? response!.body;
              expect(body.docId).to.eq(c.slot);
              cy.wrap(body.versionLabel).as('version');
            });
            cy.get<string>('@version').then((version) => {
              // Wait for THIS upload (filename + version), then for its verdict.
              rowFor(doc.label).find('.chip-filename', { timeout: 20000 }).should('contain.text', fileName);
              rowFor(doc.label).find('.chip-meta', { timeout: 20000 }).should('contain.text', version);
            });
            rowFor(doc.label).find(VERDICT, { timeout: VERIFICATION_TIMEOUT }).should('exist');

            // ── read what the server stored, then what the page shows ─────────
            cy.intercept('GET', `**/api/v2/xvi-fc/annual-account/by-ulb/*/*?section=${sec.section}`).as('byUlbAfter');
            cy.reload();
            cy.wait('@byUlbAfter').its('response.body').then((after: any) => {
              const stored = findDocs(after).find((d) => d.docId === c.slot);
              const apiMsgs: string[] = (stored?.currentUpload?.ocrInfo?.failedChecks ?? []).map(clean);
              cy.get(ROWS, { timeout: 20000 }).should('have.length.at.least', 1);
              rowFor(doc.label).then(($r) => {
                const verdict = $r.find('.failed-badge').length ? 'FAILED'
                  : $r.find('.passed-badge, .file-chip--passed').length ? 'PASSED'
                  : $r.find('.stale-badge').length ? 'STALE' : 'OTHER';
                const uiMsgs = $r.find('.validation-check-item span').toArray().map((el) => clean(el.textContent ?? ''));
                const summary = clean($r.find('.validation-summary').text());
                const problems: string[] = [];

                if (verdict !== 'FAILED') problems.push(`verdict is ${verdict}, expected FAILED`);
                else {
                  if (!uiMsgs.length) problems.push('no messages listed');
                  if (JSON.stringify(uiMsgs) !== JSON.stringify(apiMsgs)) {
                    problems.push(`page differs from API: page=${JSON.stringify(uiMsgs)} api=${JSON.stringify(apiMsgs)}`);
                  }
                  uiMsgs.filter((m) => RAW_CODE.test(m)).forEach((m) => problems.push(`raw code shown: "${m}"`));
                  uiMsgs.filter((m) => !NAMES_ACTION.test(m)).forEach((m) => problems.push(`no action named: "${m}"`));
                  if (!uiMsgs.some((m) => c.expect.some((re) => re.test(m)))) {
                    problems.push(`no message in the expected wording for "${c.fault}"`);
                  }
                }

                cy.log(`Verdict: ${verdict}`);
                if (summary) cy.log(`Summary line: ${summary}`);
                uiMsgs.forEach((m) => cy.log(`• ${m}`));
                problems.forEach((p) => cy.log(`PROBLEM: ${p}`));
                results.push({ case: name, outcome: 'checked', verdict, messages: uiMsgs, summary, problems });

                if ($r.find('.validation-panel').length) {
                  cy.wrap($r).find('.validation-panel').scrollIntoView()
                    .screenshot(`${c.section}-${c.slot}-${fileName.replace('.pdf', '')}`);
                }
                expect(problems, `problems for ${name}`).to.be.empty;
              });
            });
          });
        });
      });
    });
  });

  // Reported last so the per-case checks above are not hidden behind it.
  it('summary line above the messages uses the same wording (no raw codes)', function () {
    const checked = results.filter((r) => r.outcome === 'checked' && r.summary);
    if (!checked.length) this.skip();
    const raw = checked.filter((r) => RAW_CODE.test(r.summary!)).map((r) => `${r.case}: "${r.summary}"`);
    raw.forEach((r) => cy.log(r));
    expect(raw, 'summary lines still showing raw validator codes').to.be.empty;
  });
});
