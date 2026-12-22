# Greater London · film scenery

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). The underlying data and the adapted geographic database `LondonFilm.jsonl.gz` are available under the [Open Database Licence 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

The source was the [Greater London extract from Geofabrik](https://download.geofabrik.de/europe/united-kingdom/england/greater-london.html). The selected geography is retained in [LondonFilm.jsonl.gz](LondonFilm.jsonl.gz). Decompress it with gzip. Each line is a JSON array containing the way identifier, feature class, retained tags and an ordered list of local metre coordinates. Areas close implicitly. Lines such as roads and railways stay open.

See [the local map notes](README.md) for the conversion from latitude and longitude. The film used camera-specific selections. The interactive scene uses a single neighbourhood in all directions, gently raised towards the north-east. The hotel and buildings nearest the viewer use dedicated meshes. Additional distant silhouettes, towers, cranes, roof details and planting are approximations. Edit the resulting meshes in Blender. The web exporter needs no external map service.
