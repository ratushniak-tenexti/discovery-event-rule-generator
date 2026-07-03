import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Import names containing orchestra, choir, or chorus, or billing band/duo through octet at the end or before with, featuring, plays, in concert, or & Friends; ignores descriptions.",
  score: 40,
  decision: (event) => { const name = event.eventName || ""; if (/\b(?:orchestra|choir|chorus)\b/i.test(name)) return "import"; return /\b(?:band|duo|trio|quartet|quintet|sextet|septet|octet)\b(?=\s*$|\s+(?:with|featuring|plays|in concert)\b|\s*&(?:amp;)?\s*friends\b)/i.test(name) ? "import" : null; },
};

export default filter;
