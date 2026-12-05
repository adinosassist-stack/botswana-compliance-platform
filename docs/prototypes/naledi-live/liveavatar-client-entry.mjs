import * as sdk from "@heygen/liveavatar-web-sdk";
import { mountNalediSandbox } from "./liveavatar-controls.mjs";

const dispose = mountNalediSandbox({
  sdk,
  csrfToken: document.querySelector('meta[name="naledi-csrf"]').content,
  video: document.getElementById("naledi-video"),
  consent: document.getElementById("naledi-consent"),
  startButton: document.getElementById("naledi-start"),
  stopButton: document.getElementById("naledi-stop"),
  status: document.getElementById("naledi-status"),
});
window.addEventListener("pagehide", () => { void dispose(); }, { once: true });
