# Vendor production tenant lifecycle — review only

Release 746 does not include Vendor. The current private POP staging rehearsal uses an unchanged, separately qualified draft. Do not apply this file to POP staging or production. This additive production-compatible candidate is intended for the existing Vendor release batch, not a standalone deployment.

## Evidence
- The exact 746 canonical definitions for memberships, locations, finance customers and invoices (also identical on main d5b88baa7a97febd6f886b58eec49be634802e78) support the Vendor candidate stock projection.
- The existing Vendor phase-0 draft deliberately requires purge qualification. The three Vendor tables lack tenant cascade ownership; the existing non-cascade tenant-purge list does not include them. In a synthetic two-tenant SQLite database, deleting the first tenant leaves all three Vendor rows.
- Add only tenant foreign keys with ON DELETE CASCADE to all three new tables. Existing stock, event scope, actor and invoice guards, unique request keys and triggers are otherwise identical. An exact-schema local regression checks target deletion, control isolation, rollback, stock, foreign-key integrity and owner/location scope.
- Tenant lifecycle policy, held/pending deletion workflows, large batches, D1 actual behavior and protected recovery still require review. The local test is not hosted proof or evidence of schema application.

## Gate
Keep current invitation replacement/rehearsal and existing staging SQL unchanged. Before production: qualify interactive checkout, exact production-compatible D1 schema and recovery, legal hold and tenant lifecycle behavior in actual Worker/D1 test path, run existing tenant purge audit against the approved final schema, independent thusico review, separate owner schema and deployment approvals, BF-07 and rollback. No existing customer data, resources, schema or flags are changed by this source-only draft. Rollback must preserve Vendor records if later created; do not drop populated tables.
