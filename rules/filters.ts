import type { EventFilter } from "../types";

const rejectFreePrice: EventFilter = {
  description:
    "Reject events when every available offer is free; events without offers do not match.",
  score: 1000,
  decision: function rejectFreePrice(event) {
    if (!event.offers.length) {
      return null
    }

    if (event.offers.some((offer) => offer.price !== 0)) {
      return null;
    }

    return "reject";
  },
};

const rejectFlexiblePrice: EventFilter = {
  description:
    "Reject pay-what-you-want, pay-what-you-can, pay-what-you-choose, and donation-based pricing found in event or offer text.",
  score: 900,
  decision: function rejectFlexiblePrice(event) {
    const text = [
      event.eventName,
      ...event.descriptions ?? [],
      ...event.offers.flatMap((offer) => [offer.name, offer.description]),
    ].join(" ");

    return /\b(?:pwyw|pay[\s-]+(?:as|what)[\s-]+you[\s-]+(?:can|choose|want|wish|with)|donate[\s-]+what[\s-]+you[\s-]+wish)\b/i.test(
      text,
    )
      ? "reject"
      : null;
  },
};

const importParking: EventFilter = {
  description:
    "Import events whose name or description mentions parking, unless a higher-scored rejection applies.",
  score: 800,
  decision: function importParking(event) {
    const text = [event.eventName, ...event.descriptions ?? []].join(" ");
    return /\bparking\b/i.test(text) ? "import" : null;
  },
};

const rejectStrongKeywords: EventFilter = {
  description:
    "Reject event names identifying subscriptions, StagePasses, or passes, including plural forms; descriptions are ignored.",
  score: 200,
  decision: function rejectStrongKeywords(event) {
    return /\b(?:subscriptions?|stagepass(?:es)?|pass(?:es)?)\b/i.test(
      event.eventName,
    )
      ? "reject"
      : null;
  },
};

const rejectAncillaryAddOns: EventFilter = {
  description:
    "Reject VIP, meet-and-greet, photo-op, package, or lounge add-ons when event text also indicates an upgrade or separately ticketed add-on.",
  score: 700,
  decision: function rejectAncillaryAddOns(event) {
    const fields = [event.eventName, ...event.descriptions ?? []];

    const matched = fields.some((text) => {
      const hasAncillaryProduct =
        /\b(?:vip|meet[\s-]?(?:and|&)[\s-]?greet|m\s*&\s*g|photo[\s-]?op|package|lounge)\b/i.test(
          text,
        );
      const hasAddOnLanguage =
        /\b(?:add[\s-]?on|upgrade)\b/i.test(text) ||
        /\badd\b.+\bto\b.+\b(?:show|event|admission)?\s*ticket\b/i.test(text) ||
        /\b(?:separate|required|requires?)\b.+\bticket\b/i.test(text);

      return hasAncillaryProduct && hasAddOnLanguage;
    });

    return matched ? "reject" : null;
  },
};

const rejectEducationalEnrollment: EventFilter = {
  description:
    "Reject classes, courses, enrollment, lessons, semesters, tuition, and workshops found in event text, plus tuition in offer text.",
  score: 650,
  decision: function rejectEducationalEnrollment(event) {
    const eventText = [event.eventName, ...event.descriptions ?? []].join(" ");
    const offerText = event.offers
      .flatMap((offer) => [offer.name, offer.description])
      .join(" ");

    return /\btuition\b/i.test(offerText) ||
      /\b(?:class|course|enrollment|lesson|semester|tuition|workshop)\b/i.test(
        eventText,
      )
      ? "reject"
      : null;
  },
};

const importInConcert: EventFilter = {
  description:
    'Import events whose name or description contains "in concert", unless a higher-scored rule applies.',
  score: 600,
  decision: function importInConcert(event) {
    const text = [event.eventName, ...event.descriptions ?? []].join(" ");
    return /\bin concert\b/i.test(text) ? "import" : null;
  },
};


const rejectRehearsals: EventFilter = {
  description:
    "Reject events whose name or description mentions a rehearsal.",
  score: 650,
  decision: function rejectRehearsals(event) {
    const text = [event.eventName, ...event.descriptions ?? []].join(" ");
    return /\brehearsal\b/i.test(text) ? "reject" : null;
  },
};

const filters: EventFilter[] = [
  importParking,
  importInConcert,
  rejectFreePrice,
  rejectFlexiblePrice,
  rejectStrongKeywords,
  rejectAncillaryAddOns,
  rejectEducationalEnrollment,
  rejectRehearsals,
];

export default filters;
