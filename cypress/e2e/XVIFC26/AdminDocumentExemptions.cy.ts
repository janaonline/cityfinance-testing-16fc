/**
 * XVI-FC Grant Portal — State-wise document exemptions for Audited / Provisional (TS-1398).
 * URL: /fc/xvifc/{yearId}/document-exemptions (Portal Admin, under Review)
 * API: GET  /api/v2/xvi-fc/admin/document-exemptions/{yearId}/{formId}
 *      PUT  /api/v2/xvi-fc/admin/document-exemptions/{yearId}/{formId}/{docKey}  {stateId, exempt, pin}
 *      GET  /api/v2/xvi-fc/annual-account/upload-config/{audited|provisional}?yearId=&ulbId=
 *
 * An Admin exempts one State's ULBs from one Audited (30) / Provisional (31) document in a year. Every change needs
 * the shared 6-digit admin PIN (wrong PIN 422; 5 wrong in 15 min lock that admin out for 15 min). The exempt document
 * shows "Exempted by request" to the ULB, the State and MoHUA, and is never required; which States are exempt is
 * admin data, so upload-config only says "this ULB is exempt" (with ulbId) and never sends exemptStateIds.
 *
 * Read-only: every write from the app is blocked; the PIN dialogs are opened and cancelled. Direct API calls only send
 * bodies the server refuses before anything is read or written (bad PIN format, wrong form, non-admin). The one
 * wrong-PIN call counts towards the admin's lockout, so it only runs with WRONG_PIN=1, and it asks to remove an
 * exemption that does not exist, so even an accepted PIN would change nothing.
 * Uses the exemptions already on staging (Karnataka: Cash Flow; Andaman & Nicobar: Balance Sheet, both Audited);
 * expectations come from the live GET.
 */
import {
  blockWrites, loginAsAdmin, loginAsMohua, loginAsState, loginAsUlb, visitWorkspacePage,
} from '../../support/xvifcSession';

export {};

const HEX = '[a-f0-9]{24}';
const API = '/api/v2/xvi-fc/admin/document-exemptions';
const CONFIG = '/api/v2/xvi-fc/annual-account/upload-config';
const FORMS: Record<number, { label: string; type: 'audited' | 'provisional' }> = {
  30: { label: 'Audited', type: 'audited' },
  31: { label: 'Provisional', type: 'provisional' },
};

let blockedWrites: string[] = [];
let year = '';
/** formId -> rows from the admin GET. */
const rows: Record<number, any[]> = {};
/** stateId -> a ULB id of that State (from MoHUA's state page). */
const ulbOf: Record<string, string> = {};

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

/** Every (formId, docKey, stateId) exemption on staging. */
function exemptions(): Array<{ formId: number; key: string; label: string; stateId: string }> {
  return [30, 31].flatMap((f) => (rows[f] ?? []).flatMap((r) =>
    r.exemptStateIds.map((s: string) => ({ formId: f, key: r.key, label: r.label, stateId: s }))));
}

function config(h: Record<string, string>, type: string, ulbId?: string) {
  return cy.request({
    url: `${CONFIG}/${type}?yearId=${year}${ulbId ? `&ulbId=${ulbId}` : ''}`, headers: h, failOnStatusCode: false,
  });
}

// The live exemptions (Admin GET), saved for the specs that log in as other roles.
before(() => {
  loginAsAdmin();
  visitWorkspacePage('overview');
  readYear();
  auth().then((h) => [30, 31].forEach((f) => cy.request({ url: `${API}/${year}/${f}`, headers: h })
    .its('body.data').then((d: any[]) => { rows[f] = d; })));
  cy.then(() => cy.writeFile('cypress/tmp/ts1398-exemptions.json', { year, rows, all: exemptions() }));
});

beforeEach(() => {
  blockedWrites = [];
});

afterEach(() => {
  expect(blockedWrites, 'writes attempted by a read-only test').to.be.empty;
});

/** Waits until the Exemptions by State list has loaded. */
function waitForList() {
  cy.contains('h2', 'Exemptions by State', { timeout: 60000 }).should('be.visible');
  cy.get('mat-progress-bar[aria-label="Loading exemptions"]', { timeout: 60000 }).should('not.exist');
}

const ADD_BUTTON = 'button.de-add__btn';

/** "5 · Approval letter" is required to add. Its upload (signed URL + S3 PUT) is stubbed, so nothing is stored. */
function attachStubbedLetter() {
  const s3 = 'https://cypress-stub.invalid/approval-letter.pdf';
  cy.intercept('POST', '**/api/v2/file/signed-url', {
    statusCode: 200,
    body: { success: true, data: [{ url: s3, path: 'xvi-fc/document-exemptions/cypress-stub/approval-letter.pdf', fileUrl: s3 }] },
  }).as('signedUrl');
  cy.intercept('PUT', s3, { statusCode: 200 }).as('s3Put');
  cy.get('input[type="file"]').selectFile('cypress/fixtures/valid-test-file.pdf', { force: true });
  cy.wait(['@signedUrl', '@s3Put']);
}

describe('XVI-FC Grant | Admin — Document Exemptions page (TS-1398)', () => {
  beforeEach(() => {
    loginAsAdmin();
    blockedWrites = blockWrites();
  });

  it('is in the Admin menu right after ULB Submissions, and lists the current exemptions from the API', () => {
    cy.intercept('GET', `**${API}/*/30`).as('ex30');
    cy.intercept('GET', `**${API}/*/31`).as('ex31');
    visitWorkspacePage('document-exemptions');
    cy.wait(['@ex30', '@ex31'], { timeout: 60000 }).then(([a, b]) => {
      rows[30] = a.response!.body.data;
      rows[31] = b.response!.body.data;
    });
    readYear();
    cy.get('span.menu-label').then(($m) => {
      const labels = [...$m].map((e) => e.textContent!.trim());
      expect(labels.indexOf('Document Exemptions'), 'menu position').to.eq(labels.indexOf('ULB Submissions') + 1);
    });
    cy.contains('h1.de-title', 'Document Exemptions').should('be.visible');
    cy.contains('.de-subtitle', '"Exempted by request" and can submit without it.').should('be.visible');
    cy.then(() => {
      const all = exemptions();
      cy.writeFile('cypress/tmp/ts1398-exemptions.json', { year, rows, all });
      // Only required documents are listed; exemptStateIds are ids.
      [30, 31].forEach((f) => rows[f].forEach((r) => {
        expect(r.required, `${f} ${r.key} required`).to.eq(true);
        r.exemptStateIds.forEach((s: string) => expect(s).to.match(new RegExp(`^${HEX}$`)));
      }));
      // Summary band: States exempted / Exemptions / Approval letters on file.
      cy.contains('.de-band__stat', /^\s*Exemptions/).find('.de-big').should('have.text', String(all.length));
      all.forEach((e) => {
        cy.get(`[aria-label$=" exemptions"]`).filter(`:contains("${e.label}")`).should('have.length.at.least', 1);
        cy.get(`button[aria-label^="Remove exemption of "][aria-label$=" from ${e.label}"]`).should('exist');
      });
    });
    cy.screenshot('ts1398-admin-page', { capture: 'viewport' });
  });

  it('the add form: Year waits for the Form, each Form has its own accounts year, Add waits for every choice', () => {
    visitWorkspacePage('document-exemptions');
    waitForList();
    cy.get('mat-select[aria-label="Year"]').should('have.attr', 'aria-disabled', 'true');
    cy.get(ADD_BUTTON).should('be.disabled');

    cy.contains('mat-button-toggle', 'Audited').click();
    cy.get('mat-select[aria-label="Year"]').should('contain.text', 'FY 2024-25');
    cy.contains('mat-button-toggle', 'Provisional').click();
    cy.get('mat-select[aria-label="Year"]').should('contain.text', 'FY 2025-26');

    cy.contains('mat-button-toggle', 'Audited').click();
    cy.get('mat-select[aria-label="Document"]').click();
    cy.get('mat-option').then(($o) => {
      const shown = [...$o].map((o) => o.textContent!.trim());
      cy.then(() => expect(shown, 'documents offered').to.deep.eq(rows[30].map((r) => r.label)));
    });
    cy.get('mat-option').contains('Receipts and Payments Statement').click();
    cy.get(ADD_BUTTON).should('be.disabled'); // no State yet
    cy.get('mat-select[aria-label="State"]').click();
    cy.get('mat-option').should('have.length.greaterThan', 20).contains('Tripura').click();
    cy.get(ADD_BUTTON).should('be.disabled'); // no approval letter yet
    attachStubbedLetter();
    cy.get(ADD_BUTTON).should('be.enabled');
  });

  it('an existing exemption is flagged when picked again', () => {
    visitWorkspacePage('document-exemptions');
    waitForList();
    cy.then(function () {
      const e = exemptions().find((x) => x.formId === 30);
      if (!e) return this.skip();
      cy.contains('mat-button-toggle', 'Audited').click();
      cy.get('mat-select[aria-label="Document"]').click();
      cy.get('mat-option').contains(e.label).click();
      cy.get('mat-select[aria-label="State"]').click();
      // The State card names it; pick the same State. A State card can hold the same document under
      // Provisional too, so keep only the chip whose nearest form group says Audited.
      cy.get(`button[aria-label^="Remove exemption of "][aria-label$=" from ${e.label}"]`)
        .filter((_, b) => {
          let el: HTMLElement | null = b.parentElement;
          while (el && !/Audited|Provisional/.test(el.textContent || '')) el = el.parentElement;
          return !!el && /Audited/.test(el.textContent || '') && !/Provisional/.test(el.textContent || '');
        })
        .first()
        .invoke('attr', 'aria-label').then((label) => {
          const name = String(label).replace('Remove exemption of ', '').replace(` from ${e.label}`, '');
          cy.get('mat-option').contains(new RegExp(`^\\s*${name}\\s*$`)).click();
          cy.contains('mat-hint', `${name} is already exempt from this document`).should('be.visible');
          cy.get(ADD_BUTTON).should('be.disabled');
        });
    });
  });

  it('Add asks for the 6-digit PIN and says what will change; Cancel sends nothing', () => {
    visitWorkspacePage('document-exemptions');
    waitForList();
    cy.contains('mat-button-toggle', 'Audited').click();
    cy.get('mat-select[aria-label="State"]').click();
    cy.get('mat-option').contains('Tripura').click();
    cy.get('mat-select[aria-label="Document"]').click();
    cy.get('mat-option').contains('Receipts and Payments Statement').click();
    attachStubbedLetter();
    cy.get(ADD_BUTTON).click();
    cy.get('mat-dialog-container').within(() => {
      cy.contains('Add document exemption?').should('be.visible');
      cy.contains('ULBs of Tripura will no longer be asked for Receipts and Payments Statement (Audited · FY 2024-25). They can submit without it.').should('be.visible');
      cy.contains('mat-label', 'Enter the 6-digit PIN').should('exist');
      cy.get('input.note-dialog-pin').should('have.attr', 'type', 'password').and('have.attr', 'maxlength', '6');
      cy.get('input.note-dialog-pin').type('12ab3');
      cy.get('input.note-dialog-pin').should('have.value', '123'); // digits only
      cy.contains('button', 'Add exemption').should('be.disabled');
      cy.contains('button', 'Cancel').click();
    });
    cy.get('mat-dialog-container').should('not.exist');
    cy.screenshot('ts1398-add-cancelled', { capture: 'viewport' });
  });

  it('Remove asks for the PIN and warns ULBs must upload again; Cancel keeps the exemption', function () {
    cy.intercept('GET', `**${API}/*/31`).as('ex31');
    visitWorkspacePage('document-exemptions');
    cy.wait('@ex31', { timeout: 60000 });
    if (exemptions().length) cy.get('button[aria-label^="Remove exemption of "]').should('exist');
    cy.get('body').then(($b) => {
      const btn = $b.find('button[aria-label^="Remove exemption of "]');
      if (!btn.length) return this.skip();
      const label = btn.first().attr('aria-label')!;
      const [, state, doc] = label.match(/^Remove exemption of (.+) from (.+)$/)!;
      cy.wrap(btn.first()).click();
      cy.get('mat-dialog-container').within(() => {
        cy.contains('Remove document exemption?').should('be.visible');
        cy.contains(`ULBs of ${state} must upload ${doc}`).should('be.visible');
        cy.contains('Forms they have already submitted are not reopened.').should('be.visible');
        cy.contains('button', 'Remove exemption').should('be.disabled');
        cy.contains('button', 'Cancel').click();
      });
      cy.get(`button[aria-label="${label}"]`).should('exist');
    });
  });
});

describe('XVI-FC Grant | Admin — document exemptions API guards (TS-1398)', () => {
  beforeEach(() => {
    loginAsAdmin();
    visitWorkspacePage('overview');
    readYear();
  });

  it('refuses a PIN that is not 6 digits (400) and a form other than Audited / Provisional (400)', () => {
    auth().then((h) => {
      cy.request({ method: 'PUT', url: `${API}/${year}/30/cash-flow`, headers: h, failOnStatusCode: false,
        body: { stateId: '000000000000000000000000', exempt: false, pin: '12' } }).then((r) => {
        expect(r.status).to.eq(400);
        expect(JSON.stringify(r.body)).to.include('Enter the 6-digit security PIN.');
      });
      cy.request({ url: `${API}/${year}/32`, headers: h, failOnStatusCode: false }).then((r) => {
        expect(r.status).to.eq(400);
        expect(JSON.stringify(r.body)).to.include('only available for forms 30, 31');
      });
    });
  });

  it('a wrong PIN is 422 (not 403) — only with WRONG_PIN=1, as it counts towards the lockout', function () {
    if (!Cypress.env('WRONG_PIN')) return this.skip();
    auth().then((h) => cy.request({
      method: 'PUT', url: `${API}/${year}/31/receipts-and-payments-statement`, headers: h, failOnStatusCode: false,
      // Removing an exemption no State has: a no-op even if the PIN were right.
      body: { stateId: '000000000000000000000000', exempt: false, pin: '000000' },
    }).then((r) => {
      cy.writeFile('cypress/tmp/ts1398-wrong-pin.json', { status: r.status, body: r.body });
      expect(r.status).to.eq(422);
    }));
  });
});

describe('XVI-FC Grant | Document exemptions are Admin only (TS-1398)', () => {
  [['State DMA', loginAsState], ['MoHUA', loginAsMohua], ['ULB', loginAsUlb]].forEach(([who, login]) => {
    it(`${who} gets 403 reading or changing exemptions`, () => {
      (login as () => void)();
      visitWorkspacePage('overview');
      readYear();
      auth().then((h) => {
        cy.request({ url: `${API}/${year}/30`, headers: h, failOnStatusCode: false }).its('status').should('eq', 403);
        cy.request({ method: 'PUT', url: `${API}/${year}/30/cash-flow`, headers: h, failOnStatusCode: false,
          body: { stateId: '000000000000000000000000', exempt: false, pin: '000000' } }).its('status').should('eq', 403);
      });
    });
  });
});

describe('XVI-FC Grant | Upload config marks only this ULB\'s exempt documents (TS-1398)', () => {
  it('MoHUA: finds a ULB of each exempt State and of Tripura', () => {
    loginAsMohua();
    blockedWrites = blockWrites();
    cy.readFile('cypress/tmp/ts1398-exemptions.json').then((saved: any) => {
      Object.assign(rows, saved.rows);
      year = saved.year;
      // Exempt States, plus Tripura (the State account) and Karnataka (another State) for the access checks.
      const states = [...new Set([...exemptions().map((e) => e.stateId), '5dcf9d7516a06aed41c748fc', '5dcf9d7316a06aed41c748ec'])];
      states.forEach((stateId) => {
        cy.intercept('GET', new RegExp(`/mohua/state/${stateId}/${HEX}/ulbs\\?`)).as(`u${stateId}`);
        visitWorkspacePage(`review-state-submissions/${stateId}`);
        cy.wait(`@u${stateId}`, { timeout: 60000 }).its('response.body.data').then((d: any) => {
          const id = JSON.stringify(d.items?.[0] ?? {}).match(new RegExp(`"(?:ulbId|id|_id)":"(${HEX})"`))?.[1];
          expect(id, `a ULB of ${stateId}`).to.be.a('string');
          ulbOf[stateId] = id!;
        });
      });
      cy.then(() => cy.writeFile('cypress/tmp/ts1398-ulbs.json', ulbOf));
    });
  });

  it('without ulbId nothing is exempted and no State list is sent', () => {
    loginAsAdmin();
    visitWorkspacePage('overview');
    readYear();
    auth().then((h) => ['audited', 'provisional'].forEach((type) => config(h, type).then((r) => {
      expect(r.status).to.eq(200);
      const s = JSON.stringify(r.body);
      expect(s, 'exemptStateIds').not.to.include('exemptStateIds');
      expect(s, 'exempted').not.to.include('"exempted"');
    })));
  });

  it('with a ULB of an exempt State, exactly its exempt documents come back exempted and not required', () => {
    loginAsAdmin();
    visitWorkspacePage('overview');
    readYear();
    cy.readFile('cypress/tmp/ts1398-ulbs.json').then((ulbs: Record<string, string>) => {
      Object.assign(ulbOf, ulbs);
      auth().then((h) => Object.entries(ulbOf).forEach(([stateId, ulbId]) => [30, 31].forEach((f) => {
        const expected = rows[f].filter((r) => r.exemptStateIds.includes(stateId)).map((r) => r.key).sort();
        config(h, FORMS[f].type, ulbId).then((r) => {
          expect(r.status).to.eq(200);
          const data: any[] = r.body.data.data ?? r.body.data;
          const exempted = data.filter((d) => d.exempted).map((d) => d.key).sort();
          expect(exempted, `${FORMS[f].label} exempted for a ULB of ${stateId}`).to.deep.eq(expected);
          data.filter((d) => d.exempted).forEach((d) => expect(d.required, `${d.key} required`).to.eq(false));
          expect(JSON.stringify(r.body)).not.to.include('exemptStateIds');
        });
      })));
    });
  });

  it('a ULB user may ask only about its own ULB; a State user only about its own State\'s ULBs', () => {
    cy.readFile('cypress/tmp/ts1398-ulbs.json').then((ulbs: Record<string, string>) => {
      const karnatakaUlb = ulbs['5dcf9d7316a06aed41c748ec'];
      const tripuraUlb = ulbs['5dcf9d7516a06aed41c748fc'];
      loginAsUlb();
      visitWorkspacePage('overview');
      readYear();
      auth().then((h) => cy.request({ url: '/api/v2/auth/me', headers: h }).its('body.data.user').then((u: any) => {
        const own = String(u.ulb?._id ?? u.ulb);
        config(h, 'audited', own).its('status').should('eq', 200);
        config(h, 'audited', karnatakaUlb).then((r) => {
          expect(r.status).to.eq(403);
          expect(JSON.stringify(r.body)).to.include('You can only view your own ULB.');
        });
      }));
      loginAsState();
      visitWorkspacePage('overview');
      auth().then((h) => {
        config(h, 'audited', tripuraUlb).its('status').should('eq', 200);
        config(h, 'audited', karnatakaUlb).then((r) => {
          expect(r.status).to.eq(403);
          expect(JSON.stringify(r.body)).to.include('You can only view ULBs of your own State.');
        });
      });
    });
  });
});

/** The first ULB of a State that has submitted its Audited accounts (MoHUA only shows submitted documents), or null. */
function submittedUlb(h: Record<string, string>, stateId: string, page = 1): Cypress.Chainable<any> {
  return cy.request({
    url: `/api/v2/xvi-fc/mohua/state/${stateId}/${year}/ulbs?page=${page}&limit=100&sortBy=ulbName&sortDir=asc`, headers: h,
  }).its('body.data').then((d: any) => {
    const hit = d.items.find((i: any) => i.forms?.audited);
    if (hit) return hit;
    return page < Math.min(d.pagination.totalPages, 5) ? submittedUlb(h, stateId, page + 1) : null;
  });
}

function openAuditedTab(stateId: string, ulbId: string) {
  cy.intercept('GET', '**/annual-account/upload-config/audited?*ulbId=*').as('cfg');
  visitWorkspacePage(`review-state-submissions/${stateId}/ulb/${ulbId}`);
  cy.wait('@cfg', { timeout: 60000 });
  cy.get('button.ud-tab').first().click();
  cy.get('.ud-doc', { timeout: 30000 }).should('have.length.at.least', 1);
}

describe('XVI-FC Grant | MoHUA ULB detail shows "Exempted by request" (TS-1398)', () => {
  beforeEach(() => {
    loginAsMohua();
    blockedWrites = blockWrites();
    visitWorkspacePage('overview');
    readYear();
  });

  it('a submitted ULB of an exempt State shows its exempt Audited documents as exempted, and only those', function () {
    cy.readFile('cypress/tmp/ts1398-exemptions.json').then((saved: any) => {
      Object.assign(rows, saved.rows);
      const states = [...new Set(exemptions().filter((x) => x.formId === 30).map((x) => x.stateId))];
      if (!states.length) return this.skip();
      auth().then((h) => {
        const found: any[] = [];
        states.forEach((st) => submittedUlb(h, st).then((u) => { if (u) found.push({ st, u }); }));
        cy.then(() => {
          if (!found.length) {
            cy.log(`No ULB of ${states.join(', ')} has submitted Audited accounts — covered by the mutating spec`);
            return this.skip();
          }
          const { st, u } = found[0];
          const expected = rows[30].filter((r) => r.exemptStateIds.includes(st)).map((r) => r.label);
          openAuditedTab(st, u.ulbId);
          cy.get('.ud-doc').filter(':contains("Exempted by request")').then(($d) => {
            expect([...$d].map((d) => d.querySelector('.ud-doc__name')!.textContent!.trim())).to.deep.eq(expected);
          });
          expected.forEach((label) => cy.contains('.ud-doc', label).should('contain.text', 'The State has an exemption for this document'));
          cy.screenshot('ts1398-mohua-ulb-exempt', { capture: 'viewport' });
        });
      });
    });
  });

  it('a submitted ULB of a State with no exemption (Tripura) shows none', function () {
    auth().then((h) => submittedUlb(h, '5dcf9d7516a06aed41c748fc').then((u) => {
      if (!u) return this.skip();
      openAuditedTab('5dcf9d7516a06aed41c748fc', u.ulbId);
      cy.contains('Exempted by request').should('not.exist');
    }));
  });
});

describe('XVI-FC Grant | ULB upload page for a State with no exemption (TS-1398)', () => {
  it('every Audited document is still asked for (no "Exempted by request")', () => {
    loginAsUlb();
    blockedWrites = blockWrites();
    cy.intercept('GET', '**/annual-account/upload-config/audited?*').as('cfg');
    visitWorkspacePage('upload-audited');
    cy.wait('@cfg', { timeout: 60000 }).then(({ request, response }) => {
      expect(request.url, 'the page sends its ULB').to.include('ulbId=');
      const data: any[] = response!.body.data.data ?? response!.body.data;
      expect(data.filter((d) => d.exempted), 'exempted docs for this ULB').to.be.empty;
    });
    cy.get('[data-cy="exempted-document"]').should('not.exist');
  });
});
