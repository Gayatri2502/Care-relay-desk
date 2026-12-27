# Ten test patients

All ten people, their ID numbers and their places are invented. Their IDs have 14 digits, like an
ABHA health ID, and start with 00. The last digit is a check digit, so a typing mistake is noticed.

## Where each one is, and the right answer

Each place is a random exact point beside a road near the demo clinics, not anybody's address. The
page works out the drive from there. The demo time is 10:10, and the doctor's deadline is 11:00.

| Name | Now at | Exact point | Right clinic | Leave by |
| --- | --- | --- | --- | --- |
| Asha Patil | Shelar Road, Satara | 17.68898, 74.00477 | B at 10:35 | 10:18 |
| Rohan Deshmukh | Rahimatpur Road, Satara | 17.6706, 74.02791 | B at 10:35 | 10:17 |
| Fatima Shaikh | Cooper Colony, Satara | 17.70058, 74.01349 | B at 10:35 | 10:21 |
| Arjun Reddy | Satara Road, north of Koregaon | 17.76349, 74.10617 | B at 10:35 | 10:15 |
| Kavya Nair | Thoseghar Road, west of Satara | 17.66018, 73.9351 | C at 10:50 | 10:12 |
| Imran Qureshi | Canal Road, north-west of Satara | 17.7231, 73.96168 | C at 10:50 | 10:16 |
| Meenakshi Iyer | Koregaon town | 17.69825, 74.16218 | D at 10:40 | 10:27 |
| Harpreet Singh | Vardhangad village | 17.72196, 74.2713 | D at 10:40 | 10:19 |
| Ananya Das | Bhanang village | 17.77592, 73.8798 | None in time | – |
| Vihaan Gowda | Vanwaswadi, Satara | 17.71923, 74.02549 | A at 10:25 | 10:12 |

## Their IDs

| Name | ID number | Age | Home PIN code | Conditions | Allergies |
| --- | --- | --- | --- | --- | --- |
| Asha Patil | `00-2026-0107-9199` | 38 | 415001, Satara | None | None |
| Rohan Deshmukh | `00-2026-0215-8380` | 30 | 411001, Pune | Asthma | Penicillin |
| Fatima Shaikh | `00-2026-0323-7571` | 52 | 400001, Mumbai | Type 2 diabetes | None |
| Arjun Reddy | `00-2026-0431-6762` | 67 | 500001, Hyderabad | High blood pressure | None |
| Kavya Nair | `00-2026-0539-5955` | 25 | 682001, Kochi | None | Peanuts |
| Imran Qureshi | `00-2026-0647-5145` | 43 | 110001, New Delhi | None | None |
| Meenakshi Iyer | `00-2026-0755-4336` | 76 | 600001, Chennai | Arthritis | Sulfa medicines |
| Harpreet Singh | `00-2026-0863-3527` | 35 | 143001, Amritsar | Migraine | None |
| Ananya Das | `00-2026-0971-2718` | 27 | 700001, Kolkata | None | Latex |
| Vihaan Gowda | `00-2026-1079-1909` | 9 | 560001, Bengaluru | None | None |

You need no ID to try the site: one press opens any of them. The sign-in name is the first name with `-demo`, such as
`kavya-demo`, and the password of each one is `patient-demo`. To test sign-in itself, type an ID. The
one-time code changes each time, and for these patients the page shows it.

## Try every flow

1. **One press.** Press **Sign in** at the top right, and one of the ten patients. **Book** then shows who can see
   them soonest, from their own place and over the actual roads.
2. **Find a clinic.** Choose **Clinics**, then **Find my clinic**. Compare the answer with the first table.
3. **Move.** Press another place on the map, or press **Change** and enter PIN code 415501 (Koregaon). The answer
   changes on the Book tab too. Enter 560001: no clinic there shares its times yet, so the page offers the hospitals there.
4. **Switch.** Press **Switch patient** and open another one. Come back: the first one's booking is
   still there. Bookings on the Clinics tab stay until you sign out or reload the page.
5. **Sign in with an ID.** Sign out, choose **Hospitals**, type an ID and choose **Continue**, then **Use this code**.
   Every other tab now has the same patient.
6. **Find a hospital.** Keep the home PIN code or type any other one, such as 781001. Choose
   **Show hospitals**. Try the type of doctor, the name search, and a click on the map.
7. **Ask the assistant.** Type "My knee has hurt for a week. Who can see me first?", or "I am in Koregaon now. Which
   clinic can I reach?" It asks before it changes your place. The assistant shows only when the server has an AI key.
8. **Ask for a visit.** Choose **Ask for a visit**, then **Send request**. It says
   **Waiting for the hospital**.
9. **Answer for the hospital.** In the same browser, open `hq.html` and sign in as `hq` with the password
   `hq-demo-2027`. Press **Answer** on the overview, pick a time and choose **Confirm this time**. The patient's page then
   shows **Booked at** that time.
10. **Try mistakes.** Change one digit of an ID, type a wrong code, use PIN code 999999, or write
    "severe chest pain" in the note. The last one opens the 112 panel and sends nothing.
11. **Sign out.** Everything about the patient leaves the page, and the chat too.


You see only the requests made in your own browser, even if someone else uses the same patient.
