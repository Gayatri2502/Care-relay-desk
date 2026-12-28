// Vercel serves this file at /api/health.
import { health } from "../server/health.js";

export const GET = (request) => health(request); // Vercel also passes a context, which is not our env.
