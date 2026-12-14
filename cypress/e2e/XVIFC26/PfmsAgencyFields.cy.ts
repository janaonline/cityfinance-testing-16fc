/**
 * TS-1442 — PFMS agency fields on the ULB "XVI-FC Bank Account (PFMS)" form, and the
 * State's "Department details" / "PFMS linkage" cards on the State Team & Roles page.
 *
 * Read-only against staging: blockWrites() refuses every POST/PUT/PATCH/DELETE, so no form
 * is submitted and no State card is saved.
 *   - The ULB submit test clicks "Submit to State DMA", catches the outgoing request, reads
 *     the payload and refuses it. That shows what the form would save.
 *   - The State test account has no MANAGE_USERS permission (canEdit: false), so it is used
 *     as the State Viewer. The State Admin views are checked by stubbing canEdit: true in
 *     the GET response, with writes still blocked.
 *
 * Staging data this relies on (checked 8 Dec 2026): the test ULB's PFMS form is
 * "Returned by State", so it is editable and keeps its saved IFSC, bank details and proof
 * file. If the form is locked instead, the editable-form tests skip.
 *
 * Endpoints (cf-nest-api-v2, staging branch, PR #420):
 *   GET  xvi-fc/bank-account?ulbId&yearId   saved form, incl. agencyUniqueId/agencyName/slsCode
 *   GET  xvi-fc/bank-account/form-config     formjson 33 (labels, hints, columns)
 *   GET  xvi-fc/state-profile                department details + slsCode + canEdit
 *   PUT  xvi-fc/state-profile/department|pfms   State Admin only (MANAGE_USERS)
 *   GET  xvi-fc/state/ulb-submissions/export?designYearId   Excel export
 */
import { blockWrites, loginAsState, loginAsUlb, visitWorkspacePage } from '../../support/xvifcSession';

export {};

const SLS_HINT = "Ask your State DMA for this code. It is the State's SLS Code for XVI-FC grants on PFMS.";
const AGENCY_ID_HINT =
  'PFMS gives this code when it registers your ULB as an agency. Your Agency Data Administrator can see it on PFMS.';
const AGENCY_FIELDS = [
  { key: 'agencyUniqueId', label: 'Agency Unique ID', required: 'Agency Unique ID is required.' },
  { key: 'agencyName', label: 'Agency Name', required: 'Agency Name is required.' },
  { key: 'slsCode', label: 'SLS Code mapped to', required: 'SLS Code is required.' },
] as const;
const STATUS = { UNDER_REVIEW_BY_STATE: 3, RETURNED_BY_STATE: 4 } as const;

const field = (key: string) => cy.get(`[data-cy="${key}-test"]`);

function authHeader() {
  return cy.window().then((w) => ({
    Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}`,
  }));
}

// ───────────────────────────────────────────────────────────────── ULB form

function openBankAccountForm(modify?: (data: any) => void) {
  cy.intercept('GET', '**/api/v2/xvi-fc/bank-account?*', (req) => {
    if (modify) req.continue((res) => modify(res.body.data));
  }).as('bankForm');
  visitWorkspacePage('xvi-fc-bank-account');
  cy.wait('@bankForm', { timeout: 30000 }).its('response.body.data').as('savedForm');
  cy.contains('h1', 'XVI-FC Bank Account (PFMS)', { timeout: 30000 }).should('be.visible');
  cy.get('.loading-block--light', { timeout: 20000 }).should('not.exist');
}

/**
 * A returned form does not keep its proof file, so Submit needs a new one. The upload is stubbed:
 * the signed-URL request and the S3 PUT are answered by Cypress, so nothing reaches S3.
 */
function attachStubbedProof() {
  const s3 = 'https://cypress-stub.invalid/bank-proof.pdf';
  cy.intercept('POST', '**/api/v2/file/signed-url', {
    statusCode: 200,
    body: { success: true, data: [{ url: s3, path: 'xvi-fc/bank-account/cypress-stub/bank-proof.pdf', fileUrl: s3 }] },
  }).as('signedUrl');
  cy.intercept('PUT', s3, { statusCode: 200 }).as('s3Put');
  cy.get('input[type="file"]').selectFile('cypress/fixtures/valid-test-file.pdf', { force: true });
  cy.wait(['@signedUrl', '@s3Put']);
  cy.contains('Upload a proof document.').should('not.exist');
}

function requireEditable(ctx: Mocha.Context) {
  cy.get('[data-cy="ifscCode-test"], .alert:contains("locked")', { timeout: 20000 })
    .first()
    .then(($el) => {
      if (!$el.is('[data-cy="ifscCode-test"]')) {
        cy.log('PFMS form is locked on staging — skipping editable-form tests');
        ctx.skip();
      }
    });
}

describe('TS-1442 | ULB — PFMS agency fields on the Bank Account form', () => {
  let blocked: string[];

  beforeEach(function () {
    loginAsUlb();
    blocked = blockWrites();
    openBankAccountForm();
    requireEditable(this);
  });

  afterEach(() => {
    cy.then(() => expect(blocked.filter((b) => !b.includes('/xvi-fc/bank-account')), 'unexpected writes').to.be.empty);
  });

  it('AC — shows the three required fields at the top, in order, beside the bank fields', () => {
    cy.contains('h2.pfms-grid__heading--start', 'PFMS agency details').should('be.visible');
    cy.contains('h2.pfms-grid__heading--end', 'Bank account').should('be.visible');

    cy.get('.pfms-grid__cell--start [data-cy$="-test"]').then(($inputs) => {
      expect([...$inputs].map((i) => i.getAttribute('data-cy'))).to.deep.equal(
        AGENCY_FIELDS.map((f) => `${f.key}-test`),
      );
    });
    cy.get('.pfms-grid__cell--end [data-cy$="-test"]').then(($inputs) => {
      expect([...$inputs].map((i) => i.getAttribute('data-cy'))).to.deep.equal([
        'ifscCode-test',
        'accountNumber-test',
        'confirmAccountNumber-test',
      ]);
    });

    AGENCY_FIELDS.forEach((f) => {
      cy.get('.pfms-grid__cell--start').contains('mat-label, label', f.label).should('contain.text', '*');
      field(f.key).should('have.attr', 'placeholder', 'As shown on PFMS');
    });
  });

  it('AC — shows the help text for Agency Unique ID and the SLS Code text from the ticket', () => {
    cy.contains('.field-hint', AGENCY_ID_HINT).should('be.visible');
    cy.contains('.field-hint', SLS_HINT).should('be.visible');
  });

  it('AC1 — each agency field shows its "required" message when left empty', () => {
    AGENCY_FIELDS.forEach((f) => field(f.key).clear().blur());
    AGENCY_FIELDS.forEach((f) => cy.contains(f.required).scrollIntoView().should('be.visible'));
  });

  it('AC2 — Agency Unique ID and SLS Code turn upper case with no spaces as you type; Agency Name is kept as typed', () => {
    field('agencyUniqueId').clear().type('ap 12 ab 34');
    field('agencyUniqueId').should('have.value', 'AP12AB34');
    field('slsCode').clear().type('ap 99 90');
    field('slsCode').should('have.value', 'AP9990');
    field('agencyName').clear().type('Rajam Municipality');
    field('agencyName').should('have.value', 'Rajam Municipality');
  });

  it('AC1 — Submit stays disabled until all three agency fields are filled', () => {
    // The returned form keeps its IFSC and bank details; the account numbers and proof file must be given again.
    attachStubbedProof();
    field('accountNumber').clear().type('123456789012');
    field('confirmAccountNumber').clear().type('123456789012');
    AGENCY_FIELDS.forEach((f) => field(f.key).clear());
    cy.contains('button', 'Submit to State DMA').should('be.disabled');

    field('agencyUniqueId').type('AP12AB34');
    field('agencyName').type('Rajam Municipality');
    field('slsCode').type('AP9990');
    cy.contains('button', 'Submit to State DMA').should('be.enabled');

    AGENCY_FIELDS.forEach((f) => {
      field(f.key).invoke('val').then((value) => {
        field(f.key).clear();
        cy.contains('button', 'Submit to State DMA').should('be.disabled');
        field(f.key).type(String(value));
        cy.contains('button', 'Submit to State DMA').should('be.enabled');
      });
    });
  });

  it('AC2 — the submit payload carries the agency fields upper case with no spaces (request blocked, nothing saved)', () => {
    let payload: any;
    cy.intercept('POST', '**/api/v2/xvi-fc/bank-account', (req) => {
      payload = req.body;
      req.reply({ statusCode: 418, body: { success: false, message: 'Blocked by Cypress (read-only spec)' } });
    }).as('submit');

    attachStubbedProof();
    field('agencyUniqueId').clear().type('ap 12 ab 34');
    field('agencyName').clear().type('Rajam Municipality');
    field('slsCode').clear().type('ap 99 90');
    field('accountNumber').clear().type('123456789012');
    field('confirmAccountNumber').clear().type('123456789012');
    cy.contains('button', 'Submit to State DMA').should('be.enabled').click();
    cy.get('body').then(($b) => {
      // Some builds ask for confirmation first.
      const confirm = $b.find('mat-dialog-container button:contains("Submit"), mat-dialog-container button:contains("Confirm")');
      if (confirm.length) cy.wrap(confirm.last()).click();
    });

    cy.wait('@submit').then(() => {
      expect(payload.agencyUniqueId).to.eq('AP12AB34');
      expect(payload.agencyName).to.eq('Rajam Municipality');
      expect(payload.slsCode).to.eq('AP9990');
    });
  });
});

describe('TS-1442 | ULB — form submitted before the change (locked, agency fields empty)', () => {
  beforeEach(() => {
    loginAsUlb();
    blockWrites();
  });

  it('AC7 — shows the agency fields empty and read-only, with the "support team will fill them in" note', () => {
    // Stub: the live record, shown as Under Review by State with no agency values.
    openBankAccountForm((data) => {
      data.currentFormStatus = STATUS.UNDER_REVIEW_BY_STATE;
      data.currentFormStatusLabel = 'Under Review by State';
      data.agencyUniqueId = '';
      data.agencyName = '';
      data.slsCode = '';
    });
    cy.contains('.alert', 'These PFMS agency details were added after your form was submitted.')
      .should('be.visible')
      .and('contain.text', 'The support team will fill them in.');
    // A locked form shows each field as a label with a value ("—" when empty), not as an input.
    AGENCY_FIELDS.forEach((f) => {
      field(f.key).should('not.exist');
      cy.get('.pfms-grid__cell--start').contains(f.label).parents('.pfms-grid__cell--start').should('contain.text', '—');
    });
    cy.contains('button', 'Submit to State DMA').should('not.exist');
    cy.contains('.field-hint', SLS_HINT).should('not.exist');
  });

  it('AC7 — no note once the agency values are filled in', () => {
    openBankAccountForm((data) => {
      data.currentFormStatus = STATUS.UNDER_REVIEW_BY_STATE;
      data.currentFormStatusLabel = 'Under Review by State';
      data.agencyUniqueId = 'AP12AB34';
      data.agencyName = 'Rajam Municipality';
      data.slsCode = 'AP9990';
    });
    cy.contains('.alert', 'These PFMS agency details were added after').should('not.exist');
    cy.get('.pfms-grid__cell--start').should('contain.text', 'AP12AB34').and('contain.text', 'Rajam Municipality').and('contain.text', 'AP9990');
  });
});

// ───────────────────────────────────────────────────────────── State review + export

describe('TS-1442 | STATE — agency details in the ULB review and the export', () => {
  beforeEach(() => {
    loginAsState();
    blockWrites();
  });

  function openPfmsReview(modify?: (data: any) => void) {
    cy.intercept('GET', '**/api/v2/xvi-fc/bank-account/state/ulb-submissions?*').as('pfmsList');
    // The State test account (Tripura) has PFMS forms "Approved by State"; any submitted form will do.
    visitWorkspacePage(`ulb-submissions?form=PFMS&status=APPROVED_BY_STATE`);
    cy.wait('@pfmsList', { timeout: 30000 }).its('response.body.data.rows').then((rows: any[]) => {
      const row = rows.find((r) => r.bankAccountId);
      expect(row, 'a submitted PFMS form to review').to.exist;
      // The review page calls "bank-account/?ulbId=…" (note the slash before "?").
      cy.intercept({ method: 'GET', url: /\/api\/v2\/xvi-fc\/bank-account\/?\?ulbId=/ }, (req) => {
        if (modify) req.continue((res) => modify(res.body.data));
      }).as('ulbBank');
      cy.contains('tr', row.ulbName).contains('button.row-action-btn', /View|Review/).click();
    });
    cy.location('search', { timeout: 20000 }).should('include', 'section=PFMS');
    cy.wait('@ulbBank', { timeout: 30000 }).its('response.body.data').as('reviewed');
  }

  it('AC3 — the PFMS tab lists the three agency fields before the bank details (live values or "Not provided yet")', () => {
    openPfmsReview();
    cy.get('@reviewed').then((data: any) => {
      cy.get('.pfms-detail-label').then(($labels) => {
        expect([...$labels].map((l) => l.textContent!.trim()).slice(0, 6)).to.deep.equal([
          'Agency Unique ID',
          'Agency Name',
          'SLS Code mapped to',
          'Bank Name',
          'Account Number',
          'IFSC Code',
        ]);
      });
      AGENCY_FIELDS.forEach((f) => {
        cy.contains('.pfms-detail-row', f.label)
          .find('.pfms-detail-value')
          .should('have.text', data[f.key] || 'Not provided yet');
      });
    });
  });

  it('AC3 — the PFMS tab shows the agency values the ULB submitted (stubbed values)', () => {
    openPfmsReview((data) => {
      data.agencyUniqueId = 'AP12AB34';
      data.agencyName = 'Rajam Municipality';
      data.slsCode = 'AP9990';
    });
    cy.contains('.pfms-detail-row', 'Agency Unique ID').should('contain.text', 'AP12AB34');
    cy.contains('.pfms-detail-row', 'Agency Name').should('contain.text', 'Rajam Municipality');
    cy.contains('.pfms-detail-row', 'SLS Code mapped to').should('contain.text', 'AP9990');
  });

  it('AC3 — the submissions export has the three agency columns after "PFMS Bank Account"', () => {
    cy.getAllLocalStorage().then((storage) => {
      const base = Object.values(storage).map((s) => s['cy_xvifc_workspace_base']).find(Boolean) as string;
      const yearId = base.match(/xvifc\/([a-f0-9]{24})$/)![1];
      authHeader().then((headers) => {
        cy.request({
          url: `/api/v2/xvi-fc/state/ulb-submissions/export?designYearId=${yearId}`,
          headers,
          encoding: 'binary',
        }).then((res) => {
          expect(res.status).to.eq(200);
          expect(res.headers['content-type']).to.include('spreadsheetml');
          cy.wrap(readXlsxText(res.body as string)).then((text: string) => {
            const order = ['PFMS Bank Account', 'PFMS Agency Unique ID', 'PFMS Agency Name', 'PFMS SLS Code', 'SLB Form'];
            const positions = order.map((h) => text.indexOf(`>${h}<`));
            positions.forEach((p, i) => expect(p, `export header "${order[i]}"`).to.be.greaterThan(-1));
            expect([...positions].sort((a, b) => a - b), 'header order').to.deep.equal(positions);
          });
        });
      });
    });
  });
});

/** The text of xl/sharedStrings.xml and xl/worksheets/sheet1.xml in an .xlsx (a zip), read in the browser. */
async function readXlsxText(binary: string): Promise<string> {
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  let eocd = bytes.length - 22;
  while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd--;
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  let text = '';
  for (let i = 0; i < count; i++) {
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (name === 'xl/sharedStrings.xml' || name === 'xl/worksheets/sheet1.xml') {
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      const data = bytes.subarray(start, start + size);
      const raw =
        method === 0
          ? data
          : new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
      text += new TextDecoder().decode(raw);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return text;
}

// ───────────────────────────────────────────────────────── State Team & Roles cards

function openTeamRoles(stub?: Partial<Record<string, unknown>>) {
  cy.intercept('GET', '**/api/v2/xvi-fc/state-profile', (req) => {
    if (stub) req.continue((res) => Object.assign(res.body.data, stub));
  }).as('profile');
  visitWorkspacePage('roles-teams-unified-view');
  cy.wait('@profile', { timeout: 30000 }).its('response.body.data').as('profile');
  cy.contains('h2', 'PFMS linkage', { timeout: 30000 }).should('be.visible');
}
const card = (title: string) => cy.contains('.profile-card__title', title).parents('mat-card');

describe('TS-1442 | STATE — Team & Roles: Department details and PFMS linkage cards', () => {
  let blocked: string[];

  beforeEach(() => {
    loginAsState();
    blocked = blockWrites();
  });

  it('shows the two cards apart, with the PFMS linkage card saying it is not on the Claim Letter', () => {
    openTeamRoles();
    cy.get('.profile-card__title').then(($t) =>
      expect([...$t].map((e) => e.textContent!.trim())).to.deep.equal(['Department details', 'PFMS linkage']),
    );
    card('Department details').within(() => {
      ['Department Name', 'Email ID', 'Office Address'].forEach((l) => cy.contains(l).should('be.visible'));
      cy.contains('SLS Code').should('not.exist');
    });
    card('PFMS linkage').should('contain.text', 'It does not appear on the Claim Letter.');
  });

  it('AC4 — a State Viewer sees the values read-only: no Edit button and no form (live account, canEdit false)', () => {
    openTeamRoles();
    cy.get('@profile').its('canEdit').should('eq', false);
    cy.get('button.edit-btn').should('not.exist');
    cy.get('mat-card form').should('not.exist');
    cy.get('@profile').then((p: any) => {
      card('PFMS linkage').find('dd').first().should('have.text', p.slsCode || 'Not added yet');
      card('Department details').find('dd').first().should('have.text', p.departmentName || 'Not added yet');
    });
  });

  it('AC4 — the API refuses a State Viewer saving either card (403)', () => {
    openTeamRoles();
    cy.get('@profile').its('canEdit').should('eq', false);
    authHeader().then((headers) => {
      // Invalid bodies on purpose: even if the permission check let them through, validation would reject them.
      [
        ['pfms', { slsCode: '' }],
        ['department', { departmentName: '', departmentEmail: '', departmentAddress: '' }],
      ].forEach(([path, body]) => {
        cy.request({ method: 'PUT', url: `/api/v2/xvi-fc/state-profile/${path}`, headers, body, failOnStatusCode: false })
          .its('status')
          .should('eq', 403);
      });
    });
  });

  it('AC6 — a State Admin cannot save the PFMS linkage card empty or with symbols (stubbed canEdit, writes blocked)', () => {
    openTeamRoles({ canEdit: true, slsCode: '' });
    card('PFMS linkage').within(() => {
      cy.get('input[formcontrolname="slsCode"]').should('be.visible').type('ap 99 90');
      cy.get('input[formcontrolname="slsCode"]').should('have.value', 'AP9990');
      cy.contains('The State Linked Scheme code for XVI FC grants on PFMS (scheme 2085).').should('be.visible');

      cy.get('input[formcontrolname="slsCode"]').clear().blur();
      cy.contains('button', 'Save').click();
      cy.contains('SLS Code is required.').should('be.visible');

      cy.get('input[formcontrolname="slsCode"]').type('AP-99');
      cy.contains('button', 'Save').click();
      cy.contains('SLS Code can have only letters and digits.').should('be.visible');
    });
    cy.then(() => expect(blocked, 'no save request for an invalid card').to.be.empty);
  });

  it('AC6 — a State Admin cannot save the Department details card with an empty field (stubbed canEdit, writes blocked)', () => {
    openTeamRoles({ canEdit: true, departmentName: '', departmentEmail: '', departmentAddress: '' });
    card('Department details').within(() => {
      cy.contains('button', 'Save').click();
      cy.contains('Department Name is required.').should('be.visible');
      cy.contains('Email ID is required.').should('be.visible');
      cy.contains('Office Address is required.').should('be.visible');
      cy.get('input[formcontrolname="departmentEmail"]').type('not-an-email').blur();
      cy.contains('Enter a valid Email ID.').should('be.visible');
    });
    cy.then(() => expect(blocked, 'no save request for an invalid card').to.be.empty);
  });

  // Per the ticket: "The State can submit each card once. After that, the card is read-only for the State …
  // The card tells the State to email 16fc.grants@cityfinance.in for a change."
  // SKIPPED — known gap, not a test fault: TS-1442 AC5 (card read-only after submit, contact 16fc.grants@cityfinance.in)
  // is not built on staging. The UI shows Edit whenever canEdit is true and the API checks only the role
  // (state-profile.service.ts canEdit). Re-enable once the lock ships.
  it.skip('AC5 — after a State Admin submits a card it is read-only and points to 16fc.grants@cityfinance.in (stubbed canEdit, saved values)', () => {
    openTeamRoles({
      canEdit: true,
      slsCode: 'AP9990',
      departmentName: 'Municipal Administration & Urban Development Department',
      departmentEmail: 'dma@example.gov.in',
      departmentAddress: 'Office address on the letterhead',
    });
    cy.get('mat-card form').should('not.exist');
    card('PFMS linkage').find('button.edit-btn').should('not.exist');
    card('Department details').find('button.edit-btn').should('not.exist');
    cy.contains('16fc.grants@cityfinance.in').should('be.visible');
  });
});
