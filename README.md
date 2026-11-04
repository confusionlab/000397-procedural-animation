# ATOMIC — Procedural Human Motion Laboratory

A TypeScript / Three.js laboratory with a **mocap-calibrated procedural gait**: compact analytic phase functions, live foot placement, non-sliding contacts, reach constraints and IK. The character does not load or play BVH clips. The periodic movement style is fitted offline from CMU data; it is not claimed to emerge from physics alone. An independent captured actor uses the same human mesh for comparison. No backend or ML.

## Run locally

Requires **Node.js 22.12+** and npm. A WebGL-capable browser is required for the demo; the engine's tests run without WebGL.

```sh
npm ci
npm run dev
```

Vite prints the local address (default port 5173). Everything, including the procedural mannequin, is generated locally. No model download, external fonts, service credentials or API calls are needed. `npm run build` produces `dist/`; `npm run preview` serves that production build.

## Try this experiment

1. Start with **Walk** in the Motion panel. Increase desired speed continuously, or choose **Run** to introduce flight phases.
2. Change energy, arm swing, stride, cadence and heading. The root moves through world space; the orbit camera follows it by default. This is not an in-place animation with a scrolling floor.
3. In **Rig**, enable gaze and move its independent target. Enable left-hand IK while walking; move back toward zero to release the arm into procedural FK.
4. Click a visible target, then drag the translation gizmo. Moving a hand target switches to **World anchor**. **Follow body** keeps a carried/reaching target relative to the character instead. An unreachable hand is clamped to anatomical reach, not allowed to stretch.
5. Turn on skeleton, axes, center of mass and support overlays. Foot rings are lime during stance and coral during swing. The amber marker is estimated COM; the coral ground marker is a motion-aware capture-point diagnostic, not a stability guarantee.
6. Inspect the **Atoms** panel. Each responsibility has a toggle, weight, anatomical region, output type and description. Disabling essential contact/support atoms intentionally exposes broken support rather than silently keeping them active.
7. **Space** pauses/resumes; **.** advances one **1/120-second simulation tick**. The playback buttons work as well. Shortcuts do not intercept typing or focused controls. Reset reloads the initial experiment and settings; Home resets only the camera.

On phones, use **Controls** to expand the configuration panel. All controls are labeled and keyboard accessible.

### Contact authority and IK/FK

User leg IK weights apply to free motion. A swing foot progressively reacquires full IK before touchdown, and a planted contact always has full constraint authority. Lowering a leg slider does **not** permit sliding a planted foot. Dragged free-foot targets are subordinate to stance contacts. These intentional overrides are part of the composition policy, not disconnected IK/FK modes.

### Importing VRM

The Rig panel accepts **self-contained local VRM 1.0** files using the official three-vrm loader and normalized bones. VRM 0.x, non-VRM glTF, external-resource references and malformed files are rejected without replacing the current mannequin. Models remain on your machine. The import code is lazy-loaded.

**VRM import is a retarget visualization preview:** uniform stature fitting and rest-relative quaternion transfer do not preserve foot/hand endpoints for avatars with different limb ratios. Contact diagnostics always describe the canonical simulated skeleton, **not the imported mesh**. Avatar-side contact IK/proportion fitting is future work. The engine is tested with several limb lengths and body proportions. The default [CC0 human](public/models/README.md) has a dedicated adapter that preserves solved joint endpoints; imported VRMs still use the separate preview adapter. Importer tests use generated VRM fixtures and the actual loader, not a mocked animation engine. Artist-authored VRM appearance has not been visually certified.

## Library API

The engine imports no DOM, renderer or demo code. Use an instance per character:

```ts
import { Vector3 } from 'three';
import { ProceduralCharacter, createCanonicalRig } from './src/engine';

const character = new ProceduralCharacter(createCanonicalRig({ scale: 1, leg: 1 }));
scene.add(character.rig.motionRoot);
character.setDesiredVelocity(1.5);
character.setMovementDirection(new Vector3(0.3, 0, 1));
character.setStyle({ energy: 0.8, confidence: 0.7, relaxation: 0.3 });
character.lookAt(new Vector3(2, 1.6, 3));
character.setIKTarget('leftHand', new Vector3(0.4, 1.2, 0.4));
character.setIKWeight('leftHand', 1);
character.setAtomWeight('armSwing', 0.4);

function animate(deltaSeconds: number) {
  character.update(deltaSeconds);
  character.interpolate();
  renderer.render(scene, camera);
}
```

`update()` advances a deterministic fixed-step simulation; `interpolate()` applies a temporary render pose. The next update automatically restores authoritative simulation transforms. `step()` advances exactly one tick and leaves the solved simulation pose visible. Use simulation diagnostics, not interpolated bone transforms, for contact assertions. A newly constructed instance performs one initial tick to establish support. Rendering gaps over 250 ms deliberately discard excess time.

`RigAdapter` / `CalibratedRig` accept semantic bones, calibrate their quaternion rest poses, measure lengths and validate hierarchy compatibility. `motionRoot` is separate from the VRM `hips` bone. The canonical rig contains all **55 official VRM 1.0 names**, including the **15 required bones**, optional torso/eyes/jaw/toes/shoulders and all finger chains. Facial expressions and finger control have typed extension hooks; articulated expressions/grasping are not implemented.

### Module map

| Module | Responsibility |
| --- | --- |
| `src/engine/Character.ts` | Intent API, fixed clock, deterministic frame pipeline, snapshots, FK/IK realization |
| `src/engine/rig/` | VRM semantics/validation, rest calibration, canonical proportions, optional VRM preview |
| `src/engine/locomotion/` | Shared phase, acceleration, explicit contact events, support-aware cadence, predictive placement |
| `src/engine/motion/atoms/` | Contact, swing trajectory, coordinated leg FK, weight transfer, pelvis support/rotation, torso, arms, head, posture, inertia, breathing, idle, balance, gaze and foot roll |
| `src/engine/motion/composition/` | Stable joint layering, weighted task goals and hard-constraint precedence |
| `src/engine/motion/behaviors/` | Persistent interaction goals and reach/anchor coordination |
| `src/engine/ik/` | Analytical two-bone geometry, flexion limits, poles, calibrated rotation solving |
| `src/engine/physics/` | Weighted segment COM and quasi-static support/capture diagnostics |
| `src/demo/` | Procedural mannequin, WebGL scene, controls, draggable targets and visual diagnostics |

See [architecture and technical decisions](docs/ARCHITECTURE.md) for the eight pre-implementation decisions, coordinate conventions, mathematical models and extension seams.

## Verify

```sh
npm test
npm run build
npx playwright install chromium
npm run test:e2e
```

`npm run check` runs unit tests, type checking/production build and Chromium E2E tests. Playwright starts a dev server if one is not already available. It retains traces and screenshots on failure in ignored `test-results/`; the first E2E test attaches a full-page screenshot. Browser tests use software WebGL so they can run without GPU acceleration. Frame-time numbers in a background/software-rendered test browser are not representative of native foreground performance.

Tests cover known FK endpoints; reachable, singular and unreachable IK; flexion bounds and rotated rest axes; different proportions; deterministic priority/weight composition; world anchors and sub-millimeter planted endpoint error; walk/run/turn/stop events; flight; continuous speed; hand IK acquisition/release; pre-touchdown leg reacquisition; low-speed movement; cadence extremes; minimum swing duration; ground clearance and free-leg continuity; pelvis continuity; gaze acquisition; and equivalent 30/60/144 Hz rendering. E2E tests exercise actual WebGL rendering, control inputs, simultaneous motion/gaze/reach, real mouse-dragged world anchors, playback, diagnostics, invalid import recovery and mobile layout. GitHub Actions runs the same checks on pushes and pull requests.

## Current limitations and next work

- This is a **kinematic, physically motivated prototype**, not a rigid-body simulation or a guarantee of human-quality motion. No force/torque solve, collisions, self-collision, terrain adaptation or dynamic balance optimization.
- Running uses duty-factor flight and a small gravity-informed arc, not ballistic root dynamics. Body mass affects secondary spring response, not a complete mass/inertia matrix.
- Contact feasibility can raise actual cadence above the requested cadence multiplier. An active swing also imposes a proportion-scaled minimum duration, preventing a later cadence increase from compressing its trajectory. Pelvis reach projection compensates for support geometry; these are kinematic feasibility rules, not force-based balance.
- Foot roll uses geometric heel/toe stance pivots and swing orientation. Physical toe joints, terrain normals, friction and force-driven push-off are not implemented. Pivot dimensions scale from ankle height; custom foot geometry may need adapter-specific dimensions.
- Anatomical constraints cover limb flexion, reach and bounded gaze/posture generators. They are not a complete 3D joint-cone/twist-limit or self-collision system.
- Atom contributions and composed vectors/quaternions reuse pools after warmup. Some bookkeeping and render/debug paths still allocate temporary objects. This is an inspectable single-character prototype, not a benchmarked crowd runtime.
- VRM retargeting has the preview limits described above. Arbitrary GLB mapping UI is not implemented.
- Sitting/standing, jumping/landing, multi-contact object manipulation, finger grasping and facial expression are **planned extensions**, not superficial demo modes. They should reuse the same goals, contacts, atoms and solvers.

Source is intended to be useful independently of the demo. Improve motion credibility and constraint tests before adding behavior count.

## Human walk/run comparison

Click **Compare real walk / run** in the viewport. Both figures use the same [Quaternius CC0 human mesh](public/models/README.md): **blue shorts = procedural**, **rust shorts = captured**. The comparison automatically selects **CMU 35/01 walking** or **CMU 35/17 run/jog** as the procedural gait changes. Pause and single-step to inspect poses.

The reference is retargeted and synchronized to the procedural stride phase. Its root travel is removed, and it is retimed; it is not playing at its original speed. The reference switches discretely between two captured cycles, while the procedural character continuously blends its gait rules. At idle the captured actor holds its last phase. Fingers use the same relaxed display pose because CMU does not record them.

Running uses its own cadence, shorter ground contact, longer recovery/flight, deeper recovery clearance and bent-elbow arm motion. Faster movement reduces duty factor; stride, landing placement and reach constraints remain coordinated. Walking retains double support, late toe-off, load transfer and delayed final extension. No capture clips or animation mixers run inside the procedural engine. Its continuous gait functions are calibrated from capture; foot placement and contact correction remain responsive to live commands.

[Current comparison and iteration report](docs/LOCOMOTION-ITERATION.md) · [Measured curves](docs/locomotion-comparison.json) · [Capture provenance](public/reference/README.md)

```sh
GAIT_REPORT=docs/locomotion-comparison.json npx vitest run tests/locomotion-reference.test.ts
npm run check
```

The earlier [walk-only report](docs/WALK-ITERATION.md) and [results](docs/walk-comparison.json) describe the previous commit and remain as iteration history.

## Whole-body matching

The current [whole-body report](docs/WHOLE-BODY-MATCH.md) replaces knee-only error as the primary quality check. It evaluates eight equally weighted regions: legs, feet, arms, torso, head, pelvis, timing and motion flow. Match means checks pass fixed limits: 10° directions/orientations, 5 cm endpoints, 3 cm pelvis path, cadence within 10%, and endpoint velocity within 0.20 m/s + 25% of reference speed. It does not mean literal motion identity.

```sh
WHOLE_BODY_REPORT=docs/whole-body-comparison.json npx vitest run tests/whole-body.test.ts
npm run check
```

Use **http://127.0.0.1:5173/** for this checkout if another local server is bound to IPv6 localhost. The original workspace can retain its separate development state.
