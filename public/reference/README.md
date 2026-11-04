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
