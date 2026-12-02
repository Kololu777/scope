import { randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";

export const VALID_RESOURCE_ID = /^[a-z0-9][a-z0-9_-]{1,63}$/i;

export async function writeAtomic(filePath, data, options) {
  const temp = `${filePath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, data, options);
    await rename(temp, filePath);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}
