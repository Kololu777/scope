#!/usr/bin/env node
// Minimal zero-dependency MCP stdio server for reading Scope exports and reporting progress.
import { verificationDiffLabel } from "../server/verification.mjs";
import { createAgentRegistryStore } from "../server/agent-registry-store.mjs";
import {
  deleteLocalArtifact,
  isValidArtifactSlug,
  publishLocalArtifact,
} from "../server/local-artifacts.mjs";
import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const handoffRoot = resolve(
  process.env.SCOPE_HANDOFF_DIR || join(here, "..", ".scope-local", "handoff"),
);
const artifactsRoot = resolve(
  process.env.SCOPE_ARTIFACTS_DIR || join(here, "..", ".scope-local", "artifacts"),
);
const exportsDir = join(handoffRoot, "exports");
const updatesFile = join(handoffRoot, "updates.json");
const registryStore = createAgentRegistryStore({ rootDir: handoffRoot });
const VALID_ID = /^[a-z0-9][a-z0-9_-]{1,63}$/i;

const TOOLS = [
  {
    name: "list_exports",
    description:
      "List recent Scope UI review exports saved from the browser. Optionally filter by workspace URL or project name.",
    inputSchema: {
      type: "object",
      properties: {
        workspaceUrl: { type: "string", description: "Substring or full workspace URL to filter" },
        project: { type: "string", description: "Project or workspace name substring to filter" },
        limit: { type: "number", description: "Max number of exports to return (default 10)" },
      },
    },
  },
  {
    name: "get_export",
    description:
      "Fetch a frozen Scope UI review export (prompt text, lightweight per-screen overview images <=1280px, and note IDs). Returns only annotated screens by default; call get_export_crop for 1:1 zoomed inspection around a specific mark.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Export ID (e.g. 'a1b2c3d4'). Omit for latest." },
        autoMarkDoing: {
          type: "boolean",
          description: "Automatically mark included feedback notes as in-progress (default true).",
        },
        includeAllScreens: {
          type: "boolean",
          description:
            "Include unannotated screens as well (default false; automatically includes all when no screen has marks).",
        },
      },
    },
  },
  {
    name: "get_export_crop",
    description:
      "Zoom into a specific annotation at 1:1 original resolution (PNG crop around the mark). Use when fine text, borders, or 1px alignment need closer inspection.",
    inputSchema: {
      type: "object",
      required: ["exportId"],
      properties: {
        exportId: { type: "string", description: "Export ID returned by get_export" },
        markId: { type: "string", description: "Annotation UUID to zoom into" },
        markNum: {
          type: "number",
          description: "Optional annotation # number if markId is omitted",
        },
      },
    },
  },
  {
    name: "verify_export",
    description:
      "Re-capture the target app via local Playwright using the exact frozen viewport/scroll recipe of an export, returning Before vs After 1:1 mark crops, pixel diff ratios, diff highlights, and fresh console/network/a11y diagnostics so you can self-verify fixes before reporting done.",
    inputSchema: {
      type: "object",
      required: ["exportId"],
      properties: {
        exportId: {
          type: "string",
          description: "Export ID returned by get_export or list_exports",
        },
        markIds: {
          type: "array",
          items: { type: "string" },
          description: "Optional subset of annotation UUIDs to verify",
        },
        includeDiffImage: {
          type: "boolean",
          description:
            "Include magenta diff-highlight PNG alongside Before/After crops (default true)",
        },
        origin: {
          type: "string",
          description:
            "Optional Scope server origin (defaults to export origin or local Scope ports)",
        },
      },
    },
  },
  {
    name: "report_feedback_status",
    description:
      "Update feedback card status ('doing' or 'done') and write the resolution summary directly into Scope so the user never has to type it manually. Works with either exportId or markIds (the UUIDs from exported/pasted prompts).",
    inputSchema: {
      type: "object",
      required: ["status"],
      properties: {
        exportId: {
          type: "string",
          description: "Optional export ID returned by get_export or list_exports",
        },
        status: { type: "string", enum: ["doing", "done"], description: "Target Kanban status" },
        summary: {
          type: "string",
          description:
            "Concise summary of how the feedback was resolved (always provide this when status is 'done').",
        },
        markIds: {
          type: "array",
          items: { type: "string" },
          description:
            "Annotation UUID(s) to update. Required when exportId is omitted; optional subset when exportId is provided.",
        },
        autoVerify: {
          type: "boolean",
          description:
            "When status is 'done', trigger/attach Before-After verification automatically if recipes exist (default true).",
        },
        origin: {
          type: "string",
          description:
            "Optional Scope origin (e.g. 'http://127.0.0.1:5174' or 'http://127.0.0.1:5173'). Defaults to export origin or local Scope ports.",
        },
      },
    },
  },
  {
    name: "register_agent",
    description:
      "Register this coding agent (agy / claude-code / codex) as the persistent handler for a Scope page URL or board. Online agents receive TUI push; offline agents fall back to headless CLI in cwd.",
    inputSchema: {
      type: "object",
      required: ["agentKind"],
      properties: {
        url: {
          type: "string",
          description: "Target page URL to bind (e.g. 'http://localhost:3000/checkout').",
        },
        boardKey: {
          type: "string",
          description: "Optional boardKey to bind at workspace/board level when url is omitted.",
        },
        project: {
          type: "string",
          description: "Optional project/workspace label for board-level bindings.",
        },
        agentKind: {
          type: "string",
          enum: ["agy", "claude-code", "codex"],
          description: "Agent CLI type.",
        },
        agentInstanceId: {
          type: "string",
          description: "Optional unique identifier for this agent instance.",
        },
        label: {
          type: "string",
          description: "Human-readable display name shown in Scope UI.",
        },
        cwd: {
          type: "string",
          description:
            "Absolute repository directory path for headless CLI execution and TUI matching.",
        },
        presence: {
          type: "string",
          enum: ["online", "offline"],
          description: "Initial presence state (default: offline).",
        },
        executionMode: {
          type: "string",
          enum: ["real-cli", "queue-only", "mock"],
          description: "Behavior when TUI is offline (default: real-cli).",
        },
        origin: {
          type: "string",
          description: "Optional Scope server origin.",
        },
      },
    },
  },
  {
    name: "heartbeat_agent",
    description: "Refresh live TUI presence ('online' or 'offline') for a registered Scope agent.",
    inputSchema: {
      type: "object",
      properties: {
        bindingId: { type: "string", description: "Binding ID (e.g. 'bind_a1b2c3d4')." },
        agentInstanceId: { type: "string", description: "Registered agentInstanceId." },
        presence: { type: "string", enum: ["online", "offline"] },
        heartbeatTtlMs: { type: "number" },
        origin: { type: "string" },
      },
    },
  },
  {
    name: "list_registered_agents",
    description:
      "List all registered Scope page/board -> Agent bindings along with their presence, repository cwd, and execution mode.",
    inputSchema: {
      type: "object",
      properties: {
        origin: { type: "string" },
      },
    },
  },
  {
    name: "publish_scope_board",
    description:
      "Publish or update a Scope board spec (scope.graph.json with nodes/edges/groups) and/or static HTML/CSS/JS/image artifact files in one call, returning a ready-to-open Scope URL. Works for both local SPA dev servers (pass graph with baseUrl) and static HTML prototypes (pass graph + files).",
    inputSchema: {
      type: "object",
      required: ["slug"],
      properties: {
        slug: {
          type: "string",
          description: "Board/artifact slug (1-64 alphanumeric, _, - chars, e.g. 'my-app-flow').",
        },
        graph: {
          type: "object",
          description:
            "Graph JSON spec: { version: 1, project, baseUrl?, cwd?, viewport?, groups?, nodes: [{ id, label, url, group?, source?, kind? }], edges?: [{ id?, source, target, label? }] }",
        },
        files: {
          type: "object",
          description:
            "Optional map of relative path -> UTF-8 string content or { base64: string } for static artifact files (e.g. 'index.html', 'plan-a.html', 'style.css').",
        },
        replace: {
          type: "boolean",
          description:
            "If true, replace all existing files in the slug folder instead of merging (default false).",
        },
        origin: {
          type: "string",
          description:
            "Optional Scope server origin (e.g. 'http://127.0.0.1:5173'). Defaults to running local Scope server.",
        },
      },
    },
  },
  {
    name: "delete_scope_board",
    description: "Remove a previously published local Scope artifact/spec by slug.",
    inputSchema: {
      type: "object",
      required: ["slug"],
      properties: {
        slug: { type: "string", description: "Artifact/spec slug to delete." },
        origin: { type: "string", description: "Optional Scope server origin." },
      },
    },
  },
];

async function readMeta(id) {
  if (!VALID_ID.test(id)) return null;
  try {
    return JSON.parse(await readFile(join(exportsDir, id, "meta.json"), "utf8"));
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    throw error;
  }
}

async function listAllExports() {
  let entries = [];
  try {
    entries = await readdir(exportsDir, { withFileTypes: true });
  } catch (error) {
    if (error && error.code === "ENOENT") return [];
    throw error;
  }
  const items = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const meta = await readMeta(entry.name);
    if (meta) items.push(meta);
  }
  items.sort((a, b) => String(b.createdAt ?? "").localeCompare(String(a.createdAt ?? "")));
  return items;
}

async function appendUpdateFallback(update) {
  await mkdir(handoffRoot, { recursive: true });
  let current = [];
  try {
    const parsed = JSON.parse(await readFile(updatesFile, "utf8"));
    if (Array.isArray(parsed)) current = parsed;
  } catch (error) {
    if (!error || error.code !== "ENOENT") throw error;
  }
  if (current.some((u) => u && u.id === update.id)) return;
  const next = [...current.slice(-499), update];
  const temp = `${updatesFile}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(next, null, 2));
  await rename(temp, updatesFile);
}

async function postStatusToOrigin(origin, update) {
  if (typeof origin !== "string" || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin))
    return false;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 1500);
    const res = await fetch(`${origin}/api/agent/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(update),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

async function postVerifyToOrigin(origin, payload) {
  if (typeof origin !== "string" || !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin))
    return null;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35_000);
    const res = await fetch(`${origin}/api/pw/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const data = await res.json().catch(() => null);
    if (!res.ok) {
      return { error: data?.error || `HTTP ${res.status}`, status: res.status };
    }
    return data;
  } catch {
    return null;
  }
}

async function requestLocalScope(method, path, payload, explicitOrigin) {
  const origins = [
    ...new Set(
      [explicitOrigin, "http://127.0.0.1:5174", "http://127.0.0.1:5173"].filter(
        (o) => typeof o === "string" && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(o),
      ),
    ),
  ];
  for (const origin of origins) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      const res = await fetch(`${origin}${path}`, {
        method,
        headers: payload !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: payload !== undefined ? JSON.stringify(payload) : undefined,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const data = await res.json().catch(() => null);
      if (res.ok && data) return { ok: true, live: true, data };
      if (res.status >= 400 && res.status < 500 && data?.error) {
        return { ok: false, live: true, error: data.error };
      }
    } catch {
      /* Try next origin or local fallback. */
    }
  }
  return null;
}

async function notifyStatus(meta, status, summary, markIds, explicitOrigin, autoVerify = true) {
  const targetIds = Array.isArray(markIds) && markIds.length ? markIds : (meta?.markIds ?? []);
  if (!targetIds.length) return { notified: false, reason: "no marks" };
  const update = {
    id: randomUUID(),
    exportId: meta?.id ?? null,
    boardKey: meta?.boardKey ?? "",
    markIds: targetIds,
    status,
    resolution: typeof summary === "string" ? summary : undefined,
    autoVerify,
    at: new Date().toISOString(),
  };

  const knownOrigin = explicitOrigin || meta?.origin || "";
  const origins = knownOrigin ? [knownOrigin] : ["http://127.0.0.1:5174", "http://127.0.0.1:5173"];
  let liveCount = 0;
  for (const origin of origins) {
    if (await postStatusToOrigin(origin, update)) {
      liveCount++;
      if (knownOrigin) break;
    }
  }
  if (liveCount > 0) return { notified: true, live: true, update };

  await appendUpdateFallback(update);
  return { notified: true, live: false, update };
}

async function callTool(name, args = {}) {
  if (name === "list_exports") {
    const all = await listAllExports();
    const urlFilter = typeof args.workspaceUrl === "string" ? args.workspaceUrl.trim() : "";
    const projectFilter = typeof args.project === "string" ? args.project.trim().toLowerCase() : "";
    const limit = typeof args.limit === "number" && args.limit > 0 ? Math.min(50, args.limit) : 10;
    const filtered = all
      .filter((item) => !urlFilter || String(item.workspaceUrl ?? "").includes(urlFilter))
      .filter(
        (item) =>
          !projectFilter ||
          String(item.project ?? "")
            .toLowerCase()
            .includes(projectFilter),
      )
      .slice(0, limit)
      .map((item) => ({
        id: item.id,
        createdAt: item.createdAt,
        project: item.project,
        workspaceUrl: item.workspaceUrl,
        markCount: item.markIds?.length ?? 0,
        hasImage: !!item.hasImage,
        agentName: item.agentName ?? null,
      }));
    return {
      content: [
        {
          type: "text",
          text: filtered.length
            ? JSON.stringify(filtered, null, 2)
            : "保存済みの Scope エクスポートはまだありません。",
        },
      ],
    };
  }

  if (name === "get_export") {
    let id = typeof args.id === "string" ? args.id.trim() : "";
    if (!id) {
      const all = await listAllExports();
      if (!all.length) {
        return {
          isError: true,
          content: [{ type: "text", text: "保存済みの Scope エクスポートがありません。" }],
        };
      }
      id = all[0].id;
    }
    const meta = await readMeta(id);
    if (!meta) {
      return {
        isError: true,
        content: [{ type: "text", text: `エクスポート ID "${id}" が見つかりません。` }],
      };
    }
    const prompt = await readFile(join(exportsDir, id, "prompt.md"), "utf8");
    const autoMarkDoing = args.autoMarkDoing !== false;
    if (autoMarkDoing) {
      await notifyStatus(meta, "doing").catch(() => {});
    }

    const screens = Array.isArray(meta.images) ? meta.images : [];
    const includeAll = args.includeAllScreens === true;
    const annotatedScreens = screens.filter((s) => s.hasMarks);
    const selectedScreens = includeAll || !annotatedScreens.length ? screens : annotatedScreens;
    const omittedCount = screens.length - selectedScreens.length;
    const crops = Array.isArray(meta.crops) ? meta.crops : [];

    const headerLines = [
      `Scope Export ID: ${meta.id}`,
      meta.project ? `Workspace: ${meta.project}` : null,
      meta.workspaceUrl ? `URL: ${meta.workspaceUrl}` : null,
      meta.imagePath ? `Composite PNG Path: ${meta.imagePath}` : null,
      selectedScreens.length
        ? `Attached Screens (${selectedScreens.length}/${screens.length}): ${selectedScreens.map((s) => `${s.label} (${s.width}x${s.height})`).join(", ")}`
        : null,
      omittedCount > 0
        ? `注釈のない ${omittedCount} 画面は転送量削減のため省略しました（必要なら includeAllScreens: true で取得可）。`
        : null,
      crops.length
        ? `細部確認用 1:1 クロップ利用可能: get_export_crop(exportId: "${meta.id}", markId) — 対象: ${crops.map((c) => `#${c.markNum ?? "?"} (${c.markId})`).join(", ")}`
        : null,
      meta.markIds?.length ? `Included Mark IDs: ${meta.markIds.join(", ")}` : null,
      meta.recipes?.length
        ? `修正後の自己検証が可能: verify_export(exportId: "${meta.id}") を呼ぶと Playwright で同条件の After 画像を撮影し、Before/After クロップ比較と診断エラーを確認できます。`
        : null,
      `完了したら report_feedback_status(exportId: "${meta.id}", status: "done", summary: "修正内容") を呼ぶと Scope のカンバンに反映されます。`,
    ].filter(Boolean);

    const content = [{ type: "text", text: `${headerLines.join("\n")}\n\n---\n\n${prompt}` }];
    if (selectedScreens.length) {
      for (const screen of selectedScreens) {
        try {
          const buf = await readFile(screen.path);
          if (selectedScreens.length > 1) {
            content.push({
              type: "text",
              text: `[Screen] ${screen.label} (${screen.width}x${screen.height})`,
            });
          }
          content.push({
            type: "image",
            data: buf.toString("base64"),
            mimeType: screen.mimeType || "image/jpeg",
          });
        } catch {
          // Skip missing file gracefully.
        }
      }
    } else if (meta.hasImage) {
      try {
        const png = await readFile(join(exportsDir, id, "image.png"));
        content.push({
          type: "image",
          data: png.toString("base64"),
          mimeType: "image/png",
        });
      } catch {
        // Fallback path is already included in the text header.
      }
    }
    return { content };
  }

  if (name === "get_export_crop") {
    const exportId = typeof args.exportId === "string" ? args.exportId.trim() : "";
    const markId = typeof args.markId === "string" ? args.markId.trim() : "";
    const markNum = typeof args.markNum === "number" ? args.markNum : null;
    if (!exportId || (!markId && markNum === null)) {
      return {
        isError: true,
        content: [
          { type: "text", text: "exportId と markId（または markNum）を指定してください。" },
        ],
      };
    }
    const meta = await readMeta(exportId);
    if (!meta) {
      return {
        isError: true,
        content: [{ type: "text", text: `エクスポート ID "${exportId}" が見つかりません。` }],
      };
    }
    const crops = Array.isArray(meta.crops) ? meta.crops : [];
    const match = crops.find(
      (c) => (markId && c.markId === markId) || (markNum !== null && c.markNum === markNum),
    );
    if (!match) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `指定された注釈のクロップ画像が見つかりません（利用可能: ${crops.map((c) => `#${c.markNum}:${c.markId}`).join(", ") || "なし"}）。`,
          },
        ],
      };
    }
    const png = await readFile(match.path);
    return {
      content: [
        {
          type: "text",
          text: `1:1 Crop — #${match.markNum ?? "?"} (${match.markId}) · ${match.label} (${match.width}x${match.height}px)`,
        },
        {
          type: "image",
          data: png.toString("base64"),
          mimeType: "image/png",
        },
      ],
    };
  }

  if (name === "verify_export") {
    const exportId = typeof args.exportId === "string" ? args.exportId.trim() : "";
    if (!exportId) {
      return {
        isError: true,
        content: [{ type: "text", text: "exportId を指定してください。" }],
      };
    }
    const meta = await readMeta(exportId);
    if (!meta) {
      return {
        isError: true,
        content: [{ type: "text", text: `エクスポート ID "${exportId}" が見つかりません。` }],
      };
    }
    const markIds = Array.isArray(args.markIds)
      ? args.markIds.filter((x) => typeof x === "string" && x.trim())
      : undefined;
    const includeDiff = args.includeDiffImage !== false;
    const explicitOrigin = typeof args.origin === "string" ? args.origin.trim() : undefined;
    const origins = [
      ...new Set(
        [explicitOrigin, meta?.origin, "http://127.0.0.1:5174", "http://127.0.0.1:5173"].filter(
          Boolean,
        ),
      ),
    ];
    let verified = null;
    let lastErr = "";
    for (const origin of origins) {
      const res = await postVerifyToOrigin(origin, { exportId, markIds });
      if (res?.ok && res.report) {
        verified = res.report;
        break;
      }
      if (res?.error) lastErr = res.error;
    }
    if (!verified) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `Before/After 検証を実行できませんでした${lastErr ? `: ${lastErr}` : "（ローカル Scope サーバーが起動しているか確認してください）"}。`,
          },
        ],
      };
    }

    const summaryLines = [
      `Verification Report — Export ${verified.exportId} (rev #${verified.rev}, ${verified.verifiedAt})`,
      `Screens captured: ${verified.screens?.length ?? 0}`,
      ...(verified.marks ?? []).map(
        (m) => `- #${m.markNum ?? "?"} (${m.markId}) [${m.label}]: ${verificationDiffLabel(m)}`,
      ),
      verified.diagnostics?.length
        ? `\nDiagnostics detected after fix (${verified.diagnostics.length}):\n` +
          verified.diagnostics
            .slice(0, 15)
            .map(
              (d) =>
                `  - [${d.severity.toUpperCase()}/${d.kind}] ${d.message}${d.selector ? ` (${d.selector})` : ""}`,
            )
            .join("\n")
        : "\nDiagnostics: Console / Network / A11y エラーなし",
    ];
    const content = [{ type: "text", text: summaryLines.join("\n") }];

    for (const m of verified.marks ?? []) {
      if (m.beforeCropPath) {
        const beforeBuf = await readFile(m.beforeCropPath).catch(() => null);
        if (beforeBuf) {
          content.push({ type: "text", text: `[Before] #${m.markNum ?? "?"} (${m.markId})` });
          content.push({
            type: "image",
            data: beforeBuf.toString("base64"),
            mimeType: "image/png",
          });
        }
      }
      if (m.afterCropPath) {
        const afterBuf = await readFile(m.afterCropPath).catch(() => null);
        if (afterBuf) {
          content.push({
            type: "text",
            text: `[After rev #${verified.rev}] #${m.markNum ?? "?"} (${verificationDiffLabel(m)})`,
          });
          content.push({
            type: "image",
            data: afterBuf.toString("base64"),
            mimeType: "image/png",
          });
        }
      }
      if (includeDiff && m.diffPath) {
        const diffBuf = await readFile(m.diffPath).catch(() => null);
        if (diffBuf) {
          content.push({
            type: "text",
            text: `[Diff Highlight] #${m.markNum ?? "?"} (${m.diffRatio}% changed)`,
          });
          content.push({
            type: "image",
            data: diffBuf.toString("base64"),
            mimeType: "image/png",
          });
        }
      }
    }
    return { content };
  }

  if (name === "report_feedback_status") {
    const exportId = typeof args.exportId === "string" ? args.exportId.trim() : "";
    const status = typeof args.status === "string" ? args.status : "";
    const markIds = Array.isArray(args.markIds)
      ? args.markIds.filter((x) => typeof x === "string" && x.trim())
      : undefined;
    if ((status !== "doing" && status !== "done") || (!exportId && !markIds?.length)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: 'status ("doing" | "done") と、exportId または markIds を指定してください。',
          },
        ],
      };
    }
    const meta = exportId ? await readMeta(exportId) : null;
    if (exportId && !meta) {
      return {
        isError: true,
        content: [{ type: "text", text: `エクスポート ID "${exportId}" が見つかりません。` }],
      };
    }
    const summary = typeof args.summary === "string" ? args.summary.trim() : "";
    const origin = typeof args.origin === "string" ? args.origin.trim() : undefined;
    const autoVerify = args.autoVerify !== false;
    const result = await notifyStatus(meta, status, summary, markIds, origin, autoVerify);
    return {
      content: [
        {
          type: "text",
          text: result.notified
            ? `Scope のカンバンを更新しました (${status}, marks: ${result.update.markIds.length}, live: ${result.live}).`
            : `更新対象の注釈 ID がありませんでした (${result.reason}).`,
        },
      ],
    };
  }

  if (name === "register_agent") {
    const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
    const boardKey = typeof args.boardKey === "string" ? args.boardKey.trim() : "";
    if (!rawUrl && !boardKey) {
      return {
        isError: true,
        content: [{ type: "text", text: "url または boardKey のどちらかを指定してください。" }],
      };
    }
    const target = rawUrl
      ? {
          kind: "page",
          url: rawUrl,
          label: typeof args.project === "string" ? args.project.trim() : undefined,
        }
      : {
          kind: "board",
          boardKey,
          project:
            typeof args.project === "string" && args.project.trim() ? args.project.trim() : "Board",
        };
    const payload = {
      target,
      agentKind: args.agentKind,
      agentInstanceId: args.agentInstanceId,
      label: args.label,
      cwd: args.cwd || process.cwd(),
      presence: args.presence,
      executionMode: args.executionMode,
    };
    const explicitOrigin = typeof args.origin === "string" ? args.origin.trim() : undefined;
    const remote = await requestLocalScope("POST", "/api/agent/bindings", payload, explicitOrigin);
    if (remote?.ok) {
      return {
        content: [{ type: "text", text: JSON.stringify(remote.data.binding, null, 2) }],
      };
    }
    if (remote && !remote.ok) {
      return { isError: true, content: [{ type: "text", text: remote.error }] };
    }
    const { binding } = registryStore.upsertBinding(payload);
    return {
      content: [{ type: "text", text: JSON.stringify(binding, null, 2) }],
    };
  }

  if (name === "heartbeat_agent") {
    const payload = {
      bindingId: typeof args.bindingId === "string" ? args.bindingId.trim() : undefined,
      agentInstanceId:
        typeof args.agentInstanceId === "string" ? args.agentInstanceId.trim() : undefined,
      presence: args.presence === "offline" ? "offline" : "online",
      heartbeatTtlMs: typeof args.heartbeatTtlMs === "number" ? args.heartbeatTtlMs : undefined,
    };
    const explicitOrigin = typeof args.origin === "string" ? args.origin.trim() : undefined;
    const remote = await requestLocalScope("POST", "/api/agent/heartbeat", payload, explicitOrigin);
    if (remote?.ok) {
      return {
        content: [{ type: "text", text: JSON.stringify(remote.data.matched, null, 2) }],
      };
    }
    if (remote && !remote.ok) {
      return { isError: true, content: [{ type: "text", text: remote.error }] };
    }
    const result = registryStore.heartbeat(payload);
    if (!result.matched.length) {
      return {
        isError: true,
        content: [{ type: "text", text: "該当する登録済み Agent が見つかりません。" }],
      };
    }
    return {
      content: [{ type: "text", text: JSON.stringify(result.matched, null, 2) }],
    };
  }

  if (name === "list_registered_agents") {
    const explicitOrigin = typeof args.origin === "string" ? args.origin.trim() : undefined;
    const remote = await requestLocalScope("GET", "/api/agent/bindings", undefined, explicitOrigin);
    const bindings = remote?.ok ? remote.data.bindings : registryStore.listBindings();
    return {
      content: [
        {
          type: "text",
          text: bindings.length
            ? JSON.stringify(bindings, null, 2)
            : "登録済みのページ ↔ Agent 紐付けはまだありません。",
        },
      ],
    };
  }

  if (name === "publish_scope_board") {
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!isValidArtifactSlug(slug)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "slug は英数字で始まる 1〜64 文字（英数字・_・-）を指定してください。",
          },
        ],
      };
    }
    const payload = {
      ...(args.graph !== undefined ? { graph: args.graph } : {}),
      ...(args.files !== undefined ? { files: args.files } : {}),
      ...(args.replace === true ? { replace: true } : {}),
    };
    const rawExplicitOrigin = typeof args.origin === "string" ? args.origin.trim() : "";
    let explicitOrigin = "";
    if (rawExplicitOrigin) {
      try {
        const parsed = new URL(rawExplicitOrigin);
        if (
          (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
          (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost")
        ) {
          throw new Error("non-loopback");
        }
        explicitOrigin = parsed.origin;
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `無効な origin です（localhost / 127.0.0.1 のみ許可）: ${rawExplicitOrigin}`,
            },
          ],
        };
      }
    }
    const origins = explicitOrigin
      ? [explicitOrigin]
      : ["http://127.0.0.1:5173", "http://127.0.0.1:5174"];
    let lastConnectErr = "";
    for (const origin of origins) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const res = await fetch(`${origin}/api/artifacts/${encodeURIComponent(slug)}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data?.ok) {
          return {
            content: [
              {
                type: "text",
                text: `Scope ボードを登録しました (${data.slug})\n配信先: ${origin} (API 経由・配信確認済み)\nURL: ${data.url}\nファイル: ${(data.files ?? []).join(", ")}`,
              },
            ],
          };
        }
        if (res.status >= 400 && res.status < 500 && data?.error) {
          return { isError: true, content: [{ type: "text", text: String(data.error) }] };
        }
        lastConnectErr = data?.error ? String(data.error) : `HTTP ${res.status}`;
      } catch (err) {
        lastConnectErr = err instanceof Error ? err.message : String(err);
      } finally {
        clearTimeout(timeout);
      }
    }
    // Never fall back to local disk when caller explicitly targeted a specific origin.
    if (explicitOrigin) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `指定された Scope サーバー (${explicitOrigin}) に接続できなかったため登録を中止しました${lastConnectErr ? `: ${lastConnectErr}` : ""}。`,
          },
        ],
      };
    }
    try {
      const result = await publishLocalArtifact(artifactsRoot, slug, payload);
      return {
        content: [
          {
            type: "text",
            text: `Scope ボードをローカルに保存しました (${result.slug})\n状態: ディスク保存のみ（ローカル Scope サーバー未起動のため配信未確認 — \`npm start\` または \`npm run dev\` で起動後に開けます）\n想定 URL: http://127.0.0.1:5173${result.boardPath}\nファイル: ${result.files.join(", ")}`,
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          { type: "text", text: err instanceof Error ? err.message : "保存に失敗しました。" },
        ],
      };
    }
  }

  if (name === "delete_scope_board") {
    const slug = typeof args.slug === "string" ? args.slug.trim() : "";
    if (!isValidArtifactSlug(slug)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: "slug は英数字で始まる 1〜64 文字（英数字・_・-）を指定してください。",
          },
        ],
      };
    }
    const rawExplicitOrigin = typeof args.origin === "string" ? args.origin.trim() : "";
    let explicitOrigin = "";
    if (rawExplicitOrigin) {
      try {
        const parsed = new URL(rawExplicitOrigin);
        if (
          (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
          (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost")
        ) {
          throw new Error("non-loopback");
        }
        explicitOrigin = parsed.origin;
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `無効な origin です（localhost / 127.0.0.1 のみ許可）: ${rawExplicitOrigin}`,
            },
          ],
        };
      }
    }
    const origins = explicitOrigin
      ? [explicitOrigin]
      : ["http://127.0.0.1:5173", "http://127.0.0.1:5174"];
    let lastConnectErr = "";
    for (const origin of origins) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      try {
        const res = await fetch(`${origin}/api/artifacts/${encodeURIComponent(slug)}`, {
          method: "DELETE",
          signal: controller.signal,
        });
        const data = await res.json().catch(() => null);
        if (res.ok || res.status === 404) {
          return {
            content: [
              {
                type: "text",
                text: res.ok
                  ? `Scope ボード "${slug}" を削除しました (${origin})。`
                  : `Scope ボード "${slug}" は見つかりませんでした (${origin})。`,
              },
            ],
          };
        }
        if (res.status >= 400 && res.status < 500 && data?.error) {
          return { isError: true, content: [{ type: "text", text: String(data.error) }] };
        }
        lastConnectErr = data?.error ? String(data.error) : `HTTP ${res.status}`;
      } catch (err) {
        lastConnectErr = err instanceof Error ? err.message : String(err);
      } finally {
        clearTimeout(timeout);
      }
    }
    // Never delete from default disk dir when caller explicitly targeted a different origin.
    if (explicitOrigin) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: `指定された Scope サーバー (${explicitOrigin}) に接続できなかったため削除を中止しました${lastConnectErr ? `: ${lastConnectErr}` : ""}。`,
          },
        ],
      };
    }
    try {
      const deleted = await deleteLocalArtifact(artifactsRoot, slug);
      return {
        content: [
          {
            type: "text",
            text: deleted
              ? `Scope ボード "${slug}" をローカルから削除しました（サーバー未起動のためディスク直接削除）。`
              : `Scope ボード "${slug}" は見つかりませんでした。`,
          },
        ],
      };
    } catch (err) {
      return {
        isError: true,
        content: [
          { type: "text", text: err instanceof Error ? err.message : "削除に失敗しました。" },
        ],
      };
    }
  }

  return {
    isError: true,
    content: [{ type: "text", text: `Unknown tool: ${name}` }],
  };
}

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== "object" || typeof msg.method !== "string") return;
  const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined;

  try {
    if (msg.method === "initialize") {
      const protocolVersion =
        typeof msg.params?.protocolVersion === "string" ? msg.params.protocolVersion : "2025-03-26";
      if (hasId) {
        send({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "scope", version: "0.1.0" },
          },
        });
      }
      return;
    }

    if (msg.method === "notifications/initialized") return;

    if (msg.method === "ping") {
      if (hasId) send({ jsonrpc: "2.0", id: msg.id, result: {} });
      return;
    }

    if (msg.method === "tools/list") {
      if (hasId) send({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } });
      return;
    }

    if (msg.method === "tools/call") {
      const result = await callTool(msg.params?.name, msg.params?.arguments ?? {});
      if (hasId) send({ jsonrpc: "2.0", id: msg.id, result });
      return;
    }

    if (hasId) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      });
    }
  } catch (error) {
    if (hasId) {
      send({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
      });
    }
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }
  void handleMessage(parsed);
});
