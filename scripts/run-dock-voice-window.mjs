import {setTimeout as sleep} from 'node:timers/promises';

export const VOICE_WINDOW_MS = 300_000;
export const MIN_VOICE_WINDOW_REMAINING_MS = 120_000;

// All callbacks are restricted to the verified isolated staging target.
export async function runDockVoiceWindow({
  fixture, activate, verifyActive, restore, verifyRestored, deadline,
  now = Date.now, wait = sleep, signal, report = () => {},
}) {
  const remaining = () => deadline - now();
  if (!Number.isSafeInteger(deadline) || remaining() < MIN_VOICE_WINDOW_REMAINING_MS || remaining() > VOICE_WINDOW_MS) {
    throw Error('dock_voice_window_deadline_invalid');
  }
  await fixture.assertAbsent();
  signal?.throwIfAborted();
  let primary;
  const failures = [];
  const attempt = async (step, run) => {
    try { await run(); } catch { failures.push(step); }
  };
  try {
    // Creation may have succeeded despite an ambiguous transport error.
    await fixture.create();
    signal?.throwIfAborted();
    const versions = await activate();
    await verifyActive(versions);
    signal?.throwIfAborted();
    if (remaining() < MIN_VOICE_WINDOW_REMAINING_MS) throw Error('dock_voice_window_too_short');
    report({phase:'dock_voice_window_open', expiresAt:new Date(deadline).toISOString()});
    await wait(Math.max(0, remaining()), undefined, {signal});
  } catch (error) { primary = error; }
  // Revoke first. Stop new requests through rollback even if revocation fails.
  await attempt('session_revocation', () => fixture.revoke());
  await attempt('worker_rollback', restore);
  // Allow bounded staging route work already in flight to finish before deleting
  // its audit rows. This is not proof of provider-side WebRTC hangup.
  await attempt('inflight_drain', () => wait(45_000));
  await attempt('fixture_cleanup', () => fixture.remove());
  await attempt('fixture_readback', () => fixture.assertAbsent());
  await attempt('rollback_readback', verifyRestored);
  if (failures.length) throw Error('dock_voice_window_cleanup_unverified:' + failures.join(','));
  if (primary) throw primary;
  return {ok:true,rollbackVerified:true,syntheticCleanup:true,accessRevoked:true,
    physicalAndroid:'operator_confirmation_required'};
}
