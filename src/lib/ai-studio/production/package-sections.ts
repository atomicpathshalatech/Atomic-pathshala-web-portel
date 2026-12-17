// Shared metadata for the unified Content Package (Prompt 01).
// Pure data + helpers — safe to import from both server and client.

export const PACKAGE_SECTION_KEYS = [
  "STRATEGY",
  "RESEARCH",
  "SCRIPT",
  "VOICE",
  "VISUALS",
  "MUSIC",
  "THUMBNAIL",
  "SEO",
  "SOCIAL",
  "PUBLISHING",
] as const;

export type PackageSectionKey = (typeof PACKAGE_SECTION_KEYS)[number];

export const SECTION_LABELS: Record<PackageSectionKey, string> = {
  STRATEGY: "Strategy",
  RESEARCH: "Research",
  SCRIPT: "Script",
  VOICE: "Voice",
  VISUALS: "Visuals",
  MUSIC: "Music",
  THUMBNAIL: "Thumbnail",
  SEO: "YouTube SEO",
  SOCIAL: "Social Media",
  PUBLISHING: "Publishing",
};

/** Direct inputs each section is generated from. */
export const SECTION_DEPENDENCIES: Record<PackageSectionKey, PackageSectionKey[]> = {
  STRATEGY: [],
  RESEARCH: ["STRATEGY"],
  SCRIPT: ["STRATEGY", "RESEARCH"],
  VOICE: ["SCRIPT"],
  VISUALS: ["SCRIPT"],
  MUSIC: ["STRATEGY"],
  THUMBNAIL: ["STRATEGY", "SCRIPT"],
  SEO: ["SCRIPT"],
  SOCIAL: ["SCRIPT", "SEO"],
  PUBLISHING: ["STRATEGY", "RESEARCH", "SCRIPT", "VOICE", "VISUALS", "MUSIC", "THUMBNAIL", "SEO", "SOCIAL"],
};

/** Sections that can produce expensive media on-demand (not auto-generated). */
export const SECTION_ON_DEMAND_MEDIA: Partial<Record<PackageSectionKey, string>> = {
  VOICE: "Generate voiceover audio",
  VISUALS: "Generate AI video clips",
  MUSIC: "Render music / SFX",
  THUMBNAIL: "Render thumbnail image",
};

/**
 * Transitive set of sections that depend (directly or indirectly) on `key`.
 * Used to flag STALE when a section is edited or regenerated.
 */
export function transitiveDependentsOf(key: PackageSectionKey): PackageSectionKey[] {
  const result = new Set<PackageSectionKey>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of PACKAGE_SECTION_KEYS) {
      if (result.has(candidate)) continue;
      const deps = SECTION_DEPENDENCIES[candidate];
      if (deps.includes(key) || deps.some((d) => result.has(d))) {
        result.add(candidate);
        changed = true;
      }
    }
  }
  result.delete(key);
  return PACKAGE_SECTION_KEYS.filter((k) => result.has(k));
}
