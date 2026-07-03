import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Import eventName ending in “The Musical,” “A New Musical,” or “Parody Musical,” allowing terminal punctuation or closing HTML; ignores descriptions and excludes following subtitles or words.",
  score: 50,
  decision: (event) => { const name = event.eventName ?? ""; return /\b(?:the|a new|parody)\s+musical(?:\s*<\/[^>]+>)*\s*[.!?]*\s*$/i.test(name) ? "import" : null; },
};

export default filter;
