# Thebe Desk AI document exports — implementation contract

Status: structured AI document authoring is implemented as a separately gated, default-off candidate in the General AI route. It returns validated editable document data and supports same-page revisions from the previous draft. The export endpoint remains unregistered and disabled; no hosted download capability or production activation is claimed.

## Product
In authenticated AI Dock, offer a single Export control after generated responses: Word (.docx), PDF (.pdf), PowerPoint (.pptx). Users request reports, letters, research briefs and proposals in normal conversation; do not add preset question buttons. The authoring candidate uses a strict JSON schema and preserves the previous draft during same-page revisions. The current UI edits document sections in memory; it does not yet persist the structured document across reloads. Preserve only validated research citations. Offer progress, cancel, retry and a download when ready.

## Output fidelity
Render genuine editable DOCX and PPTX, and PDF with selectable text. Include Thebe Desk or tenant branding, headings, tables, page numbers, references, and layouts suited to the document type. PPTX slides should contain editable text/shapes with 16:9 layout and overflow checks. Formal letters need recipient/date/subject/signature fields. Research must retain source links and retrieval dates, never fabricate citations. Support Botswana pula, Unicode and locale-specific formatting. The current PDF renderer still uses Standard Helvetica and rejects non-ASCII characters rather than corrupting them; licensed Unicode font integration remains a blocker.

## Trusted API and worker
Proposed POST /api/ai/exports {conversationId,messageId,format,documentType,options} -> tenant-scoped job ID. GET /api/ai/exports/:id -> status. GET /api/ai/exports/:id/download -> authorized, short-lived attachment. The server, not the client, resolves identity and tenant; bind immutable message/content hash, format and options to the job. Use idempotency and bounded background rendering, not long-running synchronous HTTP. Store results privately with expiration and deletion.

## Security
Default-off flag. Authenticate every status and download request; reject cross-tenant access. Limit sizes, pages, slides, quotas and render duration. Sanitize filenames and links; escape untrusted HTML and prevent external network/template fetches. Restrict and scan embedded attachments. Audit export requests and downloads without logging document content. Correct MIME and Content-Disposition headers; never expose a public storage URL.

## Acceptance criteria
1. DOCX opens editable in Word/LibreOffice; PPTX opens editable in PowerPoint/LibreOffice; PDF text is selectable.
2. Citations survive research exports and unknown sources are disclosed.
3. Tenant isolation, expired links, malformed options, injection, remote fetch attempts, quotas and file retention are tested.
4. Keyboard/mobile accessible Export UI and reliable failed-job retry.
5. Large tables, long text, Unicode, pula currency, page breaks and slide overflow pass visual QA.
6. Exact-head CI, independent security review, deployment and rollback evidence precede activation.

No employee autonomous workflow, regulatory filing, payroll or external messaging permissions are granted by document export.

## Current implementation boundary
- The AI document authoring feature has a separate `THEBE_GENERAL_AI_DOCUMENTS_ENABLED` gate. Production Wrangler configuration sets it to `false`.
- The client retains the previous structured draft only in the active page session and sends it with bounded conversation history for iterative edits. Reload persistence is not implemented; do not call this full conversation/document persistence acceptance.
- The private export service, D1/R2 adapters and renderer remain unmounted. The server-side renderer dependencies and licensed Unicode font are not approved for production use.
- Image generation is not part of this change. It needs a separately cost-bounded provider path and safe private artifact handling before being attached to documents.
