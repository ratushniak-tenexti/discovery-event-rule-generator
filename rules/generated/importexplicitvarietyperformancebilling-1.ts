import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description: "Import names explicitly billing comedy, stand-up, improv, cabaret, circus, or cirque; uses eventName only and yields to all higher-scored rejection rules.",
  score: 45,
  decision: (event) => { const name = event.eventName || ""; return /\b(?:comedy|cabaret|circus|cirque|improv)\b|\bstand[\s-]?up\b/i.test(name) ? "import" : null; },
};

export default filter;
