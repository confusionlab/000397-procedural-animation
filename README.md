# Atomic Procedural Human Animation

A modular, fully procedural human animation engine in **TypeScript**, with an interactive **Three.js** laboratory.

Walking, running, turning, stopping, balancing, sitting, jumping, reaching and looking are all generated at runtime by small, composable **motion atoms**, constraints, inverse kinematics and lightweight physics. There are no animation clips, keyframes, motion capture or ML.

```
npm install
npm run dev        # http://localhost:5173
npm run verify     # typecheck + unit tests + build + Playwright e2e
```

## What's inside

- **Engine** (`src/engine`, no Three.js dependency):
  - VRM 1.0 canonical humanoid with spec validation.
  - Three-level control: intent and style → behaviors → atoms.
  - 31 motion atoms.
  - A central **Composer** with priority bands, region claims, cascades and task-space goals.
  - Analytic two-bone IK with continuous per-limb FK↔IK blending.
  - Swing–twist joint limits.
  - Segmental COM, support polygon and capture-point balance.
  - Rolling heel → ball foot contact.
  - Continuous walk↔run gait with emergent flight phases.
  - Sit/stand and jump behaviors.
  - Rig retargeting for arbitrary bone axes and A-poses.
  - Fixed 120 Hz simulation with render interpolation.
- **Demo** (`src/demo`):
  - Procedural mannequin on the same canonical skeleton, plus a VRM/GLB loader.
  - Control panel and a live motion-atom inspector.
  - Gait diagram.
  - Debug views: skeleton, joint axes, IK targets, contact pivots with a ×10 slip vector, footprints, COM, capture point and support polygon.
  - Pause and frame stepping.
  - A scripted **Phase-3 composition demo**.

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the design decisions, mathematical models, verification and limitations.

## API

```ts
import { ProceduralCharacter, Vec3 } from './src/engine';

const character = new ProceduralCharacter();            // procedural mannequin skeleton
character.setDesiredVelocity(new Vec3(0, 0, 1.4));      // walk forward at 1.4 m/s
character.setStyle({ energy: 0.8, confidence: 0.6, relaxation: 0.3 });
character.lookAt(new Vec3(2, 1.6, 5));
character.setAtomWeight('armSwing', 0.4);
character.reach('rightHand', new Vec3(-0.3, 1.1, 0.6)); // FK → IK; reach(hand, null) blends back
character.setIKWeight('leftLeg', 1);
character.update(dt);                                   // fixed-step sim + interpolation
character.renderPose;                                   // canonical pose (rotations relative to rest)
```

Other commands: `moveTo`, `setFacing`, `sit(seat)`, `standUp`, `jump`, `push`, `anchor(effector, point)`, `setAtomEnabled` and `setAtomParam`. `ProceduralWorld` hosts several characters.

## Demo controls

- **WASD / arrows** move relative to the camera. **Shift** runs. **Space** jumps.
- **P** pauses; **.** steps one frame.
- **Double-click** the ground to walk there.
- Click a target (gaze sphere, hand cubes, foot cones, bench) to drag it with the gizmo.
- **Composition demo** walks while tracking an orbiting gaze target. It changes arm-swing weight, energy and speed, and moves the right hand FK→IK→FK, then reports the peak planted-foot slip.

## Layout

```
src/engine/{math,rig,skeleton,ik,retargeting,physics,locomotion,state,motion/{atoms,behaviors,composition,parameters}}
src/demo/{scene,character,controls,debugging,scenarios}
tests/   vitest unit tests      e2e/   Playwright end-to-end tests      docs/   architecture
```
