// Vercel serves this file at /api/care/tour. See server/care/tour.js.
import { tour } from "../../server/care/tour.js";

export const POST = (request) => tour(request); // Vercel also passes a context, which is not our env.
