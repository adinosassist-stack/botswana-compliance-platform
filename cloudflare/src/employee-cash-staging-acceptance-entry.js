import { WorkflowEntrypoint } from "cloudflare:workers";
import { createEmployeeFixtureIdentity, removeEmployeeFixtures, runWithEmployeeCashFixtures, seedEmployeeFixtures } from "./employee-cash-staging-fixtures.js";

import { runEmployeeOwnerStagingAcceptance } from "./employee-owner-staging-acceptance.js";

export class EmployeeCashAcceptance extends WorkflowEntrypoint {
  async run(event, step) {
    if (event.payload?.browserFixture === true) {
      try {
        return await this.runBrowserFixture(event, step);
      } catch {
        throw Error("Private browser fixture setup or cleanup failed");
      }
    }
    const ownerDaily = event.payload?.ownerDaily === true;
    return step.do("Verify isolated Employee Cash", { retries: { limit: 0, delay: "1 second" }, timeout: ownerDaily ? "4 minutes" : "2 minutes" }, async () => {
      try {
        return await runWithEmployeeCashFixtures(this.env, { reporting: event.payload?.reporting === true, ownerDaily });
      } catch (error) {
        const message = error?.message ?? "";
        const safe = /^Employee Cash staging check failed: [\w /\-[\]]{1,140}$/.test(message);
        throw new Error(safe ? message : "Employee Cash staging acceptance or cleanup failed");
      }
    });
  }
  async runBrowserFixture(event, step) {
    const tenantId = event.payload?.tenantId;
    // The operator retains the raw synthetic link locally; workflow inputs contain only its SHA-256 digest.
    const reportingLinkHash = event.payload?.reportingLinkHash;
    if (reportingLinkHash !== undefined && !/^[a-f0-9]{64}$/.test(reportingLinkHash)) throw Error("Invalid browser reporting-link digest");
    const ownerPassword = this.env.STAFF_BROWSER_QA_OWNER_PASSWORD;
    const employeePassword = this.env.STAFF_BROWSER_QA_EMPLOYEE_PASSWORD;
    if (this.env.STAFF_BROWSER_QA_FIXTURE_ENABLED !== "true" ||
        !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(tenantId ?? "") ||
        !/^[a-f0-9]{48}$/.test(ownerPassword ?? "") ||
        !/^[a-f0-9]{48}$/.test(employeePassword ?? "") ||
        ownerPassword === employeePassword) throw Error("Browser fixture is not configured");

    const mode = { reporting: true, ownerDaily: true };
    const once = { retries: { limit: 0, delay: "1 second" }, timeout: "4 minutes" };
    const identity = await step.do("Allocate browser fixture identity", once, () =>
      createEmployeeFixtureIdentity({ ...mode, browserTenantId: tenantId }));
    const seed = await step.do("Seed browser fixture accounts", once, async () => {
      await seedEmployeeFixtures(this.env, identity, { ...mode, ownerPassword, employeePassword, reportingLinkHash });
      return true;
    });
    if (!seed) throw Error("Browser fixture seed unverified");
    try {
      await step.do("Enroll synthetic browser Employee", once, async () => {
        // Only the tested owner and Employee passwords are stable across browser sessions.
        // The isolation control owner is not used during browser enrollment.
        await runEmployeeOwnerStagingAcceptance(this.env.EMPLOYEE_CASH_STAGING, {
          owner: { ...identity.manager, password: ownerPassword },
          otherOwner: identity.otherManager,
          employee: { ...identity.employee, password: employeePassword },
          reportLocation: identity.reportLocation,
          enrollmentOnly: true,
        });
      });
      await step.sleep("Private browser testing window", "10 minutes");
    } finally {
      const cleanup = { retries: { limit: 2, delay: "5 seconds" }, timeout: "4 minutes" };
      await step.do("Remove browser fixtures and verify cleanup", cleanup, async () => {
        await removeEmployeeFixtures(this.env, identity, mode);
      });
    }
    return { browserWindowClosed: true, syntheticCleanup: true };
  }
}

export default {};
