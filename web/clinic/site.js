// Starts the assistant on the clinics' home page. The page works without it.
import { Assistant } from "./shared/assistant.js";
import { CLINIC_OPENS_IN } from "./shared/config.js";

if (CLINIC_OPENS_IN === "window") {
  await Assistant.start({
    greeting: "Hello. I can tell you which times are open today and what each clinic charges. To book, choose a time from the list above.",
  });
}
