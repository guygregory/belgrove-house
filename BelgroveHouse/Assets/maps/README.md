# King’s Cross map data

© OpenStreetMap contributors. The source extract and any adapted map database in this project are available under the [Open Data Commons Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/). See [OpenStreetMap copyright and attribution](https://www.openstreetmap.org/copyright) and the [local licence](../licenses/ODbL.html). This work has no affiliation with OpenStreetMap.

The retained [OSM XML](kings_cross.osm) is an unmodified [API extract](https://api.openstreetmap.org/api/0.6/map?bbox=-0.1280,51.5274,-0.1195,51.5353) retrieved 20 December 2026. Its WGS84 bounds are 51.5274° to 51.5353° N and 0.1280° to 0.1195° W. The date of the extract does not guarantee that an individual feature had been updated.

## Local coordinates

The King’s Cross extract is projected into local metres. For east longitude λ and north latitude φ in degrees, the approximate calculation uses

    east  = (λ + 0.123044) × 69395
    north = (φ − 51.529769) × 111259
    a = 32.65°
    x =  cos(a) × east + sin(a) × north − 0.18
    y = −sin(a) × east + cos(a) × north − 2.38

Positive X points towards Crestfield Street. Positive Y points to Euston Road. True north is approximately (0.5395, 0.8420) in the plan. The horizontal offset registers the old site footprint against the design grid. The model origin sits at the ground-floor centreline crossing in the central passage. This is an architectural registration in metres with no survey control. In the web viewer the same point becomes (x, z, −y).

## Neighbourhood and landmarks

The architectural model replaces the earlier site outline, way 137827419. Station and hotel geometry follows mapped footprints including ways 260720558, 15694166, 4256246 and 107005576. Road widths, kerbs, tree sizes, heights, signage and street activity include estimates. The Great Northern Hotel has its own detailed model. The wide-area build excludes the overlapping mapped hotel footprints.

The [London extract](LondonFilm.md) extends the surroundings for the aerial camera and full exterior orbit. The [landmark table](skyline.csv) gives sixteen entities, revisions, locations and heights using [CC0 data from Wikidata contributors](https://www.wikidata.org/wiki/Wikidata:Licensing). Its last model columns describe the original scaled skyline study. The film scenery uses its own placement and geometry. Skyline massing, ground levels, orientation and occlusion are approximate.
