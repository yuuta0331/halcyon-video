// Short controller vibrations. Every step is optional: a pad may expose
// hapticActuators (Quest), vibrationActuator, or nothing at all.

interface HapticPad {
  hapticActuators?: ArrayLike<{ pulse?: (value: number, ms: number) => unknown } | null>;
  vibrationActuator?: {
    playEffect?: (type: string, params: Record<string, number>) => unknown;
  } | null;
}

/** Highlight moved to another button. */
export const XR_TICK = { strength: 0.25, ms: 12 } as const;
/** Something was picked or pressed. */
export const XR_CLICK = { strength: 0.6, ms: 30 } as const;

export function pulseXrController(
  source: { gamepad?: unknown } | null | undefined,
  pulse: { strength: number; ms: number },
): boolean {
  const pad = source?.gamepad as HapticPad | null | undefined;
  if (!pad) return false;
  try {
    const actuator = pad.hapticActuators?.[0];
    if (typeof actuator?.pulse === 'function') {
      settle(actuator.pulse(pulse.strength, pulse.ms));
      return true;
    }
    const rumble = pad.vibrationActuator;
    if (typeof rumble?.playEffect === 'function') {
      settle(rumble.playEffect('dual-rumble', {
        duration: pulse.ms, strongMagnitude: pulse.strength, weakMagnitude: pulse.strength,
      }));
      return true;
    }
  } catch {
    /* feedback only */
  }
  return false;
}

/** A refused effect must not surface as an unhandled rejection. */
function settle(result: unknown): void {
  (result as Promise<unknown> | undefined)?.catch?.(() => { /* feedback only */ });
}
