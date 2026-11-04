import { expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ProceduralCharacter } from '../src/engine/Character';
import { HumanSkin } from '../src/demo/character/HumanSkin';
import { DEFAULT_PARAMETERS, DEFAULT_STYLE, mapGait } from '../src/engine/motion/parameters';
import { sampleCapture, sampleProcedural, gaitMetrics, rmse } from './helpers/gaitSamples';

it('improves both gaits against capture on canonical and identical human proportions', async () => {
  const baseline = JSON.parse(readFileSync('tests/fixtures/previous-gaits.json', 'utf8'));
  const report: Record<string, unknown> = { baselineCommit: baseline.commit,
    method: '120 Hz; seconds 4–10; nearest-phase 120-bin curves; reference leg-length normalized; walk CMU35/01 1.20–2.32s; run CMU35/17 0.283333–1.033333s' };
  for (const body of ['canonical', 'human']) for (const kind of ['walk', 'run'] as const) {
    let human: HumanSkin | undefined;
    if (body === 'human') {
      const bytes = readFileSync('public/models/human.glb');
      const gltf = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), '');
      expect(gltf.animations).toHaveLength(0);
      human = new HumanSkin(gltf.scene);
    }
    const character = new ProceduralCharacter(human?.createDriver());
    const sample = sampleProcedural(character, kind === 'walk' ? 1.2 : 3.4), capture = sampleCapture(kind, character.rig.legLength);
    const reference = gaitMetrics(capture.rows, capture.frequency), current = gaitMetrics(sample.rows, sample.frequency);
    const previous = baseline[`${body}-${kind}`], kneeRmse = rmse(current.kneeCurve, reference.kneeCurve);
    expect(kneeRmse, `${body} ${kind} knee curve`).toBeLessThan(previous.kneeRmse * .7);
    expect(Math.abs(current.elbowMean - reference.elbowMean), `${body} ${kind} elbow`).toBeLessThan(Math.abs(previous.elbowMean - reference.elbowMean));
    const shoulderRmse = rmse(current.shoulderCurve, reference.shoulderCurve);
    expect(shoulderRmse, `${body} ${kind} arm posture`).toBeLessThan(13);
    expect(current.kneeMin).toBeGreaterThan(kind === 'walk' ? 8 : 15);
    if (kind === 'run') {
      expect(Math.abs(current.frequency - reference.frequency)).toBeLessThan(.1);
      expect(current.ankleExcursion).toBeGreaterThan(previous.ankleExcursion);
      expect(Math.abs(current.pelvisExcursion - reference.pelvisExcursion)).toBeLessThan(Math.abs(previous.pelvisExcursion - reference.pelvisExcursion));
      expect(sample.flightFraction).toBeGreaterThan(.45);
      expect(sample.swingFraction / sample.frequency).toBeGreaterThan(.5);
    } else { expect(sample.flightFraction).toBe(0); }
    report[`${body}-${kind}`] = { previous, reference, current, kneeRmse, shoulderRmse, duty: sample.duty,
      flightFraction: sample.flightFraction, swingFraction: sample.swingFraction, swingSeconds: sample.swingFraction / sample.frequency };
    human?.dispose();
  }
  if (process.env.GAIT_REPORT) writeFileSync(process.env.GAIT_REPORT, JSON.stringify(report, null, 2) + '\n');
});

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
