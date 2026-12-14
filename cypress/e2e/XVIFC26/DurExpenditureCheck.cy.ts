/**
 * TS-1479 — DUR system check: row 3 "Expenditure incurred during the previous year" must agree
 * with the component / activity section and the project details section.
 *
 * The check runs in the v3 DUR validation service (Gemini), not in cf-nest-api-v2. The spec sends
 * test DURs straight to that service's job API, the same API the admin "DUR validate" page
 * (/fc/admin/ocr/dur) uses:
 *   POST /api/v3/dur-validation/jobs               file + ulb_name + financial_year + grant_type + model
 *   GET  /api/v3/dur-validation/jobs/{id}/status   queued | processing | completed | failed
 *   GET  /api/v3/dur-validation/jobs/{id}/result   result.checks.expenditure_details_consistent,
 *                                                  result.failed_checks ("expenditure_details_mismatch: ...")
 * This touches no ULB record: jobs are stand-alone. Each job is one paid Gemini call (9 per run).
 *
 * Model: gemini-3.1-pro-preview, the model the ULB upload flow uses (cf-nest-api-v2 default).
 * Override with CYPRESS_DUR_MODEL, e.g. gemini-3.5-flash-lite (the admin page's choice).
 *
 * Fixtures (cypress/fixtures/dur-expenditure/) are the test DURs the developer ran on dev on
 * 7-8 Dec 2026; each one's expected ULB, year and grant type is in CASES below.
 * Not covered: a tied DUR with expenditure 0 and filled rows (no test file).
 *
 * AC6 (State reviewer sees the check) is checked on the State "ULB Submissions" page, DUR form,
 * "What the system checked" panel. The manual review / MoHUA / ULB screens list the stored
 * failed_checks as they are, so the new message reaches them without a code change there.
 */
import { loginAsState, visitWorkspacePage } from '../../support/xvifcSession';

const API = 'https://staging.cityfinance.in/api/v3/dur-validation/jobs';
const MODEL: string = Cypress.env('DUR_MODEL') || 'gemini-3.1-pro-preview';
const POLL_MS = 5000;
const MAX_POLLS = 72; // 6 minutes per job

const TIED_COMPONENT = 'Component-wise utilisation of grant (Section A, row 5)';
const TIED_PROJECT = 'Project Details (Section B)';
const UNTIED_COMPONENT = 'Component / Activity-wise utilisation of untied grant (Section B)';
const UNTIED_PROJECT = 'Activity / Project Details (Section C)';

interface DurCase {
  file: string;
  title: string;
  ac: string;
  ulb: string;
  grant: 'tied' | 'untied';
  consistent: boolean;
  /** Each section the fail message must name, with how it is wrong. */
  messages: RegExp[];
}

const reported = (section: string) =>
  new RegExp(`^expenditure_details_mismatch: Expenditure is reported, but the ${escape(section)} section is empty\\.$`);
const zeroFilled = (section: string) =>
  new RegExp(`^expenditure_details_mismatch: Expenditure is 0, but the ${escape(section)} section is filled\\.$`);
function escape(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

const CASES: DurCase[] = [
  {
    file: 'tied-fail-no-component', ac: 'AC1', grant: 'tied', consistent: false,
    title: 'tied, expenditure > 0, component section empty -> fails, names Section A row 5',
    ulb: 'Nashik Municipal Corporation|nashik|Nasik', messages: [reported(TIED_COMPONENT)],
  },
  {
    file: 'untied-fail-no-component', ac: 'AC1', grant: 'untied', consistent: false,
    title: 'untied, expenditure > 0, component section empty -> fails, names Section B',
    ulb: 'Bhopal Municipal Corporation|bhopal', messages: [reported(UNTIED_COMPONENT)],
  },
  {
    file: 'tied-fail-no-project', ac: 'AC2', grant: 'tied', consistent: false,
    title: 'tied, expenditure > 0, project section empty -> fails, names Section B',
    ulb: 'Vadodara Municipal Corporation|vadodara|Baroda', messages: [reported(TIED_PROJECT)],
  },
  {
    file: 'untied-fail-no-project', ac: 'AC2', grant: 'untied', consistent: false,
    title: 'untied, expenditure > 0, project section empty -> fails, names Section C',
    ulb: 'Pune Municipal Corporation|pune|Poona, PMC', messages: [reported(UNTIED_PROJECT)],
  },
  {
    file: 'untied-pass-zero-empty', ac: 'AC3', grant: 'untied', consistent: true,
    title: 'untied, expenditure 0, both sections empty -> passes',
    ulb: 'Indore Municipal Corporation|indore', messages: [],
  },
  {
    file: 'untied-fail-zero-with-details', ac: 'AC4/AC5', grant: 'untied', consistent: false,
    title: 'untied, expenditure 0, both sections filled -> fails, one message per section',
    ulb: 'Lucknow Nagar Nigam|lucknow', messages: [zeroFilled(UNTIED_COMPONENT), zeroFilled(UNTIED_PROJECT)],
  },
  {
    file: 'untied-fail-blank-with-projects', ac: 'AC3/AC4', grant: 'untied', consistent: false,
    title: 'untied, row 3 empty, project rows filled -> fails, names Section C',
    // The service words an empty row 3 as "Expenditure is 0"; the verdict is what the ticket asks.
    ulb: 'Patna Municipal Corporation|patna', messages: [zeroFilled(UNTIED_PROJECT)],
  },
  {
    file: 'untied-pass-expenditure-both-filled', ac: 'Pass rule', grant: 'untied', consistent: true,
    title: 'untied, expenditure > 0, both sections filled -> passes',
    ulb: 'Dipka Municipal Council|dipka-municipal-council', messages: [],
  },
  {
    file: 'tied-ok-expenditure-both-filled', ac: 'Pass rule', grant: 'tied', consistent: true,
    // This DUR fails overall on a separate seal / ULB name check; only the expenditure check is asserted.
    title: 'tied, expenditure > 0, both sections filled -> expenditure check passes',
    ulb: 'Mandawar|mandawar', messages: [],
  },
];

const jobIds: Record<string, string> = {};

/** Polls a job until it is completed or failed, then yields its result body. */
function waitForResult(jobId: string, attempt = 0): Cypress.Chainable<any> {
  return cy.request(`${API}/${jobId}/status`).then(({ body }) => {
    if (body.status === 'completed' || body.status === 'failed') {
      return cy.request(`${API}/${jobId}/result`).its('body');
    }
    expect(attempt, `job ${jobId} still ${body.status}`).to.be.lessThan(MAX_POLLS);
    // The job runs on the server; there is nothing on the page to retry against.
    cy.wait(POLL_MS, { log: false });
    return waitForResult(jobId, attempt + 1);
  });
}

describe('TS-1479 — DUR expenditure check (v3 DUR validation service)', () => {
  before(() => {
    // Submit every DUR first so the Gemini jobs run in parallel. The upload is sent from the
    // app's own page so it is same-origin (cy.request cannot send multipart files).
    cy.visit('/fc/auth/login/16thFC');
    cy.wrap(CASES).each((c: DurCase) => {
      cy.fixture(`dur-expenditure/${c.file}.pdf`, null).then((pdf: ArrayBuffer) => {
        cy.window().then((win) => {
          const fd = new win.FormData();
          fd.append('file', new win.Blob([pdf], { type: 'application/pdf' }), `${c.file}.pdf`);
          fd.append('ulb_name', c.ulb);
          fd.append('financial_year', '2025-26');
          fd.append('grant_type', c.grant);
          fd.append('model', MODEL);
          return cy
            .wrap(win.fetch(API, { method: 'POST', body: fd }).then((r) => r.json()), { timeout: 60000 })
            .then((res: any) => {
              expect(res.job_id, `job id for ${c.file}`).to.be.a('string');
              jobIds[c.file] = res.job_id;
            });
        });
      });
    });
  });

  CASES.forEach((c) => {
    it(`${c.ac}: ${c.title}`, () => {
      waitForResult(jobIds[c.file]).then((res) => {
        expect(res.status, 'job status').to.eq('completed');
        const result = res.result;
        expect(result.model, 'model').to.eq(MODEL);
        cy.log(`row 3 = ${result.extraction?.expenditure_incurred}`);

        expect(result.checks, 'checks').to.have.property('expenditure_details_consistent', c.consistent);
        const expMsgs: string[] = (result.failed_checks || []).filter((m: string) => m.startsWith('expenditure_details_mismatch'));
        expect(expMsgs, 'expenditure fail messages').to.have.length(c.messages.length);
        c.messages.forEach((re) => expect(expMsgs.some((m) => re.test(m)), `a message matching ${re}`).to.eq(true));

        if (!c.consistent) {
          expect(result.checks.overall_valid, 'overall verdict fails with the check').to.eq(false);
        } else if (result.checks.overall_valid === false) {
          // A failed overall verdict must come from another check, not this one.
          expect(result.failed_checks.length, 'other failed checks explain the overall fail').to.be.greaterThan(0);
        }
      });
    });
  });
});

describe('TS-1479 AC6 — the State reviewer sees the expenditure check with the other checks', () => {
  beforeEach(() => loginAsState());

  it('DUR "What the system checked" lists the expenditure check and the narrowed "Not checked" line', () => {
    visitWorkspacePage('ulb-submissions?form=DUR');
    cy.contains('button', 'What the system checked for').click();
    cy.get('.system-checks-panel').within(() => {
      cy.get('.system-checks-list--pass li').then(($li) => {
        const items = [...$li].map((li) => li.innerText.trim());
        expect(items).to.include.members([
          'The file opens, is legible, and is in the prescribed format',
          'The ULB name and financial year (2025-26) match',
          'The correct grant type (tied/untied) matches the document uploaded',
          'A signature and seal are present',
          'The expenditure reported agrees with the component and project sections',
        ]);
      });
      cy.get('.system-checks-list--skip li').should(
        'contain.text',
        'Whether the component amounts add up to the expenditure. No other arithmetic, no external record.',
      );
    });
  });
});
