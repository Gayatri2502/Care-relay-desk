// The one page object. The page (main.js), the assistant's actions (site-actions.js) and
// the assistant's dialogs (site.js) all import it from here, so they share one state.
import { Page } from "./page.js";

const data = await fetch(new URL("../data/clinics.json", import.meta.url)).then((response) => response.json());
export const page = new Page(data);
