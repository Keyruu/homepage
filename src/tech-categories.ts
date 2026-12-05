// The tech collection's categories, in the order the tech page and the town's
// equipment menu list them. The content schema builds its enum from the same
// keys, so a new category is added here only.
export const TECH_CATEGORY_KEYS = [
  "language",
  "framework",
  "editor",
  "desktop",
  "monitoring",
  "infra",
  "cloud",
  "tool",
  "gear",
] as const;

export type TechCategory = (typeof TECH_CATEGORY_KEYS)[number];

const LABELS: Record<TechCategory, string> = {
  language: "Languages",
  framework: "Frameworks",
  editor: "Editor",
  desktop: "Desktop",
  monitoring: "Monitoring",
  infra: "Infrastructure",
  cloud: "Cloud",
  tool: "Tools",
  gear: "Gear",
};

export const TECH_CATEGORIES = TECH_CATEGORY_KEYS.map((key) => ({
  key,
  label: LABELS[key],
}));
