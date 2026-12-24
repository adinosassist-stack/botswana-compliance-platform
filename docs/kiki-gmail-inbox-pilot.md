# Kiki | private Gmail customer follow-up pilot

## Scope
A source-only provider read boundary for Lovely Tombstones. It is not mounted in an application route, has no OAuth credentials, and has no sender. The host must supply server-authenticated owner identity, tenant-specific consent lookup, revision-bound token vault and an explicit fetch capability.

Start with one isolated pilot Gmail mailbox and one user-created Kiki Pilot label. The reader uses only the Gmail metadata grant, verifies the authorized mailbox and label, and inspects at most ten unread inbox threads per explicit scan. Metadata triage does not read message bodies, access attachments, change labels, mark mail as read, store history, call a model, send or generate replies. A separately consented, unmounted selected-body method accepts only a server-owned, short-lived owner selection bound to the current connection revision and exact message. It requires the separate restricted Gmail read-only grant and checks the latest inbound thread before and after the message read. It returns only bounded plain UTF-8 text as untrusted review material; HTML-only, attachment-only and ambiguous multipart messages are held. No attachment download or external send is implemented. Metadata in each returned review candidate is untrusted; From does not establish customer ownership. Newer native replies, missing label, old messages, autoresponses and ambiguous ordering are held. Every result is review-only.

## Next acceptance gates
1. Separately approve a private OAuth test mailbox, exact label and limited test session. Confirm restricted-scope Google OAuth verification and data-handling requirements before connecting any real mailbox.
2. Bind the server's authenticated owner, revocable consent record and credential vault to the reader, then run a synthetic inbound message and native-reply suppression rehearsal. No historical import.
3. Qualify the source-only selected-body reader with a separately approved Gmail read grant, restricted-scope compliance, a server-owned expiring selection record, and no implicit broader grant. Validate customer address against trusted records; owner chooses the issued quotation and confirms exact recipient, PDF version and draft.
4. Add a separate sending grant and durable atomic approval/claim mechanism; no automatic sends. Test one synthetic Gmail delivery and one isolated WhatsApp Business number, signed webhook verification, native-reply suppression, approved templates when required, delivery evidence and unknown-outcome reconciliation. Shared Lovely number stays untouched.

Independent review before any mounted route, OAuth client, secret, schema, provider connection, sending or deployment. Release 735 and existing production remain out of scope.

## Provider references
- [Gmail scopes and verification](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Gmail profile](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile)
- [Gmail labels.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/get)
- [Gmail threads.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/list)
- [Gmail threads.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/get)

Run `node --test tests/kiki-gmail-inbox-reader.test.mjs`. All 16 focused tests use a fake transport exclusively. They do not verify Google sign-in, live provider payloads, a signed-in application, OAuth verification, or delivery.
