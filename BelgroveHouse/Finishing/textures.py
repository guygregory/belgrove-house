"""Build local texture arrays from the relative source materials and HDR skies."""
import json
from pathlib import Path

import cv2
import numpy as np

HERE = Path(__file__).resolve().parent
WEB = HERE.parents[1]
RAW = WEB / '.work' / 'raw'
ASSETS = HERE.parent / 'Assets'
OUT = WEB / 'docs' / 'assets'
OUT.mkdir(exist_ok=True, parents=True)
cv2.setNumThreads(3)


def encode(name, im, quality):
    ok, data = cv2.imencode('.webp', np.ascontiguousarray(im, dtype=np.uint8), [cv2.IMWRITE_WEBP_QUALITY, quality])
    if not ok:
        raise RuntimeError(name)
    (OUT / (name + '.webp')).write_bytes(data.tobytes())
    print(name, len(data), flush=True)


def read(path, side):
    im = cv2.imread(str(path), 1)
    if im is None:
        raise FileNotFoundError(path)
    return cv2.resize(im, (side, side), interpolation=cv2.INTER_AREA)


def sheet(tiles, side, width, height):
    # Fill a grid of equal tiles. Rows are split into individual mipmapped
    # texture-array layers at load time, avoiding bleed across brick or stone.
    result = np.zeros((side * height, side * width, 3), dtype='u1')
    for i, texture in enumerate(tiles):
        y, x = divmod(i, width)
        result[y*side:(y+1)*side, x*side:(x+1)*side] = texture
    return result


def material_maps():
    paths = sorted((ASSETS / 'materials').glob('*/albedo.jpg'), key=lambda p: p.parent.name.lower())
    names, averages = [], []
    macro, normals = [], []
    for path in paths:
        name = path.parent.name
        im = read(path, 640)
        # The native meshes and film facade generator both use bottom-up UVs.
        macro.append(im[::-1])
        names.append(name)
        averages.append(np.round(np.mean(im[:, :, ::-1] / 255, axis=(0, 1)), 4).tolist())
        nm = read(path.with_name('normal.jpg'), 384)
        rough = read(path.with_name('roughness.jpg'), 384)
        nm[:, :, 0] = rough[:, :, 1]
        normals.append(nm[::-1])
    for n in range(8):
        name = f'Film facade {n}'
        im = np.load(RAW / (name + '.npy'))[:, :, 2::-1]
        # Packed linear colour, with a separate alpha channel for roughness.
        im = (255 * np.power(np.clip(im, 0, 1), 1 / 2.2) + .5).astype('u1')
        macro.append(cv2.resize(im, (640, 640), interpolation=cv2.INTER_LINEAR))
        names.append(name)
        averages.append([1, 1, 1])
    for side, name, q in ((256, 'finishes', 85), (640, 'finishes-hd', 88)):
        tiles = (cv2.resize(x, (side, side), interpolation=cv2.INTER_AREA) for x in macro)
        encode(name, sheet(tiles, side, 4, 6), q)
    encode('normals', sheet(normals, 384, 4, 4), 82)
    (OUT / 'tiles.json').write_text(json.dumps(dict(names=names, averages=averages),
                                              separators=(',', ':')) + '\n', 'utf-8')


def skies():
    for name, stem, exposure in [('sky', 'kloofendal', 1.38), ('evening', 'qwantani', .7)]:
        hdr = next((ASSETS / 'lighting').glob(stem + '*.hdr'))
        im = cv2.imread(str(hdr), cv2.IMREAD_UNCHANGED)
        half = im[:len(im)//2]
        height = 768 if name == 'sky' else 512
        light = cv2.resize(half, (4 * height, height), interpolation=cv2.INTER_AREA) * exposure
        ldr = np.clip((light * (1.58 * light + .24)) / (light * (1.49 * light + .76) + .135), 0, 1)
        encode(name, 255 * ldr ** (1/2.2) + .5, 93)


material_maps()
skies()
