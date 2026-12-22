# Belgrove House

[Explore King’s Cross in 3D](https://belgrove.guygregory.com) · [Open the Blender project](BelgroveHouse) · [View the illustrated guide](BelgroveHouse/Reference_and_Credits.pdf)

[![Morning light on Belgrove House, with St Pancras to the right](docs/assets/aerial-still.webp)](https://belgrove.guygregory.com)

This interactive reconstruction follows the cameras of the Belgrove House sizzle film through King’s Cross, across the roof and into the empty offices. The last shot runs along the west terrace overlooking St Pancras. Start the film with music or go straight to the main entrance.

## Take the camera

**Play cinematic** starts a continuous 33.92-second loop. Drag, pan or zoom to take control at any point. The view fills the browser immediately. Over three seconds, the lighting and weather fade into **Daylight** as the music fades out. **Pause** holds a shot. **Resume** continues from there. After exploring, **Cinematic** starts again from the beginning.

| Control | Mouse or touch | Keyboard |
| --- | --- | --- |
| Orbit around the current view | Drag | Arrow keys |
| Pan | Right-drag, Shift-drag or move two fingers | |
| Zoom | Scroll, pinch or use the zoom buttons | + and − |
| Film | Play, pause or resume | Space |
| Music | Speaker and volume slider | M |
| Saved views | Select a thumbnail | 1 through 6 |
| Reset to the entrance | Curved arrow | Home |
| Show or hide controls | Eye | H |

Select a thumbnail or press **1–6** to fly between views. The Office routes pass through the east, west or south windows. Drag to take control during a move, or choose another view to change course. If your device requests reduced motion, the camera switches directly to the selected view.

**Auto orbit** circles the building. Stop it to keep the current angle. The compass faces true north. Near glass, stairs or railings, the camera orbits locally and uses optical zoom. The camera button saves the current view as a PNG.

The film follows its own lighting cues until you choose **Daylight**, **Rain** or **Golden Hour**. Saved views and Auto orbit keep your chosen weather. Taking manual control directly from Cinematic returns you to Daylight. You can select another weather setting at any point during the fade. The sliders offer **Auto**, **Low**, **Medium**, **High** and **Ultra** quality. Use Low to reduce GPU load or a higher level to inspect planting, shadows and surface detail.

| 1 · Entrance | 2 · Tube | 3 · West walkway |
| --- | --- | --- |
| ![Full façade and main entrance from across Euston Road](docs/assets/entrance.webp) | ![Station sign and roundel](docs/assets/tube.webp) | ![St Pancras clocktower](docs/assets/walkway.webp) |
| **4 · South garden** | **5 · Office** | **6 · Rooftop** |
| ![Planting between brick towers](docs/assets/garden.webp) | ![Vacant office floor](docs/assets/office.webp) | ![Solar panels and roof plant looking towards King’s Cross station](docs/assets/rooftop.webp) |

## Run locally

The entire website is in [docs](docs). A static HTTP server is sufficient. From the repository root run

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory docs
```

Open [localhost:8000](http://localhost:8000). A recent browser with WebGL 2 and hardware acceleration gives the best experience. If 3D is unavailable, the six still views remain accessible. The viewer loads its scripts, textures, geometry, skies and audio from this site. It needs no streaming service, API keys or build step.

GitHub Pages serves the `/docs` directory on `main`. The site uses relative URLs so a local preview or repository subpath also works. The custom domain is set in [docs/CNAME](docs/CNAME).

## Edit the building

Install [Git LFS](https://git-lfs.com/) before cloning for Blender. The website itself uses ordinary Git files.

```sh
git lfs install
git clone https://github.com/guygregory/belgrove-house.git
cd belgrove-house
git lfs pull
python BelgroveHouse/Finishing/check.py
```

Open [Belgrove_House.blend](BelgroveHouse/Belgrove_House.blend) with Blender 5.3.1. Keep the adjacent `Assets` folder with it. The [editing guide](BelgroveHouse/README.md) explains the cameras, lighting, exports and checksums. [Finishing](BelgroveHouse/Finishing) contains the export tools.

## Credits

An independent architectural study by Guy Gregory, based on the corrected Blender film. The empty building, adjoining streets and skyline include inferred details. See [sources and credits](BelgroveHouse/Publication_Credits.txt) for the soundtrack, artwork, architecture and software. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).
