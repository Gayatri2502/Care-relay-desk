// Vercel serves this file at /api/care/hq. See server/care/panels.js.
import { panel } from "../../server/care/panels.js";

const answer = panel("hq");
export const POST = (request) => answer(request); // Vercel also passes a context, which is not our env.
