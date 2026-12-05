const SLOT = "naledi-live-session";

function sameOwner(left, right) {
  return left.tenantId === right.tenantId && left.userId === right.userId;
}

// Use one private staging Durable Object storage namespace for the sandbox
// concurrency allowance. Provider calls happen outside storage transactions.
// An interrupted operation leaves the slot closed until teardown is reconciled.
export function createSandboxLeases(storage, newId = () => crypto.randomUUID()) {
  async function updateLease(id, expectedPhase, mutate) {
    return storage.transaction(async txn => {
      const current = await txn.get(SLOT);
      if (current?.id !== id || current.phase !== expectedPhase) {
        throw new Error("Naledi session reservation changed");
      }
      await mutate(txn, current);
    });
  }

  return {
    async reserve(owner, { maxDurationSeconds }) {
      if (maxDurationSeconds !== 60) throw new Error("Invalid Naledi sandbox duration");
      const id = newId();
      const reserved = await storage.transaction(async txn => {
        if (await txn.get(SLOT)) return false;
        await txn.put(SLOT, { id, owner, phase: "reserved" });
        return true;
      });
      if (!reserved) return null;

      return {
        async bind(sessionId) {
          if (typeof sessionId !== "string" || !sessionId) {
            throw new Error("Invalid Naledi provider session ID");
          }
          await updateLease(id, "reserved", (txn, current) =>
            txn.put(SLOT, { ...current, sessionId, phase: "active" }));
        },
        async release() {
          await updateLease(id, "reserved", txn => txn.delete(SLOT));
        },
      };
    },

    async stopOwned(owner, stop) {
      const claimed = await storage.transaction(async txn => {
        const current = await txn.get(SLOT);
        if (!current || !sameOwner(current.owner, owner)) return null;
        if (current.phase !== "active") throw new Error("Naledi session operation in progress");
        await txn.put(SLOT, { ...current, phase: "stopping" });
        return current;
      });
      if (!claimed) return;

      try {
        await stop(claimed.sessionId);
      } catch (error) {
        await updateLease(claimed.id, "stopping", (txn, current) =>
          txn.put(SLOT, { ...current, phase: "active" }));
        throw error;
      }
      await updateLease(claimed.id, "stopping", txn => txn.delete(SLOT));
    },
  };
}
