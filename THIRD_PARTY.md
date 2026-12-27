# Third-party parts

| Part | Where | Licence |
| --- | --- | --- |
| Agentic Web runtime and build script, Cognizant AI Labs | `vendor/agentify-website/` | Apache 2.0 (`vendor/agentify-website/LICENSE`) |
| Map data, © OpenStreetMap contributors | `web/care/data/satara.json` | Open Database License 1.0, https://www.openstreetmap.org/copyright |
| Inter font | `web/shared/fonts/` | SIL Open Font License (`web/shared/fonts/INTER-LICENSE.txt`) |

`satara.json` is a database made from OpenStreetMap data. It stays under the Open Database
License, whatever licence this project gets. The credit on the map must stay.

`web/shared/assistant.js` follows the structure of the agentify-website skill's
`templates/site.js` (Apache 2.0).

The booking service installs FastAPI (MIT), Psycopg and psycopg-pool
(LGPL-3.0). They are not copied into this repository.
