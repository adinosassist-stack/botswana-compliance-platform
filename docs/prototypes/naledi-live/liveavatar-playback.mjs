// Browser-side sandbox playback. The staging backend supplies a short-lived
// session token and enforces ownership when stopping the provider session.
export async function playSandboxAvatar({ sdk, grant, video, signal, stopSession }) {
  if (grant?.ok !== true || grant.mode !== "private_synthetic" ||
      !grant.sessionId || !grant.sessionToken ||
      !Number.isInteger(grant.maxDurationSeconds) ||
      grant.maxDurationSeconds < 1 || grant.maxDurationSeconds > 60) {
    throw new Error("Invalid Naledi sandbox grant");
  }

  let session;
  let timer;
  let closePromise;
  const onReady = () => {
    if (!closePromise) session.attach(video);
  };
  const onEnd = () => {
    // Explicit callers can await close() to surface a failed server teardown.
    void close().catch(() => {});
  };

  function close() {
    closePromise ??= Promise.resolve().then(async () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onEnd);
      session?.off(sdk.SessionEvent.SESSION_STREAM_READY, onReady);
      session?.off(sdk.SessionEvent.SESSION_DISCONNECTED, onEnd);
      video.pause();
      video.srcObject = null;
      await Promise.all([
        Promise.resolve().then(() => session?.stop()).catch(() => {}),
        Promise.resolve().then(() => stopSession(grant.sessionId)),
      ]);
    });
    return closePromise;
  }

  try {
    if (signal?.aborted) throw new Error("Sandbox playback cancelled");
    session = new sdk.LiveAvatarSession(grant.sessionToken, { voiceChat: { defaultMuted: true } });
    session.on(sdk.SessionEvent.SESSION_STREAM_READY, onReady);
    session.on(sdk.SessionEvent.SESSION_DISCONNECTED, onEnd);
    signal?.addEventListener("abort", onEnd, { once: true });
    timer = setTimeout(onEnd, grant.maxDurationSeconds * 1000);
    await session.start();
    if (closePromise) {
      await closePromise;
      await session.stop().catch(() => {});
      throw new Error("Sandbox playback ended during connection");
    }
    return { close };
  } catch {
    await close();
    throw new Error("Naledi sandbox playback failed");
  }
}
