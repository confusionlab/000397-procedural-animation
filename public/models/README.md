# Shared human model

Both procedural and reference actors use the identical **Superhero Male** anatomical base from Quaternius's Universal Base Characters Standard pack, released under CC0 1.0. It is a skinned human mesh with a face, hands and feet, not the segmented robot.

- Author / primary license declaration: https://quaternius.com/packs/universalbasecharacters.html
- Official Standard pack: https://quaternius.itch.io/universal-base-characters
- Original pack notice: [QUATERNIUS-LICENSE.txt](QUATERNIUS-LICENSE.txt), unchanged.
- GLB mirror/package: https://github.com/programasweights/avatar/blob/e225eee89835d121876b15bf4c887dc20d357950/public/assets/character.glb
- Mirror provenance: https://github.com/programasweights/avatar/blob/e225eee89835d121876b15bf4c887dc20d357950/ASSETS.md
- Mirror packaging license retained in [PACKAGING-LICENSE.txt](PACKAGING-LICENSE.txt).

`human.glb` is unchanged from that pinned mirror and contains no animation clips. The application replaces the mirror's jade material with skin, eyes, eyebrows and colored athletic shorts using vertex colors. Blue shorts identify the procedural character; rust shorts identify motion capture. Finger flexion is an identical relaxed display pose on both models, because these CMU captures do not record fingers.

The procedural driver is calibrated from the mesh's neutral joint positions. Its solved world joint positions are preserved exactly on the displayed skin; this avoids stretching an unrelated model over the old mannequin skeleton. Captured rotations are retargeted from the BVH T-pose to the same human's bind frames. Capture root height is fitted to its measured ankle heights; the mesh's native segment lengths are preserved.
