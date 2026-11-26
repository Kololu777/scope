import type { IncomingMessage, ServerResponse } from "node:http";

export function makeDispatchInstruction(exportId: string): string;
export function createAgentBridge(options?: { rootDir?: string }): {
  middleware: (
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ) => Promise<void>;
  rootDir: string;
};
