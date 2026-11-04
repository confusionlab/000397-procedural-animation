/**
 * Conceptual priority bands. Lower numbers win. Contributions carry an exact
 * numeric priority so behaviors can slot between bands (e.g. a seat contact
 * at 150 overrides primary locomotion pelvis motion but not hard contacts).
 */
export const Priority = {
  /** Hard contact and anatomical constraints. */
  Constraint: 0,
  /** Stability and balance requirements. */
  Balance: 100,
  /** Primary movement goals (locomotion, reaching, gaze). */
  Primary: 200,
  /** Secondary coordinated motion (arm swing, counter-rotation). */
  Secondary: 300,
  /** Stylistic and decorative motion (breathing, idle sway). */
  Style: 400,
} as const;

export function priorityBand(p: number): keyof typeof Priority {
  if (p < 100) return 'Constraint';
  if (p < 200) return 'Balance';
  if (p < 300) return 'Primary';
  if (p < 400) return 'Secondary';
  return 'Style';
}
