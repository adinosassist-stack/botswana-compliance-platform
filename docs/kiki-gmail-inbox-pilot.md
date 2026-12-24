# Kiki | private Gmail customer follow-up pilot

## Scope
A source-only provider read boundary for Lovely Tombstones. It is not mounted in an application route, has no OAuth credentials, and has no sender. The host must supply server-authenticated owner identity, tenant-specific consent lookup, revision-bound token vault and an explicit fetch capability.

Start with one isolated pilot Gmail mailbox and one user-created Kiki Pilot label. The reader uses only the Gmail metadata grant, verifies the authorized mailbox and label, and inspects at most ten unread inbox threads per explicit scan. It does not read message bodies, access attachments, change labels, mark mail as read, store history, call a model, send or generate replies. Metadata in each returned review candidate is untrusted; From does not establish customer ownership. Newer native replies, missing label, old messages, autoresponses and ambiguous ordering are held. Every result is review-only.

## Next acceptance gates
1. Separately approve a private OAuth test mailbox, exact label and limited test session. Confirm restricted-scope Google OAuth verification and data-handling requirements before connecting any real mailbox.
2. Bind the server's authenticated owner, revocable consent record and credential vault to the reader, then run a synthetic inbound message and native-reply suppression rehearsal. No historical import.
3. Add an explicitly requested selected message body read separately under the necessary Gmail read grant, with restricted-scope compliance and no implicit broad grant. Validate customer address against trusted records; owner chooses the issued quotation and confirms exact recipient, PDF version and draft.
4. Add a separate sending grant and durable atomic approval/claim mechanism; no automatic sends. Test one synthetic Gmail delivery and one isolated WhatsApp Business number, signed webhook verification, native-reply suppression, approved templates when required, delivery evidence and unknown-outcome reconciliation. Shared Lovely number stays untouched.

Independent review before any mounted route, OAuth client, secret, schema, provider connection, sending or deployment. Release 735 and existing production remain out of scope.

## Provider references
- [Gmail scopes and verification](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Gmail profile](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users/getProfile)
- [Gmail labels.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/get)
- [Gmail threads.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/list)
- [Gmail threads.get](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.threads/get)

Run `node --test tests/kiki-gmail-inbox-reader.test.mjs`. Tests use a fake transport exclusively. They do not verify Google sign-in, live provider payloads, a signed-in application, OAuth verification, or delivery.
