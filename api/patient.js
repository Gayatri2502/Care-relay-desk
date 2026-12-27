// Vercel serves this file at /api/patient?do=start, ?do=verify, ?do=me and the others.
import { patients } from "../server/patients.js";

const answer = (request) => patients(request); // Vercel also passes a context, which is not our env.
export { answer as GET, answer as POST };
