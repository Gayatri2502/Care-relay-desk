# Care relay desk

Two linked open agentic websites. The care site has three separate panels, each with its own accounts:

| Panel | Page | For |
| --- | --- | --- |
| Patient | `index.html` | Find who can see you soonest, choose a doctor, a day and a time, book, move or cancel. My visits and history |
| Provider | `partner.html` | What needs an answer, appointments, patients, doctors and their times, follow-ups |
| Headquarters | `hq.html` | Providers and their accounts, patient records, every appointment, call-back requests, reports and activity |

**The quickest way in:** the start page's button **60-second demo** (`demo.html`) walks through one whole rescue without a
sign-in: a scanner breaks, the plan, the centres' agents, the hospital's yes and one patient's yes. It uses the real rules and
the real scan centres. Its records are new each time and separate from the panels' demo (`server/care/tour.js`).

The panels don't link to each other. One press on a sign-in page opens a demo account:

| Panel | Name | Password |
| --- | --- | --- |
| Patient: ten people, each in a different place. `docs/test-patients.md` lists them | `asha-demo`, `rohan-demo`, … | `patient-demo` |
| Provider: Lantern Hill Hospital, which answers each request itself | `lantern-hill-hospital` | `provider-demo` |
| Provider: Blue Kite Clinic, which confirms free times at once | `blue-kite-clinic` | `provider-demo` |
| Headquarters | `hq` | `hq-demo-2027` |

Every visitor gets a private copy of the demo, so people who use the same account never disturb each other. **Account**
shows a demo code, which opens the same copy on another device.

The patient page has two more parts, with the same one sign-in:

- **Clinics:** which clinic can see this patient before the doctor's deadline? The page works out
  each drive from the patient's exact place, over actual roads. The nearest one is not always the
  right one.
- **Hospitals:** the patient enters any PIN code in India, finds a hospital, and asks it for a
  visit. An assistant suggests which type of doctor to see.

**Sign in** opens the site with one press. There are ten demo patients, each at an exact place of their own. Press
the name or **Switch patient** to change to another one. Each one keeps their own place, bookings and visits.

**This is a demo, not a medical service. The maps, roads and hospital names are actual. The
patients, their IDs, the doctor, the four clinics and their times are invented. No hospital gets
the requests.**

## Run it

You need Node.js 22 or newer.

```
npm ci            # once: the PostgreSQL driver
npm start         # care site: http://127.0.0.1:4173   clinic site: http://localhost:4174
                  # scan centres: http://pine.localhost:4176, http://kettle.localhost:4177, http://harbour.localhost:4178
npm test          # rules, format, agent files, safety and map data
npm run agents    # builds the published agent files after a change to a .hocon file
npm run build     # makes dist/care, dist/clinic, one dist/scans-* for each scan centre, and dist/preview
```

The two host names differ on purpose, so the browser treats them as two websites.

To switch the assistant on, give the server an AI key. Patients never need one:

```
MODEL_KEY=... npm start
```

Without `MODEL_KEY` or `GROQ_KEY`, the assistant stays hidden and every step works with the buttons.

With the booking service and its database (needs Docker):

```
docker compose up --build
BOOKING_API_URL=http://localhost:4175/ npm start
```

Without `BOOKING_API_URL`, bookings are kept in the visitor's browser, and everything still works.

## The agents

| Site | Agent | Job | Can use |
| --- | --- | --- | --- |
| Care | `care_guide` | Talks to the visitor. The only agent that can book, ask for or move a visit on the Book tab | `find_care`, `find_times`, `book_care`, `move_care`, `set_place`, `use_demo_patient`, `show_emergency_help`, the visit's state, and the three agents below |
| Care | `doctor_finder` | Suggests a type of doctor and lists hospitals from the map. The only agent that can ask a hospital for a visit | `find_doctor`, `request_visit` |
| Care | `access_finder` | Works out which slots can be reached, by distance and time. The only agent that can contact the clinics | `find_slots`, `set_place`, `find_hospitals`, `use_demo_patient`, the clinics' network |
| Care | `booking_desk` | The only agent that can book on the Clinics tab, or ask headquarters for a call back | `find_slots`, `book_slot`, `request_callback` |
| Clinic | `slot_desk` | Says which slots are open and what they cost, to people and to other sites | `list_open_slots`, `booking_guide` |
| Clinic | `booking_guide` | Explains the booking steps, the 90-second hold, looking up and paying. It cannot book | `get_booking_steps` |

### One AI call where there were many

The AI model is asked to understand the visitor, and the site's own code does the rest
(`web/shared/fewer-calls.js`, `web/care/js/assistant-care.js`). So a question and its booking take one
AI call and about 3,000 tokens. Before, they took nine calls and about 27,000 tokens.

- An action takes the visitor's wish in plain words, such as "nearest", "tomorrow" or "16:30". It finds the provider and
  the free time by itself, so a model never copies an id from one result into the next call.
- Each result has `say_this`: the finished sentences for the visitor. They are shown as they are.
- A step that must come first, such as opening a demo patient, is taken by the code. The visitor is still asked.
- "Yes", "book it", "the nearest one", one of the times, and the buttons under an answer need no AI call.
- The model still writes the answer when the visitor does not write in English, or asks for something more.

The rules are in code, not in the instructions, so a model cannot change them:

- While the assistant works, its own purple pointer goes to each button and presses it, and the
  visitor's pointer changes too. The visitor's real mouse is never moved. Stop, Escape or any press
  on the page ends it at once, and nothing is booked after that.
- Danger signs open the 112 panel at once. The visitor presses Call: this site never calls by itself.
- Nothing about the clinics or the hospital list before sign-in. Before it, the assistant can offer to open a
  demo patient, and never anybody else.
- Every action that changes something shows the visitor where it goes and with what, and waits for a yes.
- No agent works out a distance or a time. `js/roads.js` finds the quickest drive in the page, so
  the patient's place is not sent anywhere for it. The Book tab uses the same roads.
- An answer with a phone number, time, price or hospital that nothing on the site returned is never shown (`web/shared/grounding.js`).
- An invented hospital or an impossible day is refused in code. A request to a hospital is not a booking
  until headquarters accepts it for the hospital.
- The AI model gets the visitor's own words, their age and their PIN code. It never gets their name, ID or
  health record. A message with an ID, phone or card number is not sent.
- Nothing reaches the clinics' site before the visitor agrees.
- This site works out which slots can be reached. An invented, unreachable or outdated slot is
  refused before any question or pop-up opens.
- A booking needs a yes on the care site and another on the clinic's own page, in a pop-up.
- A request that names the patient, her place, her doctor or her demo code is never sent.
- A message with common emergency words opens the 112 panel and goes to no model. This is a
  short word list, not a medical check.
- If a reply is lost, the page says that the result is unknown, and only looks it up.

## The care network and its matching

The rules are in `web/care/js/network/matching.js`. They are fixed code, not AI:

1. Keep live providers that take patients, offer the care and are inside the search circle.
2. Work out the drive on the actual roads (`js/roads.js`). Where we have no roads, it is an estimate from the distance, and the page says so. Then
   find the first free time that the patient can reach, with 5 minutes to check in.
3. Add the provider's usual delay, the plain average of its last five visits.
4. Put the soonest first. A provider that often says no or runs late moves down by up to 15 minutes, and
   the patient sees why. Nobody can pay for a better place.
5. After a no, or no answer in 10 minutes, offer the next best one and ask the patient again.

The patient can also ask for **only places with a step-free entrance**. Each provider says this on its own profile, and
nobody checks it on site. A profile that says nothing is left out, and the page says why. The four clinics on the Clinics
tab do not publish this yet, so the filter is on the Book tab only.

**A call back.** When no clinic fits, a signed-in patient can ask a person to call. The request goes to headquarters with
the patient's name and phone number, after a yes. It is under **Needs your attention**, marked late after 10 minutes, until
somebody marks it as answered. The patient then sees that. This is a demo, so nobody really calls.

HQ also has a simulation: nearest first against a group method (the Hungarian algorithm), on the same invented patients.

## When something breaks

A machine fails, a room closes or a doctor is away. The hospital presses **Something broke** on its
panel, and every booked visit gets a new place in one plan, also at other organisations:

1. **Report.** New visits there stop. The care server asks other places for their free times. No visit changes yet.
2. **Plan.** Fixed code (`web/care/js/network/rescue.js`), not AI. First as many patients as possible get a
   place, then the changes of time and the drives are as small as possible. The drive, the doctor's date, contrast and a
   step-free entrance are never bent. A patient who is marked as urgent goes to a person first, and so does everyone without a place, with the reason.
3. **The manager's yes.** Now the new times are kept, and each patient is asked. The manager can choose to call somebody instead.
4. **The patient's yes.** Only then the visit moves, with the new place's reference. No, or no answer in time, means that the hospital calls.
5. **Works again.** Whoever did not answer keeps the old time.

Visits to a doctor go to a free doctor in the network. Scans go to three **scan centres**, which are
other organisations: each has its own website, address, agents, rules, key and bookings (`web/scans/`, `server/scans/`).
They get the time, and if the scan needs contrast or a step-free entrance, but never a name, an age or a reason.
A centre that does not answer is named, and the plan goes on without it. If nobody knows whether a centre booked a time, the page says so and nothing moves.

One source makes all three centres. On a server, these settings decide what it is:

| Name | Where | Value |
| --- | --- | --- |
| `SCAN_CENTRE` | Each centre's own Vercel project | `pine`, `kettle` or `harbour`. The output folder is `dist/scans-` and that name |
| `SCAN_KEY` | Each centre's own Vercel project | 32 random bytes in base64, Sensitive, a different one for each centre |
| `LEDGER_URL` | Each centre's own Vercel project | The care site's address. The centre believes this site's help ledger. Empty: helpers get no extra times |
| `MORE_CENTRES` | The care project | Centres that joined with the kit, as JSON (`kit/README.md`). Empty: only our three |
| `SCAN_URLS` | The care project | The centres' addresses, with commas between them, in this order: Tall Pine, Copper Kettle, Second Harbour. Empty: a broken scanner has no other place, and the page says so |

### The centres' agents can make the plan better

Before the manager's yes, **Ask the centres' agents** opens the rescue desk (`web/care/rescue/`), an agent site of its own in a pop-up:

1. Our agent writes one question for the whole group: numbers and two times, never a name. One card shows the exact words and the
   three addresses. The manager can leave out a centre. Before the yes, no centre is contacted.
2. Each centre's own agent, published on its own site, answers with a **group offer** by its own rules: a lower fee, more places, and
   times that are not on its public list.
3. The offer itself is sealed by the centre (AES-256-GCM). It goes around every AI model as private data, and our server asks the centre
   what it says. So no model and no browser can change a time or a fee.
4. Fixed code works out the plan again and shows both. **Use this plan** takes the offers in. The manager still approves it, and each
   patient still says yes or no.

If a centre or the AI does not answer, the first plan stays. An offer lasts two hours. After that the plan cannot be approved with it, and the page says so.
One press costs about five model calls. Without `SCAN_URLS` the build leaves the rescue desk out.

### The help ledger: why a centre would say yes

A centre has no reason to take a competitor's patients, unless it gets help back. So the network keeps one shared record
(`web/care/js/network/help.js`, shown to hospitals under **Disruptions** and to headquarters under **Help ledger**):

- One patient taken is one point, once the patient said yes. One patient given away is one point less. Points last 90 days.
- When the scanner of an organisation above zero fails, the other centres open extra times that they keep for helpers, and take up to five more patients.
- At zero or below, nobody loses a normal free time. No money moves. Urgent patients always go to a person first.
- Passing a patient on takes the point away again, so nobody earns by saying yes and then no.
- An entry has two organisations and a day, never a patient. A cancelled visit counts no more.

The care server signs what the ledger says (Ed25519, `server/care/ledger.js`). Each centre checks the signature itself with the key at
`/api/care/ledger`. If it can't check, it opens its normal times only.

### A second centre fails

In the guided demo, and in the hospital's panel after the plan is approved, you can break the centre that took patients. From then on this
centre says in each answer which times it lost. Its patients, also those who already said yes, get a second plan at the other centres, with
the failed centre's own points. The same two yeses follow. The first plan never keeps them on two lists.

### Lights out: the hospital's own website is down

After a cyber attack, a hospital can't see who is coming tomorrow. `lights-out.html` on the care site shows the answer, without a sign-in:

1. **Before.** The manager's browser makes a recovery code, locks a list of the next two days' scans with it, and leaves the locked list
   with a partner centre. The list has the hospital's own patient number, the phone number, the time, the needs and a rough place. No name, age or reason.
2. **Lights out.** The manager opens the partner's own website and types the code from the paper. The list opens in that browser only.
3. **Rescue.** The partner's server asks all centres for free times, the browser makes the plan with the same fixed rules, and the manager says yes.
4. **Calls.** The team calls each patient. "Said yes" books the time, and "Said no" gives it back.

The code never leaves the browser (`web/shared/locked-copy.js`, HKDF and AES-256-GCM), so neither the partner nor our server can read the
list. The partner's page may talk only to its own server, and a browser test does the whole rescue with our site blocked.
Copies are for two days. Only a centre with a private Vercel Blob store keeps them (connect one to its project: Vercel sets `BLOB_STORE_ID` or
`BLOB_READ_WRITE_TOKEN`). That project also needs `SCAN_URLS`, as in the care project.

Limits: whoever has the paper and reaches the partner's site can open the list, so real use needs two people, a log of each opening, and a
contract between the two organisations. The copy is made once, by hand: what was booked later is not in it, and the page says so. The page saves
nothing, so closing it loses the call list. Anybody can leave a copy, so a real centre would check who sends it. It moves appointments, not treatment.

### Measured

`npm run measure` solves 1000 invented breakdowns by hand (one careful person with a phone) and with the real plan. `results.html` shows the
numbers, what got no better, and what we assumed. No real hospital was measured.

### Any centre can join

`kit/README.md` is the join kit: one settings file makes a new centre's site and agent, `npm run check-centre -- <address>` checks any
centre's site from the outside, and one line in `MORE_CENTRES` adds it to the plan and to our agent. A centre can also keep its own website.

Limits: the ledger is kept by the network's care site, so its members have to trust that site to count right. A centre does not check which hospital asks, and it keeps no database: the caller
holds its bookings in a record that only the centre can open. A real centre would need both.
The first plan needs no AI: the care site's server asks the centres' servers.

## Accounts and access

The rules are in `server/care/`, and `tests/panels.test.mjs` tries to break them.

- **Three separate sign-ins.** `/api/care/patient`, `/api/care/partner` and `/api/care/hq` each have their own accounts and
  their own cookie. The browser sends a cookie to its own address only, and no script can read it.
- **The server decides who is asking,** from the cookie and never from the request. A provider gets its own visits and
  patients only. HQ gets every provider, patient record and visit, but no text of a provider's notes.
- **Passwords** are kept as scrypt hashes. HQ gives a new provider a first password, which must be changed at once. Five wrong
  tries lock an account for five minutes. A session ends after 30 minutes without use.
- **The records are encrypted** (AES-256-GCM) in PostgreSQL, one row for each visitor's demo, in the table `care_demos`. A change is
  saved only on top of the newest copy, so two people who press at the same moment never get the same time.
- **Without a database** the same encrypted records stay in the visitor's own browser. Then a phone and a laptop do not share them.

Before real use:

- **Use ordinary tables.** One encrypted document for each demo is right for a demo, and too slow for a busy hospital. Real use needs
  tables for visits and people, and a rule in the database that one doctor has one visit at one time.
- **Give each panel its own web address.** They share one now, so a harmful script on one page could call another panel's address while
  the same person is signed in there. The strict script rules in `vercel.json` make that hard, not impossible.
- **Remove the demo accounts,** whose passwords are public, and check identities and phone numbers.

## Location and tabs

- **Live location is off** for now: the page never asks for it. `LIVE_LOCATION` in `web/shared/config.js` switches it on again, with
  no other change. A patient starts from their own exact place. A PIN code or a press on the map moves the start, on the Book and the Clinics tab together. The map service sees which part of the map is
  on the screen. Outside the demo's area, the visitor can move the invented providers around them. Only then does our server get the
  place, to about one kilometre.
- **One tab.** Every action works in the page or in a pop-up. A test fails if our code opens a tab or window. Links to other
  websites ask first, then open in the same tab.

## Speed

- **The functions run in Singapore** (`regions` in `vercel.json`), next to the database. Every action waits for both, so they must be close
  to each other. Choose the region of your database if you move it.
- **Pages load in one step.** The build (`scripts/versions.mjs`) names every script a page needs in its HTML, so the browser asks for all of
  them at once. Each address ends with a version, such as `?v=3fa1…`, and browsers keep that file for a year.
- **The screen answers first.** A provider's or headquarters' small change shows at once, and goes away again if the server says no. A
  booking never does this: it says "booked" only after the server saved it.
- **The assistant loads last,** when the page is ready. A page that is open asks for news every 15 seconds, and other tabs tell it at once.

## Environments

Both sites are on Vercel. Each site is its own Vercel project, because the two sites need
two separate addresses.

| Environment | Branch | Care site | Clinic site |
| --- | --- | --- | --- |
| Development | `development` | https://clinic-journey-care-dev.vercel.app | https://clinic-journey-clinic-dev.vercel.app |
| Production | `main` | https://clinic-journey-care.vercel.app | https://clinic-journey-clinic.vercel.app |

Push to `development` to update Development. To release, open a pull request from
`development` to `main` and merge it. Vercel runs the tests before each build, and a failed
test stops the release.

`CARE_URL` and `CLINIC_URL` hold the addresses. They are set for each environment in both
Vercel projects (Settings, Environment Variables). To change an address, change it in both
projects and deploy again.

### The assistant's AI key

The assistant is free and needs no model of our own. By default it uses three open models on the
free plan of [Groq](https://console.groq.com), which asks for no payment card. The key lives on the
server, in `server/model.js`, and the page only calls its own `/api` address. Try a key first with
`npm run check-ai`. Then set it in both Vercel projects, and deploy again:

| Variable | What it holds |
| --- | --- |
| `MODEL_KEY` | A Groq key. Mark it as Sensitive. Never put it in the code |
| `GROQ_KEY` | The same key under another name. It is used when `MODEL_KEY` is empty, and only Groq gets it |
| `MODEL_URL` | Optional: another OpenAI-compatible address |
| `MODEL_NAME` | Optional: the models, with commas between them. Default: `openai/gpt-oss-120b, qwen/qwen3.8-27b, openai/gpt-oss-20b` |
| `SPARE_KEY` | Optional: a second key, used only while the first is at its limit |
| `SPARE_URL`, `SPARE_NAME` | Optional: its address and models. Default: hosted Otari with `alibaba/qwen3.8-flash`, for the contest's credit |

**The contest needs a working key.** The official Stage 1 check sends one live question through the
site's own assistant. It fails a site whose assistant does not answer, also when the day's free
calls are used up. So keep a `SPARE_KEY` set while the judges are at work.

**What the free plan allows,** as Groq published it in December 2026: 100 calls and 200,000 tokens a
day for each model, and 8,000 tokens a minute. A question on the Book tab takes one call and about 2,800 tokens, and one
about the clinics takes three calls and about 5,100. So three models together answer about 100 to 200 questions a day. When one model is at its limit, the next one answers. When
all are, the page says so, and every button still works. Check the limits in your own account.

Groq says that it does not train on what is sent, and that its service must not be used for medical
advice or patients' health records. So use the assistant only with demo patients. The code also
limits each visitor to 150 calls a day. If a spare key costs money, set a spending limit on it.

**A visitor's own key** (`?inspect=1`) stays in their browser and goes only to the provider that they
chose. When that key is at its limit or does not work, the site's own AI answers and the page says so
(`web/shared/own-key.js`). "Use this website's own AI" in the settings goes back to it for good.

**When a clinic pays later,** put the clinic's key in `MODEL_KEY`. Nothing else changes.

### Optional: the booking service's address

Set `BOOKING_API_URL`, such as `https://your-service.vercel.app/`, in both projects. Bookings
then go to the service in `service/`.

### The sign-in key

The three panels need this in the **care** project, once for Development and once for Production. Without it they
say that sign-in is not set up:

| Variable | What it holds |
| --- | --- |
| `PATIENT_DATA_KEY` | 32 random bytes in base64. Mark it as Sensitive. A new key starts every demo again, and records in a database can't be opened without the old one |

Make the key on your own computer, and paste it only into Vercel:

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### Patients and their data

Set `DATABASE_URL` in the **care** project to keep all records in PostgreSQL. It holds the address with its password, so keep it
secret. The site makes its own tables. It uses a free Neon database from the Vercel Marketplace, which sleeps after 5 minutes without
use, so the first action after a quiet time is slower.

The Hospitals and Clinics tabs also take a health ID and a one-time code, for the demo patients in
`docs/test-patients.md`. It is the same one sign-in: whichever way a patient signs in, every tab opens the same person. Without a
database, their visit requests stay in an encrypted cookie in the visitor's browser.

How the data is protected:

- An ID number is never stored, logged or sent back. A keyed fingerprint finds the record.
- Names, health details and requests are encrypted with AES-256-GCM before they reach the database.
- A one-time code works for 5 minutes and 5 tries. A session ends after 30 minutes without use.
- Scripts cannot read the cookies, and other sites cannot send them.
- Every sign-in, request and answer is written to a log that the database refuses to change.

This is careful, but no database is completely secure. **Before an actual patient uses it**, it
still needs: codes sent by text message, checking the ID with its issuer (such as ABDM for ABHA
numbers), accounts for hospital staff, a way to delete one's data, legal review, and a security
audit by an outside company. Aadhaar numbers must not be collected here at all.

### The booking service

Make a third Vercel project with the Root Directory `service`, or run `service/Dockerfile`
anywhere. It creates its own tables.

| Variable | What it holds |
| --- | --- |
| `DATABASE_URL` | The PostgreSQL address, with its password. Keep it secret |
| `SITE_ORIGINS` | The two sites, separated by a comma, with no "/" at the end |

## Tests

```
pip install -r service/requirements-dev.txt
export TEST_DATABASE_URL=postgresql://...    # an empty test database: its rows are deleted
playwright install firefox webkit            # once
npm test                                     # rules, data, agent files, the AI key and the build. Also the panels on PostgreSQL
python3 -m pytest service/tests              # the race for one slot, expiry, lost replies, 120 visitors at once
python3 -m pytest e2e                        # both sites in Chrome, Firefox and WebKit: the journey, a scripted
                                             # model, accessibility and text contrast
```

`e2e/model_suite.py` holds 44 conversations with a live model, on the site's key. It checks the
facts in each answer, and `--report result.md` saves the answers to read. Run it after every change
to the agents' instructions, and before you change `MODEL_NAME`. All of them together use a good
part of what the free plan gives in a day, so choose some with `--only`.

The official check, from a copy of
[agentic-web](https://github.com/cognizant-ai-labs/agentic-web):

```
node conformance/check_site.mjs http://127.0.0.1:4173/ --local-site     # start the site with a MODEL_KEY that works
node conformance/check_site.mjs https://clinic-journey-care.vercel.app/
```

## The agentic web spec

Both sites follow the *Minimum Viable Specification for a Worldwide Agentic Web*, MVP Profile 0.3. `docs/spec-check.md`
lists each rule, where the code keeps it, and the test that proves it. `tests/spec.test.mjs` and `e2e/test_spec.py` run
the rules and the checks of the spec's section 6.

## Use the open availability format

`web/shared/availability.schema.json` is a small JSON Schema that any clinic can publish.
`web/shared/examples/` has a valid and an invalid file. The format has no patient data and no
free text, so a file cannot carry instructions to an AI agent. `web/shared/check-schema.js`
checks a file with no other packages.

## The map

`web/care/data/satara.json` holds the picture of the map and 114 hospitals around Satara,
Maharashtra. `web/care/data/roads.json` holds 27,060 stretches of road between 21,589 junctions
near the clinics, and the page finds the quickest drive on them from any point. The four demo
clinics stand at road points where the plan's example is true: for Asha, Clinic A is the nearest,
but it takes 16 minutes by road. A PIN code farther away has no clinic of ours, and the page says so
and shows its hospitals. The data is © OpenStreetMap contributors, under the
[Open Database License](https://www.openstreetmap.org/copyright). To update it, run the three
scripts in `scripts/real-map/`. Drive times are estimates with no traffic. Nobody has checked
the list with the hospitals, so the site shows no slots, hours or services for them.

## PIN codes and hospitals of India

`web/care/data/india/` holds 19,928 PIN codes and 54,180 named hospitals, in small files so that a
phone reads only those around one PIN code. Hospitals are © OpenStreetMap contributors, and PIN code
areas are from DataMeet (2018). To update them, run the two scripts in `scripts/india/`. The map
tiles come from [OpenFreeMap](https://openfreemap.org), with no key.

Good to know: the list is only as complete as OpenStreetMap in each area. The site knows no opening
hours, prices or names of doctors. It finds the type of doctor from words in a hospital's name or
map entry, and says so. Distances are in a straight line from the middle of the PIN code.

## Where things are

| Path | What it holds |
| --- | --- |
| `web/care/care20.hocon`, `web/clinic/clinic_slots.hocon`, `web/scans/scan_times.hocon`, `web/care/rescue/rescue_desk.hocon` | The agents and their instructions |
| `web/*/site-actions.js` | The functions that agents can call |
| `web/*/site.js`, `web/shared/assistant.js` | Start the assistant and ask the visitor |
| `web/shared/agent-hand.js` | The assistant's own pointer, and its Stop button |
| `web/care/js/emergency.js` | The 112 panel |
| `web/care/js/page.js` | The page object. Buttons and agents use the same methods |
| `web/care/js/roads.js` | Works out the quickest drive from any exact point |
| `web/care/js/network/` | The care network in the page: records, matching, HQ's figures, and the link to the server |
| `server/care/` | The care network on the server: accounts, booking rules, demo data and the database |
| `web/care/js/care-visit.js`, `care-views.js` | The Book and My visits tabs |
| `web/care/js/partner.js`, `hq.js`, `panel.js` | The provider's and the HQ's panels |
| `kit/` | The join kit: the guide, an example and the checker for a new centre |
| `scripts/measure.mjs`, `web/care/results.html` | The measured results |
| `server/care/ledger.js`, `web/care/js/network/help.js` | The help ledger: its signature and its rules |
| `web/care/demo.html`, `web/care/js/tour.js`, `server/care/tour.js` | The guided demo: the same rescue without a sign-in |
| `server/care/rescue.js`, `server/care/centres.js`, `web/care/js/rescue-views.js` | Something broke: the steps, the link to the scan centres, and the hospital's screen |
| `server/scans/`, `web/scans/`, `api/scans.js` | The scan centres: booking desk, site and agents |
| `web/care/lights-out.html`, `web/scans/lights-out.html`, `server/scans/copies.js`, `web/shared/locked-copy.js` | Lights out: the locked copy, and the rescue from a partner's site |
| `web/care/js/table.js`, `charts.js`, `visit-parts.js` | The panels' tables and charts, and the names of a visit's statuses |
| `web/care/js/location.js` | The live location, off for now |
| `web/shared/sheet.js`, `toast.js`, `press.js` | The central pop-up, the small notices, and what a button does while it waits |
| `scripts/versions.mjs` | The versions in the built files' addresses |
| `web/shared/spec-rules.js`, `results.js`, `steps.js` | What the agentic web spec asks for and the runtime leaves to the site |
| `web/care/js/reachability.js` | Decides which slots the patient can reach |
| `web/care/js/safety.js` | Emergency words and private details |
| `web/clinic/js/booking-store.js` | Bookings, in the service or in this browser |
| `web/clinic/bridge/bridge-actions.js` | What other agent sites may read |
| `web/shared/config.js` | The project's names |
| `web/shared/glass.css`, `glass.js` | The Liquid Glass look and its lens effect, for both sites |
| `server/model.js`, `api/` | The assistant's free models |
| `service/` | FastAPI and PostgreSQL booking service |
| `vendor/agentify-website/` | The official browser runtime and build script, unchanged |
| `docs/spec-check.md` | Each rule of the agentic web spec, and where it is kept |
| `docs/submission.md` | Devpost text, test steps, video plan and checklist |
| `THIRD_PARTY.md` | Licences of everything we did not write |

## For developers and judges

Add `?inspect=1` to either address, or choose **For developers** at the foot of the page. It
shows the agents at work, every step with its router, site, answer and receipt, and the settings for your own AI key.
Patients never see these.

No licence has been chosen for this project yet. See `THIRD_PARTY.md` for the parts we did not
write.
