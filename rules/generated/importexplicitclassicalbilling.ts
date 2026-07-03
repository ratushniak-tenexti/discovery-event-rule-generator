import type { EventFilter } from "../../types";

const filter: EventFilter = {
  description:
    "Import explicit classical billing that names a conductor or ends with a recognized instrumental or vocal soloist role.",
  score: 50,
  decision: (event) => { const name = (event.eventName ?? "").trim(); const text = name || (event.descriptions ?? []).join(" ").trim(); const conducts = name ? /\bconducts\b/i.test(name) : /^(?=.{1,180}$)[^.!?\n]*\bconducts\b[^.!?\n]*$/i.test(text); const soloistBilling = /,\s*(?:piano|violin|viola|cello|harp|organ|flute|oboe|clarinet|bassoon|trumpet|trombone|percussion|soprano|mezzo(?:-soprano)?|contralto|tenor|baritone|bass)\s*$/i.test(text); return conducts || soloistBilling ? "import" : null; },
};

export default filter;
