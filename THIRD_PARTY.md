# Third-party parts

| Part | Where | Licence |
| --- | --- | --- |
| Agentic Web runtime and build script, Cognizant AI Labs | `vendor/agentify-website/` | Apache 2.0 (`vendor/agentify-website/LICENSE`) |
| Map data, © OpenStreetMap contributors | `web/care/data/satara.json` | Open Database License 1.0, https://www.openstreetmap.org/copyright |
| Hospitals of India, © OpenStreetMap contributors | `web/care/data/india/hospitals/` | Open Database License 1.0 |
| PIN code areas, DataMeet | `web/care/data/india/pins/` | CC BY 4.0, https://github.com/datameet |
| MapLibre GL JS 6.23.1 | `web/care/lib/maplibre/` | BSD 3-Clause (`web/care/lib/maplibre/LICENSE.txt`) |
| Map tiles and fonts, OpenFreeMap © OpenMapTiles, data from OpenStreetMap | Loaded from tiles.openfreemap.org | https://openfreemap.org/tos/ |
| Inter font | `web/shared/fonts/` | SIL Open Font License (`web/shared/fonts/INTER-LICENSE.txt`) |

`satara.json` and `india/hospitals/` are databases made from OpenStreetMap data. They stay under the Open Database
License, whatever licence this project gets. The credit on the map must stay.

`web/shared/assistant.js` follows the structure of the agentify-website skill's
`templates/site.js` (Apache 2.0).

The care site's server installs node-postgres (`pg`, MIT). The booking service installs FastAPI (MIT), Psycopg and psycopg-pool
(LGPL-3.0). They are not copied into this repository.
