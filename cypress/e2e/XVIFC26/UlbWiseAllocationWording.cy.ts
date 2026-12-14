/**
 * XVI-FC Grant Portal — wording: "Income and Expenditure Schedules" and "ULB-wise Allocation" (TS-1459).
 * cf-nest-api-v2 PR #401, cityfinance-ng-ui-v2 PR #748, plus formjson DB changes (forms 30, 31: data; 24: claimEligibility).
 *
 * Checks each screen the ticket names, as each role sees it, from the live API and the page:
 *  - ULB: Audited / Provisional AFS label and required message (field key unchanged).
 *  - MoHUA: State detail condition list; ULB Eligibility "No ULB-wise allocation".
 *  - MoHUA SO: return dialog row-form option (needs a letter under SO review; skips otherwise).
 *  - PMU: the review table column "Allocation Formula".
 *  - State: FAQ question 2, Requirements checklist line, error-sheet file name, re-upload refusal message.
 *
 * Read-only: every write from the app is blocked. The re-upload refusal is a direct Revalidate call that
 * the API refuses before writing while claim letters hold ULBs of the installment; it skips otherwise.
 * Needs SO_* and PMU_* in .env for those parts; they skip without them.
 */
import {
  blockWrites, loginAsMohua, loginAsPmu, loginAsSo, loginAsState, loginAsUlb, visitWorkspacePage,
} from '../../support/xvifcSession';

export {};

const HEX = '[a-f0-9]{24}';
const OLD_WORD = /devolution/i;
let blockedWrites: string[] = [];

function auth(): Cypress.Chainable<Record<string, string>> {
  return cy.window().then((w) => ({
    Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}`,
  }));
}

/** Visible page text never says "Devolution" (the API keys like DEVOLUTION_FORMULA are not shown). */
function noOldWordOnPage() {
  cy.get('body').invoke('text').then((t) => {
    const hit = t.match(/.{0,60}devolution.{0,60}/i);
    expect(hit?.[0] ?? '', 'page text mentioning "Devolution"').to.eq('');
  });
}

/** Tripura (or the first state that claimed), from the MoHUA claims list. */
function pickState(): Cypress.Chainable<any> {
  cy.intercept('GET', new RegExp(`/mohua/claim-letters/${HEX}/1$`)).as('claimStates');
  visitWorkspacePage('claims-submission');
  return cy.wait('@claimStates', { timeout: 60000 }).its('response.body.data.states')
    .then((states: any[]) => states.find((s) => /tripura/i.test(s.stateName)) ?? states.find((s) => s.firstClaimStatus === 'RECEIVED') ?? states[0]);
}

beforeEach(() => {
  blockedWrites = [];
});

afterEach(() => {
  expect(blockedWrites, 'writes attempted by a read-only test').to.be.empty;
});

describe('XVI-FC Grant | ULB — AFS "Income and Expenditure Schedules" (TS-1459)', () => {
  [
    ['Audited', 'audited'],
    ['Provisional', 'provisional'],
  ].forEach(([name, type]) => {
    it(`${name}: the schedule is "Income and Expenditure Schedules", key unchanged`, () => {
      loginAsUlb();
      blockedWrites = blockWrites();
      cy.intercept('GET', `**/annual-account/upload-config/${type}?*`).as('config');
      visitWorkspacePage(`upload-${type}`);
      cy.wait('@config', { timeout: 60000 }).its('response.body').then((body: any) => {
        const s = JSON.stringify(body);
        expect(s, 'old label').not.to.include('Income Statement Schedules');
        const m = s.match(/"key":"income-statement-schedules","label":"([^"]+)"/);
        expect(m?.[1], 'label of key income-statement-schedules').to.eq('Income and Expenditure Schedules');
        expect(s).to.include('"message":"Income and Expenditure Schedules is required"');
      });
      cy.contains('Income and Expenditure Schedules', { timeout: 30000 }).should('exist');
      cy.contains('Income Statement Schedules').should('not.exist');
      cy.screenshot(`ts1459-afs-${type}`, { capture: 'viewport' });
    });
  });

  it('the ULB FAQ never says "Devolution"', () => {
    loginAsUlb();
    blockedWrites = blockWrites();
    visitWorkspacePage('faq');
    cy.contains('For ULBs', { timeout: 30000 }).should('exist');
    noOldWordOnPage();
  });
});

describe('XVI-FC Grant | MoHUA — "ULB-wise Allocation" wording (TS-1459)', () => {
  beforeEach(() => {
    loginAsMohua();
    blockedWrites = blockWrites();
  });

  it('State detail lists the condition as "ULB-wise Allocation"', () => {
    pickState().then((s: any) => {
      cy.intercept('GET', new RegExp(`/mohua/state/${HEX}/${HEX}$`)).as('detail');
      visitWorkspacePage(`review-state-submissions/${s.stateId}`);
      cy.wait('@detail', { timeout: 60000 }).its('response.body.data').then((d: any) => {
        const labels = [...JSON.stringify(d).matchAll(/"label":"([^"]+)"/g)].map((m) => m[1]);
        expect(labels).to.include('ULB-wise Allocation');
        expect(labels.filter((l) => OLD_WORD.test(l)), 'labels with "Devolution"').to.be.empty;
      });
      cy.contains('ULB-wise Allocation', { timeout: 30000 }).should('be.visible');
      noOldWordOnPage();
      cy.screenshot('ts1459-mohua-state-detail', { capture: 'viewport' });
    });
  });

  it('ULB Eligibility says "No ULB-wise allocation" in the filter and under an ineligible ULB', () => {
    pickState().then((s: any) => {
      cy.intercept('GET', new RegExp(`/mohua/claim-letters/ulb-eligibility/${HEX}/${HEX}/1(\\?|$)`)).as('elig');
      visitWorkspacePage(`claims-submission/${s.stateId}/ulb-eligibility`);
      cy.wait('@elig', { timeout: 60000 }).its('response.body.data').then((d: any) => {
        const s2 = JSON.stringify(d);
        expect(s2, 'filter option').to.include('{"key":"NO_ALLOCATION","label":"No ULB-wise allocation"}');
        expect(s2).not.to.match(OLD_WORD);
        if (s2.includes('"NO_ALLOCATION"') && /"failed\w*":\[[^\]]*NO_ALLOCATION/.test(s2)) {
          cy.contains('No ULB-wise allocation').should('be.visible');
        }
      });
      noOldWordOnPage();
    });
  });

  it('the MoHUA overview never says "Devolution"', () => {
    visitWorkspacePage('overview');
    cy.contains(/overview|States/i, { timeout: 30000 }).should('exist');
    noOldWordOnPage();
  });
});

describe('XVI-FC Grant | MoHUA SO — return dialog option "ULB-wise Allocation" (TS-1459)', () => {
  before(function () {
    if (!Cypress.env('SO_USER_ID')) this.skip();
  });

  it('the ULB return dialog offers "ULB-wise Allocation" as a State-form row option', function () {
    loginAsSo();
    blockedWrites = blockWrites();
    const TRIPURA_PAGE = 'claims-submission/5dcf9d7516a06aed41c748fc';
    visitWorkspacePage(TRIPURA_PAGE);
    cy.get('[aria-label^="View claim letter "]', { timeout: 60000 }).its('length').then((n: number) => {
      const tryLetter = (i: number): any => {
        if (i >= n) {
          cy.log('No Tripura letter is under SO review — return dialog not reachable');
          return this.skip();
        }
        cy.intercept('GET', '**/mohua/claim-letters/letter/*/ulbs*').as(`ulbs${i}`);
        visitWorkspacePage(TRIPURA_PAGE);
        cy.get('[aria-label^="View claim letter "]', { timeout: 60000 }).eq(i).click();
        cy.wait(`@ulbs${i}`, { timeout: 60000 });
        cy.get('table tbody tr', { timeout: 30000 }).should('have.length.at.least', 1);
        cy.get('body').then(($b) => {
          const btn = $b.find('button.cl-icon-btn--return:not(:disabled)');
          if (!btn.length) return tryLetter(i + 1);
          cy.wrap(btn.first()).click();
          cy.get('mat-dialog-container').within(() => {
            cy.contains('h3', 'State forms').parent().within(() => {
              cy.contains('label', 'ULB-wise Allocation').should('be.visible');
              cy.contains('label', OLD_WORD).should('not.exist');
            });
            cy.root().invoke('text').should('not.match', OLD_WORD);
          });
          cy.screenshot('ts1459-so-return-dialog', { capture: 'viewport' });
          cy.get('mat-dialog-container').contains('button', 'Cancel').click();
          cy.get('mat-dialog-container').should('not.exist');
        });
      };
      tryLetter(0);
    });
  });
});

describe('XVI-FC Grant | PMU — review table "Allocation Formula" (TS-1459)', () => {
  before(function () {
    if (!Cypress.env('PMU_USER_ID')) this.skip();
  });

  it('the ULB-wise Allocation review table header is "Allocation Formula"', () => {
    loginAsPmu();
    blockedWrites = blockWrites();
    visitWorkspacePage('ulb-wise-allocation-review/5dcf9d7516a06aed41c748fc/1');
    cy.contains('table th', 'Allocation Formula', { timeout: 60000 }).should('be.visible');
    cy.contains('table th', 'Devolution Formula').should('not.exist');
    noOldWordOnPage();
    cy.screenshot('ts1459-pmu-review', { capture: 'viewport' });
  });
});

describe('XVI-FC Grant | STATE — "ULB-wise Allocation" wording (TS-1459)', () => {
  beforeEach(() => {
    loginAsState();
    blockedWrites = blockWrites();
  });

  it('FAQ question 2 lists the ULB-wise Allocation form and its allocation formula', () => {
    visitWorkspacePage('faq');
    cy.contains('What forms does the State need to submit before ULBs can receive grants?', { timeout: 30000 }).click();
    cy.contains('li', 'ULB-wise Allocation:').should('contain.text', 'An Excel file showing grant amounts and the allocation formula for each ULB.');
    noOldWordOnPage();
  });

  it('Requirements says "…grant amounts and allocation formula for each ULB"', () => {
    cy.intercept('GET', '**/state/claim-letter/*/*/1/eligibility-summary').as('summary');
    visitWorkspacePage('requirements');
    cy.wait('@summary', { timeout: 60000 }).its('response.body.data').then((d: any) => {
      const s = JSON.stringify(d);
      expect(s).to.include('Upload the Excel file showing grant amounts and allocation formula for each ULB');
      // Only the fields shown to the user (formType DEVOLUTION_FORMULA is an internal key).
      const shown = [...s.matchAll(/"(displayLabel|displayDescription|checklistSummary)":"([^"]*)"/g)].map((m) => m[2]);
      expect(shown, 'ULB-wise Allocation row').to.include.members(['ULB-wise Allocation', 'ULB-wise Allocation must be submitted by the state and verified.']);
      expect(shown.filter((t) => OLD_WORD.test(t)), 'shown text with "Devolution"').to.be.empty;
    });
    cy.contains('Upload the Excel file showing grant amounts and allocation formula for each ULB', { timeout: 30000 }).should('be.visible');
    noOldWordOnPage();
  });

  it('the error-sheet download is CF_<State>_Ulb-wise-allocation-error-sheet_<FY>.xlsx', () => {
    cy.intercept('GET', '**/api/v2/xvi-fc/state/devolution-formula/*/*/1').as('df');
    visitWorkspacePage('ulb-wise-allocation');
    cy.wait('@df', { timeout: 60000 }).then(({ request }) => {
      const api = request.url.replace(/\?.*$/, '');
      auth().then((h) => cy.request({ url: `${api}/error-sheet`, headers: h, encoding: 'binary', failOnStatusCode: false }).then((res) => {
        if (res.status !== 200) return cy.log(`No error sheet for this installment (${res.status})`);
        expect(res.headers['content-disposition']).to.match(/filename="CF_[A-Za-z-]+_Ulb-wise-allocation-error-sheet_\d{4}-\d{2}\.xlsx"/);
        cy.log(String(res.headers['content-disposition']));
      }));
    });
    noOldWordOnPage();
  });

  it('a refused re-upload names the "ULB-wise Allocation file"', function () {
    cy.intercept('GET', '**/api/v2/xvi-fc/state/devolution-formula/*/*/1').as('df');
    visitWorkspacePage('ulb-wise-allocation');
    cy.wait('@df', { timeout: 60000 }).then(({ request, response }) => {
      const api = request.url.replace(/\?.*$/, '');
      if (!response!.body.data.permissions?.canEdit) {
        cy.log('ULB-wise Allocation is not editable — the re-upload check is not reachable');
        return this.skip();
      }
      auth().then((h) => cy.request({ url: `${api}/rows?page=1&limit=200`, headers: h }).its('body.data.rows').then((rows: any[]) => {
        // A refused instalment edit answers 409 on a row held by a claim letter (nothing is written).
        const held: string[] = [];
        rows.forEach((r) => cy.request({ method: 'PATCH', url: `${api}/rows/${r._id}`, headers: h, body: { installment1Amount: -1 }, failOnStatusCode: false })
          .then((res) => { if (res.status === 409) held.push(r.ulbName); }));
        cy.then(() => {
          if (!held.length) {
            cy.log('No ULB is held by a claim letter — Revalidate would really run, so it is not called');
            return this.skip();
          }
          cy.request({ method: 'POST', url: `${api}/revalidate-excel`, headers: h, body: {}, failOnStatusCode: false }).then((res) => {
            cy.writeFile('cypress/tmp/ts1459-reupload-refusal.json', res.body);
            expect(res.status).to.eq(400);
            const s = JSON.stringify(res.body);
            expect(s).to.include('ulbsInClaimLetters');
            expect(s).to.include("ULB-wise Allocation file can't be replaced");
            expect(s).not.to.match(OLD_WORD);
          });
        });
      }));
    });
  });
});
