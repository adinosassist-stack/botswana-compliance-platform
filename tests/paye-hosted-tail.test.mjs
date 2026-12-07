import test from "node:test";
import assert from "node:assert/strict";
import {closeTail} from "../scripts/paye-hosted-tail.mjs";

class FakeSocket {
  constructor(acknowledgeClose) {
    this.readyState = 1;
    this.acknowledgeClose = acknowledgeClose;
    this.listeners = new Map();
    this.closeArgs = null;
  }
  addEventListener(name, fn) {
    const list = this.listeners.get(name) || [];
    list.push(fn);
    this.listeners.set(name, list);
  }
  removeEventListener(name, fn) {
    this.listeners.set(name, (this.listeners.get(name) || []).filter(item => item !== fn));
  }
  close(code, reason) {
    this.closeArgs = [code, reason];
    if (this.acknowledgeClose) {
      queueMicrotask(() => {
        this.readyState = 3;
        for (const fn of this.listeners.get("close") || []) fn();
      });
    }
  }
}

test("closeTail waits for a normal WebSocket close handshake", async () => {
  const socket = new FakeSocket(true);
  await closeTail(socket, 50);
  assert.equal(socket.readyState, 3);
  assert.deepEqual(socket.closeArgs, [1000, "PAYE acceptance complete"]);
});

test("closeTail has a bounded fallback when the Tail endpoint does not acknowledge close", async () => {
  const socket = new FakeSocket(false);
  const started = Date.now();
  await closeTail(socket, 20);
  assert.ok(Date.now() - started < 250);
  assert.deepEqual(socket.closeArgs, [1000, "PAYE acceptance complete"]);
});
