// Vercel serves this file at /api/models.
import { models } from "../server/model.js";

export const GET = (request) => models(request); // Vercel also passes a context, which is not our env.
