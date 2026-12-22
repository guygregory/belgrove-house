"""Derive camera clearance, the rain shelter map and a street reflection probe."""
import json
from pathlib import Path
import cv2
import numpy as np
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh

WEB = Path(__file__).resolve().parents[2]
RAW = WEB / '.work' / 'raw'
OUT = WEB / 'docs' / 'assets'
cv2.setNumThreads(2)


def data(name):
    return json.loads((RAW / (name + '.json')).read_text('utf-8'))


objects, materials, tour = data('objects'), data('materials'), data('camera')
geo = np.memmap(RAW / 'geometry.raw', mode='r', dtype='u1')


class Model:
    def __init__(self, groups, skip=None):
        self.scene = EmbreeScene()
        positions, polygons = [], []
        n = 0
        for o in objects:
            if o['group'] not in groups or o['label'] or (skip and skip(o)):
                continue
            k = o['offset']
            j = k + o['vertices'] * 32
            v = geo[k:j].view('f').reshape(-1, 8)[:, :3]
            f = geo[j:j+16*o['triangles']].view('i').reshape(-1, 4).copy()
            positions.append(v)
            f[:, :3] += n
            polygons.append(f)
            n += len(v)
        self.xyz = np.ascontiguousarray(np.concatenate(positions), dtype='f')
        faces = np.concatenate(polygons)
        self.idx = np.ascontiguousarray(faces[:, :3], dtype='i')
        self.surface = faces[:, 3]
        self.mesh = TriangleMesh(self.scene, self.xyz, self.idx)

    def distance(self, points, directions, limit):
        return self.scene.run(np.ascontiguousarray(points, dtype='f'),
                              np.ascontiguousarray(directions, dtype='f'),
                              query='DISTANCE', dists=np.full(len(points), limit, 'f'))


shared = ('office', 'floors', 'shell', 'west', 'courts')
main = Model((*shared, 'ground', 'lower'))
# Rain only falls above the first roof, canopy or balcony hit from above.
resolution = 1024
x, z = np.meshgrid(np.linspace(-96, 96, resolution), np.linspace(-96, 96, resolution))
pts = np.stack([x, np.full_like(x, 100), z], axis=2).reshape(-1, 3)
heights = 100 - main.distance(pts, [[0, -1, 0]], 100)
heights = np.rint(np.clip(heights.reshape(x.shape) * 3, 0, 255)).astype('u1')
cv2.imwrite(str(OUT / 'shelter.png'), heights, [cv2.IMWRITE_PNG_COMPRESSION, 9])

# Use three rings of rays to find the nearest obstacle at each camera position.
angle = np.arange(144) * (2 * np.pi / 144)
directions = np.column_stack([np.cos(angle), np.zeros_like(angle), np.sin(angle)])
rays = np.tile(directions, (3, 1))
rings = np.repeat([[0, 0, 0], [0, -.27, 0], [0, .31, 0]], len(angle), axis=0)


def clearance(model, positions):
    pts = np.asarray(positions)[:, None, :] + rings
    d = model.distance(pts.reshape(-1, 3), np.tile(rays, (len(positions), 1)), 10)
    dist = d.reshape(len(positions), -1).min(1)
    # Leave headroom for the near plane. At a rail passage, rotate on the spot.
    return [round(max(.018, float(r * .77 - .13)), 3) for r in dist]


limits = {'views': {k: clearance(main, [view['eye']])[0] for k, view in tour['views'].items()}}
for k, tr in tour['tracks'].items():
    model = main if k not in ('foyer', 'void') else Model((*shared, k))
    v = clearance(model, [row[:3] for row in tr['poses']])
    limits[k] = v
    print(k, min(v), max(v))
    del model
print('Views', limits['views'])
(OUT / 'limits.json').write_text(json.dumps(limits, separators=(',', ':')) + '\n', 'utf-8', newline='\n')
del main

# Capture the surrounding architecture with the central volume excluded.
# The shader box-projects it on the viewer's reflection vector, replacing
# the empty sky pixels with the current weather and time of day.
city = Model(('courts', 'station', 'hotel', 'land', 'blocks', 'sky', 'horizon', 'rooftops', 'woodland'))
w = 2048
h = w // 2
colours = np.array([m['color'] for m in materials], 'f')
a, b = np.meshgrid((np.arange(w) + .5) / w, (np.arange(h) + .5) / h)
theta, phi = (a - .5) * (2 * np.pi), b * np.pi
dirs = np.stack([np.cos(theta) * np.sin(phi), np.cos(phi),
                 np.sin(theta) * np.sin(phi)], 2).reshape(-1, 3).astype('f')
origins = np.tile(np.array([0., 18., 0.], 'f'), (len(dirs), 1))
hits = city.scene.run(origins, dirs)
ok = hits >= 0
offset = hits[ok]
rgb = colours[city.surface[offset]].copy()
from_light = np.array([-.741, .394, .544], 'f')
i = city.idx[offset]
p, q, r = (city.xyz[i[:, j]] for j in range(3))
norm = np.cross(q - p, r - p)
norm /= np.maximum(np.linalg.norm(norm, axis=1, keepdims=True), 1e-6)
diff = .4 + .27 * norm[:, 1] + .62 * np.maximum(norm @ from_light, 0)
resp = rgb * np.maximum(diff[:, None], .21)
probe = np.zeros((len(hits), 4), 'u1')
probe[ok, :3] = np.rint(255 * np.clip(resp[:, ::-1], 0, 1) ** (1 / 2.2)).astype('u1')
probe[ok, 3] = 255
cv2.imwrite(str(OUT / 'reflections.webp'), probe.reshape(h, w, 4), [cv2.IMWRITE_WEBP_QUALITY, 90])
