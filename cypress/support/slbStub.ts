/**
 * Makes the ULB SLB form editable in the browser, whatever its real status on staging.
 *
 * The shared test ULB's SLB moves through review (Approved by State in Dec 2026). Once it is
 * past "In Progress", GET xvi-fc/ulb/slb/{ulbId}/{yearId} returns permissions.canEdit false and
 * every indicator renders as read-only text, so field-level checks have nothing to type into.
 * This rewrites only that response: status "In Progress", ULB may edit and submit. Nothing is
 * saved — the specs using it never click "Save as Draft" or "Submit to State DMA".
 */
export function stubEditableSlb() {
  cy.intercept('GET', '**/api/v2/xvi-fc/ulb/slb/*/*', (req) => {
    req.continue((res) => {
      const data = res.body?.data;
      if (!data) return;
      data.currentFormStatus = 2; // IN_PROGRESS
      data.currentFormStatusLabel = 'In Progress';
      data.returnInfo = null;
      data.permissions = { ...(data.permissions || {}), canView: true, canEdit: true, canFinalSubmit: true };
    });
  }).as('slbForm');
}
