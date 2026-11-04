# Walking reference

The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

- Original: https://mocap.cs.cmu.edu/ (subject 35, motion 01, walking).
- BVH conversion: Bruce Hahne / cgspeed, MotionBuilder-friendly 2010 release.
- Downloaded unchanged from https://github.com/una-dinosauria/cmu-mocap/blob/09a07f54f3bbb58797325f009282d0b2048a2871/data/035/35_01.bvh
- Original conversion notice and usage rights: `CMU-LICENSE.txt` (redistributed unchanged).
- Capture contains an added T pose at frame 0; the comparison excludes it.
- Analysis/display interval: 1.20–2.32 seconds, approximately consecutive left heel strikes. This is a manually selected stride, not a gait-event annotation supplied by CMU.
- Spatial normalization: scale all reference coordinates by canonical leg length / (LeftLeg offset length + LeftFoot offset length). No anatomical retargeting or joint-angle modification.
- Display removes horizontal root translation and synchronizes stride phase to the procedural clock. Therefore it compares poses/timing within a cycle, not absolute travel or natural playback cadence. Amber is measured capture; ivory is procedural.
- `baseline-walk.json`: measured from original engine commit `121079c`, default settings, 120 Hz, ticks 482–960. Knee flexion is 180 degrees minus hip–knee–ankle angle; curve bins are nearest sampled normalized phases.

The recording is a comparison asset only. Nothing in `src/engine` loads or plays it.

## Running and human comparison update

- Added `cmu-35-17.bvh`, subject 35 / motion 17, labeled **run/jog** in the conversion index. Downloaded unchanged from https://github.com/una-dinosauria/cmu-mocap/blob/09a07f54f3bbb58797325f009282d0b2048a2871/data/035/35_17.bvh . The existing `CMU-LICENSE.txt` covers this capture too.
- Running interval: **0.283333–1.033333 seconds**, approximately consecutive left contacts, manually selected by ankle braking/height. The capture is a jog, not a sprint reference.
- Both captures are now retargeted onto [the same human mesh](../models/README.md). The original joint data is retained unchanged. World rotation changes relative to the capture's first-frame T-pose drive the reference skin; native skin segment lengths are retained. Only display root height is fitted to the measured ankle heights. Raw BVH joint curves, leg-length normalized, remain the measurement source.
- The reference automatically switches from walk to run when the procedural walk/run blend crosses 0.5. The reference switch is discrete; it is not a captured walk-to-run transition. The procedural character continuously blends its gait mechanics.
- The reference remains phase-synchronized and retimed. It is not evidence of natural playback cadence, absolute travel, or identical anatomical retargeting. At idle the reference holds its last phase. Fingers are posed identically for display, not claimed as capture.
