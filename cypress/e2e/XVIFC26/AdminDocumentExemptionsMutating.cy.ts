/**
 * XVI-FC Grant Portal — State-wise document exemptions, end to end (TS-1398).
 *
 * !!! MUTATING: adds and then removes temporary exemptions from one Audited document (Receipts and Payments
 * Statement):
 *  - Tripura, through the Admin page (the State account is Tripura, and the page only lists master States):
 *    wrong PIN, right PIN, then what MoHUA and the State reviewer see, then removal on the page.
 *  - The test ULB's own State, through the API (that State is not in the page's list): what the ULB sees and
 *    that an upload of the document is refused, then removal.
 * after() removes any exemption this run added, so no State is left exempt. Excluded from default runs.
 *
 * Needs ADMIN_PIN in .env (the shared admin security PIN). Step 1 sends one wrong PIN first (1 of the 5 allowed
 * in 15 minutes for the Admin account). The PIN is never logged.
 * Run:  --config "excludeSpecPattern=**\/__none__" --env STEPS=all   (or '{"STEPS":"1,2"}')
 */
import { blockWrites, loginAsAdmin, loginAsMohua, loginAsState, loginAsUlb, visitWorkspacePage } from '../../support/xvifcSession';

export {};

const API = '/api/v2/xvi-fc/admin/document-exemptions';
const FORM = 30; // Audited
const DOC = { key: 'receipts-and-payments-statement', label: 'Receipts and Payments Statement' };
const CONFLICT = 'This document is exempted for this State and is not required.';
const WRONG_PIN = '000000';
const TRIPURA = { id: '5dcf9d7516a06aed41c748fc', name: 'Tripura' };

let year = '';
const testUlb = { id: '', stateId: '' };
/** States this run exempted (removed again in after()). */
const added = new Set<string>();
let tripuraUlb = '';

function auth(): Cypress.Chainable<Record<string, string>> {
  return cy.window().then((w) => ({
    Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}`,
  }));
}

function readYear() {
  return cy.getAllLocalStorage().then((s) => {
    const base = Object.values(s).map((x: any) => x.cy_xvifc_workspace_base).find(Boolean) as string;
    year = base.match(/[a-f0-9]{24}$/)![0];
  });
}

function step(n: number, title: string, fn: (this: Mocha.Context) => void) {
  const steps = String(Cypress.env('STEPS') ?? '');
  const on = steps === 'all' || steps.split(',').map((s) => s.trim()).includes(String(n));
  (on ? it : it.skip)(`${n}. ${title}`, fn);
}

/** Admin token required. Is `stateId` exempt from the document? */
function isExempt(stateId: string): Cypress.Chainable<boolean> {
  return auth().then((h) => cy.request({ url: `${API}/${year}/${FORM}`, headers: h }).its('body.data')
    .then((rows: any[]) => rows.find((r) => r.key === DOC.key).exemptStateIds.includes(stateId)));
}

/** Admin token required. */
function setExempt(stateId: string, exempt: boolean) {
  return auth().then((h) => cy.request({
    method: 'PUT', url: `${API}/${year}/${FORM}/${DOC.key}`, headers: h, failOnStatusCode: false, log: false,
    body: { stateId, exempt, pin: String(Cypress.env('ADMIN_PIN')) },
  }));
}

function pinDialog(pin: string, confirm: string) {
  cy.get('mat-dialog-container').within(() => {
    cy.get('input.note-dialog-pin').clear().type(pin, { log: false });
    cy.contains('button', confirm).should('be.enabled').click();
  });
}

function asAdmin() {
  loginAsAdmin();
  visitWorkspacePage('overview');
  readYear();
}

describe('XVI-FC Grant | Document exemption end to end (TS-1398, MUTATING)', () => {
  before(function () {
    if (!Cypress.env('ADMIN_PIN')) this.skip();
    loginAsUlb();
    visitWorkspacePage('overview');
    readYear();
    auth().then((h) => cy.request({ url: '/api/v2/auth/me', headers: h }).its('body.data.user').then((u: any) => {
      testUlb.id = String(u.ulb?._id ?? u.ulb);
      testUlb.stateId = String(u.state?._id ?? u.state);
    }));
  });

  after(() => {
    if (!added.size) return;
    asAdmin();
    [...added].forEach((st) => isExempt(st).then((on) => {
      if (on) setExempt(st, false).its('status').should('eq', 200);
    }));
  });

  step(1, 'Admin adds Tripura on the page: a wrong PIN reopens the dialog with the reason, the right PIN saves it once', function () {
    asAdmin();
    isExempt(TRIPURA.id).then((on) => {
      if (on) {
        cy.log('Tripura is already exempt from this document — not touching an existing exemption');
        return this.skip();
      }
    });
    cy.intercept('PUT', `**${API}/*/${FORM}/${DOC.key}`).as('put');
    visitWorkspacePage('document-exemptions');
    cy.contains('Current exemptions', { timeout: 60000 });
    cy.contains('mat-button-toggle', 'Audited').click();
    cy.get('mat-select[aria-label="State"]').click();
    cy.get('mat-option').contains(new RegExp(`^\\s*${TRIPURA.name}\\s*$`)).click();
    cy.get('mat-select[aria-label="Document"]').click();
    cy.get('mat-option').contains(DOC.label).click();
    cy.contains('button', /^\s*Add\s*$/).click();

    pinDialog(WRONG_PIN, 'Add exemption');
    cy.wait('@put').then(({ response }) => {
      cy.writeFile('cypress/tmp/ts1398-wrong-pin.json', { status: response!.statusCode, body: response!.body });
      expect(response!.statusCode, 'wrong PIN').to.eq(422);
    });
    cy.get('mat-dialog-container', { timeout: 10000 }).within(() => {
      cy.contains('Add document exemption?').should('be.visible');
      cy.get('#note-dialog-error').should('be.visible').invoke('text').should('match', /\S/);
    });
    cy.screenshot('ts1398-wrong-pin', { capture: 'viewport' });

    pinDialog(String(Cypress.env('ADMIN_PIN')), 'Add exemption');
    cy.wait('@put').then(({ response }) => {
      expect(response!.statusCode, 'right PIN').to.eq(200);
      added.add(TRIPURA.id);
      expect(response!.body.data.find((r: any) => r.key === DOC.key).exemptStateIds).to.include(TRIPURA.id);
    });
    cy.contains('Exemption added.').should('be.visible');
    cy.get(`button[aria-label="Remove exemption of ${TRIPURA.name} from ${DOC.label}"]`).should('exist');
    cy.screenshot('ts1398-added', { capture: 'viewport' });

    // The same State again changes nothing ($addToSet).
    setExempt(TRIPURA.id, true).then((r) => {
      expect(r.status).to.eq(200);
      const ids = r.body.data.find((x: any) => x.key === DOC.key).exemptStateIds.filter((s: string) => s === TRIPURA.id);
      expect(ids, 'Tripura listed once').to.have.length(1);
    });
  });

  step(2, 'MoHUA sees "Exempted by request" on a submitted Tripura ULB, for that document only', function () {
    loginAsMohua();
    const blocked = blockWrites();
    visitWorkspacePage('overview');
    readYear();
    auth().then((h) => cy.request({
      url: `/api/v2/xvi-fc/mohua/state/${TRIPURA.id}/${year}/ulbs?page=1&limit=100&sortBy=ulbName&sortDir=asc`, headers: h,
    }).its('body.data.items').then((items: any[]) => {
      const u = items.find((i) => i.forms?.audited);
      if (!u) return this.skip();
      tripuraUlb = u.ulbId;
      cy.intercept('GET', '**/annual-account/upload-config/audited?*ulbId=*').as('cfg');
      visitWorkspacePage(`review-state-submissions/${TRIPURA.id}/ulb/${u.ulbId}`);
      cy.wait('@cfg', { timeout: 60000 });
      cy.get('button.ud-tab').first().click();
      cy.contains('.ud-doc', DOC.label, { timeout: 30000 }).should('contain.text', 'Exempted by request')
        .and('contain.text', 'The State has an exemption for this document');
      cy.get('.ud-doc').filter(':contains("Exempted by request")').should('have.length', 1);
      cy.screenshot('ts1398-mohua-exempt', { capture: 'viewport' });
    }));
    cy.then(() => expect(blocked).to.be.empty);
  });

  step(3, 'the Tripura State reviewer sees "Exempted by request" with no review controls for it', function () {
    if (!tripuraUlb) return this.skip();
    loginAsState();
    const blocked = blockWrites();
    visitWorkspacePage(`ulb-submissions/${tripuraUlb}/review`);
    cy.contains('[data-cy="exempted-document"]', 'Exempted by request', { timeout: 60000 }).should('be.visible');
    cy.get('[data-cy="exempted-document"]').should('have.length', 1);
    cy.contains('p.doc-title', DOC.label).should('exist');
    cy.screenshot('ts1398-state-exempt', { capture: 'viewport' });
    cy.then(() => expect(blocked).to.be.empty);
  });

  step(4, 'Admin removes Tripura on the page; the document is required again', function () {
    asAdmin();
    isExempt(TRIPURA.id).then((on) => { if (!on) return this.skip(); });
    cy.intercept('PUT', `**${API}/*/${FORM}/${DOC.key}`).as('put');
    visitWorkspacePage('document-exemptions');
    cy.get(`button[aria-label="Remove exemption of ${TRIPURA.name} from ${DOC.label}"]`, { timeout: 60000 }).click();
    cy.contains('mat-dialog-container', 'Remove document exemption?').should('be.visible');
    pinDialog(String(Cypress.env('ADMIN_PIN')), 'Remove exemption');
    cy.wait('@put').its('response.statusCode').should('eq', 200);
    cy.contains('Exemption removed.').should('be.visible');
    cy.get(`button[aria-label="Remove exemption of ${TRIPURA.name} from ${DOC.label}"]`).should('not.exist');
    isExempt(TRIPURA.id).should('eq', false);
    cy.then(() => added.delete(TRIPURA.id));
    cy.then(() => {
      if (!tripuraUlb) return;
      auth().then((h) => cy.request({ url: `/api/v2/xvi-fc/annual-account/upload-config/audited?yearId=${year}&ulbId=${tripuraUlb}`, headers: h })
        .then((r) => {
          const data: any[] = r.body.data.data ?? r.body.data;
          expect(data.filter((d) => d.exempted), 'exempted after removal').to.be.empty;
        }));
    });
  });

  step(5, 'the test ULB: exempt -> "Exempted by request" and upload refused (409); removed -> asked again', function () {
    asAdmin();
    isExempt(testUlb.stateId).then((on) => {
      if (on) {
        cy.log('The test ULB State is already exempt — not touching an existing exemption');
        return this.skip();
      }
    });
    setExempt(testUlb.stateId, true).then((r) => {
      cy.writeFile('cypress/tmp/ts1398-api-add.json', { status: r.status, body: r.body });
      expect(r.status, 'exempt the test ULB State').to.eq(200);
      added.add(testUlb.stateId);
    });

    loginAsUlb();
    const blocked = blockWrites();
    cy.intercept('GET', '**/annual-account/upload-config/audited?*').as('cfg');
    visitWorkspacePage('upload-audited');
    cy.wait('@cfg', { timeout: 60000 }).then(({ request, response }) => {
      expect(request.url).to.include(`ulbId=${testUlb.id}`);
      const data: any[] = response!.body.data.data ?? response!.body.data;
      expect(data.filter((d) => d.exempted).map((d) => d.key), 'exempted').to.deep.eq([DOC.key]);
      expect(data.find((d) => d.key === DOC.key).required).to.eq(false);
      expect(JSON.stringify(response!.body)).not.to.include('exemptStateIds');
      cy.wrap(response!.body.data.meta ?? {}).as('meta');
    });
    cy.contains('[data-cy="exempted-document"]', DOC.label, { timeout: 30000 })
      .should('be.visible').and('contain.text', 'Exempted by request');
    cy.get('[data-cy="exempted-document"]').should('have.length', 1);
    cy.screenshot('ts1398-ulb-exempt', { capture: 'fullPage' });
    cy.then(() => expect(blocked, 'no writes from the page').to.be.empty);

    // Refused before anything is saved; the s3Key is deliberately invalid, so nothing could be saved either way.
    cy.get('@meta').then((meta: any) => auth().then((h) => {
      const body = (docId: string) => ({
        uploadId: '11111111-1111-4111-8111-111111111111', s3Key: 'cypress/not-a-real-key.pdf',
        ulbId: testUlb.id, stateId: testUlb.stateId, designYearId: year, section: 'auditedData', auditType: 'AUDITED',
        docId, yearId: meta.documentYearId, year: meta.documentYear, originalName: 'x.pdf', fileSize: 1000,
      });
      const post = (docId: string) => cy.request({
        method: 'POST', url: '/api/v2/xvi-fc/annual-account/confirm-upload', headers: h, body: body(docId), failOnStatusCode: false,
      });
      post(DOC.key).then((r) => {
        cy.writeFile('cypress/tmp/ts1398-upload-exempt.json', { status: r.status, body: r.body });
        expect(r.status).to.eq(409);
        expect(JSON.stringify(r.body)).to.include(CONFLICT);
      });
      post('balance-sheet').then((r) => {
        cy.writeFile('cypress/tmp/ts1398-upload-other.json', { status: r.status, body: r.body });
        expect(JSON.stringify(r.body), 'another document is not exempt').not.to.include(CONFLICT);
        expect(r.status, 'nothing saved').not.to.be.oneOf([200, 201]);
      });
    }));

    asAdmin();
    setExempt(testUlb.stateId, false).its('status').should('eq', 200);
    isExempt(testUlb.stateId).should('eq', false);
    cy.then(() => added.delete(testUlb.stateId));
    loginAsUlb();
    visitWorkspacePage('overview');
    auth().then((h) => cy.request({ url: `/api/v2/xvi-fc/annual-account/upload-config/audited?yearId=${year}&ulbId=${testUlb.id}`, headers: h })
      .then((r) => {
        const data: any[] = r.body.data.data ?? r.body.data;
        expect(data.filter((d) => d.exempted), 'exempted after removal').to.be.empty;
        expect(data.find((d) => d.key === DOC.key).required, 'required again (not false)').not.to.eq(false);
      }));
  });
});
