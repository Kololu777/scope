import type { IncomingMessage, ServerResponse } from "node:http";
import type { EventEmitter } from "node:events";

export function makeDispatchInstruction(exportId: string): string;
export function createAgentBridge(options?: {
  rootDir?: string;
  runtimeDir?: string;
  snapshotsDir?: string;
  artifactsDir?: string;
  boardsDir?: string | null;
}): {
  middleware: (
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ) => Promise<void>;
  attachWebSocket: (httpServer: EventEmitter | null | undefined) => () => void;
  rootDir: string;
};
