/**
 * XVI-FC Grant Portal — Portal Admin returns a ULB's SLB form (TS-1397).
 * URLs: /fc/xvifc/{yearId}/ulb-submissions and /ulb-submissions/32/{ulbId}
 * API:  /api/v2/xvi-fc/admin/form-actions/...
 *
 * SLB (formId 32) is "deemed approved" (8) on submit. The Portal Admin can return
 * it (8 -> 4, "Returned"), with a remark the ULB sees; never Approve or Reject; not
 * while the ULB is in a claim letter. Each return is logged with the admin and time.
 *
 * Read-only: every write is blocked; the dialog is only validated and cancelled.
 * The full return / resubmit cycle is in AdminSlbReturnMutating.cy.ts.
 */
import { blockWrites, loginAsAdmin, loginAsMohua, loginAsState, loginAsUlb, visitWorkspacePage } from '../../support/xvifcSession';

export {};

const SLB = 32;
const API = '/api/v2/xvi-fc/admin/form-actions';

let blockedWrites: string[] = [];

function yearId(): Cypress.Chainable<string> {
  return cy.getAllLocalStorage().then((s) => {
    const base = Object.values(s).map((x: any) => x.cy_xvifc_workspace_base).find(Boolean) as string;
    return base.match(/[a-f0-9]{24}$/)![0];
  });
}

function auth(): Cypress.Chainable<Record<string, string>> {
  return cy.window().then((w) => ({
    Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}`,
  }));
}

/** First ULB at this SLB status, or null. */
function firstUlbAt(status: number): Cypress.Chainable<any> {
  return yearId().then((year) => auth().then((h) =>
    cy.request({ url: `${API}/${SLB}/${year}/ulbs?page=1&pageSize=5&status=${status}`, headers: h })
      .its('body.data.rows').then((rows: any[]) => rows[0] ?? null)));
}

describe('XVI-FC Grant | Portal Admin — return an SLB form (TS-1397)', () => {
  beforeEach(() => {
    loginAsAdmin();
    blockedWrites = blockWrites();
  });

  afterEach(() => {
    expect(blockedWrites, 'writes attempted by a read-only test').to.be.empty;
  });

  it('only SLB offers admin actions, and the ULB list labels status 4 "Returned"', () => {
    visitWorkspacePage('overview');
    yearId().then((year) => auth().then((h) => {
      cy.request({ url: `${API}/${year}/forms`, headers: h }).its('body.data').then((forms: any[]) => {
        expect(forms, 'forms with admin actions').to.have.length(1);
        expect(forms[0]).to.include({ formId: SLB, formName: 'Service Level Benchmarks' });
        // TS-1488 added the form's allowed actions (e.g. bulk return).
        if ('actions' in forms[0]) expect(forms[0].actions, 'actions').to.be.an('array').and.not.be.empty;
      });
      cy.request({ url: `${API}/${SLB}/${year}/ulbs?page=1&pageSize=5`, headers: h }).its('body.data').then((d: any) => {
        expect(d.statusLabels).to.deep.equal({ 4: 'Returned' });
        expect(d.counts, 'status counts').to.have.property('8');
      });
    }));
  });

  it('the ULB Submissions page lists ULBs with a View action', () => {
    cy.intercept('GET', `**/admin/form-actions/${SLB}/*/ulbs*`).as('ulbs');
    visitWorkspacePage('ulb-submissions');
    cy.wait('@ulbs', { timeout: 60000 }).its('response.statusCode').should('eq', 200);
    cy.get('table[mat-table] tr[mat-row]', { timeout: 30000 }).should('have.length.at.least', 1);
    cy.get('table[mat-table] tr[mat-row]').first().contains('button', 'View').should('be.visible');
    cy.screenshot('admin-slb-list', { capture: 'viewport' });
  });

  it('a submitted SLB (Approved by State) offers Return only, with no Approve or Reject', () => {
    visitWorkspacePage('overview');
    firstUlbAt(8).then((row) => {
      expect(row, 'a ULB with SLB at Approved by State').to.exist;
      cy.intercept('GET', `**/admin/form-actions/${SLB}/*/ulb/${row.ulbId}`).as('detail');
      visitWorkspacePage(`ulb-submissions/${SLB}/${row.ulbId}`);
      cy.wait('@detail', { timeout: 60000 }).its('response.body.data').then((d: any) => {
        cy.writeFile('cypress/tmp/slb-admin-detail-8.json', d);
        expect(d.availableActions.map((a: any) => a.action)).to.deep.equal(['RETURN_TO_ULB']);
        expect(d.availableActions[0].toStatus).to.eq(4);
        expect(d.availableActions[0].toStatusLabel).to.eq('Returned');
        const label = d.availableActions[0].label;
        cy.contains('button', label).should('be.visible');
      });
      cy.contains('button', /^\s*Approve\b/).should('not.exist');
      cy.contains('button', /^\s*Reject\b/).should('not.exist');
      cy.screenshot('admin-slb-detail-8', { capture: 'viewport' });
    });
  });

  it('the Return dialog needs a remark (and who asked) before it sends anything', () => {
    visitWorkspacePage('overview');
    firstUlbAt(8).then((row) => {
      cy.intercept('GET', `**/admin/form-actions/${SLB}/*/ulb/${row.ulbId}`).as('detail');
      visitWorkspacePage(`ulb-submissions/${SLB}/${row.ulbId}`);
      cy.wait('@detail', { timeout: 60000 }).its('response.body.data.availableActions.0').then((action: any) => {
        cy.contains('button', action.label).click();
        cy.get('mat-dialog-container').within(() => {
          cy.contains('h2', action.label).should('be.visible');
          cy.contains('Approved by State').should('exist');
          cy.contains('Returned').should('exist');
          cy.contains('(shown to the ULB)').should('exist');
          cy.get('mat-dialog-actions button').last().click(); // submit empty
          cy.get('.invalid-feedback').first().invoke('text').should('match', /\S/);
          if (action.requestedBy) cy.get('#admin-form-action-requested-by').should('have.class', 'is-invalid');
          cy.contains('button', 'Cancel').click();
        });
        cy.get('mat-dialog-container').should('not.exist');
      });
    });
  });

  it('a ULB in a claim letter shows Return as blocked, with the reason', () => {
    visitWorkspacePage('overview');
    firstUlbAt(5).then((row) => {
      if (!row) return cy.log('No SLB under MoHUA review on staging — nothing to check');
      cy.intercept('GET', `**/admin/form-actions/${SLB}/*/ulb/${row.ulbId}`).as('detail');
      visitWorkspacePage(`ulb-submissions/${SLB}/${row.ulbId}`);
      cy.wait('@detail', { timeout: 60000 }).its('response.body.data').then((d: any) => {
        cy.writeFile('cypress/tmp/slb-admin-detail-5.json', d);
        expect(d.availableActions, 'no live action').to.be.empty;
        if (d.blockedActions.length) {
          cy.contains('button:disabled', d.blockedActions[0].label).should('exist');
          cy.contains('[role="note"]', d.blockedActions[0].reason).should('be.visible');
        } else {
          cy.contains('No actions are available').should('be.visible');
        }
      });
    });
  });
});

describe('XVI-FC Grant | Admin SLB return is blocked for a ULB in a claim letter (TS-1397)', () => {
  it('a ULB in the State\'s draft or submitted claim letter has no live Return', () => {
    // The State's open letters (draft or under review) and their ULBs. Read only.
    loginAsState();
    blockedWrites = blockWrites();
    cy.intercept('GET', '**/api/v2/xvi-fc/state/claim-letter/*/*/history*').as('history');
    visitWorkspacePage('claim-letter');
    cy.wait('@history', { timeout: 60000 }).its('response.body.data').then((rows: any[]) => {
      const open = rows.filter((r) => !r.isAbandoned);
      if (!open.length) return cy.log('The State has no open claim letter — nothing to check');
      const ulbIds = new Set<string>();
      auth().then((h) => {
        open.forEach((r) => cy.request({ url: `/api/v2/xvi-fc/state/claim-letter/${r.claimLetterId}/ulbs?page=1&limit=100`, headers: h, failOnStatusCode: false })
          .then((res) => {
            cy.writeFile(`cypress/tmp/state-letter-${r.claimLetterId}.json`, res.body);
            [...JSON.stringify(res.body).matchAll(/"ulbId":"([a-f0-9]{24})"/g)].forEach((m) => ulbIds.add(m[1]));
          }));
      });
      cy.then(() => cy.writeFile('cypress/tmp/slb-claim-ulbs.json', { letters: open.map((r) => [r.claimLetterId, r.currentFormStatusLabel]), ulbIds: [...ulbIds] }));

      // The Portal Admin's view of each of those ULBs.
      loginAsAdmin();
      visitWorkspacePage('overview');
      cy.then(() => yearId().then((year) => auth().then((h) => {
        const seen: any[] = [];
        [...ulbIds].forEach((id) => cy.request({ url: `${API}/${SLB}/${year}/ulb/${id}`, headers: h }).its('body.data')
          .then((d: any) => seen.push({ id, status: d.currentStatus, label: d.currentStatusLabel,
            available: d.availableActions.map((a: any) => a.action), blocked: d.blockedActions })));
        cy.then(() => {
          cy.writeFile('cypress/tmp/slb-claim-ulbs-admin.json', seen);
          seen.forEach((s) => expect(s.available, `${s.id} (${s.label}) in a claim letter: no live Return`).to.be.empty);
          const blockedAt8 = seen.filter((s) => s.status === 8);
          blockedAt8.forEach((s) => {
            expect(s.blocked.map((b: any) => b.action), `${s.id}: Return shown as blocked`).to.deep.equal(['RETURN_TO_ULB']);
            expect(s.blocked[0].reason, 'block reason').to.match(/claim letter/i);
          });
          cy.log(`${seen.length} ULBs in open letters; ${blockedAt8.length} with SLB at 8 show Return as blocked`);
        });
      })));
    });
    cy.then(() => expect(blockedWrites, 'writes attempted by a read-only test').to.be.empty);
  });
});

describe('XVI-FC Grant | Admin SLB return is Admin only (TS-1397)', () => {
  [
    ['State DMA', loginAsState],
    ['MoHUA', loginAsMohua],
    ['ULB', loginAsUlb],
  ].forEach(([who, login]) => {
    it(`${who} gets 403 from the admin form-actions API`, () => {
      (login as () => void)();
      visitWorkspacePage('overview');
      yearId().then((year) => auth().then((h) => {
        cy.request({ url: `${API}/${year}/forms`, headers: h, failOnStatusCode: false }).its('status').should('eq', 403);
        cy.request({
          method: 'POST', url: `${API}/${SLB}/${year}/ulb/000000000000000000000000`, headers: h, failOnStatusCode: false,
          body: { action: 'RETURN_TO_ULB', expectedStatus: 8, remark: 'x' },
        }).its('status').should('eq', 403);
      }));
    });
  });
});
