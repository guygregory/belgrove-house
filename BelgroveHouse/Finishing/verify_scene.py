"""Check local links, case, shot markers and the single static hotel in Blender."""
from pathlib import Path
import bpy

project = Path(bpy.data.filepath).resolve().parent
scene = bpy.context.scene
paths = sorted(set(bpy.utils.blend_paths(local=True, packed=False)))
for path in paths:
    if not path.startswith('//'):
        raise ValueError(f'Expected a relative link, got {path}')
    target = Path(bpy.path.abspath(path)).resolve()
    if not target.is_file() or project not in target.parents:
        raise FileNotFoundError(path)
    cursor = project
    for part in target.relative_to(project).parts:
        if part not in {item.name for item in cursor.iterdir()}:
            raise ValueError(f'Check the filename case of {path}')
        cursor /= part

assert len(bpy.data.libraries) == 0
assert not scene.sequence_editor
assert scene.render.fps == 25 and scene.render.fps_base == 1
assert (scene.frame_start, scene.frame_end) == (1, 848)
tracks = {ob['web_shot']: ob for ob in scene.objects if 'web_shot' in ob}
views = {ob['web_view']: ob for ob in scene.objects if 'web_view' in ob}
assert len(tracks) == 10
assert tuple(views) == ('entrance', 'tube', 'walkway', 'garden', 'office', 'rooftop')
assert sum(cam['web_out'] - cam['web_in'] + 1 for cam in tracks.values()) == 767
cuts = sorted((marker.frame, marker.camera['web_shot'])
              for marker in scene.timeline_markers if marker.camera)
assert [f for f, _ in cuts] == [1, 57, 90, 137, 195, 214, 256, 291, 363, 502]
print('Relative paths checked', len(paths), 'objects', len(scene.objects))
print('Tracks', cuts, 'saved views', sorted(views))
hotel = [o for o in scene.objects if 'Great Northern Hotel' in o.name and
         o.type == 'MESH' and not o.hide_render]
assert len(hotel) == 1
hotel = hotel[0]
print('Hotel', hotel.name, len(hotel.data.loop_triangles), 'triangles')
assert not hotel.animation_data and not hotel.parent and not hotel.constraints
baseline = hotel.matrix_world.copy()
for frame in (576, 594, 604, 631, 667, 682, 695, 711, 726):
    scene.frame_set(frame)
    assert hotel.matrix_world == baseline and not hotel.hide_render
print('Native project checks passed')
