// Starts the assistant on the scan centre's page. The page works without it.
import { Assistant } from "./shared/assistant.js";
import { PREVIEW } from "./shared/config.js";

if (!PREVIEW) {
  await Assistant.start({
    greeting: "Hello. I can tell you which scan times are free here, and our rules. Your hospital books the time for you.",
    calls: { unfinished: () => true },
  });
}
