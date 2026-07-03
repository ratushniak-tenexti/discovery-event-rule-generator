import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Reject audition registration and names ending in final, open, or general audition(s); uses descriptions only when eventName is blank and excludes incidental audition references.",
  score: 640,
  decision: (event) => { const name = (event.eventName || "").trim(); const text = name || (event.descriptions || []).join(" "); return /\b(?:audition\s+registration|(?:final|open|general)\s+auditions?)\b(?:\s|<[^>]+>)*$/i.test(text) ? "reject" : null; },
};

export default filter;
