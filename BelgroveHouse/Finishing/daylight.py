"""Precompute low-frequency daylight for the four close camera routes.

In each room, integrate visible openings against a spherical Fibonacci set
and retain the first angular moment. The fragment shader evaluates this
smooth diffuse field with the actual surface normal. Geometry and dynamic
reflections stay separate. Coordinates and units match extract.py.
"""
from pathlib import Path
import gzip
import json
import math
import struct
import time

import cv2
import numpy as np
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh

WEB = Path(__file__).resolve().parents[2]
RAW = WEB / '.work' / 'raw'
DEST = WEB / 'docs' / 'assets' / 'light.bin.gzdata'
geometry = np.memmap(RAW / 'geometry.raw', mode='r', dtype='u1')
objects = json.loads((RAW / 'objects.json').read_text('utf8'))
materials = json.loads((RAW / 'materials.json').read_text('utf8'))
transparent = np.array([m['alpha'] > 0 or m['name'] == 'Belgrove | north light box'
                        for m in materials])
start = time.perf_counter()


def build(key):
    pts, faces, offset = [], [], 0
    for o in objects:
        if o['label'] or 'instances' in o:
            continue
        if o['group'] not in ('office', 'floors', 'shell', 'west', 'ground', 'lower', key):
            continue
        if key in ('void', 'foyer') and o['group'] in ('ground', 'lower'):
            continue
        i = o['offset']
        j = i + o['vertices'] * 32
        v = geometry[i:j].view('f').reshape(-1, 8)[:, :3]
        f = geometry[j:j + o['triangles'] * 16].view('i').reshape(-1, 4)
        solid = ~transparent[f[:, 3]]
        if not solid.any():
            continue
        pts.append(v)
        faces.append(f[solid, :3] + offset)
        offset += len(v)
    scene = EmbreeScene()
    owner = TriangleMesh(scene, np.ascontiguousarray(np.concatenate(pts)),
                         np.ascontiguousarray(np.concatenate(faces)))
    return scene, owner


def field(key, low, high, size, samples=320):
    scene, owner = build(key)
    x, y, z = [np.linspace(a, b, n, dtype='f') for a, b, n in zip(low, high, size)]
    Z, Y, X = np.meshgrid(z, y, x, indexing='ij')
    sites = np.column_stack((X.ravel(), Y.ravel(), Z.ravel())).astype('f')
    energy = np.zeros((len(sites), 4), 'f')
    for i in range(samples):
        height = 2 * ((i + .5) / samples) - 1
        az = i * 2.399963229728653
        r = math.sqrt(1 - height * height)
        direction = np.array([[r*math.cos(az), height, r*math.sin(az)]], dtype='f')
        d = scene.run(sites, direction, query='DISTANCE', dists=np.full(len(sites), 65, 'f'))
        # A diffuse sky, sky-coloured bounce from the opposite facades, and a
        # small contribution from open, long paths inside double-height spaces.
        value = (d > 64) * (.82 + .74 * height) + .004 * np.minimum(d, 9)
        energy[:, 0] += value
        energy[:, 1:] += value[:, None] * direction
    energy /= samples
    # Smooth horizontally before normalising the first moment. Keep vertical
    # layers distinct so the ceiling never receives light from the next storey.
    volume = energy.reshape(size[2], size[1], size[0], 4)
    for i in range(size[1]):
        volume[:, i] = cv2.GaussianBlur(volume[:, i], (7, 7), 1.02)
    total = np.maximum(energy[:, :1], .0001)
    energy[:, 1:] = np.clip(.5 + .5 * energy[:, 1:] / total, 0, 1)
    energy[:, 0] = np.sqrt(np.minimum(1, energy[:, 0] * 2.5))
    data = np.rint(255 * energy).astype('u1')
    print(key, len(sites), 'probes', np.percentile(data[:, 0], [0, 25, 50, 80, 95, 100]),
          round(time.perf_counter()-start, 2), 's', flush=True)
    np.save(RAW / (key + '-field.npy'), data.reshape(size[2], size[1], size[0], 4))
    return data.tobytes()


grids = {
    'office': ([-18, 5.08, -40], [18, 9.16, 44], [73, 10, 169]),
    'void': ([-18, -4.23, -4], [18, 4.47, 44], [73, 18, 97]),
    'foyer': ([-18, -4.23, -4], [18, 4.47, 44], [73, 18, 97]),
    'west': ([-21, 18.84, -41], [-7, 25.61, 5], [36, 15, 116])
}
index, blobs = [], []
for name, definition in grids.items():
    blobs.append(field(name, *definition))
    index.append([name, *definition])
header = json.dumps(index, separators=(',', ':')).encode()
with DEST.open('wb') as dest:
    with gzip.GzipFile(filename='', mode='wb', fileobj=dest, mtime=0, compresslevel=9) as stream:
        stream.write(struct.pack('<I', len(header)))
        stream.write(header)
        for data in blobs:
            stream.write(data)
print(DEST.name, DEST.stat().st_size)
