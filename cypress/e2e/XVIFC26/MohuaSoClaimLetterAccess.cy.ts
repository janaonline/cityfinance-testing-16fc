/**
 * XVI-FC Grant Portal — MoHUA Section Officer (reviewer / EDITOR) review actions (TS-1418).
 *
 * The bug: an SO who returned ULBs on a claim letter was logged out. The MoHUA reviewer
 * subrole lacked APPROVE_STATE_SUBMISSIONS, so return / ULB mark / approve (and exemption
 * approve / reject) answered 403, and the app's HTTP interceptor logs the user out on 403.
 * Fixed by giving the reviewer every review permission (cf-nest-api-v2 f132355, TS-1406).
 *
 * Read-only: each action is sent with an invalid body. Nest runs the permission guard
 * before body validation, so the answer is 403 if the SO is refused and 400 if allowed;
 * an invalid body can't be saved either way.
 *
 * Needs SO_USER_ID / SO_PASSWORD in .env; skips itself without them.
 */
import { blockWrites, loginAsSo, visitWorkspacePage } from '../../support/xvifcSession';

export {};

const API = '/api/v2/xvi-fc/mohua';
const FAKE_ID = '000000000000000000000000';

let auth: Record<string, string> = {};
let blockedWrites: string[] = [];

function token() {
  return cy.window().then((w) => {
    auth = { Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}` };
  });
}

/** Any claim letter id the SO can see (the action calls use invalid bodies, so its status doesn't matter). */
function anyLetterId(): Cypress.Chainable<string> {
  return cy.getAllLocalStorage().then((storage) => {
    const base = Object.values(storage).map((s: any) => s.cy_xvifc_workspace_base).find(Boolean) as string;
    const yearId = base.match(/[a-f0-9]{24}$/)![0];
    return cy.request({ url: `${API}/claim-letters/${yearId}/1`, headers: auth }).then((res) => {
      const ids = JSON.stringify(res.body).match(/"claimLetters":\[\{"id":"([a-f0-9]{24})"/);
      return ids ? ids[1] : FAKE_ID;
    });
  });
}

describe('XVI-FC Grant | MoHUA Section Officer can act on claim letters (TS-1418)', () => {
  before(function () {
    if (!Cypress.env('SO_USER_ID') || !Cypress.env('SO_PASSWORD')) this.skip();
  });

  beforeEach(() => {
    loginAsSo();
    blockedWrites = blockWrites();
    visitWorkspacePage('overview');
    token();
  });

  afterEach(() => {
    expect(blockedWrites, 'writes attempted by a read-only test').to.be.empty;
  });

  it('the account is a MoHUA reviewer (Editor), not the admin', () => {
    cy.request({ url: '/api/v2/auth/me', headers: auth }).its('body.data.user').then((u: any) => {
      expect(u.scope).to.eq('MOHUA');
      expect(u.xviFcSubrole).to.eq('reviewer');
    });
  });

  it('the permission guard lets the SO return, mark ULBs and approve (400 for a bad body, never 401/403)', () => {
    anyLetterId().then((letterId) => {
      const calls: Array<[string, string, string]> = [
        ['Return claim letter', 'POST', `${API}/claim-letters/letter/${letterId}/return`],
        ['Mark a ULB (return / approve)', 'PUT', `${API}/claim-letters/letter/${letterId}/ulb/${FAKE_ID}/decision`],
        ['Approve claim letter', 'POST', `${API}/claim-letters/letter/${letterId}/approve`],
      ];
      calls.forEach(([label, method, url]) => {
        cy.request({ method, url, headers: auth, body: { expectedRevision: 'not-a-number' }, failOnStatusCode: false })
          .then((res) => {
            cy.log(`${label}: ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
            expect(res.status, `${label} is not refused for permission`).not.to.be.oneOf([401, 403]);
            expect(res.status, `${label} rejects the invalid body`).to.eq(400);
          });
      });
    });
  });

  it('the permission guard lets the SO approve or deny an exemption (never 401/403)', () => {
    ['approve', 'reject'].forEach((action) => {
      cy.request({
        method: 'POST', url: `${API}/request-exemption/${FAKE_ID}/1/${action}`, headers: auth,
        body: { remarks: 1 }, failOnStatusCode: false,
      }).then((res) => {
        cy.log(`Exemption ${action}: ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
        expect(res.status, `exemption ${action}`).not.to.be.oneOf([401, 403]);
      });
    });
  });

  it('the SO can open a state\'s claim letter and its ULBs without being logged out', () => {
    cy.intercept('GET', '**/mohua/claim-letters/letter/*').as('letter');
    cy.intercept('GET', '**/mohua/claim-letters/letter/*/ulbs*').as('ulbs');
    visitWorkspacePage('claims-submission');
    cy.get('body', { timeout: 30000 }).then(($b) => {
      if (!$b.find('[aria-label^="View claim letter "]').length) {
        // The national list links to each state's page, which lists that state's letters.
        cy.contains('a, button', /View|Tripura/, { timeout: 30000 }).first().click({ force: true });
      }
    });
    cy.get('[aria-label^="View claim letter "]', { timeout: 30000 }).first().click();
    cy.wait('@letter').its('response.statusCode').should('eq', 200);
    cy.wait('@ulbs').its('response.statusCode').should('eq', 200);
    cy.location('pathname').should('match', /\/claims-submission\/[a-f0-9]{24}\/letter\/[a-f0-9]{24}$/);
    cy.screenshot('so-claim-letter', { capture: 'viewport' });
  });

  it('the SO is still logged in after those calls', () => {
    cy.request({ url: '/api/v2/auth/me', headers: auth, failOnStatusCode: false }).its('status').should('eq', 200);
    visitWorkspacePage('overview');
    cy.location('pathname', { timeout: 30000 }).should('match', /\/xvifc\/[a-f0-9]{24}\/overview$/);
  });
});
