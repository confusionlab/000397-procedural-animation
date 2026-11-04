# Whole-body matching against CMU

The current controller reaches **97.0% walking** and **99.2% jogging** under the fixed test below. The previous engine (`bb1033b`) scores **56.5%** and **39.9%** under the exact same test. This is a tolerance-pass score on the same human mesh, not a probability, a universal similarity metric, or a claim that the movement is 97%/99% identical.

## Fixed definition, chosen before tuning

At default style and speed, settle the simulation for 4 seconds, then sample 6 seconds at 120 Hz. Select 120 nearest normalized-phase samples. Retarget both motions onto the same human body, remove linear root travel while retaining within-stride sway, and keep one shared phase alignment. There is no dynamic time warping or individual phase adjustment for different joints.

Eight regions receive equal weight. Each region is the percentage of its checks inside the fixed limits; the overall match is their arithmetic mean. Error percentage here means **100 minus this pass score**, not normalized angular or positional error.

| Region | Checks | Limit |
| --- | --- | --- |
| Legs | Both thigh and shin directions | 10° |
| Feet | Both ankle positions relative to pelvis; ankle-to-toe directions | 5 cm / 10° |
| Arms | Both upper-arm and forearm directions; hand positions relative to pelvis | 10° / 5 cm |
| Torso | Pelvis-to-chest and chest-to-neck directions; chest orientation | 10° |
| Head | Position relative to pelvis; orientation | 5 cm / 10° |
| Pelvis | Orientation; three-dimensional path relative to travel root | 10° / 3 cm |
| Timing | Cadence at equal travel speed, stance duty, per-foot contact phases | 10% cadence, 0.05 duty; phase-contact agreement |
| Flow | Head/hand/foot velocity vectors, including root sway | 0.20 m/s + 25% of reference speed |

Flow uses centered finite differences spanning four phase bins. The first and last two bins are excluded from that derivative because the measured capture stride is not a mathematically closed loop; actual procedural loop continuity is separately checked through contacts and regression tests. Directional and endpoint checks still include all 120 pose bins.

## Current results

| Region | Walking | Jogging |
| --- | ---: | ---: |
| Legs | 91.9% | 100% |
| Feet | 90.6% | 96.5% |
| Arms | 100% | 100% |
| Torso | 100% | 100% |
| Head | 100% | 100% |
| Pelvis | 100% | 100% |
| Timing | 99.7% | 99.9% |
| Flow | 94.1% | 97.6% |
| **Overall** | **97.0%** | **99.2%** |

A 100% region means every check met its tolerance, not zero residual error. Mean positional and angular errors, individual check counts, baseline values, and extra-interval results are retained in [whole-body-comparison.json](whole-body-comparison.json).

### Extra capture intervals

The fit uses CMU 35/01 at **1.20–2.32 s**, and CMU 35/17 at **0.283333–1.033333 s**. It is evaluated again without refitting on walking at **0.083333–1.203333 s**, scoring **95.0%**, and jogging at **1.033333–1.370833 s**, scoring **90.3%**.

The jogging check covers only **55 of 120 phases** because the recording ends before another full stride. These are extra intervals from the same performer and recordings, not independent subjects or a broad generalization benchmark. Feet are the weakest extra-interval region: approximately 78% walking and 60% in the partial jog. Overall success should not conceal that limitation.

## What remains procedural

The periodic style is **data-calibrated**, rather than derived from first principles alone. Each scalar channel is a smooth four-harmonic function:

`f(phase) = c0 + sum(k=1..4, ak*cos(2*pi*k*phase) + bk*sin(2*pi*k*phase))`

Quaternion channels are normalized after evaluation. Walking and running have separate functions and blend continuously. These functions coordinate pelvis translation/rotation, distributed spinal posture, head stabilization, shoulder/elbow/wrist motion, knee-plane guidance and foot orientation/trajectory curvature.

The character does not load or play the BVH captures. Its world motion, acceleration, heading, phase, contact schedule, ground footprints, swing boundary conditions and limb solves are generated at runtime. A swing joins the actual lift-off pose to a replanned landing, using the calibrated curvature between them. The gait family and activity at lift-off remain stable through that swing, avoiding a collapse during sudden stops. Hard stance contacts, anatomical reach, sole clearance, user IK targets and interaction priority remain authoritative.

The independent rust-shorts actor plays the capture for comparison. It now removes only linear travel and preserves lateral and fore-aft within-stride root fluctuations. Both actors use the same human asset and a shared relaxed finger pose; these CMU recordings do not capture fingers.

## Reproduce

```sh
WHOLE_BODY_REPORT=docs/whole-body-comparison.json npx vitest run tests/whole-body.test.ts
npm run check
```

To reproduce the coefficient fit (requires NumPy for this offline tool only):

```sh
CALIBRATION_EXPORT=/tmp/gait-calibration npx vitest run tests/whole-body.test.ts
python3 scripts/fit-gait-profiles.py \
  /tmp/gait-calibration-walk.json /tmp/gait-calibration-run.json \
  src/engine/motion/calibratedProfiles.json
```

The raw captures, conversion license, and human asset provenance remain in `public/reference` and `public/models`. Earlier knee-only reports remain as historical results; they are not rebranded as whole-body scores. The current knee regression compares identical retargeted anatomy, while ground-contact, sprint/turn/stop, reduced-IK, floor-clearance, determinism, gaze and reaching tests retain their physical/behavioral assertions.

This target applies to the measured level-ground walk/jog at default settings. It does not establish 90% matching for sprinting, every style setting, different people, terrain, or arbitrary avatars. Skin-level collision and force-consistent locomotion remain outside the model.
