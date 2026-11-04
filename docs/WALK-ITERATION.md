# Natural walk iteration

The original default walk (`121079c`) looked mechanical because it combined a rapid short stride, a low symmetric swing arc, fixed flat ankles, discrete support changes and arms with very little elbow follow-through. The new walk remains generated from intent, shared phase and geometry. Motion capture is used only to measure and display a reference.

## Reference and method

CMU subject 35, motion 01, converted to BVH by Bruce Hahne. Source, usage rights and unchanged capture are in [public/reference](../public/reference/README.md). We manually selected 1.20–2.32 seconds as one steady left stride, excluding the added first-frame T pose. We normalize the capture's thigh + shin length to the canonical rig's 0.86 m leg. Both measurements use actual world-space joints, not Euler-channel values.

After 4 seconds of procedural startup, collect four more seconds at 120 Hz. Compare 120 nearest-phase samples against the reference stride. Knee flexion is 180° minus the hip–knee–ankle angle. Excursions are max minus min. The baseline fixture was measured on the original default engine before editing; the report retains the sampled knee curves, not just aggregate numbers.

## Iterations

1. Lengthened the stride, reduced cadence and added rolling stance contact. An initial high swing arc overshot the recorded knee bend (~83° versus 70°), and early landing preparation exaggerated pelvis travel (~6 cm).
2. Reduced swing clearance, moved clearance earlier in swing, made support geometry follow the rolling ankle, and softened continuous weight transfer. Matched the final swing ankle position to the raised heel-strike pose, removing its contact snap.
3. Delayed horizontal swing extension relative to clearance. This brought peak knee bend to 69° and pelvis travel to 3.9 cm. Reserved reachable terminal-swing flexion for a fully IK-driven walk to prevent a straight-knee snap. Added pelvic yaw, torso counter-rotation and elbow/wrist follow-through.
4. Tried a further cadence reduction. It worsened pelvis excursion and the phase-matched knee curve, so retained the better-balanced version. Running uses its original horizontal swing timing; existing sprint continuity checks remain enforced.

## Measured result

| Measure | Original | Revised | CMU reference |
| --- | ---: | ---: | ---: |
| Strides/second | 1.479 | 1.021 | 0.893 |
| Knee flexion minimum | 2.0° | 12.0° | 12.6° |
| Knee flexion maximum | 56.2° | 68.8° | 70.4° |
| Ankle vertical excursion | 6.3 cm | 16.2 cm | 18.0 cm |
| Pelvis vertical excursion | 2.8 cm | 3.9 cm | 3.7 cm |
| Phase-matched knee RMSE | 19.26° | 11.95° | — |

The knee-cycle error fell by 38%. This is evidence of closer gait mechanics, not a perceptual equivalence claim. The reference is one performer and one stride; the revised cadence is still faster. We have not established equivalence across people, terrain, imported avatars or every style setting. Pelvis and torso proportions also differ, so the reference viewer preserves the original skeleton instead of implying exact retargeting.

## Review and reproduction

Click **Compare CMU walk** for the amber capture beside the ivory procedural mannequin. Both respond to pause and single-step. The capture is phase-synchronized, horizontally recentered and retimed for comparison; it does not play at its natural cadence in this view and never drives the character. At idle/running speeds it remains a walking reference, not ground truth for those behaviors.

```sh
WALK_REPORT=docs/walk-comparison.json npx vitest run tests/walk-quality.test.ts
npm run check
```

[Machine-readable results and curves](walk-comparison.json). Tests retain fixed ground-pivot invariance and sub-millimeter rolling-target error across walk/run/turn/stop and different proportions, plus sprint pelvis continuity, swing continuity, and reduced-IK cases. Browser tests cover loading and hiding the real reference without changing a paused procedural pose.
