export interface SpamRiskEvaluation {
  score: number; // 0 to 100
  level: "Low" | "Medium" | "High";
  flags: string[];
}

/**
 * Calculates spam-risk score based on link count, attachment size,
 * trigger words, missing unsubscribe link, and plain-text alternatives.
 */
export function calculateSpamRisk(input: {
  subject: string;
  body: string;
  hasAttachment: boolean;
  attachmentSizeMB?: number;
  hasUnsubscribe: boolean;
}): SpamRiskEvaluation {
  let score = 5;
  const flags: string[] = [];

  const spamTriggers = [
    "100% free", "risk-free", "act now", "urgent", "make money",
    "wire transfer", "guarantee", "congratulations", "winner",
    "no obligation", "as seen on", "cheap", "bonus",
  ];

  const fullText = `${input.subject} ${input.body}`.toLowerCase();
  for (const word of spamTriggers) {
    if (fullText.includes(word)) {
      score += 15;
      flags.push(`Spam trigger keyword: "${word}"`);
    }
  }

  // Link count
  const linkMatches = fullText.match(/https?:\/\//g) || [];
  if (linkMatches.length > 3) {
    score += 15;
    flags.push(`Too many external links (${linkMatches.length})`);
  }

  // Attachment size
  if (input.hasAttachment) {
    score += 10;
    if ((input.attachmentSizeMB || 0) > 4) {
      score += 25;
      flags.push(`Large PDF attachment (${input.attachmentSizeMB}MB) may trigger spam filters; recommend hosted catalog link instead.`);
    }
  }

  // ALL CAPS words in subject
  const allCapsWords = (input.subject.match(/\b[A-Z]{4,}\b/g) || []).filter(
    (w) => w !== "HTTP" && w !== "HTML" && w !== "LLC"
  );
  if (allCapsWords.length > 0) {
    score += 20;
    flags.push(`ALL CAPS words in subject line (${allCapsWords.join(", ")})`);
  }

  // Missing unsubscribe
  if (!input.hasUnsubscribe) {
    score += 30;
    flags.push("Missing CAN-SPAM compliant unsubscribe link");
  }

  const boundedScore = Math.min(100, Math.max(0, score));
  const level = boundedScore < 30 ? "Low" : boundedScore < 60 ? "Medium" : "High";

  return {
    score: boundedScore,
    level,
    flags,
  };
}

/**
 * Replaces personalization tokens with safe fallbacks and validates unresolved tags.
 * Falls back to "Hello," when contact_name is missing (never "Purchasing Team").
 */
export function mergePersonalizationTokens(
  template: string,
  data: {
    company_name?: string;
    contact_name?: string;
    product?: string;
    country?: string;
    state?: string;
    sender_name?: string;
  }
): { merged: string; unresolved: string[] } {
  let text = template;

  if (data.contact_name && data.contact_name.trim().length > 0) {
    text = text.replace(/{{contact_name}}/g, data.contact_name.trim());
  } else {
    text = text.replace(/(?:Dear|Hi|Hello)\s+{{contact_name}},?/gi, "Hello,");
    text = text.replace(/{{contact_name}}/g, "Hello,");
  }

  if (data.company_name && data.company_name.trim().length > 0) {
    text = text.replace(/{{company_name}}/g, data.company_name.trim());
  }

  if (data.product && data.product.trim().length > 0) {
    text = text.replace(/{{product}}/g, data.product.trim());
  }

  if (data.sender_name && data.sender_name.trim().length > 0) {
    text = text.replace(/{{sender_name}}/g, data.sender_name.trim());
  }

  text = text.replace(/{{country}}/g, data.country?.trim() || "");
  text = text.replace(/{{state}}/g, data.state?.trim() || "");

  const remainingMatches = text.match(/{{([a-zA-Z0-9_-]+)}}/g) || [];
  return {
    merged: text,
    unresolved: remainingMatches,
  };
}
