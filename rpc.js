/**
 * Authenticated Connection RPC mounting with DSH 0.2.2-rc.5 webServer fallback.
 *
 * Mirrors the battle-tested pattern from `dsh-speckit-auto`, with an enlarged
 * JSON body cap so long chapters and multi-volume outlines can be saved cleanly.
 */

const DEFAULT_MAX_RPC_BODY_BYTES = 8 * 1024 * 1024;
const ENDPOINT_SEGMENT_RE = /^[A-Za-z0-9_$.-]+$/;

function endpointFromPath(channel, rawUrl) {
  let pathname;
  try {
    pathname = new URL(rawUrl ?? "/", "http://127.0.0.1").pathname;
  } catch {
    return undefined;
  }
  if (!pathname.startsWith(`${channel}/`)) return undefined;
  const endpoint = pathname.slice(channel.length + 1);
  const segments = endpoint.split("/");
  if (segments.some((s) => s === "" || s === "." || s === ".." || !ENDPOINT_SEGMENT_RE.test(s))) {
    return undefined;
  }
  return endpoint;
}

function writeRpcJson(res, status, body) {
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function readRpcJsonBody(req, limitBytes) {
  return new Promise((resolve) => {
    const chunks = [];
    let bytes = 0;
    let settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      resolve(outcome);
    };
    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (bytes > limitBytes) {
        req.resume?.();
        finish({ kind: "too-large" });
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      try {
        finish({ kind: "ok", value: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      } catch {
        finish({ kind: "invalid" });
      }
    });
    req.on("error", () => finish({ kind: "invalid" }));
    req.on("aborted", () => finish({ kind: "aborted" }));
  });
}

export function mountRpcChannel(host, channel, handler, options = {}) {
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_RPC_BODY_BYTES;

  try {
    const rpc = host.connection?.rpc;
    if (rpc && typeof rpc.handle === "function") {
      const release = rpc.handle(channel, handler);
      if (typeof release === "function") return release;
    }
  } catch {
    // Fall through to direct authenticated webServer mount (DSH 0.2.2-rc.5 compat).
  }

  const webServer = host.webServer ?? host.get?.("webServer");
  const connection = host.connection ?? host.get?.("connection");
  if (!webServer || typeof webServer.register !== "function") {
    throw new Error(`dsh-writing-studio: webServer is unavailable to mount ${channel}`);
  }

  return host.effect(() => webServer.register({
    kind: "prefix",
    path: channel,
    handler: async (req, res, passedPeer) => {
      let peer = passedPeer;
      if (!peer) {
        if (typeof connection?.admit === "function") {
          const admission = connection.admit(req);
          if (!admission || "rejection" in admission) {
            const status = admission?.rejection ?? 403;
            res.writeHead(status, { "cache-control": "no-store" });
            res.end(status === 401 ? "unauthorized" : "forbidden");
            return;
          }
          peer = admission.peer;
        } else if (typeof connection?.requestRejection === "function") {
          const rejection = connection.requestRejection(req);
          if (rejection !== undefined) {
            res.writeHead(rejection, { "cache-control": "no-store" });
            res.end(rejection === 401 ? "unauthorized" : "forbidden");
            return;
          }
          peer = { principal: { kind: "owner" } };
        } else {
          res.writeHead(403, { "cache-control": "no-store" });
          res.end("forbidden");
          return;
        }
      }

      const endpoint = endpointFromPath(channel, req.url);
      if (req.method !== "POST" || endpoint === undefined) {
        res.writeHead(404);
        res.end("not found");
        return;
      }

      const mediaType = String(req.headers?.["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
      if (mediaType !== "application/json") {
        res.writeHead(415);
        res.end("content type must be application/json");
        return;
      }

      const parsed = await readRpcJsonBody(req, maxBodyBytes);
      if (parsed.kind === "aborted" || res.destroyed) return;
      if (parsed.kind === "too-large") {
        res.writeHead(413);
        res.end("request body too large");
        return;
      }
      if (parsed.kind !== "ok") {
        res.writeHead(400);
        res.end("body is not JSON");
        return;
      }

      const msg = parsed.value;
      if (
        !msg || typeof msg !== "object" || msg.type !== "client-request"
        || typeof msg.rpcId !== "string" || typeof msg.method !== "string"
      ) {
        const rpcId = msg && typeof msg === "object" && typeof msg.rpcId === "string" ? msg.rpcId : "invalid-request";
        writeRpcJson(res, 200, {
          type: "server-response",
          rpcId,
          result: {
            ok: false,
            error: { code: "gateway/bad-request", message: "invalid client-request message", details: { issues: [] } },
          },
        });
        return;
      }

      if (msg.method !== endpoint) {
        writeRpcJson(res, 200, {
          type: "server-response",
          rpcId: msg.rpcId,
          result: {
            ok: false,
            error: {
              code: "gateway/bad-request",
              message: `method ${JSON.stringify(msg.method)} does not match endpoint ${JSON.stringify(endpoint)}`,
              details: { issues: [] },
            },
          },
        });
        return;
      }

      const abort = new AbortController();
      const onClose = () => abort.abort();
      res.once?.("close", onClose);
      try {
        const result = await handler(endpoint, msg.payload, abort.signal, peer);
        writeRpcJson(res, 200, { type: "server-response", rpcId: msg.rpcId, result });
      } catch (error) {
        if (!res.writableEnded && !res.destroyed) {
          res.writeHead(500);
          res.end(`handler failure: ${String(error)}`);
        }
      } finally {
        res.off?.("close", onClose);
      }
    },
  }), `dsh-writing-studio: ${channel} rpc fallback`);
}
