// Vercel serves this file at /api/chat/completions.
import { chat } from "../../server/model.js";

export const POST = (request) => chat(request); // Vercel also passes a context, which is not our env.
