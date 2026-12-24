// Everything the app keeps, or sends to the AI, passes through here first.

/** Remove anything that could identify a person or a payment from a bank description. */
export function redact(text) {
  return String(text)
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, ' ')           // email addresses
    .replace(/\+?\d[\d\s().-]{5,}\d/g, ' ')                // phone, card and account numbers
    .replace(/\b(?=\w*\d\w*\d\w*\d)[A-Za-z0-9]{5,}\b/g, ' ') // reference codes
    .replace(/#?\b\d{3,}\b/g, ' ')                         // store and terminal numbers
    .replace(/[*#]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/** Person-to-person payments, transfers, loans and income are never subscriptions, and
 *  often contain someone's name, so they are dropped before anything else looks at them. */
const PRIVATE = /e-?transfer|interac|\btransfer\b|\btfr\b|payroll|deposit|\bcheque\b|\batm\b|withdrawal|mortgage|\bloan\b|credit card p/i;
export const isPrivateTransfer = (description) => PRIVATE.test(description);

/** Stable grouping key: the same merchant gives the same key every month. */
export const merchantKey = (description) =>
  redact(description).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
