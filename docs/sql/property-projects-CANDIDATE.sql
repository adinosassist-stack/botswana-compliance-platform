-- Source candidate only: no remote application or activation.
-- Requires canonical quotation tables and existing sealed audit infrastructure.
CREATE TABLE property_proposal_decisions (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 quote_id TEXT NOT NULL, quote_revision INTEGER NOT NULL CHECK(quote_revision>0),
 total_minor INTEGER NOT NULL CHECK(total_minor>0),
 quote_digest TEXT NOT NULL CHECK(length(quote_digest)=64 AND quote_digest NOT GLOB '*[^0-9a-f]*'),
 status TEXT NOT NULL CHECK(status='accepted'),
 evidence_ref TEXT NOT NULL CHECK(length(evidence_ref) BETWEEN 1 AND 90),
 confirmed_by TEXT NOT NULL, confirmed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(tenant_id,quote_id,quote_revision),
 FOREIGN KEY(tenant_id,quote_id) REFERENCES quotation_commercial_documents(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE property_projects (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 id TEXT NOT NULL, quote_id TEXT NOT NULL, quote_revision INTEGER NOT NULL,
 total_minor INTEGER NOT NULL CHECK(total_minor>0),
 status TEXT NOT NULL DEFAULT 'planned' CHECK(status IN ('planned','active','on_hold','practical_completion','closed','cancelled')),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(tenant_id,id), UNIQUE(tenant_id,quote_id,quote_revision),
 FOREIGN KEY(tenant_id,quote_id,quote_revision) REFERENCES property_proposal_decisions(tenant_id,quote_id,quote_revision) ON DELETE CASCADE
);
CREATE TRIGGER property_decision_immutable BEFORE UPDATE ON property_proposal_decisions
 BEGIN SELECT RAISE(ABORT,'property_decision_immutable'); END;
CREATE TRIGGER property_decision_no_delete BEFORE DELETE ON property_proposal_decisions
 WHEN EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id)
 BEGIN SELECT RAISE(ABORT,'property_decision_immutable'); END;
CREATE TRIGGER property_project_source_immutable BEFORE UPDATE OF tenant_id,id,quote_id,quote_revision,total_minor,created_by,created_at ON property_projects
 BEGIN SELECT RAISE(ABORT,'property_project_source_immutable'); END;
CREATE TRIGGER property_project_no_delete BEFORE DELETE ON property_projects
 WHEN EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id)
 BEGIN SELECT RAISE(ABORT,'property_project_source_immutable'); END;

-- Immutable operational history. No parallel employee, finance or audit records.
CREATE TABLE property_project_schedule_revisions (
 tenant_id TEXT NOT NULL, project_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 project_revision INTEGER NOT NULL CHECK(project_revision>0),
 tasks_json TEXT NOT NULL CHECK(json_valid(tasks_json) AND json_type(tasks_json)='array'),
 content_digest TEXT NOT NULL CHECK(length(content_digest)=64 AND content_digest NOT GLOB '*[^0-9a-f]*'),
 created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(tenant_id,project_id,revision),
 FOREIGN KEY(tenant_id,project_id) REFERENCES property_projects(tenant_id,id) ON DELETE CASCADE
);
CREATE TABLE property_project_diary_entries (
 tenant_id TEXT NOT NULL, project_id TEXT NOT NULL, id TEXT NOT NULL,
 diary_date TEXT NOT NULL, progress INTEGER NOT NULL CHECK(progress BETWEEN 0 AND 100),
 notes TEXT NOT NULL CHECK(length(notes) BETWEEN 1 AND 4000),
 content_digest TEXT NOT NULL CHECK(length(content_digest)=64 AND content_digest NOT GLOB '*[^0-9a-f]*'),
 created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(tenant_id,project_id,id),
 FOREIGN KEY(tenant_id,project_id) REFERENCES property_projects(tenant_id,id) ON DELETE CASCADE
);
CREATE TRIGGER property_schedule_immutable BEFORE UPDATE ON property_project_schedule_revisions
 BEGIN SELECT RAISE(ABORT,'property_schedule_immutable'); END;
CREATE TRIGGER property_schedule_no_delete BEFORE DELETE ON property_project_schedule_revisions
 WHEN EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id)
 BEGIN SELECT RAISE(ABORT,'property_schedule_immutable'); END;
CREATE TRIGGER property_diary_immutable BEFORE UPDATE ON property_project_diary_entries
 BEGIN SELECT RAISE(ABORT,'property_diary_immutable'); END;
CREATE TRIGGER property_diary_no_delete BEFORE DELETE ON property_project_diary_entries
 WHEN EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id)
 BEGIN SELECT RAISE(ABORT,'property_diary_immutable'); END;

-- Working estimates are separate from the canonical customer-issued quotation.
CREATE TABLE property_estimate_revisions (
 tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
 estimate_id TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
 content_json TEXT NOT NULL CHECK(json_valid(content_json) AND json_type(content_json)='object'),
 total_minor INTEGER NOT NULL CHECK(total_minor>=0),
 content_digest TEXT NOT NULL CHECK(length(content_digest)=64 AND content_digest NOT GLOB '*[^0-9a-f]*'),
 created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(tenant_id,estimate_id,revision)
);
CREATE TABLE property_estimate_quote_links (
 tenant_id TEXT NOT NULL, estimate_id TEXT NOT NULL, estimate_revision INTEGER NOT NULL,
 quote_id TEXT NOT NULL, quote_revision INTEGER NOT NULL CHECK(quote_revision>0),
 quote_digest TEXT NOT NULL CHECK(length(quote_digest)=64 AND quote_digest NOT GLOB '*[^0-9a-f]*'),
 created_by TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(tenant_id,estimate_id,estimate_revision), UNIQUE(tenant_id,quote_id,quote_revision),
 FOREIGN KEY(tenant_id,estimate_id,estimate_revision) REFERENCES property_estimate_revisions(tenant_id,estimate_id,revision) ON DELETE CASCADE,
 FOREIGN KEY(tenant_id,quote_id) REFERENCES quotation_commercial_documents(tenant_id,id) ON DELETE CASCADE
);
CREATE TRIGGER property_estimate_immutable BEFORE UPDATE ON property_estimate_revisions
 BEGIN SELECT RAISE(ABORT,'property_estimate_immutable'); END;
CREATE TRIGGER property_estimate_no_delete BEFORE DELETE ON property_estimate_revisions
 WHEN EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id)
 BEGIN SELECT RAISE(ABORT,'property_estimate_immutable'); END;
CREATE TRIGGER property_estimate_link_immutable BEFORE UPDATE ON property_estimate_quote_links
 BEGIN SELECT RAISE(ABORT,'property_estimate_link_immutable'); END;
CREATE TRIGGER property_estimate_link_no_delete BEFORE DELETE ON property_estimate_quote_links
 WHEN EXISTS(SELECT 1 FROM tenants WHERE id=OLD.tenant_id)
 BEGIN SELECT RAISE(ABORT,'property_estimate_link_immutable'); END;
