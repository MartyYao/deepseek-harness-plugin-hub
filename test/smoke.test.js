import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

import { apply, inject, name, STATE_PATH, TOGGLE_PATH, SETTINGS_MUTATE_PATH, SETTINGS_REPLACE_PATH } from "../src/index.js";

const CLIENT_PATH = fileURLToPath(new URL("../src/client.js", import.meta.url));

/** Capture routes registered by the plugin and expose a minimal httpCtx. */
function makeHarness({ entries = [], skills = null, settings = null } = {}) {
	const routes = new Map();
	const httpCtx = {
		webServer: {
			register(route) {
				routes.set(route.path, route.handler);
				return () => routes.delete(route.path);
			}
		},
		loader: { entries: () => entries[Symbol.iterator]() },
		get(service) {
			if (service === "skills" && skills) return skills;
			if (service === "settings" && settings) return settings;
			return undefined;
		}
	};
	const ctx = {
		inject(services, callback) {
			assert.deepEqual(services, ["webServer", "loader"]);
			return callback(httpCtx);
		}
	};
	return { ctx, routes };
}

function mockSettings({ namespaces = [], writable = true } = {}) {
	return {
		writable,
		documentPath: "/tmp/settings.json",
		calls: [],
		describe() {
			return namespaces.map((ns) => ({
				ns,
				schema: { uid: 1, refs: { 1: { type: "object", meta: {}, dict: {} } } },
				value: {},
				applies: "live",
				secrets: [],
				revision: 0
			}));
		},
		async mutate(ns, ops, expectedRevision) {
			this.calls.push(["mutate", ns, ops, expectedRevision]);
			if (expectedRevision === 999) {
				const error = new Error("revision conflict");
				error.code = "settings-conflict";
				throw error;
			}
		},
		async replace(ns, section, expectedRevision) {
			this.calls.push(["replace", ns, section, expectedRevision]);
		}
	};
}

function mockRes() {
	return {
		status: null,
		body: null,
		writeHead(status) { this.status = status; },
		end(text) { this.body = text ? JSON.parse(text) : null; }
	};
}

function mockReq({ method = "GET", headers = {}, body = null } = {}) {
	const req = body === null ? Readable.from([]) : Readable.from([Buffer.from(body)]);
	req.method = method;
	req.headers = { host: "localhost:3080", ...headers };
	return req;
}

function mcpEntry({ id, disabled = false, state = 2, config = {} }) {
	const entry = {
		id,
		options: {
			name: "@deepseek-ai/dsh-mcp-client",
			config: { transport: "stdio", serverName: id, command: "npx", args: ["-y", "srv"], ...config }
		},
		disabled,
		fiber: disabled ? undefined : { state },
		updates: [],
		async update(options) { this.updates.push(options); }
	};
	return entry;
}

test("host plugin exports the cordis shape", () => {
	assert.equal(name, "dsh-plugin-settings-hub");
	assert.deepEqual(inject, []);
	assert.equal(typeof apply, "function");
});

test("client bundle parses (node --check)", () => {
	execFileSync(process.execPath, ["--check", CLIENT_PATH]);
});

test("state endpoint lists mcp entries and skills", async () => {
	const entry = mcpEntry({ id: "mcp-fs" });
	const harness = makeHarness({
		entries: [
			entry,
			{ id: "grp", options: { name: "x", group: true }, disabled: false },
			{ id: "other", options: { name: "dsh-codex-bridge" }, disabled: false, fiber: { state: 2 } }
		],
		skills: {
			async list() {
				return [{
					name: "demo", description: "demo skill", source: "user-dsh", provider: "fs",
					invocation: { modelInvocable: true, userInvocable: true },
					resourceBase: { kind: "directory", path: "/tmp/skills/demo" }
				}];
			}
		}
	});
	apply(harness.ctx);
	const handler = harness.routes.get(STATE_PATH);
	assert.equal(typeof handler, "function");

	const res = mockRes();
	await handler(mockReq(), res);
	assert.equal(res.status, 200);
	assert.equal(res.body.mcp.length, 1);
	assert.deepEqual(res.body.mcp[0], {
		id: "mcp-fs",
		serverName: "mcp-fs",
		transport: "stdio",
		target: "npx -y srv",
		enabled: true,
		phase: "active"
	});
	assert.equal(res.body.skills.length, 1);
	assert.equal(res.body.skills[0].name, "demo");
	assert.equal(res.body.skills[0].path, "/tmp/skills/demo");
});

test("state endpoint reports missing skills service without failing", async () => {
	const harness = makeHarness({ entries: [] });
	apply(harness.ctx);
	const res = mockRes();
	await harness.routes.get(STATE_PATH)(mockReq(), res);
	assert.equal(res.status, 200);
	assert.equal(res.body.skills, null);
	assert.equal(res.body.skillsError, "skills service unavailable");
});

test("state endpoint includes the full settings snapshot", async () => {
	const harness = makeHarness({
		entries: [],
		settings: mockSettings({ namespaces: ["dsh-codex-bridge", "shell", "locale"] })
	});
	apply(harness.ctx);
	const res = mockRes();
	await harness.routes.get(STATE_PATH)(mockReq(), res);
	assert.equal(res.status, 200);
	assert.deepEqual(res.body.settings.namespaces.map((v) => v.ns), ["dsh-codex-bridge", "shell", "locale"]);
	assert.equal(res.body.settings.writable, true);
});

test("settings mutate/replace endpoints write through the host service", async () => {
	const settings = mockSettings({ namespaces: ["dsh-codex-bridge"] });
	const harness = makeHarness({ entries: [], settings });
	apply(harness.ctx);
	const headers = { "x-dsh-settings-hub": "1", "content-type": "application/json" };

	const mutateRes = mockRes();
	await harness.routes.get(SETTINGS_MUTATE_PATH)(mockReq({
		method: "POST", headers,
		body: JSON.stringify({ ns: "dsh-codex-bridge", ops: [{ op: "set", path: ["sandbox"], value: "read-only" }], expectedRevision: 0 })
	}), mutateRes);
	assert.equal(mutateRes.status, 200);
	assert.deepEqual(settings.calls[0], ["mutate", "dsh-codex-bridge", [{ op: "set", path: ["sandbox"], value: "read-only" }], 0]);

	const replaceRes = mockRes();
	await harness.routes.get(SETTINGS_REPLACE_PATH)(mockReq({
		method: "POST", headers,
		body: JSON.stringify({ ns: "dsh-codex-bridge", section: {} })
	}), replaceRes);
	assert.equal(replaceRes.status, 200);
	assert.deepEqual(settings.calls[1], ["replace", "dsh-codex-bridge", {}, undefined]);
});

test("settings write endpoints reject bad requests and map conflicts", async () => {
	const settings = mockSettings({ namespaces: ["dsh-codex-bridge"] });
	const harness = makeHarness({ entries: [], settings });
	apply(harness.ctx);
	const headers = { "x-dsh-settings-hub": "1", "content-type": "application/json" };

	const noHeader = mockRes();
	await harness.routes.get(SETTINGS_MUTATE_PATH)(mockReq({
		method: "POST", headers: { "content-type": "application/json" },
		body: JSON.stringify({ ns: "x", ops: [] })
	}), noHeader);
	assert.equal(noHeader.status, 403);

	const conflict = mockRes();
	await harness.routes.get(SETTINGS_MUTATE_PATH)(mockReq({
		method: "POST", headers,
		body: JSON.stringify({ ns: "dsh-codex-bridge", ops: [], expectedRevision: 999 })
	}), conflict);
	assert.equal(conflict.status, 409);

	const badNs = mockRes();
	await harness.routes.get(SETTINGS_REPLACE_PATH)(mockReq({
		method: "POST", headers,
		body: JSON.stringify({ section: {} })
	}), badNs);
	assert.equal(badNs.status, 400);
});

test("state endpoint rejects non-loopback hosts", async () => {
	const harness = makeHarness({});
	apply(harness.ctx);
	const res = mockRes();
	await harness.routes.get(STATE_PATH)(mockReq({ headers: { host: "evil.example.com" } }), res);
	assert.equal(res.status, 403);
});

test("toggle endpoint disables and enables an mcp entry", async () => {
	const entry = mcpEntry({ id: "mcp-fs" });
	const harness = makeHarness({ entries: [entry] });
	apply(harness.ctx);
	const handler = harness.routes.get(TOGGLE_PATH);

	const disableRes = mockRes();
	await handler(mockReq({
		method: "POST",
		headers: { "x-dsh-settings-hub": "1", "content-type": "application/json" },
		body: JSON.stringify({ id: "mcp-fs", enabled: false })
	}), disableRes);
	assert.equal(disableRes.status, 200);
	assert.deepEqual(entry.updates[0], { disabled: true });

	const enableRes = mockRes();
	await handler(mockReq({
		method: "POST",
		headers: { "x-dsh-settings-hub": "1", "content-type": "application/json" },
		body: JSON.stringify({ id: "mcp-fs", enabled: true })
	}), enableRes);
	assert.equal(enableRes.status, 200);
	assert.deepEqual(entry.updates[1], { disabled: false });
});

test("toggle endpoint rejects missing hub header and unknown ids", async () => {
	const entry = mcpEntry({ id: "mcp-fs" });
	const harness = makeHarness({ entries: [entry] });
	apply(harness.ctx);
	const handler = harness.routes.get(TOGGLE_PATH);

	const noHeader = mockRes();
	await handler(mockReq({
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ id: "mcp-fs", enabled: false })
	}), noHeader);
	assert.equal(noHeader.status, 403);
	assert.equal(entry.updates.length, 0);

	const notFound = mockRes();
	await handler(mockReq({
		method: "POST",
		headers: { "x-dsh-settings-hub": "1", "content-type": "application/json" },
		body: JSON.stringify({ id: "nope", enabled: false })
	}), notFound);
	assert.equal(notFound.status, 404);
});
