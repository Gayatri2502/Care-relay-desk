// Vercel serves this file at /api/scans. Only the three scan centres' sites answer: see server/scans/desk.js.
import { scans } from "../server/scans/desk.js";

export const GET = (request) => scans(request); // Vercel also passes a context, which is not our env.
export const POST = (request) => scans(request);
