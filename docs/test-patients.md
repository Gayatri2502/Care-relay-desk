# Ten test patients

All ten people and their ID numbers are invented. Their IDs have 14 digits, like an ABHA health ID,
and start with 00. The last digit is a check digit, so a typing mistake is noticed. The page itself offers Asha Patil only. The
others work when you type their ID.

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

The one-time code changes each time. For these patients, the page shows it.

## Try every flow

1. **Sign in.** Open the care site, choose **Hospitals**, and type an ID or press **Asha Patil**. Then
   choose **Use this code**.
2. **Find a hospital.** Keep the home PIN code or type any other one, such as 781001. Choose
   **Show hospitals**. Try the type of doctor, the name search, and a click on the map.
3. **Ask the assistant.** Under **Not sure where to go?**, type "My knee has hurt for a week". This
   box shows only when the server has an AI key.
4. **Ask for a visit.** Choose **Ask for a visit**, then **Send request**. It says
   **Waiting for the hospital**.
5. **Answer for the hospital.** In the same browser, open `hq.html` and sign in as `hq` with the password
   `hq-demo-2027`. Press **Answer** on the overview, pick a time and choose **Confirm this time**. The patient's page then
   shows **Booked at** that time.
6. **Try mistakes.** Change one digit of an ID, type a wrong code, use PIN code 999999, or write
   "severe chest pain" in the note. The last one opens the 112 panel and sends nothing.
7. **Sign out.** Everything about the patient leaves the page, and the chat too.

You see only the requests made in your own browser, even if someone else uses the same ID.
