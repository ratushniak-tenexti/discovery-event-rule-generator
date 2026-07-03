export interface EventBundle {
  eventName: string;
  eventUrl: string;
  eventImageUrl?: string;
  eventDate: string;
  platform: string;
  descriptions?: string[];
  eventId: string;
  offers: Offer[];
}

export interface Offer {
  name?: string;
  description?: string;
  price?: number | null;
}

export type FilterDecision = "import" | "reject";

export const MAX_FILTER_DESCRIPTION_LENGTH = 240;

export type EventDecision = (
  event: EventBundle,
) => FilterDecision | null;

export interface EventFilter {
  description: string;
  score: number;
  decision: EventDecision;
}

export interface RuleProposal {
  id: string;
  description: string;
  title?: string;
  reason?: string;
  confidence?: number;
  /**
   * A JavaScript-compatible TypeScript callback expression. It receives one
   * EventBundle and returns "import", "reject", or null.
   */
  decision: string;
  score: number;
  examples?: string[];
}

export interface AnalystResponse {
  proposedRules?: RuleProposal[];
}

export type ReviewDecision = "accept" | "reject" | "revise";

export interface ReviewerResponse {
  decision: ReviewDecision;
  confidence?: number;
  feedback?: string;
  improvements?: string[];
}
