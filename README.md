# Care relay desk

Two linked demo sites that answer one question: which clinic can see this patient before
the doctor's deadline? The nearest clinic is not always the right one.

**Every person, clinic, time and booking is fictional. This is not a medical service.**

## Run it

You need Node.js 22 or newer. There is nothing to install.

```
npm start      # care site: http://localhost:4173   clinic site: http://localhost:4174
npm test       # reachability rules and booking rules
npm run build  # makes dist/care, dist/clinic and dist/preview
```

The two addresses matter. The browser treats them as two separate websites, as they will
be when published.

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

## What works now

| Part | State |
| --- | --- |
| Care site: area, doctor's instruction, clinic comparison, receipt | Works |
| Clinic site: slots, 90-second booking window, booking lookup | Works |
| Black and light themes, phone and desktop, keyboard | Works |
| Reachability rules | Works, with tests |
| Bookings | Saved in this browser only. A booking service replaces this in Module 4 |
| Assistant and agent files | Not started (Modules 1, 6 and 7) |

## Where things are

| Path | What it holds |
| --- | --- |
| `web/shared/config.js` | Names and local addresses. Change the project's name here |
| `vercel.json` | Build steps and response headers for both Vercel projects |
| `web/shared/glass.css`, `glass.js` | The liquid glass design system and its lens effect |
| `web/care/js/page.js` | The page object. Buttons use it now, and agent actions will use it later |
| `web/care/js/reachability.js` | Decides which slots the patient can reach |
| `web/care/js/clinic-link.js` | All contact with the clinic's site |
| `web/clinic/js/booking-store.js` | Booking rules, with the same four operations as the planned service |

## How the glass works

`backdrop-filter` blurs what is behind a panel, and a bright rim shows its edge. In Chrome
and Edge, `glass.js` also bends the background near the edge, like a lens. Safari and
Firefox show the same glass without the bend. People who ask their system for less
transparency or more contrast get solid panels.

The Inter font is included under the SIL Open Font License
(`web/shared/fonts/INTER-LICENSE.txt`). No licence has been chosen for this project yet.
