import { playSandboxAvatar } from "./liveavatar-playback.mjs";

const endpoint = "/api/naledi/session";

// Mount from the protected staging page after retrieving its verified CSRF
// token. SDK code is supplied by the staging bundle, never fetched from a CDN.
export function mountNalediSandbox({
  sdk, csrfToken, video, startButton, stopButton, consent, status,
  fetchImpl = fetch, play = playSandboxAvatar,
}) {
  if (typeof csrfToken !== "string" || csrfToken.length < 16) {
    throw new Error("A verified staging session is required");
  }

  let controller;
  let playback;
  let phase = "idle";
  let disposed = false;

  function render(message) {
    status.textContent = message;
    startButton.disabled = disposed || phase !== "idle" || !consent.checked;
    stopButton.disabled = disposed || !["starting", "playing", "retry"].includes(phase);
  }

  async function request(method) {
    const headers = { "X-CSRF-Token": csrfToken };
    if (method === "POST" && consent.checked) headers["X-Naledi-Microphone-Consent"] = "true";
    const response = await fetchImpl(endpoint, {
      method, headers, credentials: "same-origin", cache: "no-store", redirect: "error",
    });
    if (!response.ok) throw new Error("Naledi staging request failed");
    if (method === "POST") return response.json();
  }

  async function start() {
    if (disposed || phase !== "idle" || !consent.checked) return;
    phase = "starting";
    controller = new AbortController();
    render("Connecting to Naledi sandbox…");
    try {
      const grant = await request("POST");
      playback = await play({
        sdk, grant, video, signal: controller.signal,
        stopSession: () => request("DELETE"),
      });
      if (controller.signal.aborted) {
        await playback.close();
        playback = undefined;
        phase = "idle";
        render("Naledi sandbox ended");
        return;
      }
      phase = "playing";
      render("Naledi sandbox connected");
    } catch {
      phase = "retry";
      render("Connection ended. Select End session to clear the staging session.");
    }
  }

  async function stop() {
    if (phase === "starting") {
      controller.abort();
      render("Ending Naledi sandbox…");
      stopButton.disabled = true;
      return;
    }
    if (!["playing", "retry"].includes(phase)) return;
    phase = "stopping";
    render("Ending Naledi sandbox…");
    try {
      const current = playback;
      playback = undefined;
      if (current) await current.close();
      else await request("DELETE");
      phase = "idle";
      render("Naledi sandbox ended");
    } catch {
      phase = "retry";
      render("Could not confirm teardown. Select End session to retry.");
    }
  }

  const onConsent = () => {
    if (!consent.checked && ["starting", "playing"].includes(phase)) void stop();
    else render(status.textContent);
  };
  const onStart = () => void start();
  const onStop = () => void stop();
  startButton.addEventListener("click", onStart);
  stopButton.addEventListener("click", onStop);
  consent.addEventListener("change", onConsent);
  render("Naledi sandbox ready");

  return async function dispose() {
    disposed = true;
    startButton.removeEventListener("click", onStart);
    stopButton.removeEventListener("click", onStop);
    consent.removeEventListener("change", onConsent);
    await stop();
  };
}
