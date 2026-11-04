import { expect, it } from 'vitest';
import { DEFAULT_PARAMETERS, DEFAULT_STYLE, mapGait } from '../src/engine/motion/parameters';

it('shortens stance with speed and gives running its own longer recovery and flight', () => {
  const parameters = { ...DEFAULT_PARAMETERS }, style = { ...DEFAULT_STYLE };
  const slow = mapGait(.7, .86, style, parameters), walk = mapGait(1.2, .86, style, parameters);
  const run = mapGait(3.4, .86, style, parameters), fast = mapGait(4.5, .86, style, parameters);
  expect(slow.duty).toBeGreaterThan(walk.duty);
  expect(run.duty).toBeLessThan(.3);
  expect(fast.duty).toBeLessThan(run.duty);
  expect((1 - run.duty) / run.frequency).toBeGreaterThan((1 - walk.duty) / walk.frequency);
  expect(run.clearance).toBeGreaterThan(walk.clearance * 1.7);
});
