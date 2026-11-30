// STUB — same seam as tidecrestDocument.js: Nocturne is a Pro entry never
// mounted in this app. Only the names LandingPages.tsx imports are provided,
// with the values its NocturneHero would read.
export const NOCTURNE_VARIANTS = ['midnight'] as const;
export type NocturneVariant = (typeof NOCTURNE_VARIANTS)[number];
export const NOCTURNE_TITLES: Record<NocturneVariant, string> = {
  midnight: 'Nocturne — The dark is not empty',
};
export function buildNocturneDocument() {
  throw new Error('Nocturne document is not included in this build (Pro entry, never mounted here).');
}
