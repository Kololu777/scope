// Minimal zero-dependency RFC 6455 WebSocket server for local Scope hubs.
import { createHash } from "node:crypto";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES = 16 * 1024 * 1024;

function encodeFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf)
    ? payloadBuf
    : Buffer.from(String(payloadBuf), "utf8");
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

function isLoopbackOrigin(origin) {
  if (!origin) return true;
  try {
    const host = new URL(origin).hostname;
    return host === "127.0.0.1" || host === "localhost" || host === "::1";
  } catch {
    return false;
  }
}

export function attachWebSocketPath(httpServer, targetPath, onConnection) {
  if (!httpServer) return () => {};

  function onUpgrade(req, socket, head) {
    let pathname = "/";
    try {
      pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      return;
    }
    if (pathname !== targetPath) return;

    const key = req.headers["sec-websocket-key"];
    const upgrade = String(req.headers.upgrade ?? "").toLowerCase();
    if (upgrade !== "websocket" || typeof key !== "string" || !key) {
      socket.write("HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    if (!isLoopbackOrigin(req.headers.origin)) {
      socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    const accept = createHash("sha1")
      .update(key + WS_GUID)
      .digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    socket.setNoDelay(true);

    let closed = false;
    let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    let fragOpcode = 0;
    /** @type {Buffer[]} */
    let fragChunks = [];
    const messageListeners = new Set();
    const closeListeners = new Set();

    const conn = {
      get open() {
        return !closed && !socket.destroyed && socket.writable;
      },
      send(data) {
        if (!conn.open) return false;
        try {
          const text = typeof data === "string" ? data : JSON.stringify(data);
          socket.write(encodeFrame(0x1, text));
          return true;
        } catch {
          finish();
          return false;
        }
      },
      ping() {
        if (!conn.open) return false;
        try {
          socket.write(encodeFrame(0x9, Buffer.alloc(0)));
          return true;
        } catch {
          finish();
          return false;
        }
      },
      close(code = 1000) {
        if (closed) return;
        try {
          const buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(code, 0);
          socket.write(encodeFrame(0x8, buf));
        } catch {
          /* Ignore write error on close. */
        }
        finish();
      },
      onMessage(fn) {
        messageListeners.add(fn);
        return () => messageListeners.delete(fn);
      },
      onClose(fn) {
        closeListeners.add(fn);
        return () => closeListeners.delete(fn);
      },
    };

    function finish() {
      if (closed) return;
      closed = true;
      try {
        socket.destroy();
      } catch {
        /* Ignore */
      }
      for (const fn of closeListeners) {
        try {
          fn();
        } catch {
          /* Ignore listener errors on close. */
        }
      }
      messageListeners.clear();
      closeListeners.clear();
    }

    function drain() {
      while (!closed && buffer.length >= 2) {
        const b0 = buffer[0];
        const b1 = buffer[1];
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        const masked = (b1 & 0x80) !== 0;
        let payloadLen = b1 & 0x7f;
        let offset = 2;

        if (payloadLen === 126) {
          if (buffer.length < 4) return;
          payloadLen = buffer.readUInt16BE(2);
          offset = 4;
        } else if (payloadLen === 127) {
          if (buffer.length < 10) return;
          const big = buffer.readBigUInt64BE(2);
          if (big > BigInt(MAX_FRAME_BYTES)) {
            conn.close(1009);
            return;
          }
          payloadLen = Number(big);
          offset = 10;
        }
        if (payloadLen > MAX_FRAME_BYTES) {
          conn.close(1009);
          return;
        }
        const maskLen = masked ? 4 : 0;
        const frameEnd = offset + maskLen + payloadLen;
        if (buffer.length < frameEnd) return;

        let payload = buffer.subarray(offset + maskLen, frameEnd);
        if (masked) {
          const mask = buffer.subarray(offset, offset + 4);
          const unmasked = Buffer.allocUnsafe(payloadLen);
          for (let i = 0; i < payloadLen; i++) unmasked[i] = payload[i] ^ mask[i & 3];
          payload = unmasked;
        } else {
          payload = Buffer.from(payload);
        }
        buffer = buffer.subarray(frameEnd);

        if (opcode === 0x8) {
          conn.close(1000);
          return;
        }
        if (opcode === 0x9) {
          if (conn.open) {
            try {
              socket.write(encodeFrame(0xa, payload));
            } catch {
              finish();
            }
          }
          continue;
        }
        if (opcode === 0xa) continue; // pong

        if (opcode === 0x1 || opcode === 0x2) {
          if (fin) {
            if (opcode === 0x1) deliverText(payload.toString("utf8"));
          } else {
            fragOpcode = opcode;
            fragChunks = [payload];
          }
        } else if (opcode === 0x0 && fragOpcode) {
          fragChunks.push(payload);
          const total = fragChunks.reduce((sum, c) => sum + c.length, 0);
          if (total > MAX_FRAME_BYTES) {
            conn.close(1009);
            return;
          }
          if (fin) {
            const full = Buffer.concat(fragChunks);
            const op = fragOpcode;
            fragOpcode = 0;
            fragChunks = [];
            if (op === 0x1) deliverText(full.toString("utf8"));
          }
        }
      }
    }

    function deliverText(text) {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      for (const fn of messageListeners) {
        try {
          Promise.resolve(fn(parsed)).catch(() => {
            /* Keep socket alive on async handler error. */
          });
        } catch {
          /* Keep socket alive on handler error. */
        }
      }
    }

    socket.on("data", (chunk) => {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
      drain();
    });
    socket.on("close", finish);
    socket.on("end", finish);
    socket.on("error", finish);

    onConnection(conn, req);
    if (buffer.length) drain();
  }

  httpServer.on("upgrade", onUpgrade);
  return () => httpServer.off("upgrade", onUpgrade);
}
