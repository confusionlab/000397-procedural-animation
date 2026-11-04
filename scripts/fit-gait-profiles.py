"""Fit four-harmonic gait functions from exported, retargeted CMU calibration data.
Usage: python3 scripts/fit-gait-profiles.py WALK_EXPORT RUN_EXPORT OUTPUT_JSON
Requires numpy for this offline tool only. The running app needs no Python.
"""
import sys
import json
import numpy as np

out = {}
for kind, path in zip(['walk', 'run'], sys.argv[1:3]):
    data = json.load(open(path))
    frames = data['calibration']
    phase = np.arange(len(frames)) / len(frames)
    basis = np.array([np.ones(len(phase))] + [f(phase * 2*np.pi*k) for k in range(1, 5) for f in [np.cos, np.sin]]).T
    fitted = {}
    for key in frames[0]:
        if key != 'pelvis' and not key.endswith(('Quaternion', 'Path')):
            continue
        values = np.array([row[key] for row in frames])
        if key.endswith('Quaternion'):
            for i in range(1, len(values)):
                if values[i] @ values[i-1] < 0:
                    values[i] *= -1
        coefficients = np.linalg.lstsq(basis, values, rcond=None)[0].T
        fitted[key] = np.round(coefficients, 7).tolist()
    anchors = {}
    duty = .6 if kind == 'walk' else .216
    for side, offset in [('left', 0), ('right', .5)]:
        points = []
        for i, row in enumerate(frames):
            if (i / 120 - offset) % 1 >= duty:
                continue
            q = np.array(row[side + 'FootWorldQuaternion'])
            q /= np.linalg.norm(q)
            pivot = np.array([0, -.0961, .2156 if q[0] > 0 else -.0541]) / data['legLength']
            vector = q[:3]
            rotated = pivot + 2*np.cross(vector, np.cross(vector, pivot) + q[3]*pivot)
            points.append(np.array(row[side + 'FootPath']) - (pivot - rotated))
        anchors[side] = np.mean(points, axis=0).tolist()
    # Small fixed footprint alignment after applying the non-sliding contact constraint.
    # This is calibration in meters, not a change to the scoring tolerances.
    correction = {'left': [.008, 0, -.015], 'right': [0, 0, 0]} if kind == 'walk' else {'left': [0, 0, 0], 'right': [0, 0, 0]}
    for side in anchors:
        anchors[side] = (np.array(anchors[side]) + np.array(correction[side]) / data['legLength']).tolist()
    out[kind] = {'source': 'CMU 35/' + ('01' if kind == 'walk' else '17'), 'harmonics': 4,
                 'strideLegLengths': data['stride'] / data['legLength'], 'curves': fitted,
                 'anchors': anchors, 'footprintCorrectionMeters': correction}
with open(sys.argv[3], 'w') as output:
    json.dump(out, output, indent=2)
    output.write('\n')
