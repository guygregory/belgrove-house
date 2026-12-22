"""Extract the web edition in Blender. Run from an opened Belgrove_House.blend.

The intermediate is local and disposable. It is deliberately not a dependency
of the web page. Camera frames in this script are zero-based, just as in the edit.
"""
from collections import Counter, defaultdict
from math import pi
from pathlib import Path
import json
import re
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector
import numpy as np


HERE = Path(__file__).resolve().parent
STAGE = HERE.parents[1] / '.work' / 'raw'
STAGE.mkdir(exist_ok=True, parents=True)
SCENE = bpy.context.scene
SURFACES = json.loads((HERE / 'surfaces.json').read_text('utf-8-sig'))
CAMERA_ONLY = '--cameras' in sys.argv
BASIS = Matrix(((1, 0, 0), (0, 0, 1), (0, -1, 0)))
ROTATION = Quaternion((1, 0, 0), -pi / 2)


def save_json(path, data):
    path.write_text(json.dumps(data, separators=(',', ':'), ensure_ascii=False,
                               allow_nan=False) + '\n', 'utf-8')


def fcurves(ob):
    if not ob.animation_data or not ob.animation_data.action:
        return {}
    action = ob.animation_data.action
    return {(c.data_path, c.array_index): c for layer in action.layers
            for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves}


def components(seq, digits=6):
    return [round(float(x), digits) for x in seq]


def cameras():
    tracks, views = {}, {}
    for cam in SCENE.objects:
        if cam.type != 'CAMERA':
            continue
        if 'web_shot' in cam:
            key = cam['web_shot']
            curves = fcurves(cam)
            focus = fcurves(cam.data)['lens', 0]
            samples = []
            for frame in range(cam['web_in'], cam['web_out'] + 1):
                def value(path, n):
                    return [curves[path, i].evaluate(frame + 1) for i in range(n)]
                pos = BASIS @ Vector(value('location', 3))
                rot = ROTATION @ Quaternion(value('rotation_quaternion', 4))
                rot.normalize()
                samples.append(components(pos, 6) + components((rot.x, rot.y, rot.z, rot.w), 8)
                               + [round(focus.evaluate(frame + 1), 6)])
            tracks[key] = dict(start=int(cam['web_in']), poses=samples)
        if 'web_view' in cam:
            views[cam['web_view']] = dict(
                eye=components(BASIS @ cam.matrix_world.translation),
                target=components(BASIS @ Vector(cam['web_target'])),
                lens=round(cam.data.lens, 5))
    cuts = sorted((m.frame - 1, m.camera['web_shot'])
                  for m in SCENE.timeline_markers if m.camera and 'web_shot' in m.camera)
    assert len(tracks) == len(cuts) == 10 and len(views) == 6
    return dict(rate=SCENE.render.fps, frames=SCENE.frame_end, cuts=cuts,
                sensor=36, tracks=tracks, views=views)


def matrix(ob):
    basis = BASIS.to_4x4()
    result = basis @ ob.matrix_world @ basis.transposed()
    return components(np.array(result)[:3].ravel())


def read(data, attr, width, dtype=np.float32):
    values = np.empty(len(data) * width, dtype=dtype)
    data.foreach_get(attr, values)
    return values.reshape((-1, width)) if width > 1 else values


def surface(mat):
    name = mat.name
    bs = next((n for n in mat.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None) if mat.node_tree else None
    textures = [n.image for n in mat.node_tree.nodes if n.type == 'TEX_IMAGE' and n.image] if mat.node_tree else []
    key = re.sub(r'\.\d{3}$', '', name)
    p = SURFACES.get(key, {})
    rgb = mat.diffuse_color[:3]
    if bs and not bs.inputs['Base Color'].is_linked:
        rgb = bs.inputs['Base Color'].default_value[:3]

    def setting(socket, default):
        if not bs or bs.inputs[socket].is_linked:
            return default
        return bs.inputs[socket].default_value

    texture = p.get('texture')
    for im in textures:
        if im.name.startswith('Film facade '):
            texture = im.name.split(' | ')[0]
        elif im.filepath.lower().endswith('/albedo.jpg'):
            texture = Path(im.filepath).parent.name
        elif name == 'Belgrove | north light box':
            texture = 'symbol'
    alpha = p.get('glass', mat.diffuse_color[3] if mat.diffuse_color[3] < 1 else 0)
    if 'Promenade |' in name:
        alpha = .16
    return dict(name=name, color=components(rgb, 5), texture=texture,
                tile=p.get('tile', [1, 1]), tint=p.get('tint', 0),
                alpha=round(alpha, 4),
                rough=round(setting('Roughness', p.get('rough', mat.roughness)), 4),
                metal=round(setting('Metallic', p.get('metal', mat.metallic)), 4),
                emit=round(p.get('emit', setting('Emission Strength', 0)), 4))


def category(o):
    """One static copy per building. Only the stair sets share a footprint."""
    name = o.name
    kind = o.get('web_layer', 'base')
    floor, section = o.get('floor', -113), o.get('section', '')
    if kind in ('omit', 'basement') or floor == -2 or (kind == 'base' and o.hide_render):
        return None
    if kind in ('early', 'late', 'void', 'foyer', 'grid'):
        return kind
    if o.get('species'):
        return 'plants'
    if kind == 'london':
        return ('woodland' if 'canopies' in name else
                'rooftops' if 'chimneys' in name else
                'blocks' if 'Mapped' in name else 'land')
    if kind == 'sky':
        return 'horizon' if 'horizon' in name else 'sky'
    if kind == 'ground':
        return 'lower' if floor == -1 else 'ground'
    if kind in ('courts', 'shell'):
        return kind
    if 'Great Northern Hotel' in name:
        return 'hotel'
    if name.startswith(('St Pancras |', 'Film | St Pancras', 'KC  /  St Pancras')):
        return 'station'
    if o.type == 'FONT':
        return 'type'
    if name.startswith(('Office |', 'West |', 'Terrace |')):
        return 'west' if not name.startswith('Office |') else 'office'
    if floor >= 90 or name.startswith(('KC  /', 'Film | station', 'Pancras |', 'Megaro |', 'Belgrove Street |')):
        return 'courts'
    if floor in range(1, 10) and section not in ('Envelope', 'Brickwork', 'Solar control', 'Landscaping', 'Exterior', 'Openings'):
        if floor == 1:
            return 'office'
        return 'floors'
    return 'shell'


def planting(mesh, species, xyz, normals, indices, face, mid):
    """Resample the film's folded blades, flowers and tree crowns.

    The native planting uses disconnected rings, each with consecutive vertex
    IDs. Keep the lamina's base, tip and two cross sections. The low-polygon
    working sprays remain available for distant shots and Low quality.
    """
    edges = read(mesh.edges, 'vertices', 2, np.int32)
    flags = np.zeros(len(mesh.vertices), 'i')
    np.add.at(flags, edges.min(1), 1)
    np.add.at(flags, edges.max(1), -1)
    starts = np.r_[0, 1 + np.flatnonzero(flags.cumsum() == 0)]
    widths = np.diff(starts)
    owner = np.repeat(np.arange(len(widths)), widths)
    group = owner[indices[face[:, 0]]]
    corners = np.zeros(len(mesh.vertices), 'i')
    corners[indices] = np.arange(len(indices))
    material = np.zeros(len(widths), 'i')
    material[group] = mid
    canopy = species.startswith('Grove')
    keep = np.ones(len(face), bool)
    additions = []
    colours = []
    for size in (8, 40, 52, 62, 77):
        ids = np.flatnonzero(widths == size)
        if not len(ids):
            continue
        if size == 8 and not canopy:
            # Four-sided stems. Keep small lateral twigs attached to climbers.
            continue
        if size == 8:
            pattern = [[0, 1, 3], [1, 4, 3], [4, 6, 3], [4, 7, 6]]
        elif size == 40:
            pattern = [[0, 30, 34], [0, 34, 36], [0, 36, 30]]
        else:
            a, b = [(round(j * ((size - 2) / 5 + 1)) - 1) * 5 + 1 for j in (.33, .67)]
            pattern = [[0, a, a+4], [a, b, a+4], [b, b+4, a+4], [b, size-1, b+4]]
        keep[widths[group] == size] = False
        if not canopy and size == 40:
            ids = ids[::2]
        k = np.asarray(pattern)
        additions.append(corners[starts[ids, None, None] + k].reshape(-1, 3))
        colours.append(np.repeat(material[ids], len(k)))
    if not canopy:
        # Omit the micro-scale triangular ground dressing.
        keep[widths[group] == 3] = False
    faces = np.vstack([face[keep], *additions])
    mats = np.concatenate([mid[keep], *colours])
    # Preserve split normals on stems while discarding unused loop entries.
    used, inverse = np.unique(faces.ravel(), return_inverse=True)
    return xyz[used], normals[used], np.zeros((len(used), 2), 'f'), inverse.reshape(-1, 3), mats


def extract():
    # All source assets must travel with the native project.
    missing = {p for p in bpy.utils.blend_paths(local=True, packed=False)
               if not p.startswith('//') or not Path(bpy.path.abspath(p)).is_file()}
    if missing:
        raise RuntimeError(f'Check project links: {missing}')
    for im in bpy.data.images:
        if im.name.startswith('Film facade '):
            pixels = np.empty(im.size[0] * im.size[1] * 4, 'f')
            im.pixels.foreach_get(pixels)
            np.save(STAGE / im.name.split(' | ')[0], pixels.reshape(im.size[1], im.size[0], 4))
    mats = [m for m in bpy.data.materials if m.users]
    lookup = {m.name: i for i, m in enumerate(mats)}
    materials = [surface(m) for m in mats]
    save_json(STAGE / 'materials.json', materials)
    prototypes = {o.get('species'): o for o in SCENE.objects
                  if o.get('species') and o.get('botanical_detail') == 0}
    objects = [o for o in SCENE.objects if o.type in ('MESH', 'FONT') and category(o)]
    # Arrival traffic and terrace traffic use independent takes. Store the
    # transforms, with local meshes reused by type and paint finish.
    transforms = defaultdict(list)
    for f in (0, 44, 88, 501, 626, 752):
        SCENE.frame_set(f + 1)
        for o in objects:
            if o.get('web_layer') == ('early' if f < 89 else 'late'):
                transforms[o.name].append(matrix(o))
    SCENE.frame_set(557)
    instances, counts, manifest = {}, Counter(), []
    for o in objects:
        if o.type == 'FONT':
            o.hide_viewport = False
            o.hide_set(False)
            o.data.resolution_u = 2
            o.data.extrude = o.data.bevel_depth = 0
            o.data.fill_mode = 'FRONT'
    close = {o.get('species'): o for o in SCENE.objects
             if o.get('species') and o.get('botanical_detail', 0) > 0
             and not o['species'].startswith('Plane')}
    used = {o['species']: o for o in objects if category(o) == 'plants' and
            (o.get('botanical_detail', 0) == 0 or o.get('web_layer') == 'plant')}
    graph = bpy.context.evaluated_depsgraph_get()
    jobs = [(o, category(o)) for o in objects]
    jobs += [(used[k], 'botany') for k in sorted(set(used) & set(close))]
    for o, group in jobs:
        master = o
        local = group in ('early', 'late', 'plants', 'botany')
        instance = None
        if group == 'botany':
            master = close[o['species']]
        elif group == 'plants':
            if o.get('botanical_detail', 0) != 0 and o.get('web_layer') != 'plant':
                continue
            master = prototypes[o['species']]
            instance = matrix(o)
        elif local:
            instance = transforms[o.name]
        if group == 'botany':
            key = group, o['species']
            instances[key] = next(row['instances'] for row in manifest if row.get('species') == o['species'])
        elif local:
            key = group, master.data.name, tuple(slot.name for slot in master.material_slots)
            if key in instances:
                instances[key].append(instance)
                continue
            instances[key] = [instance]
        evaluated = None
        if master.type == 'FONT':
            evaluated = master.evaluated_get(graph)
            mesh = evaluated.to_mesh()
        else:
            mesh = master.data
        if mesh is None:
            print('No glyphs for', master.name, flush=True)
            continue
        if not len(mesh.polygons):
            if evaluated:
                evaluated.to_mesh_clear()
            continue
        mesh.calc_loop_triangles()
        slots = np.array([lookup[s.name] for s in master.material_slots], dtype=np.int32)
        if not len(slots):
            raise RuntimeError(f'Assign a material to {master.name}')
        indices = read(mesh.loops, 'vertex_index', 1, np.int32)
        xyz = read(mesh.vertices, 'co', 3)[indices]
        normals = read(mesh.corner_normals, 'vector', 3)
        uv = read(mesh.uv_layers[0].uv, 'vector', 2) if mesh.uv_layers else np.zeros((len(xyz), 2), 'f')
        face = read(mesh.loop_triangles, 'loops', 3, np.int32)
        poly = read(mesh.loop_triangles, 'polygon_index', 1, np.int32)
        mid = slots[read(mesh.polygons, 'material_index', 1, np.int32)[poly]]
        if group == 'botany':
            xyz, normals, uv, face, mid = planting(mesh, o['species'], xyz, normals, indices, face, mid)
        if evaluated:
            evaluated.to_mesh_clear()
        # Inactive stair sets have hide_viewport keys. Their evaluated matrix
        # is unavailable until their shot is active. Read the authored transform.
        placement = o.matrix_basis if group in ('void', 'foyer', 'grid') and not o.parent else o.matrix_world
        world = BASIS.to_4x4() if local else BASIS.to_4x4() @ placement
        mat = np.array(world, dtype=np.float32)
        xyz = xyz @ mat[:3, :3].T + mat[:3, 3]
        normals = normals @ np.linalg.pinv(mat[:3, :3])
        normals /= np.maximum(np.linalg.norm(normals, axis=1, keepdims=True), 1e-9)
        if np.linalg.det(mat[:3, :3]) < 0:
            face = face[:, ::-1]
        vertex = np.column_stack([xyz, normals, uv]).astype('<f4')
        faces = np.column_stack([face, mid]).astype('<i4')
        meta = dict(name=master.name, group=group, level=o.get('floor', -113),
                    detail=o.get('detail', 0), label=o.type == 'FONT',
                    offset=stream.tell(), vertices=len(vertex), triangles=len(face))
        if local:
            meta['instances'] = instances[key]
            if group in ('plants', 'botany'):
                meta['species'] = o['species']
        manifest.append(meta)
        stream.write(vertex.tobytes())
        stream.write(faces.tobytes())
        counts[group] += len(face)
    save_json(STAGE / 'objects.json', manifest)
    print('Triangle inventory, before instancing:', dict(counts), flush=True)


edit = cameras()
save_json(STAGE / 'camera.json', edit)
print('Exported camera samples:', sum(len(t['poses']) for t in edit['tracks'].values()), flush=True)
if not CAMERA_ONLY:
    with (STAGE / 'geometry.raw').open('wb') as stream:
        extract()
