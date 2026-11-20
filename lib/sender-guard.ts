export const SAMPLE_NAMES = [
  "Avinash Singh | Aura Crafts Exports",
  "Aura Crafts Exports",
  "Avinash Singh",
];

export const SAMPLE_EMAILS = [
  "exportleads.demo@gmail.com",
  "avinash@auracraftsexports.com",
];

export const SAMPLE_ADDRESSES = [
  "Plot 42, Export Promotion Zone, Moradabad, UP, India - 244001",
  "Moradabad, Uttar Pradesh, India",
];

export function isSampleIdentity(text?: string | null): boolean {
  if (!text) return false;
  const lower = text.trim().toLowerCase();
  const allSamples = [...SAMPLE_NAMES, ...SAMPLE_EMAILS, ...SAMPLE_ADDRESSES];
  return allSamples.some((s) => lower === s.toLowerCase() || lower.includes(s.toLowerCase()));
}

export function validateSenderIdentity(identity: {
  senderName?: string | null;
  senderEmail?: string | null;
  senderAddress?: string | null;
}): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  const name = identity.senderName?.trim() || "";
  const email = identity.senderEmail?.trim() || "";
  const address = identity.senderAddress?.trim() || "";

  if (!name) {
    errors.push("Sender Name is missing. Please provide your business or representative name in Settings.");
  } else if (isSampleIdentity(name)) {
    errors.push(`Sender Name "${name}" matches the demo/sample identity. Configure your real business identity in Settings.`);
  }

  if (!email) {
    errors.push("Sender Email is missing. Please provide your sender email in Settings.");
  } else if (isSampleIdentity(email)) {
    errors.push(`Sender Email "${email}" matches the demo/sample identity. Configure your verified sender email in Settings.`);
  }

  if (!address) {
    errors.push("Postal Address is missing. CAN-SPAM regulations require a valid physical mailing address in the email footer.");
  } else if (isSampleIdentity(address)) {
    errors.push(`Postal Address "${address}" matches the demo/sample address. Configure your real business address in Settings.`);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}
