# Atomic: decisions before implementation

## Scope

The prototype prioritizes foundations, walking, and simultaneous gaze/reach/breathing, with continuous walk/run contact mechanics. Sitting, jumping, arbitrary GLB mapping UI, full-body optimization and realistic toe articulation remain extensions, not implemented behaviors.

## Eight design decisions

1. **Atom granularity:** one reusable responsibility (contact, swing trajectory, weight shift, arm swing, breathing), not one controller per joint. Atoms declare regions, priority and outputs. They never write the skeleton.
2. **Coordination:** gait state, explicit contact events and placement belong to one locomotion controller. Independent leg oscillators cannot guarantee compatible support. Atoms consume the same shared frame context; swing trajectory updates the planned foot target, never skeletal transforms.
3. **Representation:** hybrid quaternion rest-relative joint deltas, pelvis offsets and task-space limb goals. This preserves expressive FK while allowing reliable contacts.
4. **Conflicts:** joint offsets compose in stable priority/id order; exclusive joint preferences consume remaining influence from highest priority. Soft task goals select the highest priority tier per limb and normalize weights within that tier in stable atom-id order. Hard tasks are separate authority: no soft priority can replace or average them. Incompatible hard tasks select highest priority, then stable atom id, rather than averaging two contacts. Planted-foot constraints override decorative motion and user leg IK weights. Final two-bone solves enforce reach and flexion limits. Contact diagnostics compare actual ankles with their rolling stance targets; the corresponding ground pivots remain fixed.
5. **Contact and IK/FK:** planted feet are world-space hard constraints; a user weight cannot weaken them. Free hands acquire targets from the current FK endpoint, with a smoothed target and influence. Releasing IK fades the persistent solved target into that frame's generated FK through quaternion interpolation. A coordinated leg-FK atom provides a compatible free-leg posture. Swinging feet progressively regain full constraint authority before touchdown, even if the requested free-leg IK weight is zero. A final ground guard solves any penetrating free ankle back above the flat floor. This avoids changing a limb's mode permanently and avoids snapping into contact at landing.
6. **Walk/run:** velocity drives stride, cadence, clearance and duty factor continuously. Walking and running have separate cadence, duty, swing timing, clearance, landing-offset and arm-posture rules, blended continuously by normalized speed. Walking duty decreases from about 0.64 toward 0.56; running duty decreases from 0.24 toward 0.18 with speed. Duty above 0.5 gives double support; below 0.5 permits flight. Each leg samples its duty only on a new cycle so a style/speed change does not silently release or replant a contact halfway through stance.
7. **Physics:** acceleration limits, weighted segment COM, quasi-static support correction, gravity-informed running arc and damped lean are approximations. This is kinematic character animation, not a force/torque-consistent rigid-body simulation. Gravity influences the normalized walk/run transition; mass influences the acceleration-lean spring. The periodic body arc is calibrated, not a ballistic solution. There is no assertion of dynamic stability.
8. **Retargeting:** canonical VRM semantic names, measured limb lengths, separate motion root, calibrated bone rest quaternions and world-space swing alignment. The bundled human has a calibrated driver generated from its actual neutral joint positions; the visible skin preserves solved world endpoints. Its skin contains no clips. The independent CMU display retargets capture rotations to the same skin, fitting root height to measured ankle heights. VRM 1.0 import uses the official three-vrm normalized rig, then copies canonical deltas onto calibrated normalized bones. This importer is explicitly a visual preview: stature fitting is uniform and different limb ratios do not preserve task-space endpoints. Contact diagnostics remain canonical. A production adapter needs avatar-side limb IK and contact/proportion fitting. Arbitrary GLB sources will need explicit mapping and validation.

## Coordinates and pipeline

Meters, seconds, kilograms, Y-up, local +Z forward, anatomical left = +X. Quaternions throughout. A fixed 1/120-second clock receives intent, integrates velocity, updates gait contacts/placement, evaluates atoms, composes goals, constructs FK from the rest pose, solves contacts and free-limb IK, estimates COM, and snapshots transforms. Rendering interpolates snapshots without mutating simulation state. Frame gaps are capped at 0.25 seconds to avoid a spiral of death; time in excess is intentionally discarded.

The engine uses Three.js math and Object3D transformations but imports no renderer, DOM, UI or animation mixer. It can run headlessly in tests. Each instance owns its state. Atom goal objects and composer vector/quaternion buffers are pooled after warmup; this is not a claim of a completely allocation-free runtime. The engine evaluates four-harmonic analytic phase functions calibrated offline from two captures; the periodic style is data-derived. It loads no BVH, sampled pose sequence, animation mixer or ML model. Live foot planning, fixed ground pivots, swing boundary correction and IK adapt the motion to user commands.

## Mathematical models

- Velocity: vector acceleration limited toward intent, exponential response for orientation.
- Stride: leg-length-scaled speed/energy mapping and calibrated footprint placement; walking cadence = speed / (2 × step travel), with a separate leg-length-scaled running cadence model. A reach-driven lower bound considers speed, duty and current trailing contacts. This can override an infeasibly low cadence request. Step endpoints predict root displacement under the current acceleration command and continue replanning until late swing, then settle before contact. Landing offsets clamp relative to the predicted touchdown root, never relative to the earlier lift-off root.
- Pelvis support follows rolling support ankles and the incoming swing ankle's current geometry, with late-swing preparation, load absorption and rate-limited upward recovery. A persistent horizontal pelvis offset projects toward the support legs' reach disks before vertical reach correction; it decays back toward intent as reach permits. Reach-driven vertical compression also persists and recovers at a bounded speed, avoiding upward pops when a target becomes reachable again. Late landing replanning is bounded by the current root's shrinking reach cone. Hard reach correction remains authoritative; smoothing must never hide an unreachable planted foot.
- Swing: time-warped quintic horizontal interpolation delays extension while an earlier-peaking clearance arc lifts the ankle; endpoint offsets meet the rolled heel-strike pose. Stance keeps a fixed ground pivot and moves the ankle around it, blending heel rocker, flat support and toe rocker. The shared phase clock respects a minimum active swing duration of `0.16 * sqrt(legLength / 0.86)` seconds, so sudden reach-driven cadence increases cannot compress an already airborne leg into an implausibly fast trajectory. This changes trajectory timing, not the final pose through cosmetic smoothing.
- IK: analytical law of cosines with projected pole vector and deterministic singular fallback; distance clamps enforce flexion bounds and avoid hyperextension. Solve calibrated rest-axis world rotations, convert to parent-local quaternions, then blend per limb.
- Balance: weighted segment centers, horizontal support interval/capsule and motion-aware lean. No support exists during flight. This diagnostic must not be interpreted as a proven stability criterion.
- Secondary motion: calibrated coordinated torso/arm/head functions plus an acceleration spring-damper at the fixed step; configurable mass, stiffness and damping.

## Extension seams

RigAdapter encapsulates semantic bones and rest calibration; MotionAtom contributes without mutating the rig; behavior controllers own contact state; intent/style mapping never touches bones; the composer owns conflict resolution. Future seating needs a seat-contact planner, jumping needs a vertical root/contact controller, and carrying adds persistent hand goals using the existing limb transitions. Finger chains, jaw, eyes and expression hooks are separate from locomotion.

See [LOCOMOTION-ITERATION.md](LOCOMOTION-ITERATION.md) for source data, comparison method and practical limits.

## Standards

- VRM 1.0 humanoid: https://github.com/vrm-c/vrm-specification/blob/master/specification/VRMC_vrm-1.0/humanoid.md
- three-vrm normalized humanoids: https://pixiv.github.io/three-vrm/docs/classes/three-vrm.VRMHumanoid.html
- Three.js: https://threejs.org/docs/

Further implementation details, verification commands and known limitations are in the README.

## Whole-body calibration and score

[WHOLE-BODY-MATCH.md](WHOLE-BODY-MATCH.md) specifies the fixed eight-region score, calibration intervals, extra-interval checks, and limits. `calibratedProfiles.json` contains four-harmonic coefficients, not frames. `scripts/fit-gait-profiles.py` reproduces the offline fit from exported reference samples. The current knee check compares identical retargeted anatomy; earlier raw-BVH knee reports remain historical rather than being silently reinterpreted.

A free swing retains the gait family and activity present at lift-off until landing. This prevents an abrupt run-to-idle command from collapsing its recovery arc. Stance sole geometry is explicit per rig, and the free-foot sole envelope guards floor clearance. Hard-contact min/max reach takes priority over soft recovery posture.
