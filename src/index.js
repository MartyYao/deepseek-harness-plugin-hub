/**
 * dsh-plugin-settings-hub — host side.
 *
 * The browser cannot reach self-built plugin settings through the official
 * settings RPC: dsh-host-apiproxy filters settings.describe against a
 * hardcoded exposure allowlist (WEB_SETTINGS_NAMESPACES + model providers),
 * so third-party namespaces (e.g. dsh-codex-bridge) answer
 * `settings-not-exposed`. MCP server state and the skill catalog have no
 * client surface at all. This plugin therefore exposes a small loopback-only
 * HTTP surface on the profile webServer:
 *
 *   GET  /dsh-settings-hub/state            → { mcp, skills, settings } snapshots
 *   POST /dsh-settings-hub/mcp/toggle       → enable/disable one dsh-mcp-client loader entry
 *   POST /dsh-settings-hub/settings/mutate  → path ops into one settings namespace
 *   POST /dsh-settings-hub/settings/replace → reset one namespace's user section
 *
 * Settings reads/writes go straight through the host `settings` service (no
 * exposure filter): describe({redactSecrets: true}) for reads, mutate/replace
 * for writes, so owner-side watchers (hot apply) fire exactly as with the
 * official RPC. MCP entries are read from the Cordis loader; toggling goes
 * through Entry.update({disabled}), which disposes/restarts the fiber and
 * persists back to the profile config.
 */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export const name = "dsh-plugin-settings-hub";

/** No hard service requirements: the HTTP surface activates only when webServer + loader are present. */
export const inject = [];

export const STATE_PATH = "/dsh-settings-hub/state";
export const TOGGLE_PATH = "/dsh-settings-hub/mcp/toggle";
export const SETTINGS_MUTATE_PATH = "/dsh-settings-hub/settings/mutate";
export const SETTINGS_REPLACE_PATH = "/dsh-settings-hub/settings/replace";

/** Cross-origin pages may send but never read these responses (no CORS headers). */
const HUB_HEADER = "x-dsh-settings-hub";
const MAX_BODY_BYTES = 64 * 1024;

/** Cordis Fiber state → phase label (mirrors dsh-host-plugin-inventory). */
const FIBER_PHASE = {
  0: "pending",
  1: "loading",
  2: "active",
  3: "failed",
  4: null,
  5: "unloading"
};

export function apply(ctx) {
  ctx.inject(["webServer", "loader"], (httpCtx) => {
    const disposers = [
      httpCtx.webServer.register({
        kind: "exact",
        path: STATE_PATH,
        handler: (req, res) => handleState(httpCtx, req, res)
      }),
      httpCtx.webServer.register({
        kind: "exact",
        path: TOGGLE_PATH,
        handler: (req, res) => handleToggle(httpCtx, req, res)
      }),
      httpCtx.webServer.register({
        kind: "exact",
        path: SETTINGS_MUTATE_PATH,
        handler: (req, res) => handleSettingsWrite(httpCtx, req, res, "mutate")
      }),
      httpCtx.webServer.register({
        kind: "exact",
        path: SETTINGS_REPLACE_PATH,
        handler: (req, res) => handleSettingsWrite(httpCtx, req, res, "replace")
      })
    ];
    return () => {
      for (const dispose of disposers) dispose();
    };
  });
}

/** The web UI is same-origin on loopback; anything else is not our client. */
function isLoopbackRequest(req) {
  const host = String(req.headers.host ?? "").split(":")[0].toLowerCase();
  return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store"
  });
  res.end(JSON.stringify(body));
}

function isMcpEntry(entry) {
  return String(entry.options?.name ?? "").includes("dsh-mcp-client");
}

/** Read every dsh-mcp-client loader entry into a plain status record. */
function describeMcpEntries(ctx) {
  const servers = [];
  for (const entry of ctx.loader.entries()) {
    const options = entry.options ?? {};
    if (options.group || !isMcpEntry(entry)) continue;
    const config = options.config && typeof options.config === "object" ? options.config : {};
    servers.push({
      id: entry.id,
      serverName: typeof config.serverName === "string" ? config.serverName : entry.id,
      transport: config.transport ?? null,
      target: config.transport === "stdio"
        ? [config.command, ...(Array.isArray(config.args) ? config.args : [])].filter(Boolean).join(" ")
        : config.url ?? null,
      enabled: !entry.disabled,
      phase: entry.fiber ? FIBER_PHASE[entry.fiber.state] ?? null : null
    });
  }
  return servers;
}

/** Skill catalog by scanning the filesystem roots agent presets use. */
function parseSkillFrontmatter(content) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content);
  if (!match) return null;

  const metadata = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^(name|description|whenToUse):\s*(.*)$/.exec(line);
    if (!field) continue;

    const [, key, rawValue] = field;
    let value = rawValue.trim();
    if (value.startsWith("\"") && value.endsWith("\"")) {
      try {
        value = JSON.parse(value);
      } catch {
        value = value.slice(1, -1);
      }
    } else if (value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1).replaceAll("''", "'");
    }
    metadata[key] = value;
  }

  return typeof metadata.name === "string" && metadata.name.length > 0 ? metadata : null;
}

/** Read immediate skill directories from one filesystem discovery root. */
async function discoverSkills(root, source) {
  if (!root) return [];

  let entries;
  try {
    entries = await readdir(root, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT" || error?.code === "ENOTDIR") return [];
    throw error;
  }

  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const path = join(root, entry.name);
    try {
      const content = await readFile(join(path, "SKILL.md"), "utf8");
      const metadata = parseSkillFrontmatter(content);
      if (!metadata) continue;

      skills.push({
        name: metadata.name,
        description: metadata.description ?? "",
        whenToUse: metadata.whenToUse,
        source,
        provider: "filesystem",
        modelInvocable: true,
        userInvocable: true,
        path
      });
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") continue;
      throw error;
    }
  }

  return skills;
}

/**
 * Skill discovery belongs to agent presets, so the host registry is intentionally
 * empty in the web profile. Scan the filesystem roots that presets use instead.
 */
async function listSkills() {
  try {
    const roots = [
      { root: join(process.cwd(), ".dsh", "skills"), source: "project-dsh" },
      {
        root: process.env.HOME ? join(process.env.HOME, ".dsh", "skills") : null,
        source: "user-dsh"
      }
    ];
    const discovered = await Promise.all(
      roots.map(({ root, source }) => discoverSkills(root, source))
    );

    // Project skills take precedence over user skills with the same name.
    const skillByName = new Map();
    for (const skill of discovered.flat()) {
      if (!skillByName.has(skill.name)) skillByName.set(skill.name, skill);
    }

    return {
      skills: [...skillByName.values()]
        .sort((left, right) => left.name.localeCompare(right.name)),
      skillsError: null
    };
  } catch (error) {
    return { skills: null, skillsError: String(error?.message ?? error) };
  }
}


/** Full settings snapshot straight from the host service — no apiproxy exposure allowlist. */
function describeSettings(ctx) {
	const settings = typeof ctx.get === "function" ? ctx.get("settings") : ctx.settings;
	if (!settings || typeof settings.describe !== "function") {
		return { settings: null, settingsError: "settings service unavailable" };
  }
  try {
    return {
      settings: {
        writable: Boolean(settings.writable),
        hasDocument: settings.documentPath !== void 0,
        namespaces: settings.describe({ redactSecrets: true })
      },
      settingsError: null
    };
  } catch (error) {
    return { settings: null, settingsError: String(error?.message ?? error) };
  }
}

async function handleState(ctx, req, res) {
  if (!isLoopbackRequest(req)) return sendJson(res, 403, { error: "forbidden" });
  if (req.method !== "GET") return sendJson(res, 405, { error: "method not allowed" });
  const mcp = describeMcpEntries(ctx);
  const { skills, skillsError } = await listSkills(ctx);
  const { settings, settingsError } = describeSettings(ctx);
  sendJson(res, 200, { mcp, skills, skillsError, settings, settingsError });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Write one settings namespace through the host service (same code path the
 * official RPC uses, minus the exposure allowlist). mutate applies path ops;
 * replace swaps the whole user section ({} = reset to base/defaults).
 */
async function handleSettingsWrite(ctx, req, res, mode) {
  if (!isLoopbackRequest(req)) return sendJson(res, 403, { error: "forbidden" });
  if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" });
  if (req.headers[HUB_HEADER] !== "1") return sendJson(res, 403, { error: "missing hub header" });
  const settings = typeof ctx.get === "function" ? ctx.get("settings") : ctx.settings;
  if (!settings) return sendJson(res, 503, { error: "settings service unavailable" });
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: "invalid json body" });
  }
  const { ns, expectedRevision } = payload ?? {};
  if (typeof ns !== "string" || ns.length === 0) {
    return sendJson(res, 400, { error: "expected { ns: string, ... }" });
  }
  try {
    if (mode === "mutate") {
      if (!Array.isArray(payload.ops)) return sendJson(res, 400, { error: "expected { ns, ops: [] }" });
      await settings.mutate(ns, payload.ops, expectedRevision);
    } else {
      const section = payload.section && typeof payload.section === "object" ? payload.section : {};
      await settings.replace(ns, section, expectedRevision);
    }
    const revision = settings.describe({ redactSecrets: true }).find((view) => view.ns === ns)?.revision;
    return sendJson(res, 200, { ok: true, ns, revision });
  } catch (error) {
    const status = error?.code === "settings-conflict" ? 409 : 400;
    return sendJson(res, status, { error: String(error?.message ?? error), code: error?.code ?? "settings-write-failed" });
  }
}

async function handleToggle(ctx, req, res) {
  if (!isLoopbackRequest(req)) return sendJson(res, 403, { error: "forbidden" });
  if (req.method !== "POST") return sendJson(res, 405, { error: "method not allowed" });
  // State-changing: require the custom header so cross-origin forms cannot fire it.
  if (req.headers[HUB_HEADER] !== "1") return sendJson(res, 403, { error: "missing hub header" });
  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch {
    return sendJson(res, 400, { error: "invalid json body" });
  }
  const { id, enabled } = payload ?? {};
  if (typeof id !== "string" || typeof enabled !== "boolean") {
    return sendJson(res, 400, { error: "expected { id: string, enabled: boolean }" });
  }
  for (const entry of ctx.loader.entries()) {
    if (entry.id !== id) continue;
    if (!isMcpEntry(entry)) return sendJson(res, 403, { error: "not an mcp-client entry" });
    try {
      await entry.update({ disabled: enabled ? false : true });
      return sendJson(res, 200, { ok: true, id, enabled });
    } catch (error) {
      return sendJson(res, 500, { error: String(error?.message ?? error) });
    }
  }
  return sendJson(res, 404, { error: "loader entry not found" });
}
