# Walking and running with the same human body

This iteration starts at `a0fbdde`, the previous walk-only revision. It replaces both the stick reference and segmented robot with the same anatomical human mesh, adds a CMU running capture, and improves both procedural gaits. The procedural engine still generates motion from intent, contact geometry and analytic phase functions; capture is a display and calibration reference only.

## Source assets and comparison

- Walk: CMU subject 35 / motion 01; measured interval **1.20–2.32 seconds**.
- Run: CMU subject 35 / motion 17, indexed as **run/jog**; measured interval **0.283333–1.033333 seconds**.
- Mesh: Quaternius Universal Base Characters Standard, **Superhero Male** base, CC0. Both actors use identical skin geometry, skeleton and proportions. Skin and athletic-shorts colors are applied at runtime. [Model provenance and licenses](../public/models/README.md).
- The original BVH files and conversion notice are bundled unchanged. [Capture provenance](../public/reference/README.md).

Intervals are manually selected approximately between consecutive left contacts, using ankle braking/height. The first-frame T pose is excluded. Captures are leg-length normalized for measurement. The viewer retargets world-rotation changes from the BVH T pose to the human bind frames; its root height is fitted to measured ankle heights without changing native segment lengths. Fingers are a shared relaxed display pose, not measured motion.

The **rust-shorts** actor is captured motion; the **blue-shorts** actor is procedural. The reference switches between walk and jog automatically at a gait blend of 0.5. The switch is discrete, not a captured transition. Its stride is retimed to the procedural clock for pose comparison; natural cadence is measured separately. At idle the capture holds its last phase.

## What changed through iteration

1. Downloaded the same performer's run/jog capture and measured both cycles. The previous run had about 2.2 strides/second, only about 62° mean elbow flexion on the canonical rig and too little recovery lift. The reference jog is 1.33 strides/second with about 109° elbow flexion.
2. Split walking and running cadence/duty models. Running now has brief stance and a long recovery interval, a closer-to-body landing target, deeper clearance, spring-like loading and gravity-informed flight. Duty decreases with increasing speed. Running recovery advances the foot early enough to remain reachable, then delays final extension and brakes before landing. A small forefoot rocker and a terminal clearance envelope avoid a flat-foot lift and preserve reachable late-swing knees.
3. Refined walking separately: earlier clearance, later terminal extension, later toe rocker and a small forward load transfer. This reduces both the stiff trailing leg and the forward kick before contact. Upper arms now use the measured backward-biased posture and smaller walk amplitude; running gets bent elbows and its own shoulder phase/amplitude.
4. Reserved reachable knee flexion in swing for both gaits. A persistent, rate-limited vertical reach correction prevents the pelvis from popping up when a target moves back into reach. Existing sprint, turn, stop, proportion and reduced-IK regressions remain enforced.
5. Calibrated the procedural driver from the human mesh's neutral joints. The displayed human's joint endpoints match the simulation to floating-point precision. A sampled skinned-sole check across walk, run, sprint and stop found about 9.5 mm worst floor penetration; exact skin-surface collision is not implemented.

## Measured results on the human body

The baseline is the previous engine run on the **same human proportions**, rather than comparing a robot's anatomy with a different reference body. At default style, run for 4 seconds to settle, then sample 6 seconds at 120 Hz. Compare knee flexion at 120 normalized stride phases. Flexion uses actual hip–knee–ankle world positions; shoulder pitch and elbow flexion likewise use solved joint positions.

| Measure | Previous | Revised | Capture |
| --- | ---: | ---: | ---: |
| Walk knee-curve RMSE | 14.09° | 8.91° | — |
| Jog knee-curve RMSE | 19.59° | 12.75° | — |
| Jog stride frequency | 2.13 Hz | 1.33 Hz | 1.33 Hz |
| Jog average elbow flexion | 65.6° | 112.2° | 109.2° |
| Walk average elbow flexion | 19.0° | 30.0° | 29.1° |
| Jog swing time per foot | ~0.30 s | ~0.59 s | ~0.59 s, estimated from selected contacts |

Knee-cycle error falls by about **37% for walking** and **35% for jogging** on the actual human driver. Canonical-rig errors also improve, from 11.85° to 5.99° for walking and 16.88° to 10.02° for running. Current shoulder-pitch errors are about 1° for walk and 5° for jog. At the Run preset, each foot spends about 78% of its cycle airborne; both feet are airborne about 57% of sampled time. These are kinematic measurements, not a claim of perceptual equivalence or force-consistent dynamics.

[Full results and sampled curves](locomotion-comparison.json). The baseline fixture records commit `a0fbdde` with the same measurement harness and human driver. The earlier walk-only report remains as historical evidence.

## Verification and limits

```sh
GAIT_REPORT=docs/locomotion-comparison.json npx vitest run tests/locomotion-reference.test.ts
npm run check
```

Tests check improvement on canonical and human proportions, separate swing/flight behavior, decreasing duty with speed, contact-pivot invariance, reach limits, sprint pelvis continuity, deterministic rendering rates, exact human joint endpoints, sampled sole clearance, reference loop seams and browser switching between two skinned humans.

This fits one walk and one jog from one performer. It does not establish naturalness for sprinting, uneven terrain, every style slider setting or arbitrary imported avatars. Capture retargeting changes anatomy and root fitting; its original BVH data remains the measurement source. The current character is barefoot with a shared relaxed hand pose. Skin-level collision, force-driven push-off, muscle simulation and captured fingers are not implemented.
