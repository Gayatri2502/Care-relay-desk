// Vercel serves this file at /api/care/patient. See server/care/panels.js.
import { panel } from "../../server/care/panels.js";

const answer = panel("patient");
export const POST = (request) => answer(request); // Vercel also passes a context, which is not our env.
