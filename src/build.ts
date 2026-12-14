// Which build this is: a hash of the source, set by esbuild.mjs. "dev" when
// the code runs unbundled (tests bundle without it).

declare const __PATCHLENS_BUILD__: string | undefined;

export const BUILD: string = typeof __PATCHLENS_BUILD__ === "string" ? __PATCHLENS_BUILD__ : "dev";
