// Vercel serves this file at /api/care/ledger. See server/care/ledger.js.
import { ledger } from "../../server/care/ledger.js";

export const GET = (request) => ledger(request); // Vercel also passes a context, which is not our env.
