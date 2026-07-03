import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Import event names where tribute is the main billing segment or names a tribute show, band, experience, or project; ignores descriptions and excludes incidental special-tribute wording.",
  score: 44,
  decision: (event) => { const name = (event.eventName || "").trim(); if (!name || /\b(?:with|including|featuring)\s+(?:a\s+)?(?:special\s+)?tribute\b|\btribute\s+to\s+the\s+music\s+of\b/i.test(name)) return null; const billed = /(?:^|[:|,\-–—(]\s*)(?:a\s+|the\s+)?(?:[\w&.'’]+\s+){0,5}tribute(?:\s+to\b|\s+(?:experience|show|band|project)\b|(?=\s*[).!?]*$))/i.test(name) || /\bconcert-style\s+tribute\b/i.test(name); return billed ? "import" : null; },
};

export default filter;
