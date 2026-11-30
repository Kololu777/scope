import type { Mark, Size } from "./model";

export type ResponsiveDevice = {
  id: string;
  badge: string;
  name: string;
  label: string;
  size: Size;
};

export const builtinResponsiveDevices: ResponsiveDevice[] = [
  {
    id: "pc",
    badge: "PC",
    name: "PC",
    label: "PC · 1440 × 900",
    size: { width: 1440, height: 900 },
  },
  {
    id: "ipad-pro",
    badge: "iPad Pro",
    name: "iPad Pro",
    label: "iPad Pro · 1024 × 1366",
    size: { width: 1024, height: 1366 },
  },
  {
    id: "iphone",
    badge: "iPhone",
    name: "iPhone",
    label: "iPhone · 393 × 852",
    size: { width: 393, height: 852 },
  },
  {
    id: "galaxy",
    badge: "Galaxy",
    name: "Galaxy",
    label: "Galaxy · 360 × 780",
    size: { width: 360, height: 780 },
  },
];

export const defaultResponsiveIds = ["pc", "ipad-pro", "iphone"];

const defaultKey = "scope.responsive.default.v1";

export function sameSize(a: Size | undefined, b: Size) {
  return !!a && a.width === b.width && a.height === b.height;
}

export function matchesDevice(mark: Mark, device: ResponsiveDevice, fallbackViewport: Size) {
  return mark.deviceId
    ? mark.deviceId === device.id
    : sameSize(mark.viewport ?? fallbackViewport, device.size);
}

export function ownerDevice(
  mark: Mark,
  devices: ResponsiveDevice[],
  fallbackViewport: Size,
): ResponsiveDevice | undefined {
  return devices.find((device) => matchesDevice(mark, device, fallbackViewport));
}

export function matchesOwnedDevice(
  mark: Mark,
  device: ResponsiveDevice,
  devices: ResponsiveDevice[],
  fallbackViewport: Size,
): boolean {
  return ownerDevice(mark, devices, fallbackViewport)?.id === device.id;
}

export function deviceCatalog(configured?: ResponsiveDevice[]): ResponsiveDevice[] {
  if (!configured?.length) return builtinResponsiveDevices;
  const ids = new Set(configured.map((d) => d.id));
  return [...configured, ...builtinResponsiveDevices.filter((d) => !ids.has(d.id))];
}

export function readSavedDefaultDevices(catalog: ResponsiveDevice[]): string[] | null {
  try {
    const raw = JSON.parse(localStorage.getItem(defaultKey) ?? "null");
    if (!Array.isArray(raw)) return null;
    const valid = new Set(catalog.map((d) => d.id));
    const filtered = raw.filter((id): id is string => typeof id === "string" && valid.has(id));
    return filtered.length ? filtered : null;
  } catch {
    return null;
  }
}

export function saveDefaultDevices(ids: string[]) {
  try {
    localStorage.setItem(defaultKey, JSON.stringify(ids));
  } catch {
    /* Ignore storage errors. */
  }
}

export function resolveDefaultDeviceIds(
  catalog: ResponsiveDevice[],
  configured?: ResponsiveDevice[],
): string[] {
  const saved = readSavedDefaultDevices(catalog);
  if (saved) return saved;
  if (configured?.length) return configured.map((d) => d.id);
  return defaultResponsiveIds;
}

export function resolveActiveDevices(
  catalog: ResponsiveDevice[],
  boardIds: string[] | undefined,
  fallbackIds: string[],
): ResponsiveDevice[] {
  const valid = new Set(catalog.map((d) => d.id));
  const picked = (boardIds ?? []).filter((id) => valid.has(id));
  const ids = picked.length ? picked : fallbackIds;
  const active = catalog.filter((d) => ids.includes(d.id));
  return active.length ? active : [catalog[0]];
}
