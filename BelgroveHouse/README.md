# Editing Belgrove House

[Watch the web tour](https://belgrove.guygregory.com) · [Illustrated reference](Reference_and_Credits.pdf) · [Credits](Publication_Credits.txt) · [Source fingerprints](References/Film.txt) · [Verification notes](References/Validation.md)

## Open the native scene

Fetch [Git LFS](https://git-lfs.com/) content with `git lfs pull` in the repository root. Open `Belgrove_House.blend` in Blender 5.3.1 and keep the sibling `Assets` folder in place. A tiny text file beginning with `version https://git-lfs.github.com/` is the Git LFS pointer. Fetch the large file before opening it.

The scene opens on the terrace pass. It uses metres, Z up and a common origin for the building and its surroundings. **Cinematic** contains ten animated cameras. The camera markers choose the dominant shot for each cut. **Architectural views** contains the six saved cameras. Select one and use Ctrl+Numpad 0 to look through it. Timeline playback can reactivate the camera assigned to the current marker.

**Film additions** contains the station, skyline, roof garden, moving street activity and two stair sets. The office is vacant. The two construction-stage floor layouts occupy shared space and use shot visibility. Keep those visibility keys when editing. The whole flight uses one fixed Great Northern Hotel. The local [map notes](Assets/maps/README.md) explain the coordinate grid and the [architecture notes](References/Architecture.txt) distinguish documented features from assumptions.

## Cinema timing

Blender starts at 1. The web edit starts at 0 and runs at 25 frames per second. For a Blender frame *n*, the corresponding playback time is *(n − 1) / 25* seconds. The scene stores motion and the overlapping views. The browser adds the optical effects, grade, soundtrack and final logo.

| Web frames | Action |
| --- | --- |
| 0–55 · 56–88 · 89–135 | Sunrise above the railway, junction and reverse |
| 136–193 · 194–212 · 213–254 | Roof, garden elevation and glazed stair |
| 255–282 | Empty office |
| 283–296 | First zoom. Control transfers to the open stair at 290. |
| 297–355 | Open stair and temporary edge protection |
| 356–367 | Second zoom. The foyer becomes dominant at 362. |
| 368–495 | Foyer, stair reveal and turn |
| 496–510 | Third zoom through black at 500. The terrace takes over at 501. |
| 511–734 | Cyan grid clears by 539. The final acceleration starts at 728. |
| 735–752 | Fourth zoom. The Microsoft symbol appears at 742. |
| 753–815 · 816–847 | Title on black, then the 32-frame black tail |

Each animated camera carries `web_shot`, `web_in` and `web_out` properties. Edit its position, quaternion and focal-length curves directly. Preserve a 36 mm horizontal sensor. Each saved camera uses its position, lens and `web_target` property for the browser. Update its target as well as its Blender orientation when reframing.

The browser converts (x, y, z) to (x, z, −y) and writes rotations in XYZW order. Cinematic keeps its 16:9 composition during playback and pause. Taking control transfers the shot’s optical zoom and lens shift to a camera that fills the browser. On narrow screens, the vertical field of view widens up to 92° before zoom. Shots that already exceed 92° keep their original field of view.

A direct takeover blends the active shot into Daylight for three seconds alongside the music fade. The renderer keeps the camera live, blends the two skies and samples both shadow maps when the sun direction changes. It releases the outgoing map when the fade ends. Selecting weather or restarting Cinematic cancels the transition.

**Entrance** looks across Euston Road from the opening of the guided tour *A visit before the fit-out* (frame 151, counting from zero at 30 fps). The saved camera has a 66° vertical field of view at 16:9. The browser adjusts the framing to keep the roof in view and the doors above the scene controls.

**Rooftop** looks north over the solar array and plant towards King’s Cross station. It uses the camera from frame 1907 of the same guided tour with a 52° vertical field of view at 16:9. On narrow screens the view widens to show both banks of panels. The rooftop preset is independent of the film’s roof and terrace shots.

## Rebuild the web assets

The website is already built. To make changes, use a separate checkout, Blender 5.3.1 and 64-bit Python 3.13. From the repository root, run the following in PowerShell with Blender on PATH.

```powershell
python -m venv .venv
$Python = ".\.venv\Scripts\python.exe"
$Tools = "BelgroveHouse/Finishing"
& $Python -m pip install -r "$Tools/requirements.txt"
blender --background --factory-startup --disable-autoexec "BelgroveHouse/Belgrove_House.blend" --python-exit-code 5 --python "$Tools/verify_scene.py" --python "$Tools/extract.py"
& $Python "$Tools/textures.py"
& $Python "$Tools/spatial.py"
& $Python "$Tools/daylight.py"
& $Python "$Tools/bake.py"
```

On macOS or Linux, use the virtual environment’s `.venv/bin/python` and the same script arguments. Availability of the Embree binary depends on Python, OS and processor. The Windows build was tested on x64.

- [verify_scene.py](Finishing/verify_scene.py) checks relative dependencies, camera markers and hotel stability. It is a release check for this specific edit.
- [extract.py](Finishing/extract.py) samples all 767 poses. It exports geometry, local instancing transforms, a material table and façade textures to `.work/raw`. Blender runs the script without saving changes to the file. The botanical reduction assumes the native plant topology.
- [textures.py](Finishing/textures.py) prepares the sky and finish sheets. [surfaces.json](Finishing/surfaces.json) describes the original finish mappings.
- [spatial.py](Finishing/spatial.py) computes camera clearances, covered areas for rain and a reflection panorama. [daylight.py](Finishing/daylight.py) samples directional light in four 3D volumes.
- [bake.py](Finishing/bake.py) bakes ambient visibility at 24 samples and writes the compressed mesh packets and tour manifest. The `--draft` switch skips ambient rays for a quick preview. Rerun without it before release. Intermediate data stays under `.work` and is safe to regenerate.

The render pipeline writes directly to [docs/assets](../docs/assets). The opening render, six view images and thumbnails, logo, audio files and calibrated [grade curves](../docs/assets/grade.json) are preserved inputs. Update these separately if the film changes. Each of the ten grade curves contains 33 RGB points across the display range. The title and shutter timings live in [camera.js](../docs/camera.js). The browser builds a second view for blended zooms. It samples previous poses within the same track for motion blur.

## Preview and verify

Use the [local server instructions](../README.md#run-locally). Try the saved views in each weather setting, interrupt the blended shots, resize during the end title and play through a full repeat. Inspect the fixed hotel in the last flight and check both faces of the Underground roundel.

Run `python BelgroveHouse/Finishing/check.py` after fetching LFS to verify a release. After deliberate edits, inspect the files and use `--write` to regenerate [the native manifest](SHA256SUMS.txt) and [the repository manifest](../SHA256SUMS). The hashes cover the checked-out binary files, including the full Blender file. They exclude the manifest’s own bytes.

An optional browser check exercises a complete loop, interruption during a zoom, immediate replay, rain and all six saved views. Install Playwright independently of the exporter. To test an installed Edge browser, use `--channel msedge` instead of downloading Chromium.

```sh
python -m pip install playwright
python -m playwright install chromium
python BelgroveHouse/Finishing/preview_test.py --loops 1
```

The master and browser share camera positions and model geometry. Real-time shading, sampled reflections, proxy vegetation, station light, traffic and inferred interiors differ from the film’s Cycles render. The ten tracks and the six views are intended for orbiting and inspection.
