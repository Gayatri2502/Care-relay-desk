// Vercel serves this file at /api/copies. Only a scan centre that keeps copies answers: see server/scans/copies.js.
import { copies } from "../server/scans/copies.js";

export const POST = (request) => copies(request); // Vercel also passes a context, which is not our env.
