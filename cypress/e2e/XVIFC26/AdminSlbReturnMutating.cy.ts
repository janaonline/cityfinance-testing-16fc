/**
 * XVI-FC Grant Portal — Portal Admin returns a ULB's SLB form: full cycle (TS-1397).
 *
 * !!! MUTATING, on the ULB account in .env (XVFCULB_ID, the TEST STATE ULB):
 *   1. the ULB fills and submits its SLB (deemed approved, 8);
 *   2. the Portal Admin returns it (8 -> 4 "Returned") with a remark and "Requested by";
 *   3. the ULB sees "Returned", the remark and its earlier data, and can still edit;
 *   4. the ULB resubmits (back to 8) and the Admin's history shows the whole cycle.
 * Ends with the SLB submitted (8). Excluded from default runs (*Mutating.cy.ts).
 * Run only some steps with --env '{"STEPS":"2,3"}'.
 */
import { loginAsAdmin, loginAsUlb, visitWorkspacePage } from '../../support/xvifcSession';

export {};

const SLB = 32;
const API = '/api/v2/xvi-fc/admin/form-actions';
const REMARK = 'QA test (TS-1397): please re-check the water supply figures and resubmit.';
const REQUESTED_BY = 'QA team, test run';
/** Every SLB indicator (same list as ServiceLevelBenchmarksMutating.cy.ts). */
const INDICATORS = [
  'perCapitaWaterSupply', 'waterMeteringExtent', 'waterComplaintRedressal', 'waterQuality', 'waterCostRecovery',
  'waterSupplyCoverage', 'nonRevenueWater', 'waterSupplyContinuity', 'waterChargeCollection',
  'wasteWaterTreatmentCapacity', 'wasteWaterTreatmentQuality', 'wasteWaterComplaintRedressal',
  'wasteWaterCollectionEfficiency', 'toiletCoverage', 'wasteWaterNetworkCoverage', 'wasteWaterReuseExtent',
  'wasteWaterCostRecovery', 'wasteWaterChargeCollection',
  'swmCostRecovery', 'swmComplaintRedressal', 'swmChargeCollection', 'mswCollectionEfficiency', 'mswSegregationExtent',
  'mswRecoveryExtent', 'mswScientificDisposal', 'swmHouseholdCoverage',
  'stormWaterDrainageCoverage', 'waterLoggingIncidence',
];

function runs(step: number): boolean {
  const steps = Cypress.env('STEPS');
  return steps === undefined || String(steps).split(',').map(Number).includes(step);
}

function auth(): Cypress.Chainable<Record<string, string>> {
  return cy.window().then((w) => ({
    Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}`,
  }));
}

/** The ULB's SLB form as the ULB's own API returns it. */
function ulbSlb(): Cypress.Chainable<any> {
  return auth().then((h) => cy.request({ url: '/api/v2/auth/me', headers: h }).its('body.data.user.ulb').then((ulbId) =>
    cy.getAllLocalStorage().then((s) => {
      const base = Object.values(s).map((x: any) => x.cy_xvifc_workspace_base).find(Boolean) as string;
      const yearId = base.match(/[a-f0-9]{24}$/)![0];
      Cypress.env('SLB_ULB_ID', ulbId);
      Cypress.env('SLB_YEAR_ID', yearId);
      return cy.request({ url: `/api/v2/xvi-fc/ulb/slb/${ulbId}/${yearId}`, headers: h }).its('body.data');
    })));
}

function openSlb(): Cypress.Chainable<any> {
  cy.intercept('GET', '**/api/v2/xvi-fc/ulb/slb/*/*').as('slb');
  visitWorkspacePage('slb');
  cy.contains('h1', 'Service Level Benchmarks', { timeout: 30000 }).should('be.visible');
  return cy.wait('@slb', { timeout: 60000 }).its('response.body.data');
}

/** Answers of the form, by question key (for "the data stays" checks). */
function answers(form: any): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  // A file's download link is signed per request, so it is left out.
  (form.questions ?? []).forEach((q: any) => {
    const v = q.value ?? null;
    out[q.key] = v && typeof v === 'object' && 'fileUrl' in v ? { ...v, fileUrl: undefined } : v;
  });
  return out;
}

function submitSlb() {
  cy.intercept('POST', '**/api/v2/xvi-fc/ulb/slb/final-submit').as('finalSubmit');
  cy.get('[data-cy="slb-final-submit-test"]').should('be.enabled').click();
  cy.get('mat-dialog-container', { timeout: 10000 }).contains('button', /Yes|Submit/).click();
  cy.wait('@finalSubmit', { timeout: 60000 }).then(({ response }) => {
    cy.writeFile('cypress/tmp/slb-final-submit.json', response!.body);
    expect(response!.statusCode, JSON.stringify(response!.body).slice(0, 400)).to.be.oneOf([200, 201]);
  });
  cy.contains('SLB form submitted to State DMA successfully.').should('be.visible');
}

describe('TS-1397 | SLB return cycle (MUTATING)', () => {
  it('1. the ULB fills and submits its SLB (deemed approved)', function () {
    if (!runs(1)) this.skip();
    loginAsUlb();
    openSlb().then((form: any) => {
      if (form.currentFormStatus === 8) return cy.log('SLB already submitted (Approved by State)');
      expect(form.currentFormStatus, 'SLB not yet submitted').to.be.oneOf([1, 2, 4]);
      INDICATORS.forEach((key) => {
        cy.get(`[data-cy="${key}_actual-test"]`).clear().type('10');
        cy.get(`[data-cy="${key}_target-test"]`).clear().type('10');
      });
      cy.get('[data-cy="declarantName-test"]').clear().type('Test Declarant');
      cy.get('[data-cy="declarantDesignation-test"]').clear().type('Municipal Engineer');
      cy.intercept({ method: 'PUT', url: /amazonaws.com/ }).as('s3');
      cy.get('[data-cy="supportingDocumentFile-file-input-test"]').selectFile('cypress/fixtures/valid-test-file.pdf', { force: true });
      cy.wait('@s3', { timeout: 60000 }).its('response.statusCode').should('eq', 200);
      cy.contains('Uploaded file').parent().should('contain.text', 'valid-test-file.pdf');
      cy.get('[data-cy="checkboxConfirmation-test"]').find('input[type="checkbox"]').then(($c) => {
        if (!$c.is(':checked')) cy.get('[data-cy="checkboxConfirmation-test"]').click();
      });
      submitSlb();
    });
    ulbSlb().its('currentFormStatus').should('eq', 8);
  });

  it('2. the Portal Admin returns it with a remark; the status becomes "Returned" and the history records it', function () {
    if (!runs(2)) this.skip();
    // Snapshot of the ULB's data before the return.
    loginAsUlb();
    visitWorkspacePage('overview');
    ulbSlb().then((form) => {
      expect(form.currentFormStatus, 'SLB submitted').to.eq(8);
      cy.writeFile('cypress/tmp/slb-before-return.json', answers(form));
    });

    loginAsAdmin();
    cy.then(() => {
      const ulbId = Cypress.env('SLB_ULB_ID');
      cy.intercept('GET', `**/admin/form-actions/${SLB}/*/ulb/${ulbId}`).as('detail');
      cy.intercept('POST', `**/admin/form-actions/${SLB}/*/ulb/${ulbId}`).as('perform');
      visitWorkspacePage(`ulb-submissions/${SLB}/${ulbId}`);
      cy.wait('@detail', { timeout: 60000 }).its('response.body.data').then((d: any) => {
        expect(d.currentStatus).to.eq(8);
        expect(d.availableActions.map((a: any) => a.action)).to.deep.equal(['RETURN_TO_ULB']);
      });
      cy.contains('button', 'Return to ULB').click();
      cy.get('#admin-form-action-remark').type(REMARK);
      cy.get('#admin-form-action-requested-by').type(REQUESTED_BY);
      cy.get('mat-dialog-container mat-dialog-actions button').last().click();
      cy.wait('@perform', { timeout: 60000 }).then(({ request, response }) => {
        cy.writeFile('cypress/tmp/slb-return-response.json', { request: request.body, response: response!.body });
        expect(request.body).to.deep.include({ action: 'RETURN_TO_ULB', expectedStatus: 8, remark: REMARK, requestedBy: REQUESTED_BY });
        expect(response!.statusCode).to.be.oneOf([200, 201]);
        expect(response!.body.data).to.deep.equal({ status: 4, statusLabel: 'Returned' });
      });
      cy.get('mat-dialog-container').should('not.exist');
      cy.screenshot('slb-admin-after-return', { capture: 'viewport' });

      // The detail now reads Returned, offers nothing, and the history has the return.
      cy.window().then(() => auth().then((h) =>
        cy.request({ url: `${API}/${SLB}/${Cypress.env('SLB_YEAR_ID')}/ulb/${ulbId}`, headers: h }).its('body.data').then((d: any) => {
          cy.writeFile('cypress/tmp/slb-admin-detail-after-return.json', d);
          expect(d.currentStatus).to.eq(4);
          expect(d.currentStatusLabel).to.eq('Returned');
          expect(d.availableActions, 'no action while Returned').to.be.empty;
          const ret = d.history.find((x: any) => x.action === 'RETURNED');
          expect(ret, 'RETURNED history row').to.exist;
          expect(ret.actorStage).to.eq('ADMIN');
          expect(ret.actorName ?? ret.actorRole, 'who returned').to.be.a('string');
          expect([ret.fromStatus, ret.toStatus]).to.deep.equal([8, 4]);
          expect(ret.note).to.eq(REMARK);
          expect(ret.requestedBy).to.eq(REQUESTED_BY);
          expect(new Date(ret.createdAt).getTime(), 'logged just now').to.be.closeTo(Date.now(), 10 * 60 * 1000);
        })));
      cy.contains('.history-item', 'Remark:').should('contain.text', REMARK).and('contain.text', REQUESTED_BY);

      // A second return on the same (now stale) status is refused.
      auth().then((h) => cy.request({
        method: 'POST', url: `${API}/${SLB}/${Cypress.env('SLB_YEAR_ID')}/ulb/${ulbId}`, headers: h, failOnStatusCode: false,
        body: { action: 'RETURN_TO_ULB', expectedStatus: 8, remark: REMARK, requestedBy: REQUESTED_BY },
      }).then((res) => {
        cy.writeFile('cypress/tmp/slb-second-return.json', { status: res.status, body: res.body });
        expect(res.status, 'stale return refused').to.be.oneOf([400, 409]);
      }));
    });
  });

  it('3. the ULB sees "Returned", the remark and its earlier data, and can edit again', function () {
    if (!runs(3)) this.skip();
    loginAsUlb();
    openSlb().then((form: any) => {
      cy.writeFile('cypress/tmp/slb-ulb-after-return.json', { status: form.currentFormStatus, label: form.currentFormStatusLabel, returnInfo: form.returnInfo, permissions: form.permissions });
      expect(form.currentFormStatus).to.eq(4);
      expect(form.currentFormStatusLabel).to.eq('Returned');
      expect(form.returnInfo?.remark).to.eq(REMARK);
      expect(form, 'admin internals never sent to the ULB').not.to.have.property('adminDecision');
      cy.readFile('cypress/tmp/slb-before-return.json').then((before) => {
        const after = answers(form);
        const changed = Object.keys({ ...before, ...after })
          .filter((k) => JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null))
          .map((k) => ({ key: k, before: before[k] ?? null, after: after[k] ?? null }));
        cy.writeFile('cypress/tmp/slb-data-diff.json', changed);
        expect(changed, `the data stays in the form: ${JSON.stringify(changed)}`).to.be.empty;
      });
    });
    cy.get('span.status-pill').should('contain.text', 'Returned').and('have.class', 'status-pill--returned');
    cy.get('.returned-notice-banner').should('contain.text', 'Returned for correction on')
      .and('contain.text', 'Edit the form and submit it again.').and('contain.text', REMARK);
    cy.get('[data-cy="perCapitaWaterSupply_actual-test"]').should('not.be.disabled').and('have.value', '10');
    cy.get('[data-cy="slb-final-submit-test"]').should('be.enabled');
    cy.screenshot('slb-ulb-returned', { capture: 'viewport' });
  });

  it('4. the ULB resubmits: back to Approved by State, and the Admin history shows submit, return, submit', function () {
    if (!runs(4)) this.skip();
    loginAsUlb();
    openSlb().then((form: any) => {
      expect(form.currentFormStatus, 'Returned').to.eq(4);
    });
    cy.get('[data-cy="waterQuality_actual-test"]').clear().type('9'); // the "correction"
    submitSlb();
    ulbSlb().then((form) => {
      expect(form.currentFormStatus).to.eq(8);
      expect(form.returnInfo ?? null, 'no return remark once resubmitted').to.eq(null);
    });
    loginAsAdmin();
    visitWorkspacePage('overview');
    auth().then((h) =>
      cy.request({ url: `${API}/${SLB}/${Cypress.env('SLB_YEAR_ID')}/ulb/${Cypress.env('SLB_ULB_ID')}`, headers: h }).its('body.data')
        .then((d: any) => {
          cy.writeFile('cypress/tmp/slb-admin-detail-final.json', d);
          expect(d.currentStatus).to.eq(8);
          expect(d.availableActions.map((a: any) => a.action), 'can be returned again').to.deep.equal(['RETURN_TO_ULB']);
          const actions = d.history.map((x: any) => x.action);
          expect(actions, 'history').to.include('RETURNED').and.include('SUBMITTED');
        }));
  });
});
