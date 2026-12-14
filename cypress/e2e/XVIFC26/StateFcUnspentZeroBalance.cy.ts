/**
 * XVI-FC Grant Portal — STATE FC Unspent: Previous FC Unspent Balance may be 0 (TS-1460).
 * cf-nest-api-v2 40eb3bd (PR #402): @Min(0) on previousFcUnspentBalance; formjson (formId 25) min rule 0.
 * Unspent Amount still needs >= 1.
 *
 * Three layers, all read-only:
 *  1. Form config: the GET returns min 0 / "cannot be negative" for the previous balance, min 1 for Unspent Amount.
 *  2. Screen: the row inputs are validated from that config. The GET is stubbed as editable (permissions only)
 *     so the inputs render even while the real form is locked; every write is blocked.
 *  3. API: the body is validated before the service runs. While the form is locked, a body with 0 gets past
 *     validation and is refused for the form's status (nothing saved), and a body with -1 is refused by
 *     validation. Only runs while the form is locked, so nothing can be saved.
 */
import { blockWrites, loginAsState, visitStatePage } from '../../support/xvifcSession';

export {};

let blockedWrites: string[] = [];
let form: any = null;
let formUrl = '';

function open(stubEditable: boolean) {
  cy.intercept('GET', /\/api\/v2\/xvi-fc\/state\/fc-unspent-declaration\/[a-f0-9]{24}\/[a-f0-9]{24}$/, (req) => {
    req.continue((res) => {
      formUrl = req.url;
      form = JSON.parse(JSON.stringify(res.body.data));
      if (stubEditable) {
        res.body.data.permissions = { canView: true, canEdit: true, canSaveDraft: true, canFinalSubmit: true };
      }
    });
  }).as('form');
  visitStatePage('fc-unspent-declaration');
  cy.wait('@form', { timeout: 60000 });
}

function field(key: string): any {
  const find = (o: any): any => {
    if (!o || typeof o !== 'object') return null;
    if (o.key === key && Array.isArray(o.validations)) return o;
    for (const v of Object.values(o)) { const f = find(v); if (f) return f; }
    return null;
  };
  return find(form);
}

function rule(f: any, name: string) {
  return f.validations.find((v: any) => v.name === name);
}

beforeEach(() => {
  loginAsState();
  blockedWrites = blockWrites();
});

afterEach(() => {
  expect(blockedWrites, 'writes attempted by a read-only test').to.be.empty;
});

describe('XVI-FC Grant | STATE — FC Unspent: Previous FC Unspent Balance accepts 0 (TS-1460)', () => {
  it('the form config allows 0 for the previous balance and still needs >= 1 for Unspent Amount', () => {
    open(false);
    cy.then(() => {
      const prev = field('previousFcUnspentBalance');
      const unspent = field('unspentAmount');
      cy.writeFile('cypress/tmp/ts1460-fields.json', { prev, unspent });
      expect(prev.label).to.eq('Previous FC Unspent Balance');
      expect(rule(prev, 'min')).to.deep.include({ validator: 0, message: 'Previous FC unspent balance cannot be negative.' });
      expect(rule(prev, 'required'), 'still required').to.exist;
      expect(rule(prev, 'decimal')?.validator, 'whole rupees').to.eq(0);
      expect(rule(unspent, 'min')?.validator, 'Unspent Amount min').to.eq(1);
    });
  });

  it('on screen: 0 is accepted, -1 shows "cannot be negative", and Unspent Amount 0 is still refused', () => {
    open(true);
    cy.get('[data-cy="isFcUnspent-yes-test"] input[type="radio"]').check({ force: true });
    cy.intercept('GET', '**/fc-unspent-declaration/*/*/ulb-options*').as('options');
    cy.contains('button', 'Add ULB').click();
    cy.wait('@options', { timeout: 60000 });
    cy.get('[data-cy="ulb-picker-row"]', { timeout: 30000 }).first().click();
    cy.get('[data-cy="ulb-picker-confirm"]').click();

    cy.get('[id^="fc-unspent-prev-balance-"]').last().invoke('attr', 'id').then((id) => {
      const i = String(id).split('-').pop();
      const prev = `#fc-unspent-prev-balance-${i}`;
      const amount = `#fc-unspent-amount-${i}`;
      const row = () => cy.get(prev).closest('tr');

      cy.get(amount).clear().type('5').blur();
      cy.get(prev).clear().type('0').blur();
      cy.get(prev).should('have.value', '0').and('not.have.class', 'is-invalid');
      row().find('[data-cy="fc-unspent-row-prevbalance-error-icon"]').should('not.exist');
      cy.get(amount).should('not.have.class', 'is-invalid');
      cy.screenshot('ts1460-zero-accepted', { capture: 'viewport' });

      cy.get(prev).clear().type('-1').blur();
      cy.get(prev).should('have.class', 'is-invalid');
      row().find('[data-cy="fc-unspent-row-prevbalance-error-icon"]').should('exist')
        .invoke('attr', 'ng-reflect-message').then((m) => cy.log(`tooltip: ${m}`));

      cy.get(prev).clear().type('0').blur();
      cy.get(prev).should('not.have.class', 'is-invalid');

      cy.get(amount).clear().type('0').blur();
      cy.get(amount).should('have.class', 'is-invalid');
      row().find('[data-cy="fc-unspent-row-unspentamount-error-icon"]').should('exist');
      cy.screenshot('ts1460-unspent-zero-refused', { capture: 'viewport' });
    });
  });

  it('on screen: the error tooltip for -1 reads "Previous FC unspent balance cannot be negative."', () => {
    open(true);
    cy.get('[data-cy="isFcUnspent-yes-test"] input[type="radio"]').check({ force: true });
    cy.intercept('GET', '**/fc-unspent-declaration/*/*/ulb-options*').as('options');
    cy.contains('button', 'Add ULB').click();
    cy.wait('@options', { timeout: 60000 });
    cy.get('[data-cy="ulb-picker-row"]', { timeout: 30000 }).first().click();
    cy.get('[data-cy="ulb-picker-confirm"]').click();
    cy.get('[id^="fc-unspent-prev-balance-"]').last().clear().type('-1').blur();
    cy.get('[data-cy="fc-unspent-row-prevbalance-error-icon"]').last().trigger('mouseenter').focus();
    cy.contains('.mat-mdc-tooltip, .mdc-tooltip', 'Previous FC unspent balance cannot be negative.', { timeout: 10000 })
      .should('be.visible');
  });

  it('API: 0 passes body validation, -1 and a decimal are refused, Unspent Amount 0 is refused (form locked, nothing saved)', function () {
    open(false);
    cy.then(() => {
      if (form.permissions?.canSaveDraft || form.permissions?.canEdit) {
        cy.log('The form is editable — a save would be real, so this check only runs while it is locked');
        return this.skip();
      }
      const [stateId, yearId] = formUrl.match(/[a-f0-9]{24}/g)!.slice(-2);
      cy.window().then((w) => {
        const h = { Authorization: `Bearer ${w.localStorage.getItem('cf_access_token') || w.localStorage.getItem('id_token')}` };
        cy.request({ url: `${formUrl.replace(/\/$/, '')}/ulb-options?page=1&limit=1`, headers: h, failOnStatusCode: false }).then((o) => {
          const ulbId = JSON.stringify(o.body).match(/"(?:ulbId|_id|id)":"([a-f0-9]{24})"/)?.[1] ?? '000000000000000000000000';
          const save = (row: object) => cy.request({
            method: 'POST', url: '/api/v2/xvi-fc/state/fc-unspent-declaration/save-draft', headers: h, failOnStatusCode: false,
            body: { stateId, yearId, data: { isFcUnspent: true, unspentUlbData: [{ ulbId, ...row }] } },
          });
          const results: Record<string, any> = {};
          save({ unspentAmount: 5, previousFcUnspentBalance: 0 }).then((r) => { results.zero = { s: r.status, b: r.body }; });
          save({ unspentAmount: 5, previousFcUnspentBalance: -1 }).then((r) => { results.negative = { s: r.status, b: r.body }; });
          save({ unspentAmount: 5, previousFcUnspentBalance: 1.5 }).then((r) => { results.decimal = { s: r.status, b: r.body }; });
          save({ unspentAmount: 0, previousFcUnspentBalance: 0 }).then((r) => { results.unspentZero = { s: r.status, b: r.body }; });
          cy.then(() => {
            cy.writeFile('cypress/tmp/ts1460-api.json', results);
            const mentions = (r: any, f: string) => JSON.stringify(r.b).includes(f);
            // 0: not a validation error on the field; refused only because the form is locked.
            expect(mentions(results.zero, 'previousFcUnspentBalance'), `0 refused by validation: ${JSON.stringify(results.zero.b).slice(0, 300)}`).to.eq(false);
            expect(results.zero.s, 'refused for the locked status, not saved').to.be.oneOf([400, 403, 409, 422]);
            expect([results.negative.s, mentions(results.negative, 'previousFcUnspentBalance')], '-1').to.deep.eq([400, true]);
            expect([results.decimal.s, mentions(results.decimal, 'previousFcUnspentBalance')], '1.5').to.deep.eq([400, true]);
            expect([results.unspentZero.s, mentions(results.unspentZero, 'unspentAmount')], 'Unspent Amount 0').to.deep.eq([400, true]);
          });
        });
      });
    });
    // The real form is unchanged.
    cy.then(() => {
      const plain = (o: any) => JSON.stringify(o).replace(/"(fileUrl|url|signedUrl|path)":"[^"]*"/g, "");
      const before = plain(form);
      open(false);
      cy.then(() => expect(plain(form), 'form unchanged').to.eq(before));
    });
  });
});
