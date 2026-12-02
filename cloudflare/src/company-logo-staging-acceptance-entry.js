import { WorkflowEntrypoint } from "cloudflare:workers";
import { verifyPrivateCompanyLogoStorage } from "./company-logo-staging-acceptance.js";

export class CompanyLogoAcceptance extends WorkflowEntrypoint {
  async run(_event, step) {
    return step.do("Verify isolated logo persistence and cleanup", {
      retries: { limit: 0, delay: "1 second" },
      timeout: "2 minutes",
    }, async () => {
      try {
        return await verifyPrivateCompanyLogoStorage(this.env);
      } catch {
        throw new Error("Private Company Logo storage acceptance or cleanup failed");
      }
    });
  }
}

export default {};
