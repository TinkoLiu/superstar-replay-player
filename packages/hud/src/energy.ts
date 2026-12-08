// Reproduce the reference 60 Hz recurrence using elapsed playback time, not render frames.
export interface EnergyState {
  current: number;
  fill: number;
  remainder: number;
}
export function energyStep(
  previous: EnergyState | null,
  target: number,
  dt: number,
  reset = false,
): EnergyState {
  target = Math.max(0, Math.min(1, target));
  if (!previous || reset) return { current: target, fill: target, remainder: 0 };
  const elapsed = previous.remainder + Math.max(0, dt);
  const steps = Math.floor(elapsed * 60 + 1e-9);
  let { current, fill } = previous;
  for (let i = 0; i < steps; i++) {
    current += (target - current) * 0.15;
    if (current > 0.99) current = 1;
    if (current < 0.01) current = 0;
    fill = Math.min(fill + 0.04, current);
  }
  return { current, fill, remainder: Math.max(0, elapsed - steps / 60) };
}
