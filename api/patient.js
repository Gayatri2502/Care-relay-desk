// Vercel serves this file at /api/patient?do=start, ?do=verify, ?do=me and the others.
export { patients as GET, patients as POST } from "../server/patients.js";
