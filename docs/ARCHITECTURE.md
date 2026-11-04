# Architecture — Atomic Procedural Human Animation Engine

All motion is generated at runtime from small, composable rules: no clips, no keyframes, no motion capture, no ML. This document covers the architecture, the mathematical models, the key technical decisions, and the current limitations.

## 1. Conventions

- Right-handed, **Y up**, meters, seconds, kilograms. At rest a character faces **+Z** and its left side points to **+X** (VRM 1.0 convention).
- **Canonical skeleton** (`rig/Skeleton.ts`): VRM 1.0 humanoid bone names (15 required, 55 total) with the spec's expected-parent chain. Every bone's rest world rotation is the identity (a T-pose), so a pose is just rotations relative to rest, and bone-local axes equal the character axes.
- The **motion root** (ground position + yaw) is separate from the `hips` bone. Hips are positioned in the root frame.
- Simulation runs at a **fixed 120 Hz** step. Rendering interpolates between the last two ticks (slerp per bone).

## 2. Module map

```
src/engine/               rendering-agnostic library (no three.js)
  math/                   Vec3, Quat, scalar helpers, closed-form spring-damper, seeded noise
  rig/                    VRM bone table + validation, canonical skeleton, procedural mannequin
  skeleton/               Pose / WorldPose, FK, joint limits (swing–twist)
  ik/                     analytic two-bone IK, per-limb FK↔IK blending (LimbSolver)
  retargeting/            RigAdapter / RetargetMap (calibration, A-pose normalization, Mixamo/VRM maps)
  physics/                segmental mass model (COM), support polygon, capture point, terrain
  locomotion/             gait parameter model, root dynamics, foot state + rolling contact geometry
  state/                  shared CharacterState / Intent / MotionContext (the blackboard)
  motion/
    atoms/                31 motion atoms: locomotion, posture, secondary, interaction, behavior
    behaviors/            Level-2 coordinators: locomotion, sit/stand, jump
    composition/          contribution buffers, priority bands, Composer, orientation solver
    parameters/           style → motion-parameter mapping table
  Character.ts            Level-3 API + fixed-step pipeline
  World.ts                multiple characters
src/demo/                 Three.js demo (scene, mannequin, VRM/GLB view, UI, debug views, scenario)
```

## 3. Control hierarchy and frame pipeline

| Level | What it does | Examples |
|---|---|---|
| 3 · Intent & style | Commands and continuous style; never touches bones | `setDesiredVelocity`, `lookAt`, `reach`, `sit`, `setStyle` |
| 2 · Behaviors | Own shared phases, contacts and plans | `LocomotionBehavior`, `SitBehavior`, `JumpBehavior` |
| 1 · Atoms | Emit contributions (goals, offsets, constraints, claims) | step placement, foot roll, arm swing, gaze, breathing… |

Each fixed tick runs these steps (`Character.step`):

1. Map style to motion parameters, and compute root limits and smoothed IK influences.
2. Update behaviors: root dynamics, gait phase, contact events (lift-off and touchdown), support weights, and the sit/jump state machines.
3. Run the **plan** stage. Planner atoms refine shared plans in order: step placement → foot roll → behavior foot overrides → swing and contact poses.
4. Run the **evaluate** stage. Every atom writes into its own pooled `ContributionBuffer`.
5. Compose (`Composer.compose`):
   1. Apply region claims.
   2. Resolve joint-space cascades and additive deltas.
   3. Resolve pelvis targets and offsets.
   4. Clamp joint limits.
   5. Resolve effector goals.
   6. Enforce pelvis reach feasibility.
   7. Run FK.
   8. Apply orientation goals, lowest priority first.
   9. Blend limb IK into FK.
   10. Enforce end-effector limits, rotating planted feet about their contact pivot.
6. Physics feedback: COM, support polygon, capture point, slip diagnostics and exertion.
7. Final pose. `update(dt)` accumulates real time and interpolates for rendering.

Atoms never mutate the skeleton. The only sanctioned side effect is writing to shared plan state in `plan()`, and atoms declare it (`produces: ['plan']`).

## 4. Technical decisions (§15 of the brief)

1. **Atom granularity.** An atom is the smallest *meaningful, reusable responsibility*: "keep a planted foot's contact pivot fixed", "place the next step", "swing the arms contralaterally", "keep the head level". It is never one atom per joint. Atoms that would always fire together were merged (for example, pelvis yaw, list and tilt), and responsibilities with different priorities were split (contact constraint vs swing trajectory vs step placement).
2. **Reusable vs coordinated.** Anything that must agree on timing or contacts reads one shared coordinator: the locomotion gait phase, foot states and support weights. Pelvis rotation, counter-rotation and arm swing are all driven by the *actual* fore–aft separation of the feet, not separate clocks, so they stay synchronized during starts, stops, turns and style changes. Posture, secondary and interaction atoms are independent and reusable in any behavior (sitting reuses foot contact, IK, gaze, breathing and hand goals).
3. **Composition representation: hybrid.** Joint-space contributions come as absolute preferences (posture) or additive deltas (swing, breathing). Task-space goals cover effectors (feet, hands), orientations (gaze, head stabilization), pelvis targets and offsets, and region claims. Joint space is natural for rhythmic and stylistic motion; task space is necessary for contact and interaction.
4. **Conflict resolution** (deterministic, documented in `Composer.ts`):
   - **Claims.** A claim `(region, w, p)` scales every *lower*-priority contribution in that region by `(1 − w)`. For example, a reach claims the arm at the secondary band, which suppresses arm swing but not posture.
   - **Priority cascade.** Absolute preferences and effector goals are taken in ascending priority, each using `w × remaining` of the budget. The remainder falls through to lower priorities and finally to rest or FK.
   - **Additive deltas** are applied with the lowest priority innermost.
   - **Orientation goals** are applied lowest priority first, so higher-priority goals have the last word (gaze over head stabilization).
   - **Hard constraints** are planted contacts (priority 10). The pelvis is lowered when needed so contacts are reachable without entering soft IK. A joint-limit clamp on a planted foot rotates the foot about its contact pivot and re-solves the leg, so the contact never slides.
   - Priority bands: Constraint 0 · Balance 100 · Primary 200 · Secondary 300 · Style 400.
5. **Contacts vs IK/FK blending.** Limbs blend continuously: `IK weight = goal coverage × user influence`. The blend happens on world-space bone rotations, so partial weights move smoothly between solutions. Influence changes ramp with a smoothstep profile. A reach starts its path at the *current* solved hand position, so FK→IK never snaps, and releasing ramps the weight down from the last solved pose. Contacts are ordinary effector goals at constraint priority, so lowering a leg's IK influence visibly breaks contact (the slip diagnostic shows it).
6. **Walking and running in one parameter space.** `runBlend` moves continuously (with speed hysteresis) and interpolates every gait parameter: cadence, duty factor, clearance, roll, width, lean and arm carry. The **duty factor** defines the contact pattern: above 0.5 gives double support, below 0.5 gives a flight phase that emerges naturally. Running and walking keep distinct vertical mechanics (pendulum vs spring-mass), blended by `runBlend`.
7. **Physical quantities.** Approximated: kinematic root dynamics with acceleration, jerk and centripetal limits; segmental COM (de Leva 1996); LIPM capture point; spring-dampers for secondary motion; ballistic flight; and spring-mass running derived from flight time. Not modelled: joint torques, segment inertia tensors, ground reaction forces, momentum conservation in flight rotation. Gravity, mass, stiffness, damping and balance gains are configurable where they enter the model. The `Terrain`, `MassModel` and behavior interfaces are where a rigid-body or optimization-based balance controller would plug in.
8. **Retargeting.** Arbitrary rigs are mapped onto the canonical skeleton. `RetargetMap` builds the canonical skeleton from the *source* joint positions (A-posed arms are rotated into a T-pose), then calibrates every source node `X` with its canonical-rest rotation `R'_X = A_X · Rw_X`. At runtime, `local_s = R'_P⁻¹ · W_c(anc(P))⁻¹ · W_c(s) · R'_s`, which absorbs arbitrary bone axes, intermediate unmapped nodes and scale. VRM uses the humanoid map from `@pixiv/three-vrm`; generic GLB uses a Mixamo-style name map (`autoMap`).

## 5. Mathematical models

### Root dynamics (`RootMotion`)
Velocity is tracked in polar form. Speed changes under acceleration, deceleration and jerk limits. Travel direction turns at a rate bounded by `a_lat / v`, which produces curved paths, and the target speed is reduced for sharp turns, so reversals decelerate through a stop. Facing follows travel direction (or an explicit yaw) under yaw rate and acceleration limits. Pushes are velocity impulses.

### Gait parameters (`GaitModel`)
Values are normalized by leg length (Froude scaling: shorter legs step faster at equal speed).
- Walking cadence is about `1.05 + 0.62·v` steps/s; running about `2.45 + 0.11·v`.
- Step length = `v / cadence`.
- Duty factor: walking 0.72 → 0.54 as speed rises; running 0.42 → 0.28.
- Flight time per step = `max(0, 0.5 − duty) · T_cycle`.

### Phase and contact events (`LocomotionBehavior`)
- There is one global phase φ. Foot *i* has local phase ψᵢ = φ − offsetᵢ (left 0, right 0.5). Swing occupies ψ ∈ [0, 1 − duty).
- Lift-off happens on the ψ wrap, touchdown at swing progress 1.
- The clock only runs while the gait is engaged. Stopping completes the current step and freezes with both feet planted.
- Gait initiation pre-loads the stance foot (anticipatory weight shift) before the first lift-off.
- Settling steps square up a staggered or turned stance. Balance steps are triggered when the capture point leaves the support polygon.

### Step placement
The foot lands where the hip will be `lead × T_stance` after touchdown, with `lead` defaulting to 0.4 (observed human gait lands about 0.33 m ahead at 1.4 m/s). The root trajectory is predicted with its turn rate and acceleration limits. A capture-point residual term, `ξ − (x_root + v_root/ω)` with `ω = √(g/z)`, steers recovery steps. Leg crossing and over-long strides are clamped. The target is refined during swing with a gain that decays toward touchdown.

### Foot roll (rolling contact)
Pitch follows heel strike (pivot on the heel) → flat → heel rise from a speed-dependent stance fraction (pivot on the ball, toes stay flat) → toe-off. In swing it recovers to a dorsiflexed landing posture. `footPoseFromContact` computes the ankle pose so the *active pivot* stays fixed. Virtual heel and ball pivots come from `FootGeometry`, so rigs without heel or toe bones still roll.

### Swing trajectory
- Horizontal motion uses a minimum-jerk profile `10u³ − 15u⁴ + 6u⁵`, with delayed travel when running. Velocity is zero at touchdown, so feet don't slide on landing.
- Lift is a skewed bump peaking early in swing, scaled by step length.
- A toe-clearance floor uses the ball point when the heel is up.
- A hip-reach clamp tightens over early swing, which produces the running heel-kick fold.

### Pelvis vertical
- **Walking (inverted pendulum).** Each loaded foot bounds the hip height, `h = y_ankle + √(R² − d²)`. Bounds are combined with a soft-min, and an unloading foot's bound fades with its load (its knee flexes in pre-swing). The landing foot's bound is blended in linearly during late swing, so the COM descends *before* heel strike. The pelvis moves between the predicted double-support trough and this bound ("pendulum participation", default 0.55). This gives about 4.6 cm of excursion at 1.4 m/s.
- **Running (spring-mass).** Touchdown height comes from the leg geometry at contact. Stance compresses by `C·sin(πs)` with `C = g·T_f·T_st/(2π)` (matching take-off velocity). Flight is ballistic, `y = g/2·t_since·t_remaining`. This gives about 7 cm of excursion at 3.5 m/s.

### Other atoms
- **Weight shift.** Lateral COM excursion is phase-locked to peak at each mid-stance; at idle the pelvis tracks the weighted support centroid.
- **Pelvis.** Yaw follows step geometry; list is driven by the support-weight difference (gait drop and idle contrapposto from the same rule).
- **Lean.** Forward lean `atan(a/g)` from acceleration and inward lean `atan(vω/g)` in turns, plus speed and style terms.
- **Balance correction.** Integral COM-over-support control while quasi-static, plus a debounced capture-point step trigger.
- **Arm swing.** Contralateral and driven by foot separation, passed through an under-damped spring (pendular follow-through). Elbow carry rises from 5° to about 90° for running.
- **Head stabilization.** A world-space orientation goal over neck → head.
- **Gaze.** An eyes (7 Hz) → head (1.5 Hz) → torso (0.7 Hz) cascade with participation weights, solved as orientation goals distributed over each chain with per-bone limits.
- **Secondary motion.**
  - Breathing: rate and depth follow accumulated exertion.
  - Idle sway: seeded noise drives the shared idle weight bias.
  - Inertial response: the trunk is a mass-spring driven by pelvis acceleration.
  - Follow-through: hands and head lag their parents.
  - Blink: an expression channel, also triggered by gaze shifts.
  - Hand pose: a finger-curl cascade plus grip.
- **Sit/stand.** Approach → turn → lower the pelvis back and down while the trunk leans by a static moment balance using segment masses. The balance requirement relaxes as the seat takes load, and hands rest on the thighs. Knee and hip flexion emerge from leg IK. Standing up flexes the trunk first, lifts off the seat, then extends.
- **Jump.** Countermovement → push with `v₀ = √(2gh)` and `T = 2d/v₀` → ballistic flight (root keeps its momentum) → landing detected from the feet → spring-damper absorption initialized with the impact velocity.

### Two-bone IK
Law of cosines with pole-vector guidance. Upper and lower bones are oriented by mapping the (rest direction, rest hinge) frame onto the solved one, so the mid joint is a pure hinge with no twist and no hyperextension. Reach uses soft extension near full length (Dill-style exponential), and minimum and maximum flexion are enforced. Coincident targets and poles parallel to the reach direction have robust fallbacks.

### Joint limits
Swing–twist decomposition about each bone's axis. Rotation-vector swing components are clamped per anatomical axis (left side authored, right mirrored); fingers use curl ranges.

## 6. Verification

`npm run verify` (alias `npm run check`, used by CI) runs typecheck → 42 unit tests → production build → 6 Playwright e2e tests (headless Chromium, real WebGL). Coverage:

- FK correctness, IK accuracy (< 0.1 mm), unreachable/singular stability, and smooth partial blending.
- **Planted-foot slip < 2 mm** across walk, run (3.5 and 5.5 m/s), turns, stops, a 90° turn from standstill, sitting approach and jumps. The measured value is 0.0 mm.
- Smooth FK↔IK reach while walking, smooth IK-influence ramps, and auto-releasing hand anchors.
- Composition: linear atom weights, priority cascade, claims, contacts beating decorative motion, and simultaneous atoms not interfering.
- Continuous walk→run with real flight phases; style changing gait parameters rather than playback speed.
- Bit-identical determinism, and consistent results at 30, 60 and 144 fps.
- Joint limits respected under gait, gaze extremes and reaching.
- Retargeting is exact (< 0.1 mm) for foreign rigs with random bone axes, unmapped twist nodes, a 0.01-scaled armature, A-pose arms and other proportions.
- Behaviors: sitting, standing and jumping complete; a push triggers a recovery step.
- e2e: the scene renders; walk/run/stop runs with locked feet; pause/step works; the full Phase-3 composition demo passes with < 2 mm peak slip; inspector toggles, style presets, reach and sitting work.

## 7. Current limitations

- **Kinematic, not dynamic.** The root is a planned trajectory, the COM is approximated, and there are no torques or ground reaction forces. Balance recovery is a step trigger plus pelvis control, not a full controller.
- **Sharp turn starts.** Very sharp direction changes from standstill can produce a short, fast pelvis dip of a few centimeters, when the reach constraint catches a step plan that the curved hip path invalidated. Contact still holds.
- Facing follows the travel direction unless an explicit facing yaw is set (strafing and back-stepping emerge then). Gaze does not yet turn the whole body for targets behind it.
- Jumps are two-footed from standing or walking (the request waits for double support); there are no running leaps yet.
- Flat terrain only; the `Terrain` interface is in place for slopes and steps.
- **VRM/GLB import is untested with a real asset.** The `RetargetMap` math is verified on synthetic foreign rigs, but loading has not been exercised against a real VRM file in this repo, because no model is bundled for licensing reasons.
- Hands curl only; faces have blink only (via the expression channel). The mannequin uses rigid segments, not skinning.

## 8. Planned extensions

- **Behavior arbitration layer.** Blended transitions between behaviors (for example, sitting while turning), plus a "look-and-turn" behavior.
- **Terrain-aware placement.** Slopes, stairs and obstacle avoidance in the step planner; foot pitch from the terrain normal.
- **Dynamic balance.** A whole-body balance controller (QP over COM and angular momentum), or coupling to a rigid-body engine through the existing COM, support and contact interfaces.
- **Hands and face.** Grasp synthesis on hand anchors (finger IK onto object geometry); facial expression atoms through the expression channel.
- **Running leaps**, procedural landing roll, carrying loads (mass-model update changes lean and cadence), and multi-character interaction.
