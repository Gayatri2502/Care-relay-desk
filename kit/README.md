# Join kit: add your scan centre to the network

A centre keeps its own website, its own rules and its own agent. It joins so that its patients have a place to go when **its** scanner fails. This page shows two ways in. The first one takes about ten minutes.

Everything here is a demo with invented centres. Do not use real patients.

## Way 1: use our site for your centre

1. **Write your settings.** Copy `kit/centre.example.json` and change it. Your `id` is short, for example `river`.
2. **Try it on your computer.** No key and no account is needed:

   ```
   npm install
   npm start -- --centre kit/my-centre.json
   ```

   Your centre is on the fourth address that is printed. The hospital's panel already asks it.
3. **Check it.** In a second terminal: `npm run check-centre -- http://127.0.0.1:4179`
4. **Publish it.** Any host that runs the functions in `api/` works. On Vercel: make a project from this repository, choose `dist/scans-<id>` as the output folder, and set:

   | Setting | Value |
   | --- | --- |
   | `SCAN_CENTRE` | Your settings file, as one line of JSON |
   | `SCAN_KEY` | 32 random bytes in base64, secret: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
   | `LEDGER_URL` | The address of the network's care site. Your centre believes this site's help ledger |
   | `MODEL_KEY` | Only for your own AI agent. Without it the desk still works |
5. **Send your address to the network.** Its operator runs the same check, and adds one line to the care site's `MORE_CENTRES`:

   ```json
   [{ "id": "river", "name": "River Stone Imaging", "url": "https://river-stone.example" }]
   ```

   After the next build, the hospital's plan and its agent both ask you.

## What each setting means

| Setting | Meaning |
| --- | --- |
| `slotMin`, `noticeMin`, `keepMin` | Minutes for one scan, how early you must know, and how long you keep a time for a patient |
| `most` | The most patients you take from one hospital |
| `group` | For a hospital that moves many patients at once: from how many patients, your lower fee, the most you take then, and the share of taken times that you can still open |
| `forHelpers` | The share of the other taken times that you open only for organisations that helped others |
| `busy` | Demo only: how full your invented calendar is |

## Way 2: keep your own website

Your site can be written in anything. It has to answer at `/api/scans`:

| Request | Answer |
| --- | --- |
| `GET` | `{ version, now, centre, free, left }`, with the header `Access-Control-Allow-Origin: *`. `centre` has `id, name, area, lat, lon, fee, contrast, stepFree`. `free` is a list of times in milliseconds, `left` is how many patients you still take from this caller |
| `GET ?patients=&from=&to=` | A group offer: `{ centre, answer: { ok, code, fee, usual, most, times, until } }`, or `{ ok: false, reason }`. `code` is your sealed offer. Only you can read it |
| `POST { do: "look", record, offer, pass }` | The same facts, and a `record`. With a valid `offer` also `deal { usual, until, added }`, and with a valid `pass` also `priority { places, times }` |
| `POST { do: "keep", record, times: [{ at, contrast, step_free }] }` | `answer.times`: for each time `{ at, ok, id, until }` or `{ at, ok: false, reason }` |
| `POST { do: "confirm", record, id }` | `answer: { ok, reference }`. Asking twice gives the same reference |
| `POST { do: "release", record, ids }` | `answer: { ok }`, and the times are free again |

- `record` is what this caller has at your desk, in a form that only you can open. If you have a database, it can be a random number.
- When your scanner fails, add `down` (until when) and `lost` (the ids that you can't keep) to every answer. The network then makes a new plan for these patients.
- `pass` comes from the help ledger. Check its Ed25519 signature with the key at `LEDGER_URL/api/care/ledger`. `server/care/ledger.js` shows how, in 15 lines.
- Your agent is an official agentified website: its file is `/scan_times_<id>.network.json`, and it hands on `group_offer_<id>` as `sly_data`, so no AI model sees the sealed offer.

You get times, and if a scan needs contrast or a step-free entrance. You never get a name.

## What the check does

`npm run check-centre -- <address>` runs ten checks from the outside. It keeps one free time for a moment and lets it go. It books nothing. For the agent itself, also run the contest's own `conformance/check_site.mjs`.

## What is still missing for real centres

A demo centre has an invented calendar and no database, so a caller could send an old `record` again. A real centre needs its own booking database, a contract with the network, and a check of who the caller is.
