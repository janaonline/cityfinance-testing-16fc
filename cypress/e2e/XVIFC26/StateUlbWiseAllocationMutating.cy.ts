/**
 * XVI-FC Grant Portal — STATE ULB-wise Allocation: instalments are Total / 2 (TS-1416).
 * URL: /fc/xvifc/{yearId}/ulb-wise-allocation
 *
 * !!! MUTATING: saves an odd Total on one ULB row (one not held by a claim letter)
 * of the STATE account's Installment 1 form, then puts the Total back. Only runs
 * while the form is editable. Excluded from default runs (*Mutating.cy.ts).
 *
 * Also checks that Revalidate is refused while a claim letter holds ULBs of the
 * installment (the refusal happens before anything is written).
 */
import { loginAsState, visitStatePage } from '../../support/xvifcSession';

export {};

const ODD_TOTAL = 1001;

let api = '';
let auth: Record<string, string> = {};

function openAllocation() {
  cy.intercept('GET', '**/api/v2/xvi-fc/state/devolution-formula/*/*/1').as('dfForm');
  visitStatePage('ulb-wise-allocation');
  return cy.wait('@dfForm', { timeout: 60000 }).then(({ request, response }) => {
    api = request.url.replace(/\?.*$/, '');
    return cy.window().then((w) => {
      auth = { Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}` };
      return cy.wrap(response!.body.data);
    });
  });
}

function rows(): Cypress.Chainable<any[]> {
  return cy.request({ url: `${api}/rows?page=1&limit=200`, headers: auth }).its('body.data.rows');
}

function patchRow(id: string, body: object) {
  return cy.request({ method: 'PATCH', url: `${api}/rows/${id}`, headers: auth, body, failOnStatusCode: false });
}

describe('XVI-FC Grant | STATE — ULB-wise Allocation: odd Total gives .50 instalments (TS-1416, MUTATING)', () => {
  let target: any = null;

  beforeEach(function () {
    loginAsState();
    openAllocation().then((data: any) => {
      if (!data.permissions?.canEdit) this.skip();
    });
  });

  after(() => {
    // Put the Total back, whatever happened in the tests.
    if (target && api) patchRow(target._id, { totalGrantAllocation: target.totalGrantAllocation });
  });

  it('saving an odd Total stores both instalments as Total / 2 (.50) and the rows view shows ".50"', () => {
    rows().then((all) => {
      cy.writeFile('cypress/tmp/df-rows-before.json', all);
      // The first row a claim letter doesn't hold (a held row answers 409).
      const tryRow = (i: number): any => {
        expect(i, 'an editable row').to.be.lessThan(all.length);
        return patchRow(all[i]._id, { totalGrantAllocation: ODD_TOTAL }).then((res) => {
          if (res.status === 409) return tryRow(i + 1);
          target = all[i];
          cy.writeFile('cypress/tmp/df-odd-patch.json', res.body);
          expect(res.status, JSON.stringify(res.body).slice(0, 300)).to.be.oneOf([200, 201]);
        });
      };
      tryRow(0);
    });

    cy.then(() => {
      cy.log(`Edited: ${target.ulbName} (Total was ${target.totalGrantAllocation})`);
      rows().then((after) => {
        const row = after.find((r) => r._id === target._id);
        expect(row.totalGrantAllocation).to.eq(ODD_TOTAL);
        expect(row.installment1Amount, 'Installment 1').to.eq(ODD_TOTAL / 2);
        expect(row.installment2Amount, 'Installment 2').to.eq(ODD_TOTAL / 2);
      });

      // The rows view shows both digits of the paise.
      openAllocation();
      cy.contains('button, a', 'View Uploaded Data').click();
      cy.get('[data-cy="df-rows-filter-search"]', { timeout: 20000 }).type(target.ulbName.split(' ')[0]);
      cy.contains('[data-cy="df-rows-row"]', target.ulbName, { timeout: 20000 })
        .should('contain.text', '500.50')
        .invoke('text').then((t) => expect(t.match(/500\.50/g), 'both instalments show 500.50').to.have.length(2));
      cy.screenshot('df-odd-total-row');

      // A consistent split is not flagged as an older split.
      openAllocation().then((data: any) => {
        const badge = data.questions.find((q: any) => q.key === 'excelFile').supportingContent[0].badges
          .find((b: any) => /each instalment must be half/.test(b.label));
        expect(badge.visible, 'outdated-split badge').to.eq(false);
      });
    });

    // Put it back.
    cy.then(() => patchRow(target._id, { totalGrantAllocation: target.totalGrantAllocation })
      .its('status').should('be.oneOf', [200, 201]));
    cy.then(() => rows().then((after) => {
      const row = after.find((r) => r._id === target._id);
      expect([row.totalGrantAllocation, row.installment1Amount, row.installment2Amount], 'restored')
        .to.deep.equal([target.totalGrantAllocation, target.totalGrantAllocation / 2, target.totalGrantAllocation / 2]);
      target = null;
    }));
  });

  it('Revalidate is refused while a claim letter holds ULBs of this installment', function () {
    rows().then((all) => {
      // Probe each row with a refused instalment edit: 409 = held by a claim letter. Nothing is written.
      const held: string[] = [];
      all.forEach((r) => patchRow(r._id, { installment1Amount: -1 }).then((res) => {
        if (res.status === 409) held.push(r.ulbName);
      }));
      cy.then(() => {
        if (held.length === 0) this.skip(); // Revalidate would really run
        cy.request({ method: 'POST', url: `${api}/revalidate-excel`, headers: auth, body: {}, failOnStatusCode: false })
          .then((res) => {
            cy.writeFile('cypress/tmp/df-revalidate.json', res.body);
            expect(res.status).to.eq(400);
            expect(JSON.stringify(res.body)).to.include('ulbsInClaimLetters');
            cy.log(`Held: ${held.join(', ')}`);
          });
      });
    });
  });
});
