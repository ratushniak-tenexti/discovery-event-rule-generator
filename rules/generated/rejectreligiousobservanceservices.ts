import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Reject services explicitly associated with High Holy Days, Rosh Hashanah, or Yom Kippur; descriptions are checked only when eventName is blank, avoiding artistic works titled “Sacred Service.”",
  score: 300,
  decision: (event) => { const name = (event.eventName || "").trim(); const text = name || (event.descriptions || []).join(" "); return /\bservices?\b/i.test(text) && /\b(?:high\s+holy\s+days?|rosh\s+hashanah|yom\s+kippur)\b/i.test(text) ? "reject" : null; },
};

export default filter;
