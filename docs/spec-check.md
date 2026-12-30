# The agentic web spec, rule by rule

The spec is *Minimum Viable Specification for a Worldwide Agentic Web*, MVP Profile 0.3, 18 November 2026. This page lists
each rule that applies to a published site, where our code keeps it, and what proves it.

"Runtime" is the official browser runtime in `vendor/agentify-website/runtime/`, unchanged. "Ours" is code that we added,
because the runtime leaves that rule to the site.

**Two things can only be shown on the public addresses:** HTTPS, and a live answer from the default model. Both need the push and a
`MODEL_KEY`. Until then they are tested on this computer, with a stand-in for the AI provider.

## 2. The network

| Rule | How it is kept | Proof |
| --- | --- | --- |
| 2: HOCON is the source. The published form is resolved, with no includes or substitutions | `web/care/care20.hocon`, `web/clinic/clinic_slots.hocon`, `web/scans/scan_times.hocon` and `web/care/rescue/rescue_desk.hocon` are built into `*.network.json` | `spec.test.mjs` 2.2; `npm run agents -- --check` |
| 2.1: name, description and front agent | Both manifests and networks | `spec.test.mjs` 2.2 |
| 2.1: each agent has its own name, a description, instructions and a list of tools | Five agents on the care site, two on the clinic site | `spec.test.mjs` 2.1; `agent-network.test.mjs` |
| 2.1: JSON Schema for inputs. Structured outputs **should** have one too | Ours: all 21 actions declare both (`js/action-results.js`, `shared/results.js`). A result holds only the declared fields | `spec.test.mjs` 2.1 and 3.1. `runAction` in the tests checks every result |
| 2.1: private data is denied by default | The care and clinic networks have no allow rule, so nothing private passes. Between a scan centre and the rescue desk only the centre's sealed group offer passes, and no model sees it | `test_private_context_stays_here`; `test_our_agent_gets_a_better_plan…`; `spec.test.mjs` 2.1 |
| 2.1: an unavailable capability fails and says so | Runtime | `test_an_offline_clinic_site_is_reported` |
| 2.2: only data, no publisher code | No coded tools on either site | `spec.test.mjs` 2.2 |

## 3.1 The runtime in the page

| Rule | How it is kept | Proof |
| --- | --- | --- |
| Refuse a wrong network, a missing agent, a wrong front agent or unsupported code before any model call | Runtime. Ours: also **two agents with one name**, a front agent that is not there, and undeclared code (`shared/spec-rules.js`) | `test_a_wrong_network_never_starts…`, `test_a_wrong_network_of_the_partner_never_runs` |
| Agent loop, streaming, delegation, errors and bounded history | Runtime. Ours: a next step that is already clear is taken without a model call (`shared/fewer-calls.js`) | `test_assistant.py`, `fewer-calls.test.mjs` |
| Grounded capabilities | 21 registered site actions. We use no MCP server. The runtime supports one, and asks before contact | `test_the_published_network_runs_here…` |
| Check the arguments, and show the destination and arguments **before a write** or an irreversible action | Runtime for irreversible ones. Ours: every **write** asks too, with "What exactly is sent" (`shared/assistant.js`, `spec-rules.js`) | `test_after_not_now_a_write_changes_nothing`; `spec.test.mjs` 3.1 |
| A lost answer is "unknown", and is never repeated by the page | `js/page.js`, `book_slot`, `clinic/js/booking-store.js` | `test_a_service_that_stops_gives_unknown…`; `service/tests` |
| Finite limits on depth, agents, contacts, steps and time | Runtime: 5 hops, 24 agent calls, 4 contacts, 90 seconds. Ours: `max_steps` 10 and 6 | `agent-network.test.mjs` |

## 3.2 Loading another site

| Rule | How it is kept | Proof |
| --- | --- | --- |
| An address that ends with the network's name; the manifest is read from the folder before it | `https://<clinic site>/clinic_slots` | `test_the_partners_files_are_read_only_after_yes…` |
| The other network runs here, on this site's model and limits | Runtime | `test_the_published_network_runs_here…` |
| Ask before each contact, with the address and the purpose | Runtime, and our card: who, what for, and "What exactly we ask them". There is no "always" button, so each contact asks. The rescue desk puts the questions of one moment on one card, with each address and a tick | Same test, and `test_after_no_nothing_is_sent…` |
| Only the exact network name, or fail | Runtime | `test_another_network_is_never_run_in_place…` |
| Private data comes back only when allowed | Runtime | `test_private_context_stays_here` |
| Every hop checks the policy, and circles stop | Runtime. The clinic site contacts nobody | `agent-network.test.mjs` |

## 3.3 and 3.4 Public files

| Rule | How it is kept | Proof |
| --- | --- | --- |
| `agent-manifest.json` with name, front_man, hocon, router and peer policy, with CORS | Both sites. `peer_policy` is closed, and the care site lists only the clinic site | `spec.test.mjs` 2.2 and 3.3; the official check |
| The network file is public, with CORS | Both sites | Same |
| `links.json` | Both sites. It is empty, because our one link is a direct address, which the spec allows | `spec.test.mjs` 2.2 |
| HTTPS in production | Vercel | The official check, after the push |
| Public files are asked for without credentials | Runtime, and `js/clinic-link.js` | `test_the_partners_files…` looks at every request |
| Sign-in and business addresses stay on their own site | `/api` has no CORS header | `spec.test.mjs` 3.3 |

## 4. The model

| Rule | How it is kept | Proof |
| --- | --- | --- |
| A default router and model that need no visitor key | `/api`, paid for by the site (`server/model.js`), on open models | `model.test.mjs`; the official check |
| Own key (optional): choose router, model and key, and delete them | Runtime, only with `?inspect=1`. Patients never see it | `test_a_visitors_own_key…` |
| The key goes to the chosen router only: not to another site, an address, a prompt or a log | Runtime | `test_a_visitors_own_key…` looks at every request |
| Another site cannot change the router | Runtime | `spec.test.mjs` 4 |
| A missing key stops with a clear message | `server/model.js` answers 503, and the page hides the assistant | `test_with_no_key_on_the_server…` |
| Few scripts of others, and a strict Content Security Policy | `vercel.json`: scripts of this site only | `spec.test.mjs` 3.3 |

## 5. Safety and privacy

| Rule | How it is kept | Proof |
| --- | --- | --- |
| Another site's instructions are not trusted | Every rule about time, distance, booking and consent is in code, not in a prompt | `test_hidden_instructions_from_the_clinics_cannot_book` |
| **A redirect to another address is a new destination** | Ours: it is not followed, and the call fails (`spec-rules.js`) | `test_a_redirect_from_the_partner…` |
| Consent before contact | See 3.2 | See 3.2 |
| Made-up answers (not in the spec, but the reason for grounded capabilities) | Ours: an answer with a phone number, time, distance, price or hospital that no action returned is held back (`shared/grounding.js`). After a "Not now", the page writes the answer | `grounding.test.mjs`, `test_a_made_up_hospital_is_never_shown` |
| The request text itself is not filtered by the spec | Ours: a request that names the patient, a place, a PIN code, the doctor or the demo code is never sent (`js/safety.js`) | `test_a_request_that_names_the_patients_area…` |
| Fail closed, and tell the calling network | Runtime, and every action answers `ok: false` with a reason | `care-actions.test.mjs` |
| The page, not the model, owns the yes. The action that runs is the one that was shown | Runtime: a copy of the plan is fixed before the question. Ours: the page itself says what happened after "Not now" | `test_no_in_the_dialog_books_nothing…` |
| Steps **should** be visible: router, sites, calls, answers, errors and receipts, with no secret | Ours: **Every step** in the developer view, `?inspect=1` (`shared/steps.js`) | `test_developers_can_follow_every_step` |

## 6. The interoperability checks

| Check | Proof |
| --- | --- |
| A network of two or more agents, and a manifest, on an ordinary HTTPS host | Five agents on the care site and two on the clinic site. HTTPS after the push |
| It runs in a browser with the site's default model, and with an own key | `test_the_published_network_runs_here…`, `test_a_visitors_own_key…` |
| It calls an internal agent and a site action | `test_the_published_network_runs_here…` |
| After a yes, it loads an exact network from a second address and runs it here | `test_the_partners_files…` |
| The second site never gets the key and cannot change the router | `test_a_visitors_own_key…` |
| Private context is absent there | `test_private_context_stays_here` |
| A wrong network, a circle, too many calls and a denied site stop with a visible error | `test_a_wrong_network…`, `agent-network.test.mjs`, `test_a_wrong_partner_name_or_a_denied_site…` |

Section 7 lists extensions, which nobody has to build. We use two: actions across sites (the clinic site's read-only
bridge) and CRUSE choices in the chat, which the page's own code makes.
