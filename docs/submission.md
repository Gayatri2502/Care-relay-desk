# Submission pack

Deadline: 11 January 2027, 9:30 pm IST. The plan is to submit on 10 January. The site must stay
up, free and unchanged until judging ends on 19 January 2027, 6:30 am IST.

## Text for Devpost

**Tagline.** Find the clinic that can see you in time, not only the nearest one.

**What it does.** A doctor on a video visit says: be examined by 11:00. The nearest clinic is
3 km away, but the road is long and its 10:25 visit starts before she can get there. A clinic
6 km away can see her at 10:35. Clinic Journey finds that clinic, explains the choice and opens the booking.

It is two open agentic websites on two addresses. On the care site, a guide passes the question
to an agent that finds slots. With the visitor's permission, that agent asks the clinic site's
own agent, whose network then runs in the visitor's browser. The care site's code, not the
model, decides which slots can be reached. The clinic's own page, in a pop-up, holds the slot for 90 seconds
and confirms it.

**What makes it different.** The agents can propose, but they cannot break a rule. An invented,
unreachable or outdated slot is refused in code. The clinics' site gets no name, place, symptom
or AI key. If a reply is lost, the page says "unknown" and never books twice.

**When a hospital's scanner breaks.** Everyone booked on it needs another place, today, and usually somebody phones for more than an
hour. Clinic Journey makes one plan for all of them at three independent scan centres. Our agent asks each centre's own agent for a group
offer. The manager says yes, then each patient does. If a second centre fails, the patients get a third place in the same way.

**Why would a competitor help?** Because the help ledger remembers. A centre that takes patients today gets extra times first when its own
scanner fails. It works like the paper mutual-aid agreements between hospitals, but the centres check it by a signature, in seconds, and no money moves.

**Measured, with its limits.** In 1000 invented breakdowns, every patient got a new time in 100% of them, and in 92.6% with one careful
person on the phone, who needs about 72 minutes of calls. After a second failure 92% find a place again, instead of 66% from the public
lists. `results.html` names every assumption, and what got no better.

**A kit for others.** One settings file makes a new centre's site and agent, and a checker tests any centre's own website in ten steps.

**An actual place.** The map, roads and drive times are those of Satara, Maharashtra, with 114
hospitals from OpenStreetMap. The page finds the quickest drive on 27,060 stretches of road, from the
patient's exact place, or from any point that you press on the map. None of them publishes slots in this format yet, so the site books
none. It shows what the network could cover if they did.

**Made for a worried patient.** One question, one answer and one large time to leave by. One press
opens a demo patient, so nobody needs an account or a key. The emergency panel is in English, Marathi and Hindi.

**Ten patients, ten answers.** Each demo patient is in a different place, so each of the four clinics
is right for somebody, and one patient is too far from all of them and gets a person to call instead.

**From one district to all of India.** On the Hospitals page, the patient enters
any of 19,928 PIN codes and sees the hospitals around it, 54,180 in all. She tells the assistant what is
wrong. It suggests a type of doctor and nearby hospitals, never a diagnosis, and asks before it
sends a visit request. Headquarters accepts or declines it for the hospital. ID numbers are never stored, and
records are encrypted.

**Three panels, one network.** A patient sees who can see them soonest, chooses a doctor, a day and a time, and
books. A hospital, clinic or freelance doctor runs its day: appointments, patients, doctors' times and
follow-ups. Headquarters creates and checks every provider, sees every appointment, answers the patients who asked for a call, and finds the areas with no cover. A
change on one panel shows on the others within seconds. Each panel has its own accounts and its own session, and the
server sends it only what it may see: a provider's notes never reach headquarters. Everything works in one tab, and the matching is fixed code that nobody can pay to change.

**For others to use.** An open availability format with a JSON Schema, sample files and a small
checker, and tests for lost replies, races for one slot and hidden instructions.

**What is invented for the demo.** The patients, their IDs, the doctor, four clinics, times and fees.
A request for a call back reaches the demo's headquarters page, but nobody really calls. Which entrances are step-free is
invented too. No hospital gets the visit requests.
It is not a medical service.

**Built with.** Open models on a free plan (gpt-oss and Qwen), the Agentic Web browser runtime, HOCON and JSON agent networks, JavaScript with
no framework, FastAPI, PostgreSQL and OpenStreetMap data.

**It follows the spec to the letter.** Both sites keep every rule of the Worldwide Agentic Web spec, MVP Profile 0.3,
and `docs/spec-check.md` names the code and the test for each. Three rules that the reference runtime leaves
open are closed here: every write shows its destination and arguments and waits for a yes, two agents
with one name never run, and a partner's redirect to another address is not followed.

## Test steps for a judge or a friend

1. Open the care site, choose **Clinics** and then **Continue as a demo patient**. No key or account is needed.
2. Every step works with the buttons. To see the agents, choose **For developers** at the foot of
   the page.
3. Choose the question **Which clinic can see me in time?**
4. A card asks: May we ask the clinics for you? Choose **Yes, ask them**.
5. The answer is Clinic B at 10:35. Clinic A's slot starts at 10:25, but you would be ready at 10:31.
6. Ask: **Book the earliest slot I can reach.** Choose **Yes, open the booking**.
7. On the clinic's page, type any made-up name and choose **Confirm booking**.
8. The care site shows the reference and "Leave by 10:18". Choose **Check with the clinic** to
   confirm it in the clinic's own records.
9. Choose **Clinics**, then **Switch patient**, and open Kavya Nair. The answer is now Clinic C at
   10:50. Press any place on the map, and the answer is worked out again from there.
10. Choose **Start again** or another patient, ask the first question again, and choose **No, thanks**. Nothing is sent,
   and the page shows its own list of clinics.

For the Hospitals page, follow the steps in `docs/test-patients.md`.

For the hospital rescue, press **60-second demo** on the care site's start page. It needs no sign-in. At the end,
press **What if … fails too?** for the second breakdown and the help ledger. `results.html` has the measured results.

For the three panels:

The panels don't link to each other, so open each address yourself. Each sign-in page shows its demo accounts, each with a
**Sign in** button. You get your own private copy of the demo.

| Page | Account | Password |
| --- | --- | --- |
| The care site | `asha-demo`, or one of nine others | `patient-demo` |
| `partner.html` | `lantern-hill-hospital` or `blue-kite-clinic` | `provider-demo` |
| `hq.html` | `hq` | `hq-demo-2027` |

1. Open the care site. Press **Book** at **Blue Kite Clinic**, choose a day and a time, and press **Confirm booking**. Sign
   in with the demo account when the page asks. It keeps your time.
2. Open `partner.html` and sign in as Blue Kite Clinic. The visit is under **Appointments**. Press **Check in**.
3. Go back to the care site: **My visits** says **Checked in**.
4. Open `hq.html` and sign in. **Appointments** shows the same visit with the same status. Press the row to see each step.
5. On the care site, press **Change time** or **Cancel** on the other visit. All three pages show it.
6. Book at **Lantern Hill Hospital** too. It answers each request itself, so the visit waits until you accept it in `partner.html`.
7. Sign out, sign in as `ananya-demo`, choose **Clinics** and **Find my clinic**. No clinic fits, so choose **Ask for a call back**.
   `hq.html` shows it under **Needs your attention**. Press **Answer**, then **Mark as answered**, and the care site says so.
8. On **Book**, tick **Only places with a step-free entrance**. The list keeps only places whose profile says so.

To use a second device, open **Account** on the first one, and type its demo code on the second one's sign-in page.

## Video, under two minutes

You must speak yourself and show the running site. Use no music and no logos.

| Time | Show | Say |
| --- | --- | --- |
| 0–15 s | The 112 button, Sign in and one demo patient, then the greeting with 11:00 | Emergencies skip everything. For the rest, the doctor sets a deadline that nobody can move |
| 15–45 s | Ask the question, then the card, then Yes, ask them | The care agent asks before it contacts another website. Then the clinic's agent runs here, in my browser |
| 45–65 s | The comparison: A is too late, B fits. Press another place on the map | The nearest clinic is not the answer. The site's code works out each drive, not the model |
| 65–90 s | Book, the clinic's page with 90 seconds, the receipt | Two confirmations. The clinic keeps the record, and the care site gets only a reference |
| 90–105 s | Decline on a new visit | If I say no, nothing is sent, and I still get help |
| 105–115 s | The Hospitals page map, zoomed out | These hospitals exist. They could join by publishing one small file |

The rules allow no third-party trademarks in the video, so keep hospital names out of the
picture: do not mark a hospital on the map, and do not scroll the list.

## Checklist

- [ ] Push to `development`, then run the official check on both Development addresses
- [ ] Set `MODEL_KEY` (a free Groq key) in both Vercel projects, and a `SPARE_KEY`. The official check fails without a working key
- [ ] Set a new `PATIENT_DATA_KEY` for Production in the care project. Without it nobody can sign in. `DATABASE_URL` is there already
- [ ] Run `e2e/model_suite.py` over two or three days: every conversation passes, and Clinic B five times out of five
- [ ] A friend completes the test steps above with no help
- [ ] Choose the project's name and a licence, then add `LICENSE`
- [ ] Make the repository public, after a check for secrets
- [ ] Take one screenshot of the assistant's real answer. `docs/screenshots/` has six of the pages
- [ ] Upload the video to YouTube as public
- [ ] Confirm that every entrant is eligible, and name one representative
- [ ] Release to `main`, run the official check on Production, and submit on Devpost
