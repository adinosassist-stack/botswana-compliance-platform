# Quotation and invoice workspace design

Research checked 7 December 2026. Owner requirement: keep quotations and invoices inside the existing Thebe Desk workspace, including the left navigation, and improve document editing and Android sharing.

## Primary references and decisions

| Reference | Relevant documented behavior | Application to Thebe |
| --- | --- | --- |
| [Zoho Invoice: creating invoices](https://www.zoho.com/in/invoice/help/invoice/new-invoice.html) | Quotes and invoices are accessed from the left sidebar. Document customization is available from the invoice creation page. | Open the editor in the existing workspace view. Retain navigation and draft state while moving between workspace sections. |
| [Houzz Pro: create an estimate](https://pro.houzz.com/pro-help/r/how-to-create-an-estimate-in-minutes) | Estimates can be prepared from templates or existing items, reviewed in Preview, and sent from edit or preview mode. Printing and downloading are additional actions. | Keep Edit, Terms and Preview controls together. Use one primary Send action for an issued document, with secondary PDF and revision actions in a disclosure. |
| [Xero: invoicing](https://www.xero.com/uk/accounting-software/send-invoices/) | Quote-to-invoice conversion carries existing details into an invoice within the accounting product. | Preserve the existing conversion path, customer linkage, canonical Finance issuance, amounts and duplicate protection. Make an existing invoice recoverable after a conflicting retry. |
| [Zoho Invoice: managing quotes](https://www.zoho.com/in/invoice/help/estimate/managing-estimates.html) | Quote management provides filtering and sorting by fields such as document number, customer and date. | Add quotation/invoice filters and local search across the latest 100 tenant documents. Display reference, customer, amount and actual draft/issued state. |
| [W3C Web Share](https://www.w3.org/TR/web-share/) | Sharing files requires a supported share payload and transient user activation. | Prepare and validate the PDF before the final Share PDF tap. Send an in-memory File to the native share interface; manual device download is a fallback. |

These references inform layout and interaction choices. They do not establish Thebe feature availability, regulatory approval, or WhatsApp delivery.

## Layout

- Keep the existing charcoal workspace navigation. Create the optional quotation section after the existing protected capability check succeeds, and mount the existing commercial editor in that main-content section. The fixed core-view inventory and existing bundle limits remain unchanged.
- Show the document kind, reference/status and one context-sensitive primary action: Save draft, Issue document or Send.
- Place document type, search, document selection, New quotation and Open saved in a compact toolbar.
- Keep conversion and other document actions collapsed until requested. Keep bank settings and payment schedules available in the existing summary.
- Use a white editor with flat blue app controls. Preserve the document template's own colors and legal wording in preview and PDF.
- Size the editor and totals panel according to available content width, accounting for the workspace sidebar. Stack the summary on narrower screens. Keep the mobile total above the existing bottom navigation.
- Hide workspace navigation and controls when printing. Retain exactly two A4 document pages.

## State and authorization

- The same mounted editor survives navigation to another workspace section and back. This preserves unsaved form values in memory.
- Revoke and destroy the editor when the workspace is concealed, authorization is withdrawn, or its authenticated scope changes. Reject late responses from an earlier scope.
- Use the existing protected route for capability discovery and recheck authorization when opening the embedded editor. Returned HTML is inspected for the established capability marker, never inserted or executed.
- Existing production document links redirect an authorized browser navigation into `/app/?view=quotations`. Capability fetches and the private standalone acceptance harness retain their existing behavior.
- Retain owner/tenant checks, CSRF enforcement, immutable issued documents, canonical Finance integration and protected release controls.

## Validation and remaining acceptance

Tests exercise sidebar navigation without leaving the workspace, draft retention, authorization denial, concurrent mounting, late-scope disposal, document filtering, content reflow from 320 to 1440 pixels, two-page printing, conversion, PDF preparation and sharing boundaries.

Browser tests use synthetic sessions/data and a simulated native-share boundary. Authenticated production visual acceptance and physical Android WhatsApp attachment/delivery checks remain separate release evidence.
