"""Bake ambient visibility and pack the local Blender extraction for WebGL 2.

Positions are quantised in one shared grid per distance band. Material IDs,
octahedral normals, UVs and ambient visibility are de-interleaved before gzip.
The browser uses ordinary indexed BufferGeometry and native DecompressionStream.
"""
import argparse
from collections import defaultdict
import gzip
import hashlib
import json
from pathlib import Path
import struct
import time

import numpy as np

HERE = Path(__file__).resolve().parent
WEB = HERE.parents[1]
RAW = WEB / '.work' / 'raw'
CACHE = WEB / '.work' / 'visibility'
CACHE.mkdir(exist_ok=True, parents=True)
OUT = WEB / 'docs' / 'assets'
OUT.mkdir(exist_ok=True, parents=True)

parser = argparse.ArgumentParser()
parser.add_argument('--draft', action='store_true', help='Quick geometry check without ambient rays')
parser.add_argument('--samples', type=int, default=24)
args = parser.parse_args()
start = time.perf_counter()


def note(*line):
    print(f'{time.perf_counter()-start:6.1f}s', *line, flush=True)


def read(name):
    return json.loads((RAW / (name + '.json')).read_text('utf-8'))


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), allow_nan=False).encode()


def unit(a):
    return a / np.maximum(np.linalg.norm(a, axis=-1, keepdims=True), 1e-10)


def select(o):
    """Split optional refinements from the shared, always available structure."""
    cat = o['group']
    if cat == 'botany':
        return 'planting'
    if cat in ('early', 'late', 'plants'):
        return 'life'
    if cat in ('rooftops', 'woodland'):
        return 'roofs'
    if cat in ('blocks', 'sky', 'land', 'horizon'):
        return 'london'
    if cat in ('type', 'hotel', 'station', 'west', 'grid') or o['label'] or 'Underground' in o['name']:
        return 'street' if cat in ('hotel', 'station', 'type') else 'house'
    if o['detail'] > 0:
        if cat in ('floors', 'lower') or 'granite joints' in o['name']:
            return 'fine'
        return 'fittings'
    return 'street' if cat == 'courts' else 'house'


objects = read('objects')
mats = read('materials')
geo = np.memmap(RAW / 'geometry.raw', mode='r', dtype='u1')
glass = np.array([m['alpha'] > 0 for m in mats])
texture = np.array([bool(m['texture']) for m in mats])
tile = np.array([m['tile'] for m in mats], 'f')
ranges = {}


def mesh(o):
    at = o['offset']
    end = at + o['vertices'] * 32
    return (geo[at:end].view('<f4').reshape(-1, 8),
            geo[end:end + o['triangles'] * 16].view('<i4').reshape(-1, 4))


def unique_rows(a):
    """Return stable indices. Keeping spatial neighbours together helps both cache and gzip."""
    view = np.ascontiguousarray(a).view(np.dtype((np.void, a.dtype.itemsize * a.shape[1]))).ravel()
    _, idx, inv = np.unique(view, return_index=True, return_inverse=True)
    order = np.argsort(idx, kind='stable')
    lut = np.empty(len(order), 'i')
    lut[order] = np.arange(len(order))
    return idx[order], lut[inv.ravel()]


def octahedron(normals):
    p = normals / np.maximum(np.abs(normals).sum(axis=1, keepdims=True), 1e-8)
    folded = (1 - np.abs(p[:, 1::-1])) * np.where(p[:, :2] >= 0, 1., -1.)
    return np.rint(127 * np.where(p[:, 2:3] < 0, folded, p[:, :2])).astype('i1')


def scene_acceleration(kind):
    from embreex.rtcore_scene import EmbreeScene
    from embreex.mesh_construction import TriangleMesh

    scene = EmbreeScene()
    pos, faces = [], []
    count = 0
    key = hashlib.sha256()
    for o in objects:
        cat = o['group']
        if cat in ('void', 'foyer') and kind != cat:
            continue
        if kind != 'normal' and cat in ('ground', 'lower'):
            continue
        if cat in ('early', 'late', 'plants', 'botany', 'grid', 'sky', 'horizon', 'woodland',
                   'blocks', 'rooftops', 'land') or o['label']:
            continue
        v, f = mesh(o)
        solid = ~glass[f[:, 3]]
        if not solid.any():
            continue
        pos.append(v[:, :3])
        faces.append(f[solid, :3] + count)
        count += len(v)
    xyz = np.ascontiguousarray(np.concatenate(pos), dtype='f')
    idx = np.ascontiguousarray(np.concatenate(faces), dtype='i')
    key.update(xyz)
    key.update(idx)
    tri = TriangleMesh(scene, xyz, idx)
    note('Occluders', kind, len(idx))
    return scene, tri, key.hexdigest()[:15]


def ambient(scene, points, normals):
    """Cosine-weighted hemisphere. A long, low energy tail gives the interiors depth."""
    # Deterministic Fibonacci spiral with independent tangents for wall and slab faces.
    t = np.zeros_like(normals)
    t[:, 2] = 1
    t[np.abs(normals[:, 2]) > .90] = (1, 0, 0)
    u = unit(np.cross(normals, t))
    v = np.cross(normals, u)
    occlusion = np.zeros(len(points), 'f')
    for sample in range(args.samples):
        r = ((sample + .5) / args.samples) ** .5
        angle = sample * 2.399963229728653
        direction = (normals * float((1 - r * r) ** .5)
                     + u * float(r * np.cos(angle)) + v * float(r * np.sin(angle)))
        distances = scene.run(points, np.ascontiguousarray(direction, dtype='f'),
                              query='DISTANCE', dists=np.full(len(points), 18., 'f'))
        occlusion += .58 / (1 + 2.1 * distances) + .42 * np.maximum(0, 1 - distances / 18)
    return np.clip(1 - occlusion / args.samples, 0, 1)


def bake(parts, kind):
    if args.draft:
        return
    scene, owner, digest = scene_acceleration(kind)
    for part, items in parts.items():
        detail = hashlib.sha256()
        for obj in items:
            vertices, faces = mesh(obj)
            detail.update(vertices)
            detail.update(faces)
        key = detail.hexdigest()[:16]
        cache = CACHE / f'{kind}-{part}-{digest}-{key}-{args.samples}.npz'
        if cache.exists():
            with np.load(cache) as z:
                if len(z.files) == len(items) and all(len(z[str(i)]) == o['vertices'] for i, o in enumerate(items)):
                    for i, o in enumerate(items):
                        ranges[o['offset']] = z[str(i)]
                    note('Cached', kind, part)
                    continue
        points, norm, lengths = [], [], []
        for o in items:
            v, f = mesh(o)
            xyz, n = v[:, :3], v[:, 3:6]
            # Push the sample a short distance into its own face. A shared
            # corner can otherwise end up inside a neighbouring wall or reveal.
            centroid = xyz[f[:, :3]].mean(axis=1)
            anchor = xyz.copy()
            for c in range(3):
                anchor[f[:, c]] = centroid
            delta = anchor - xyz
            inset = delta * np.minimum(.63, .23 / np.maximum(np.linalg.norm(delta, axis=1, keepdims=True), 1e-6))
            points.append(xyz + n * .0135 + inset)
            norm.append(n)
            lengths.append(len(v))
        xyz = np.concatenate(points)
        n = np.concatenate(norm)
        # Only cast rays once per matching oriented corner.
        keys = np.column_stack((np.rint(xyz * 64).astype('i'), np.rint(n * 32).astype('i')))
        idx, remap = unique_rows(keys)
        note('Baking', kind, part, len(idx), 'samples ×', args.samples)
        exp = np.empty(len(idx), 'f')
        for j in range(0, len(idx), 120000):
            ids = idx[j:j + 120000]
            exp[j:j + len(ids)] = ambient(scene, xyz[ids], n[ids])
        packed = np.rint(31 * exp[remap]).astype('u1')
        samples = np.split(packed, np.cumsum(lengths)[:-1])
        np.savez(cache, **{str(i): a for i, a in enumerate(samples)})
        for o, a in zip(items, samples):
            ranges[o['offset']] = a


for kind in ('normal', 'void', 'foyer'):
    parts = defaultdict(list)
    for o in objects:
        if o['group'] in ('void', 'foyer'):
            if kind == o['group']:
                parts['house'].append(o)
            continue
        if (kind == 'normal' and select(o) in ('house', 'street', 'fittings', 'fine')
                and o['group'] != 'grid' and not o['label']):
            parts[select(o)].append(o)
    bake(parts, kind)


def packet(group, items, shared, info):
    """Separate transparent passes and split out large worlds into cullable cells."""
    v, f, amb, protect, scale, uv_mode = [], [], [], [], [], []
    off = 0
    for o in items:
        corners, faces = mesh(o)
        v.append(corners)
        ranges_for_mesh = ranges.get(o['offset'])
        default = 29 if group not in ('office', 'foyer', 'void', 'floors') else 18
        amb.append(ranges_for_mesh if ranges_for_mesh is not None else np.full(len(corners), default, 'u1'))
        faces = faces.copy()
        faces[:, :3] += off
        f.append(faces)
        off += len(corners)
        name = o['name']
        keep = (o['label'] or group in ('hotel', 'grid', 'plants', 'botany', 'type') or
                any(s in name for s in ('Underground', 'clock', 'Megaro Hotel', 'dial', 'Lane markings',
                                        'north light', 'Street signs', 'light box', 'Blue enamel')))
        protect.append(np.full(len(faces), keep))
        uv_mode.append(np.full(len(faces), not np.any(corners[:, 6:])))
    corners = np.concatenate(v)
    exposure = np.concatenate(amb)
    faces = np.concatenate(f)
    protect = np.concatenate(protect)
    uv_mode = np.concatenate(uv_mode)
    pos = corners[:, :3]
    p, q, r = (pos[faces[:, i]] for i in range(3))
    area = np.linalg.norm(np.cross(q - p, r - p), axis=1) * .5
    center = (p + q + r) / 3
    mid = faces[:, 3]
    far = group in ('horizon', 'land', 'blocks', 'rooftops', 'woodland', 'sky')
    grid = 100 if far else 4000
    # Retain the same precision on every corner shared by multiple objects.
    quant = np.rint(pos * grid).astype('i')
    normal = octahedron(corners[:, 3:6])
    cells = np.zeros(len(faces), dtype='i')
    if group in ('rooftops', 'woodland', 'blocks', 'land'):
        # Near, middle and distant city in wedges around King's Cross.
        cells = (np.floor((np.arctan2(center[:, 2], center[:, 0]) + np.pi) * (4 / np.pi)).astype('i')
                 + np.digitize(np.linalg.norm(center[:, [0, 2]], axis=1), [450., 1300.]).astype('i') * 16)
    elif group in ('station', 'courts', 'shell', 'floors') and len(faces) > 15000:
        dims = 78 if group in ('courts', 'station') else 32
        a = np.floor((center + [0, 0, dims / 2]) / dims).astype('i')
        cells = a[:, 0] + 1024 * a[:, 2]
        if group in ('shell', 'floors'):
            cells += (center[:, 1] >= 22) * (1 << 19)
    elif group in ('ground', 'lower', 'office'):
        cells = (center[:, 2] > 0).astype('i')
    cells = cells * 2 + glass[mid].astype('i')
    # Tiny fasteners are progressively removed at a distance. Preserve the exact
    # face set on the hotel, clock, enamel signs and lettering throughout.
    bands = np.digitize(area, [.0004, .005, .04, .32], right=False)
    bands[protect] = 4
    if group in ('blocks', 'land', 'sky', 'horizon', 'rooftops', 'woodland'):
        bands[:] = 4
    mask = np.where(area > 1e-10)[0]
    order = np.argsort(cells[mask] * 8 - bands[mask], kind='stable')
    order = mask[order]
    groups = np.split(order, np.flatnonzero(np.diff(cells[order])) + 1)
    for batch in groups:
        if not len(batch):
            continue
        proto = dict(group=group, glass=bool(cells[batch[0]] % 2), grid=grid)
        if 'instances' in items[0]:
            proto['instances'] = items[0]['instances']
            if 'species' in items[0]:
                proto['species'] = items[0]['species']
        ids = faces[batch, :3].ravel()
        ma = np.repeat(mid[batch], 3)
        has_uv = texture[ma]
        packed = ma | (exposure[ids].astype('i') << 10)
        attributes = [quant[ids], normal[ids], packed[:, None]]
        use_uv = has_uv.any()
        if use_uv:
            uv = corners[ids, 6:].copy()
            # World mapping on additions from the film which only had object-space shaders.
            tri = np.flatnonzero(uv_mode[batch] & texture[mid[batch]])
            if len(tri):
                local = (tri[:, None] * 3 + np.arange(3)).ravel()
                axis = np.argmax(np.abs(corners[ids[local], 3:6]), axis=1)
                xyz = pos[ids[local]]
                uv[local, 0] = np.where(axis == 0, xyz[:, 2], xyz[:, 0])
                uv[local, 1] = np.where(axis == 1, -xyz[:, 2], xyz[:, 1])
                uv[local] /= np.maximum(tile[ma[local]], .05)
            uv[~has_uv] = 0
            high = np.max(np.abs(uv))
            mul = 16384 if high <= 1.95 else 1024 if high <= 31.9 else 256 if high < 127 else 32
            proto['uv'] = mul
            attributes.append(np.clip(np.rint(uv * mul), -32767, 32767).astype('i2'))
        # Do not weld different normals, UVs or paint colours at a shared corner.
        first, indices = unique_rows(np.column_stack(attributes).astype('i'))
        coords = quant[ids[first]]
        proto.update(vertices=len(first), indices=len(indices),
                     bands=np.bincount(4 - bands[batch], minlength=5).cumsum().tolist(),
                     box=((np.array([coords.min(0), coords.max(0)]) / grid).round(5).ravel()).tolist())
        block = []
        def lanes(array, dtype, delta=False):
            values = np.ascontiguousarray(array, dtype=dtype)
            if delta:
                values = np.diff(values, axis=0, prepend=np.zeros_like(values[:1]))
            block.append(values.view('u1').reshape(len(values), -1).T.copy().tobytes())
        lanes(coords, '<i4', True)
        lanes(normal[ids[first]], 'i1')
        lanes(packed[first], '<u2')
        if use_uv:
            lanes(attributes[-1][first], '<i2')
        lanes(indices, '<u2' if len(first) < 65536 else '<u4', True)
        shared.extend(block)
        info.append(proto)


def pack(part, selected):
    path = OUT / (part + '.bin.gzdata')
    info, data, batches = [], [], defaultdict(list)
    for i, o in enumerate(selected):
        batches[(o['group'], i if 'instances' in o else -1)].append(o)
    for (cat, _), items in batches.items():
        packet(cat, items, data, info)
    heading = json_bytes(info)
    raw = sum(map(len, data)) + len(heading) + 4
    with path.open('wb') as stream:
        with gzip.GzipFile(filename='', mode='wb', fileobj=stream, mtime=0, compresslevel=7) as packed:
            packed.write(struct.pack('<I', len(heading)))
            packed.write(heading)
            for chunk in data:
                packed.write(chunk)
    note(part, len(info), 'draw groups,', sum(p['indices'] for p in info) // 3,
         'triangles,', round(path.stat().st_size / 1e6, 2), 'MB')
    return dict(bytes=path.stat().st_size, unpacked=raw, hash=hashlib.sha256(path.read_bytes()).hexdigest()[:12])


# Map repeated film finishes to the existing source photographs.
for mat in mats:
    name = mat['name']
    if name.startswith('West |'):
        for suffix, image, size in (
                ('ivory fairface', 'brushed_concrete', 2.4), ('stock face', 'London_stock', 3.6),
                ('honed Portland', 'Portland_flags', 2.4), ('stained ash', 'oak_wood_planks', 1.8)):
            if suffix in name:
                mat['texture'] = image
                mat['tile'] = [size, size]
    if name.startswith('Pancras | forecourt'):
        mat['texture'] = 'clean_asphalt' if 'Asphalt' in name else 'concrete_floor_03'
        mat['tile'] = [4, 4]
texture = np.array([bool(m['texture']) for m in mats])
tile = np.array([m['tile'] for m in mats], 'f')
assert len(mats) < 1024
catalog = {}
for part in ('house', 'street', 'life', 'london', 'fittings', 'roofs', 'fine', 'planting'):
    catalog[part] = pack(part, [o for o in objects if select(o) == part])
tour = read('camera')
tour['packages'] = catalog
tour['surfaces'] = mats
(OUT / 'tour.json').write_bytes(json_bytes(tour) + b'\n')
note('Total', round(sum(c['bytes'] for c in catalog.values()) / 1e6, 2), 'MB compressed')
