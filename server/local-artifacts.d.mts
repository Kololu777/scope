export type LocalArtifactSummary = {
  id: string;
  slug: string;
  name: string;
  description: string;
  href: string;
  viewport: { width: number; height: number };
  variants: { id: string; name: string; url: string }[];
  updatedAt?: string;
};

export type PublishArtifactResult = {
  slug: string;
  configPath: string | null;
  boardPath: string;
  files: string[];
  graph: {
    version: number;
    project: string;
    nodeCount: number;
    edgeCount: number;
  } | null;
};

export function isValidArtifactSlug(slug: string): boolean;
export function normalizeGraphSpec(raw: unknown, slug: string): Record<string, unknown> | null;
export function publishLocalArtifact(
  rootDir: string,
  slug: string,
  payload?: Record<string, unknown>,
): Promise<PublishArtifactResult>;
export function deleteLocalArtifact(rootDir: string, slug: string): Promise<boolean>;
export function listLocalArtifacts(rootDir: string): Promise<LocalArtifactSummary[]>;
