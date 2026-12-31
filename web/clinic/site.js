// Starts the assistant on the clinics' home page. The page works without it.
import { Assistant } from "./shared/assistant.js";
import { PREVIEW } from "./shared/config.js";

if (!PREVIEW) {
  await Assistant.start({
    greeting: "Hello. I can tell you which times are open today and what each clinic charges. To book, choose a time from the list above.",
    // Here a visitor asks about one clinic or one fee. The whole list is an answer only for another site's agent.
    calls: { unfinished: () => true },
  });
}
