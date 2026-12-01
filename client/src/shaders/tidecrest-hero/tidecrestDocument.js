// STUB — ThreeUI's own public build guard stubs this seam (see the comment
// above its import in LandingPages.tsx: "the packaged Tidecrest document
// and its rewrites sit behind a module the public build guard stubs").
// Tidecrest is a Pro entry that is never mounted in this app; only Sylva
// (living-green) is used. This throws if it is ever called, instead of
// silently rendering the wrong thing.
export function buildTidecrestDocument() {
  throw new Error('Tidecrest document is not included in this build (Pro entry, never mounted here).');
}
