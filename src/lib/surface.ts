import type { DiagnosticItem, Mark, Size, SnapshotMeta, Variant } from "./model";
import { matchesOwnedDevice, sameSize, type ResponsiveDevice } from "./responsive";

export const NORMAL_CARD_WIDTH = 640;

export interface CanvasSurface {
  /** Unique key for frames/views/capabilities: `v.id` on normal board, `device:${v.id}:${device.id}` on responsive strip. */
  surfaceKey: string;
  variant: Variant;
  variantId: string;
  deviceId?: string;
  badge: string;
  name: string;
  viewport: Size;
  snapshot?: SnapshotMeta;
  cardWidth: number;
}

export function responsiveSurfaceKey(variantId: string, deviceId: string): string {
  return `device:${variantId}:${deviceId}`;
}

export function responsiveCardWidth(size: Size): number {
  return Math.max(260, Math.round(size.width * 0.55));
}

export function resolveVariantViewport(variant: Variant, fallbackViewport: Size): Size {
  if (variant.viewport?.width && variant.viewport?.height) return variant.viewport;
  if (variant.snapshot?.width && variant.snapshot?.height) {
    return { width: variant.snapshot.width, height: variant.snapshot.height };
  }
  return fallbackViewport;
}

/**
 * Resolves the snapshot belonging to a specific surface.
 * On responsive surfaces, prefers the per-device slot (`variant.deviceSnapshots[deviceId]`)
 * and falls back to `variant.snapshot` ONLY when its dimensions exactly match the device size.
 */
export function resolveSurfaceSnapshot(
  variant: Variant,
  viewport: Size,
  deviceId?: string,
): SnapshotMeta | undefined {
  if (deviceId) {
    const perDevice = variant.deviceSnapshots?.[deviceId];
    if (perDevice) return perDevice;
    return variant.snapshot && sameSize(variant.snapshot, viewport) ? variant.snapshot : undefined;
  }
  return variant.snapshot;
}

export function buildNormalSurfaces(
  variants: Variant[],
  fallbackViewport: Size,
  badgeFor: (index: number) => string,
): CanvasSurface[] {
  return variants.map((variant, i) => {
    const viewport = resolveVariantViewport(variant, fallbackViewport);
    return {
      surfaceKey: variant.id,
      variant,
      variantId: variant.id,
      badge: badgeFor(i),
      name: variant.name,
      viewport,
      snapshot: resolveSurfaceSnapshot(variant, viewport),
      cardWidth: NORMAL_CARD_WIDTH,
    };
  });
}

export function buildResponsiveSurfaces(
  variant: Variant,
  devices: ResponsiveDevice[],
): CanvasSurface[] {
  return devices.map((device) => ({
    surfaceKey: responsiveSurfaceKey(variant.id, device.id),
    variant,
    variantId: variant.id,
    deviceId: device.id,
    badge: device.badge,
    name: device.label,
    viewport: device.size,
    snapshot: resolveSurfaceSnapshot(variant, device.size, device.id),
    cardWidth: responsiveCardWidth(device.size),
  }));
}

export function markBelongsToSurface(
  mark: Mark,
  surface: CanvasSurface,
  activeResponsiveDevices: ResponsiveDevice[],
  fallbackViewport: Size,
): boolean {
  if (mark.surface === "canvas" || mark.variant !== surface.variantId) return false;
  if (surface.deviceId) {
    const device = activeResponsiveDevices.find((d) => d.id === surface.deviceId);
    if (!device) return false;
    return matchesOwnedDevice(mark, device, activeResponsiveDevices, fallbackViewport);
  }
  // On normal board, hide marks explicitly created for a different-sized responsive device
  // so mobile pins never project shrunk into the top-left of a desktop viewport.
  if (mark.deviceId && mark.viewport && !sameSize(mark.viewport, surface.viewport)) {
    return false;
  }
  return true;
}

export function sameMarkSurface(mark: Mark, surface: CanvasSurface): boolean {
  return (
    mark.surface !== "canvas" &&
    mark.variant === surface.variantId &&
    (mark.deviceId ?? undefined) === surface.deviceId
  );
}

export function diagnosticBelongsToSurface(d: DiagnosticItem, surface: CanvasSurface): boolean {
  if (surface.deviceId) {
    return d.deviceId
      ? d.deviceId === surface.deviceId
      : d.viewport
        ? sameSize(d.viewport, surface.viewport)
        : false;
  }
  return !d.deviceId;
}

export function mergeSurfaceDiagnostics(
  existing: DiagnosticItem[],
  incoming: DiagnosticItem[],
  deviceId?: string,
): DiagnosticItem[] {
  const kept = deviceId
    ? existing.filter((item) => item.deviceId !== deviceId)
    : existing.filter((item) => Boolean(item.deviceId));
  return [...kept, ...incoming];
}

export function collectVariantSnapshots(variant: Variant): Array<{
  deviceId?: string;
  snapshot: SnapshotMeta;
}> {
  const out: Array<{ deviceId?: string; snapshot: SnapshotMeta }> = [];
  if (variant.snapshot) out.push({ snapshot: variant.snapshot });
  if (variant.deviceSnapshots) {
    for (const [deviceId, snapshot] of Object.entries(variant.deviceSnapshots)) {
      if (snapshot) out.push({ deviceId, snapshot });
    }
  }
  return out;
}
