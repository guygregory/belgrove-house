# Verification notes

The tour uses the same metre grid and camera data for film playback, manual orbit and saved views. These checks apply to the December 2026 build.

## Camera continuity

The web edit contains 848 frames at 25 fps. The ten tracks contain 767 sampled poses, including overlapping ranges. The 48 kHz stereo source decodes to 1,628,160 samples per channel. The complete loop is 33.92 seconds. [Film.txt](Film.txt) records the source checksums.

Mouse and emulated touch each took control at 22 points in the film. The checks included the office at frame 270, the changes of dominant camera at 290 and 362, the black transition at 500, the terrace at 598 and the closing title. The viewer retained the starting camera position, orientation, lens shift and optical zoom while switching from 16:9 to the full browser area. The two-finger test combined pan and pinch. Re-entering Cinematic during the fade stopped the old source and restarted from zero.

Checked takeover on a 390 × 844 touch viewport and at 1441 × 901 and 1561 × 641 on desktop. Rotating or resizing the browser kept the 3D view edge to edge. Returning to Cinematic restored the original 16:9 frame.

Compared 24 camera and weather combinations before, during and after the three-second fade. Each final image matched a fresh Daylight render from the same pose at 16:9, including the office, terrace, sunrise, Rain and Golden Hour. Checked manual takeover during playback and pause, changing weather mid-fade and restarting before the transition finished.

The hotel has a single static draw group of 28,554 triangles at every quality setting. All 17,792 distinct source positions were accounted for in the compressed geometry. Projecting those vertices through all 151 poses from 23 to 29 seconds gave a maximum quantisation difference below 0.001 pixel at 1280 × 720. This measures geometry rounding. It cannot measure differences in shading or motion blur.

| Time | Web frame | Foreground check |
| --- | --- | --- |
| 23.72 s | 593 | Roof and return above the station vent |
| 24.12 s | 603 | Same building beyond the vent |
| 25.20 s | 630 | Lower windows partially concealed |
| 26.64 s | 666 | Terrace column crosses the hotel |
| 27.24 s | 681 | Terrace edge occludes the lower floors |
| 27.76 s | 694 | Colonnade passes across the façade |
| 28.40 s | 710 | Columns and terrace edge remain in front |

## Saved views

Selecting a thumbnail, pressing 1–6 or returning Home flies the camera along a route in [swoop.js](../../docs/swoop.js). The camera follows a moving focus on open arcs, then uses fixed approach points around the clocktower, columns and window frames. The 30 routes between presets take 1.55 seconds each. The Rooftop camera looks across the solar panels towards King’s Cross station. A visitor leaving the final Cinematic shot follows the terrace camera track out of the colonnade before joining the route to the selected view. A second selection can reverse the current path or leave it at a shared point. Reduced motion goes directly to the selected camera.

The Office routes cross one pane at a height of 6.94 m, between the 4.98 m slab and 9.25 m soffit. Coordinates use the local model grid with Y up.

| Exterior view | Window | Crossing point in metres (X, Y, Z) |
| --- | --- | --- |
| Entrance | East | 17.62, 6.94, −13.16 |
| Tube, West walkway, Rooftop | West | −17.62, 6.94, −13.16 |
| South garden | South | 0, 6.94, 41.29 |

The [browser check](../Finishing/preview_test.py) runs [the route test](../Finishing/check_flights.js) against the full detail meshes decoded by the viewer. It tests all 30 directed paths segment by segment, including the street and planting instances. It checks both faces of the glazing on all ten Office flights, rejects other intersections and compares each path with its reverse at 121 times. Run this check after changing cameras, window geometry or surroundings.

## Cinematic checks

- The `ground` group includes the full-height London stock brick piers and glazing. The Low quality test checks visible brickwork at 3, 31 and 43 metres on both sides of the entrance in the first three aerial shots and after manual zoom. Only the two alternative lobby sets replace this group.
- Checked façade visibility at all four quality levels for the 848 film frames, their manual camera positions and four zoom distances in each of the 136 aerial frames. Repeated the opening takeover on a 392 × 673 touch viewport using pinch and the zoom controls before selecting a preset.
- Compared all 47 frames of the reverse view (89–135) at Low and High, tracking the windows on both sides of the skyline. Four lower building volumes shared walls with the taller buildings around them. The web model retains the outer walls. The camera uses a 120 m near plane for this shot only. The nearest visible roof is over 190 m away.
- At frame 109, the browser test holds the camera still and advances the weather clock. The foreground drops should move in Rain, while the Daylight image should stay unchanged.
- Checked the office ceiling across frames 255–282 after removing the reflective strip and clips below the slab. The concrete runs continuously above them.
- The [browser test](../Finishing/preview_test.py) draws frames 294–296 and 367 after two different camera histories. The resulting images must match pixel for pixel. This catches highlights carried across a completed dissolve when playback skips frames.
- The [asset check](../Finishing/check.py) verifies that the terrace planter panels and the sign facing Euston Road are matte and emit no light. The façade sign uses the supplied artwork. The interface and closing title retain their original colours.

## Window reflections

From **West walkway**, turn towards the glass on the right and watch the reflected roofline cross the upright frames. Each pane bends the reflection a little differently. The bend stays fixed on the glass when the camera moves. The room behind the window and the frames keep their geometry.

The [window shader](../../docs/shaders.js) adapts the [One Microsoft Place reflection pattern](https://github.com/guygregory/OMP/blob/main/docs/scene.js#L159-L175) for 52 glass finishes and eight distant façade textures. Along the terrace it follows the measured frame spacing. On the textured façades a mask separates the panes from the brickwork, window frames and sills. The effect fades when the panes cover only a few pixels. All quality levels use the existing reflection texture and rendering passes.

The [browser check](../Finishing/preview_test.py) switches the effect off and back on separately for the West walkway, the terrace shot in Cinematic, surrounding buildings and distant façades. Each comparison must change the picture, then reproduce the original pixels. The check also excludes the sign, planters, window reveals, vehicle glass and mirrors. The motion review compared 495 frames across all ten shots, including frames 89–135 and 501–735.

Trials in Edge on Windows with Intel Arc graphics compared the new shader with [the preceding version](https://github.com/guygregory/belgrove-house/blob/518d2fde641c300856102ebd9620cda6043e0bb5/docs/shaders.js). Each tier used ten pairs of warmed runs for each of seven workloads. They covered the six views, Cinematic, close-ups, skyline, Auto orbit, Rain and Golden Hour. Each pair used identical camera poses, resolution and geometry, with the two versions taking turns to run first. WebGL timer queries measured GPU time per frame. Draw counts matched.

| Quality | Browser viewport | Median paired change | Median time added per frame |
| --- | --- | ---: | ---: |
| Low | 390 × 844 at 2× pixel density | +0.81% | 0.08 ms |
| Medium | 1280 × 720 | +0.94% | 0.19 ms |
| High | 1280 × 720 | +0.73% | 0.17 ms |
| Ultra | 1920 × 1080 | +0.96% | 0.34 ms |

Across all 280 paired runs the median change was +0.80%. The middle half ranged from −0.37% to +2.26%. The skyline was the most demanding case for reflections at +2.63% across tiers. The Low trial used an emulated viewport on the same PC. Mobile GPUs and other browsers may differ.

## Delivery checks

- Reopened the native file in Blender 5.3.1 in a separate folder. Checked the relative paths, camera cuts, saved views and hotel transform. A clean Python 3.13 environment reproduced all 19 generated site files byte for byte.
- Exercised all 18 combinations of weather and saved view on a desktop viewport and a touch viewport. Switched through every quality level in place. Checked the compass, reset, snapshots and stopping Auto orbit.
- Rendered 245 frames with 35 repeated quality selections over five screen sizes, including a resize during the closing title.
- Checked normal AAC playback, Opus fallback, music retry, mute, volume, pause, resume, the help dialog and a simulated tab visibility change. Also tested the HTML audio fallback with Web Audio disabled in Edge.
- Forced model and optional detail requests to fail, then retried them. With WebGL disabled, the six stills and help remained usable. Served the site at both the server root and a nested path.
- Checked the opening and tour controls at 30 viewport sizes. Tested the main labels across 19 sizes against the actual opening image and a white 3D background, with text shadows disabled. The contrast targets were 4.5 to 1 for normal text and 3 to 1 for large text.
- Verified the public download by cloning with Git LFS and opening the editable scene in Blender. All 48 linked paths resolved. Re-exported geometry, materials and camera samples matched the release inputs.
- On Windows, Edge and Chrome played a full loop from the public site. Edge and Firefox also produced a measurable music signal that faded to silence after dragging. The Windows Playwright WebKit port rendered the views but provided no Web Audio context and rejected even WAV playback. Native Safari, iOS and Android hardware were not tested.

## Measurements

In a fresh Edge session on Windows with Intel Arc graphics, the local tour was ready in 4.4 seconds. Auto quality moved from Medium to High at a 1440 × 900 viewport. One looping audio source drove ten consecutive repeats. All ten passed through the black transition, the end ident and back to the sunrise.

| Measurement | Recorded value |
| --- | --- |
| Render submissions | 17,193 over 339.34 seconds, averaging 50.7 per second |
| Interval between submissions | Median 18.5 ms · 95th percentile 27.9 ms · 99th percentile 33.8 ms |
| Cut, transition and loop markers | 240 across ten repeats |
| Largest difference from the audio clock at those markers | 10.7 ms, within one 40 ms source frame |
| Peak sampled JavaScript heap | 262 MB, excluding GPU memory and other browser allocations |

The timing check compares the chosen camera time with the audio clock when the browser submits the frame. It does not measure monitor or speaker latency. Rendering can stall under load. In an earlier run with background export work, one of 240 marker samples exceeded 40 ms. The viewer follows the sound clock again on the next draw.

Over a local HTTP link limited to 12 Mbit/s with an added 26 ms request delay, Play appeared in about 16 seconds. The initial medium-detail path requested about 23 MB including optional assets. The four core geometry packets cover every camera before optional planting, roofs and fittings arrive. The opening render and still alternatives are separate from the live 3D scene.

These results describe the test machine. Display resolution, graphics drivers, browser scheduling and network conditions affect other devices. The [browser check](../Finishing/preview_test.py) can exercise a fresh deployment without a build step.
