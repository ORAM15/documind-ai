/**
 * Turn a backend verification status into plain, examiner-friendly words.
 * Raw values like "verified_against_document" or "needs_review" must never
 * reach the screen as snake_case.
 */
const LABELS = {
  verified: 'Verified against document',
  verified_against_document: 'Verified against document',
  grounded: 'Verified against document',
  passed: 'Verified against document',
  pass: 'Verified against document',
  partially_verified: 'Partly verified against document',
  partial: 'Partly verified against document',
  unverified: 'Not verified yet',
  needs_review: 'Needs a closer look',
  failed: 'Could not verify against document',
  pending: 'Verification pending',
};

export function verificationLabel(status) {
  if (!status) return 'Verification pending';
  const key = String(status).trim().toLowerCase();
  if (LABELS[key]) return LABELS[key];
  // Humanise anything unexpected: snake_case / kebab-case -> plain words.
  const words = key.replace(/[_-]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function verificationWithConfidence(status, confidenceScore) {
  const label = verificationLabel(status);
  if (confidenceScore == null || Number.isNaN(Number(confidenceScore))) return label;
  return `${label} • ${Math.round(Number(confidenceScore) * 100)}% confidence`;
}
