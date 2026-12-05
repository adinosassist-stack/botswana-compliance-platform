import assert from "node:assert/strict";
import { test } from "node:test";
import { createSandboxLeases } from "./liveavatar-sandbox-leases.mjs";

const owner = { tenantId: "tenant-a", userId: "user-a" };
const other = { tenantId: "tenant-b", userId: "user-a" };
const duration = { maxDurationSeconds: 60 };

function buildStorage() {
  const values = new Map();
  let tail = Promise.resolve();
  return {
    transaction(run) {
      const operation = tail.then(async () => {
        const pending = new Map(values);
        const result = await run({
          get: async key => structuredClone(pending.get(key)),
          put: async (key, value) => pending.set(key, structuredClone(value)),
          delete: async key => pending.delete(key),
        });
        values.clear();
        for (const [key, value] of pending) values.set(key, value);
        return result;
      });
      tail = operation.catch(() => {});
      return operation;
    },
  };
}

test("two instances share one atomic sandbox reservation", async () => {
  const storage = buildStorage();
  const first = createSandboxLeases(storage, () => "first");
  const second = createSandboxLeases(storage, () => "second");
  const result = await Promise.all([first.reserve(owner, duration), second.reserve(other, duration)]);
  assert.equal(result.filter(Boolean).length, 1);
  await result.find(Boolean).release();
  assert.ok(await second.reserve(other, duration));
});

test("only the verified owner can stop an active provider session", async () => {
  const leases = createSandboxLeases(buildStorage(), () => "reservation");
  const lease = await leases.reserve(owner, duration);
  await lease.bind("provider-session");
  await leases.stopOwned(other, () => assert.fail("another tenant's session was stopped"));
  assert.equal(await leases.reserve(other, duration), null);
  const stopped = [];
  await leases.stopOwned(owner, async id => stopped.push(id));
  assert.deepEqual(stopped, ["provider-session"]);
  await leases.stopOwned(owner, () => assert.fail("already stopped"));
  assert.ok(await leases.reserve(other, duration));
});

test("failed teardown keeps the budget slot and supports an owner retry", async () => {
  const leases = createSandboxLeases(buildStorage(), () => "reservation");
  const lease = await leases.reserve(owner, duration);
  await lease.bind("provider-session");
  await assert.rejects(leases.stopOwned(owner, async () => { throw new Error("provider down"); }),
    /provider down/);
  assert.equal(await leases.reserve(other, duration), null);
  await leases.stopOwned(owner, async id => assert.equal(id, "provider-session"));
  assert.ok(await leases.reserve(other, duration));
});

test("a concurrent stop cannot duplicate the provider request", async () => {
  const leases = createSandboxLeases(buildStorage(), () => "reservation");
  const lease = await leases.reserve(owner, duration);
  await lease.bind("provider-session");
  const entered = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const stop = leases.stopOwned(owner, async () => {
    entered.resolve();
    await finish.promise;
  });
  await entered.promise;
  await assert.rejects(leases.stopOwned(owner, () => assert.fail("duplicate stop")),
    /operation in progress/);
  finish.resolve();
  await stop;
});
