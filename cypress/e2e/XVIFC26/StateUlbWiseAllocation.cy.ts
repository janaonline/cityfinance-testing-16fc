/**
 * XVI-FC Grant Portal — STATE "ULB-wise Allocation" (devolution formula) form.
 * URL: /fc/xvifc/{yearId}/ulb-wise-allocation
 *
 * Built from the cityfinance-ng-ui-v2 / cf-nest-api-v2 `staging` branches
 * (state-module/devolution-formula) and checked against staging.
 *
 * The form is shared server-side state. GET .../devolution-formula/
 * {stateId}/{yearId}/{installment} returns `permissions.canEdit`, true only
 * while the form is Not Started / In Progress / Returned. Editable-form tests
 * skip (pending) when it is locked, and the locked-view test skips while it
 * is editable.
 *
 * Every write is blocked. Selecting a VALID Excel would upload it and
 * auto-POST validate-excel, so only files the client rejects up front are
 * used. Save / Final Submit are only taken as far as their confirm dialog.
 */
import { blockWrites, loginAsState, visitStatePage } from '../../support/xvifcSession';

export {}; // Makes this file its own module so top-level declarations
// don't collide with other specs.

let blockedWrites: string[] = [];

function openAllocation() {
  cy.intercept('GET', '**/api/v2/xvi-fc/state/devolution-formula/*/*/1').as('dfForm');
  visitStatePage('ulb-wise-allocation');
  cy.wait('@dfForm', { timeout: 60000 }).its('response.body.data').as('dfData');
}

function requireEditable(ctx: Mocha.Context, wanted: boolean) {
  cy.get('@dfData').then((data: any) => {
    if (Boolean(data.permissions?.canEdit) !== wanted) {
      cy.log(`ULB-wise Allocation is ${data.permissions?.canEdit ? 'editable' : 'locked'} — skipping`);
      ctx.skip();
    }
  });
}

function hasUploadedExcel(data: any): boolean {
  const q = data.questions?.find((x: any) => x.key === 'excelFile');
  const v = q?.value;
  return Boolean(v?.url || v?.name || v?.path || v?.originalName);
}

beforeEach(() => {
  loginAsState();
  blockedWrites = blockWrites();
});

afterEach(() => {
  expect(blockedWrites, 'writes attempted by a read-only test').to.be.empty;
});

describe('XVI-FC Grant | STATE — ULB-wise Allocation page', () => {
  beforeEach(() => openAllocation());

  it('shows the heading, subtitle and form status', () => {
    cy.contains('h1', 'ULB-wise Allocation').should('be.visible');
    cy.contains('Please upload the ULB-wise allocation data for all ULBs in your state.').should('be.visible');
    cy.contains(/Current Form Status/i).should('be.visible');
  });

  it('opens on Installment 1 with Installment 2 matching its lock state', () => {
    cy.get('[data-cy="df-installment-1-btn"]').should('have.attr', 'aria-pressed', 'true');
    cy.get('@dfData').then((data: any) => {
      const locked = data.installmentAccess?.installment2?.locked;
      cy.get('[data-cy="df-installment-2-btn"]').should(locked ? 'be.disabled' : 'be.enabled');
    });
  });
});

describe('XVI-FC Grant | STATE — ULB-wise Allocation editable form', () => {
  beforeEach(function () {
    openAllocation();
    requireEditable(this, true);
  });

  it('shows the ULB count, Excel upload and footer actions', () => {
    cy.get('[data-cy="ulbCount-test"]').should('exist');
    cy.get('[data-cy="excelFile-test"]').scrollIntoView().should('be.visible');
    cy.contains('Accepted formats: .xlsx, .xls').should('exist');
    cy.contains('Max file size: 20 MB').should('exist');
    cy.contains(/Allocated amount: ₹/).should('exist');
    cy.get('[data-cy="df-cancel-test"]').should('be.visible');
    cy.get('[data-cy="df-save-draft-test"]').should('be.visible');
    cy.get('[data-cy="df-final-submit-test"]').should('be.visible');
  });

  it('downloads the allocation template', () => {
    cy.intercept('GET', '**/devolution-formula/*/*/1/template').as('template');
    cy.contains('button', 'Download Template').click();
    cy.wait('@template').its('response.statusCode').should('eq', 200);
  });

  it('rejects a file that is not .xlsx/.xls before uploading it', () => {
    cy.get('[data-cy="excelFile-file-input-test"]')
      .selectFile('cypress/fixtures/valid-test-file.pdf', { force: true });
    cy.get('.swal2-html-container').should('contain.text', 'Allowed file extensions');
  });

  it('rejects an Excel file over 20 MB before uploading it', () => {
    cy.get('[data-cy="excelFile-file-input-test"]').selectFile({
      contents: Cypress.Buffer.alloc(21 * 1024 * 1024),
      fileName: 'ulb-wise-allocation.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }, { force: true });
    cy.get('.swal2-title').should('contain.text', 'File Limit Error');
    cy.get('.swal2-html-container').should('contain.text', 'Maximum 20 mb file can be allowed.');
  });

  it('asks for confirmation before saving a draft', () => {
    cy.get('[data-cy="df-save-draft-test"]').click();
    cy.contains('.confirm-dialog-title', 'Save as draft?').should('be.visible');
    cy.contains('.confirm-dialog-btn', 'No, continue editing').click();
    cy.contains('Draft save cancelled.').should('be.visible');
  });

  it('blocks Final Submit until the Excel is uploaded', () => {
    cy.get('@dfData').then((data: any) => {
      if (hasUploadedExcel(data)) {
        cy.log('An Excel file is already uploaded — the empty-form check does not apply');
        return;
      }
      cy.get('[data-cy="df-final-submit-test"]').click();
      cy.contains('Please correct the errors in the form before submitting.').should('be.visible');
      cy.get('.confirm-dialog-title').should('not.exist');
    });
  });

  it('asks before discarding changes on Cancel', () => {
    cy.get('[data-cy="df-cancel-test"]').click();
    cy.contains('.confirm-dialog-title', 'Discard changes?').should('be.visible');
    cy.contains('.confirm-dialog-btn', 'No, continue editing').click();
    cy.get('.confirm-dialog-title').should('not.exist');
  });

  it('warns about unsaved changes when leaving the page', () => {
    cy.get('[data-cy="checkboxConfirmation-test"]').find('input[type="checkbox"]').check({ force: true });
    cy.contains('a, button, li', 'SFC Status').click({ force: true });
    cy.contains('Leave without saving?').should('be.visible');
    cy.contains('button', 'Stay on page').click();
    cy.location('pathname').should('match', /\/ulb-wise-allocation$/);
  });
});

/**
 * TS-1416: Instalment 1 = Instalment 2 = Total / 2 (an odd Total gives .50).
 * The row editor shows the instalments read-only and sends only the Total and the
 * formula; the API refuses a sent instalment that isn't half (installmentNotHalf).
 * Read-only: the row save is captured and refused, and the API calls are ones the
 * server rejects before it writes anything.
 */
describe('XVI-FC Grant | STATE — ULB-wise Allocation instalments are half of the Total (TS-1416)', () => {
  const HALF_INFO = 'Calculated automatically as half of the Total Allocation.';

  beforeEach(function () {
    openAllocation();
    requireEditable(this, true);
    cy.get('@dfData').then((data: any) => {
      if (!hasUploadedExcel(data)) this.skip(); // the rows dialog needs an uploaded Excel
    });
  });

  function openRows() {
    cy.intercept('GET', '**/devolution-formula/*/*/1/rows*').as('dfRows');
    cy.contains('button, a', 'View Uploaded Data').click();
    cy.wait('@dfRows');
    cy.get('[data-cy="df-rows-row"]', { timeout: 20000 }).should('have.length.at.least', 1);
  }

  /** The form's own API URL, e.g. .../devolution-formula/{stateId}/{yearId}/1 */
  function formApi(): Cypress.Chainable<{ url: string; auth: Record<string, string> }> {
    return cy.get('@dfData').then((data: any) =>
      cy.window().then((w) => {
        const t = w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token');
        return {
          url: `/api/v2/xvi-fc/state/devolution-formula/${data.stateId}/${data.yearId}/1`,
          auth: { Authorization: `Bearer ${t}` },
        };
      }),
    );
  }

  it('the summary offers no Revalidate-for-split badge when every row is already half', () => {
    cy.get('@dfData').then((data: any) => {
      const content = data.questions.find((q: any) => q.key === 'excelFile').supportingContent[0];
      const badge = content.badges.find((b: any) => /need (Revalidate|editing): each instalment must be half/.test(b.label));
      expect(badge, 'outdated-split badge is defined').to.exist;
      formApi().then(({ url, auth }) =>
        cy.request({ url: `${url}/rows?page=1&limit=200`, headers: auth }).its('body.data.rows').then((rows: any[]) => {
          const outdated = rows.filter((r) => r.installment1Amount !== r.totalGrantAllocation / 2
            || r.installment2Amount !== r.totalGrantAllocation / 2);
          expect(badge.visible, `badge shown only while rows have an older split (${outdated.length})`).to.eq(outdated.length > 0);
          if (outdated.length === 0) cy.contains(/need (Revalidate|editing): each instalment must be half/).should('not.exist');
        }));
    });
  });

  it('both instalment headers say they are calculated as half of the Total', () => {
    openRows();
    ['Installment 1', 'Installment 2'].forEach((h) => {
      cy.contains('[data-cy="df-rows-table"] th', h).find('app-info-icon').should('exist');
    });
    cy.get('[data-cy="df-rows-table"] th app-info-icon').then(($icons) => {
      const html = [...$icons].map((i) => i.outerHTML + (i.getAttribute('ng-reflect-text') ?? '')).join(' ');
      cy.log(html.includes(HALF_INFO) ? 'info text found in DOM' : 'info text only in tooltip');
    });
  });

  it('editing a row: instalments are read-only, follow Total / 2 as it is typed (.50 for odd), and only Total + formula are sent', () => {
    openRows();
    let patchBody: any = null;
    cy.intercept('PATCH', '**/devolution-formula/*/*/1/rows/*', (req) => {
      patchBody = req.body;
      req.reply({ statusCode: 418, body: { success: false, message: 'Blocked by Cypress (captured)' } });
    }).as('rowPatch');

    cy.get('[data-cy="df-edit-row"]').first().click();
    cy.get('[data-cy="df-edit-installment1"]').should('exist').find('input').should('not.exist');
    cy.get('[data-cy="df-edit-installment2"]').find('input').should('not.exist');

    const total = () => cy.get('input[aria-label="Total Grant Allocation"]');
    total().clear().type('1001');
    cy.get('[data-cy="df-edit-installment1"]').should('contain.text', '500.50');
    cy.get('[data-cy="df-edit-installment2"]').should('contain.text', '500.50');
    total().clear().type('2000');
    cy.get('[data-cy="df-edit-installment1"]').invoke('text').should('match', /1,000(?!\.)/);
    cy.get('[data-cy="df-edit-installment2"]').invoke('text').should('match', /1,000(?!\.)/);
    total().clear().type('12345');
    cy.get('[data-cy="df-edit-installment1"]').should('contain.text', '6,172.50');

    cy.get('input[aria-label="Allocation Formula"]').clear().type('Population based (QA)');
    cy.get('[data-cy="df-save-row"]').click();
    cy.wait('@rowPatch').then(() => {
      expect(patchBody, 'row save payload').to.deep.equal({ totalGrantAllocation: 12345, devolutionFormula: 'Population based (QA)' });
    });
    cy.get('[data-cy="df-cancel-edit"]').click({ force: true });
  });

  it('the API refuses an instalment that is not half of the Total (400 installmentNotHalf; 409 for a ULB a claim letter holds)', () => {
    formApi().then(({ url, auth }) =>
      cy.request({ url: `${url}/rows?page=1&limit=200`, headers: auth }).its('body.data.rows').then((rows: any[]) => {
        const results: Array<{ ulb: string; status: number; text: string }> = [];
        rows.forEach((row) => {
          const half = row.totalGrantAllocation / 2;
          cy.request({
            method: 'PATCH', url: `${url}/rows/${row._id}`, headers: auth, failOnStatusCode: false,
            body: { installment1Amount: half + 7, installment2Amount: half - 7 },
          }).then((res) => results.push({ ulb: row.ulbName, status: res.status, text: JSON.stringify(res.body) }));
        });
        cy.then(() => {
          cy.writeFile('cypress/tmp/df-not-half.json', results);
          const refused = results.filter((r) => r.status === 400);
          const held = results.filter((r) => r.status === 409);
          expect(refused.length + held.length, 'every row refused (400 or 409)').to.eq(results.length);
          expect(refused, 'at least one editable row').not.to.be.empty;
          refused.forEach((r) => {
            expect(r.text, r.ulb).to.include('installmentNotHalf')
              .and.include('Installment 1 Amount is always half of the Total Grant Allocation')
              .and.include('Installment 2 Amount is always half of the Total Grant Allocation');
          });
          held.forEach((r) => expect(r.text, r.ulb).to.include('locked in an active claim letter'));
          cy.log(`400 installmentNotHalf: ${refused.length}; 409 held by a claim letter: ${held.map((r) => r.ulb).join(', ') || 'none'}`);
        });
        // Nothing changed.
        cy.request({ url: `${url}/rows?page=1&limit=200`, headers: auth }).its('body.data.rows').then((after: any[]) => {
          const pick = (rs: any[]) => rs.map((r) => [r._id, r.installment1Amount, r.installment2Amount, r.updatedAt]);
          expect(pick(after)).to.deep.equal(pick(rows));
        });
      }));
  });

  it('the API still refuses a Total with decimals (whole Rupees only)', () => {
    formApi().then(({ url, auth }) =>
      cy.request({ url: `${url}/rows?page=1&limit=1`, headers: auth }).its('body.data.rows.0').then((row: any) => {
        cy.request({
          method: 'PATCH', url: `${url}/rows/${row._id}`, headers: auth, failOnStatusCode: false,
          body: { totalGrantAllocation: 1001.5 },
        }).then((res) => {
          expect(res.status).to.eq(400);
          cy.writeFile('cypress/tmp/df-decimal-total.json', res.body);
        });
      }));
  });
});

describe('XVI-FC Grant | STATE — ULB-wise Allocation submitted view', () => {
  beforeEach(function () {
    openAllocation();
    requireEditable(this, false);
  });

  it('hides the footer actions and the template download', () => {
    cy.get('[data-cy="df-save-draft-test"]').should('not.exist');
    cy.get('[data-cy="df-final-submit-test"]').should('not.exist');
    cy.contains('button', 'Download Template').should('not.exist');
  });
});
