# Handover, 28 and 29 December 2026

For Vikram and everyone who works on this repository. It covers everything after the push `4a4e0d5` of
28 December, 04:57. Times are Indian time. The assistant now needs one AI call to find and book a visit,
where it needed nine. All of it is for `development`. `main` and Production were not changed.

## What changed

| When | Change | Pull request |
| --- | --- | --- |
| 29 Dec | The official check passes again with the new assistant. See "The official check" below | 27 |
| 29 Dec | The assistant finds, points at and books a visit with one AI call. A saved AI key no longer blocks the chat. This document | 26 |
| 28 Dec, 15:59 | Smaller chat text (14 pixels), and a chat that fits its panel on every screen | 25 |
| 28 Dec, 14:34 | The assistant's own purple pointer. It searches, books and moves visits, and opens the 112 panel | 24 |
| 28 Dec, 14:34 | The server also accepts the Groq key under the name `GROQ_KEY` | 22 |
| 28 Dec, 10:45 | A sign-in test that sometimes failed by chance is fixed | 21 |
| 28 Dec, 10:40 | Call-back requests reach headquarters, and the Book tab has a filter for a step-free entrance | 20 |
| Open | Plain messages when something fails, a health page, a live-site check, "Add to calendar", advice after a visit | 23, not merged |

## The new assistant

**The problem.** With a visitor's own Groq key, one question used about 10,800 tokens, and Groq's free plan allows
8,000 a minute. So the limit came at once. After the key was deleted or changed in the settings, the open tab still used the
old one. And one booking needed nine AI calls that had to pass ids to each other, so a model could talk and never act.

**The idea.** The AI model only understands the visitor. The site's own code does the rest.

| | Before | Now |
| --- | --- | --- |
| A question on the Book tab | 4 AI calls | 1 |
| "Yes, book it" after it | 5 AI calls | 0 |
| Tokens for both together | about 26,800 | about 3,050 |
| "Which clinic can see me before the deadline?" | not counted | 3 AI calls, one for each agent |

- `book_care`, `move_care`, `find_care`, `find_times` and `request_visit` take plain words, such as "nearest", "tomorrow" or "16:30".
  They have no ids and no versions any more.
- The pointer opens the free times and chooses one **before** the question, so the visitor sees what they say yes to.
- Somebody who is not signed in is offered a demo patient, and then the booking goes on.
- "Yes", "the nearest one", one of the times and the buttons under an answer need no AI call.
- The agent `care_matcher` is gone. `care_guide` does its work. The other agents stay.
- A visitor's own key: at its limit, the site's own AI answers, and the page says so. A deleted key is really gone, and
  "Use this website's own AI" is a new button in the settings.
- In Hindi and Marathi the model still writes the answer, so that costs one or two calls more.

**The official check.** It proves that a tool ran by looking for the next AI call with the result in it. Pull request
26 skipped that call too often, so the check failed on Development until pull request 27. Now the model says in its own call, with
`only_this`, that the result answers everything. Only then the page answers without a second AI call. After a "no", and after
the model opened the 112 panel, the model is asked again. Run the check after every change to `web/shared/fewer-calls.js`:
`node conformance/check_site.mjs http://127.0.0.1:4173/ --local-site --scripted-only`.

| To change | Open |
| --- | --- |
| What a visitor's words mean, and the sentences of the Book tab | `web/care/js/assistant-care.js` |
| When the AI model is not asked | `web/shared/fewer-calls.js`, and `calls` in `web/care/site.js` |
| A visitor's own key | `web/shared/own-key.js` |
| Less thinking for a model | `web/shared/thinking.js` |
| The agents' instructions | `web/care/care20.hocon`, then `npm run agents` |
| The pointer | `web/shared/agent-hand.js`, `web/care/js/on-page.js` |
| Danger words and the 112 panel | `web/care/js/safety.js`, `web/care/js/emergency.js` |

**What the page checks itself**, because a small model sometimes gets it wrong:

- "I feel much worse" opens the 112 panel at once, with no AI call and no offer for a later visit.
- "It has been booked", "moved", "cancelled" or "I have passed it on" is replaced when no result says so
  (`web/shared/grounding.js`). Groq's models did say such things in the tests when nothing had happened.
- The assistant cannot cancel a visit. It says so, and points to the Cancel button under My visits.
- A question for a call back, and "which clinic can I reach", go straight to the right agent.

Three rules hold: nothing is booked or moved without a yes, Stop or Escape ends the assistant's work, and the site never
calls 112 by itself.

## Before you start

- Pull `development` first. All work goes there. `main` changes only when Gayatri says that the work is final, so pull
  request 17 stays an unmerged draft.
- The Groq key is in Vercel as `GROQ_KEY` for both sites. The code reads `MODEL_KEY` first.
- The three panels keep separate sign-ins and no links between them.
- Groq does not allow medical advice or real health records. Use demo patients only.

## Tests

On 29 December, on the code of pull request 27:

- Unit tests: 227 passed, 0 failed. 8 more need a database and were skipped in that run.
- Browser tests in Chrome: 396 of 398 pass. The other two need Firefox and Safari's engine, which could not be installed there.
  - `test_a_call_back_request_reaches_headquarters_and_the_patient_sees_the_answer` fails often, also on the code from before
    this work. The accessibility check sees two page headers in the headquarters' pop-up. Still open.
- The official check, on a copy of both sites: every point passes, with a scripted model.
- Longer conversations with Groq's real models: booking, moving, clinics, fees, hospitals, 112, Hindi, Marathi, a call back
  and refusals passed on their last run. Most ran on Groq's two smaller models, because the free limit of the main one was used up.
  Small models can still answer differently from one day to the next.

## Still open

The owners are a proposal, not a decision. The contest closes on 11 January at 9:30 PM.

| Task | Proposed owner | By |
| --- | --- | --- |
| Decide about merging pull request 23 | Gayatri | 29 Dec |
| Run the rest of the 44 conversations of `e2e/model_suite.py` on Groq | Vikram | 31 Dec |
| Fix the two page headers in the headquarters' pop-up (the call-back test) | Vikram | 31 Dec |
| Try the unsafe cases on the public addresses, in Safari, in Firefox and on a real phone | Vikram | 31 Dec |
| Claim the Otari credit, set a spending limit, and save the key as `SPARE_KEY` for both sites | Gayatri | 31 Dec |
| Save a new `PATIENT_DATA_KEY` for Production in the care project. Without it nobody can sign in there | Gayatri | Before the release |
| Approve the release, then run the official check on Production | Gayatri, then Vikram | 3 Jan |
| Fixes only, no new features after this date | Both | 7 Jan |
| Public name, licence, video, a friend's test, and who may enter | Both | 9 Jan |
| Submit on Devpost | Gayatri | 10 Jan |

## Known limits

- **GPT 5.5 was not tested here**, because we have no key for it. For OpenAI's 5.5 and 5.6 models the code now asks for no
  extra thinking, and every model has far less to do. Please try one booking with it.
- The free Groq plan has a limit for each minute and each day. When one model is at its limit, the next of the three answers.
- The times on the Book tab depend on the hour, so at night the soonest place is often the hospital that is open all day.
- Development and Production share one database. Take care with scripts that change data.
- The repository is public. Never put a key in a file.
