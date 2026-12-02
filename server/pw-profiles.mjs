export const DEFAULT_MATRIX_PROFILES = [
  {
    id: "mobile",
    name: "Mobile (390×844)",
    viewport: { width: 390, height: 844 },
    colorScheme: "light",
  },
  {
    id: "tablet",
    name: "Tablet (820×1180)",
    viewport: { width: 820, height: 1180 },
    colorScheme: "light",
  },
  {
    id: "desktop",
    name: "Desktop (1440×900)",
    viewport: { width: 1440, height: 900 },
    colorScheme: "light",
  },
  {
    id: "desktop-dark",
    name: "Desktop Dark (1440×900)",
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
  },
];

export function buildMatrixProfiles({ includeDark = true, steps } = {}) {
  const activeSteps = Array.isArray(steps) && steps.length ? steps : undefined;
  return DEFAULT_MATRIX_PROFILES.filter((p) => includeDark || p.colorScheme !== "dark").map(
    (p) => ({
      ...p,
      viewport: { ...p.viewport },
      ...(activeSteps ? { steps: activeSteps } : {}),
    }),
  );
}
