import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { playSandboxAvatar } from "./liveavatar-playback.mjs";

const events = { SESSION_STREAM_READY: "stream", SESSION_DISCONNECTED: "disconnected" };
const grant = {
  ok: true, mode: "private_synthetic", sessionId: "session", sessionToken: "token",
  maxDurationSeconds: 60,
};

test("attaches the stream and performs teardown once with the microphone muted by default", async () => {
  const stopped = [];
  const video = { srcObject: null, pause() {} };
  class Session extends EventEmitter {
    constructor(token, options) {
      super();
      assert.equal(token, "token");
      assert.deepEqual(options, { voiceChat: { defaultMuted: true } });
    }
    async start() { this.emit(events.SESSION_STREAM_READY); }
    attach(element) { element.srcObject = "avatar-stream"; }
    async stop() { stopped.push("sdk"); }
  }
  const playback = await playSandboxAvatar({
    sdk: { SessionEvent: events, LiveAvatarSession: Session },
    grant, video, stopSession: async id => stopped.push(id),
  });
  assert.equal(video.srcObject, "avatar-stream");
  await Promise.all([playback.close(), playback.close()]);
  assert.equal(video.srcObject, null);
  assert.deepEqual(stopped.sort(), ["sdk", "session"]);
});

test("a failed connection clears playback and requests server teardown", async () => {
  const video = { srcObject: "avatar-stream", pause() {} };
  class Session extends EventEmitter {
    async start() { throw new Error("private provider diagnostic"); }
    async stop() {}
  }
  const stopped = [];
  await assert.rejects(playSandboxAvatar({
    sdk: { SessionEvent: events, LiveAvatarSession: Session },
    grant, video, stopSession: async id => stopped.push(id),
  }), { message: "Naledi sandbox playback failed" });
  assert.equal(video.srcObject, null);
  assert.deepEqual(stopped, ["session"]);
});

test("rejects grants outside the bounded sandbox before using the SDK", async () => {
  await assert.rejects(playSandboxAvatar({ grant: { ...grant, maxDurationSeconds: 61 } }), {
    message: "Invalid Naledi sandbox grant",
  });
});
