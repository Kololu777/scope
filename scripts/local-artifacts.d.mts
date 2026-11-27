export type LocalArtifactEntry = {
  id: string;
  slug: string;
  name: string;
  description: string;
  href: string;
  viewport: { width: number; height: number };
  variants: { id: string; name: string; url: string }[];
  updatedAt?: string;
};

export function listLocalArtifacts(rootDir: string): Promise<LocalArtifactEntry[]>;
