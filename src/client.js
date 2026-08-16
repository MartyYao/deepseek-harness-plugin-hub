/**
 * dsh-plugin-settings-hub — client (browser) side.
 *
 * Bundle shape follows the official client plugins (dsh-client-ui-cordis):
 * registered with the host ModuleLoader, React required from the shell, and all
 * host capabilities reached through ctx. Registers three entries into the
 * `sidebar.footer.action` slot (插件设置 / 技能 / MCP), each opening a floating
 * panel above the sidebar footer.
 *
 * Data flow (all through this plugin's host endpoints — the official settings
 * RPC hides third-party namespaces behind an exposure allowlist):
 *   - 插件设置: GET /dsh-settings-hub/state + POST /settings/mutate|replace
 *   - 技能 / MCP: GET /dsh-settings-hub/state
 *   - MCP 启停:   POST /dsh-settings-hub/mcp/toggle
 */
window.__ModuleLoader__.load({
	id: "dsh-plugin-settings-hub",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		const React = require("react");
		const h = React.createElement;
		const { useCallback, useEffect, useState } = React;

		const NS = "settings-hub";
		const STATE_PATH = "/dsh-settings-hub/state";
		const TOGGLE_PATH = "/dsh-settings-hub/mcp/toggle";
		const SETTINGS_MUTATE_PATH = "/dsh-settings-hub/settings/mutate";
		const SETTINGS_REPLACE_PATH = "/dsh-settings-hub/settings/replace";
		const CLOSE_EVENT = "dsh-plugin-settings-hub:close-others";

		//#region styles
		const cssText = `
.psh_layer{ display:contents }
.psh_panel{ z-index:30; border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base);
	width:440px; max-width:calc(100vw - 24px); max-height:78vh; box-shadow:var(--dsw-shadow-lv2);
	border-radius:12px; flex-direction:column; display:flex; position:fixed; bottom:128px; left:12px; overflow:hidden }
.psh_header{ display:flex; align-items:center; justify-content:space-between; gap:8px;
	padding:10px 14px; border-bottom:1px solid var(--dsw-alias-border-l1) }
.psh_title{ margin:0; font-size:14px; font-weight:600 }
.psh_close{ border:none; background:transparent; cursor:pointer; font-size:16px; line-height:1;
	color:inherit; padding:2px 6px; border-radius:6px }
.psh_close:hover{ background:var(--dsw-alias-bg-hover, rgba(127,127,127,.15)) }
.psh_body{ flex:1; min-height:0; overflow-y:auto; padding:10px 14px; display:flex; flex-direction:column; gap:10px }
.psh_body > *{ flex-shrink:0 }
.psh_badge{ display:flex; align-items:center; gap:6px; width:100%; border:none; background:transparent;
	color:inherit; cursor:pointer; padding:6px 8px; border-radius:8px; font-size:13px }
.psh_badge:hover{ background:var(--dsw-alias-bg-hover, rgba(127,127,127,.15)) }
.psh_badge[aria-expanded="true"]{ background:var(--dsw-alias-bg-hover, rgba(127,127,127,.15)) }
.psh_icon{ width:16px; text-align:center; flex:none }
.psh_card{ border:1px solid var(--dsw-alias-border-l1); border-radius:10px; padding:10px 12px;
	display:flex; flex-direction:column; gap:8px }
.psh_cardHead{ display:flex; align-items:center; gap:8px; flex-wrap:wrap }
.psh_cardTitle{ font-size:13px; font-weight:600; word-break:break-all }
.psh_tag{ font-size:11px; border:1px solid var(--dsw-alias-border-l1); border-radius:999px;
	padding:1px 8px; opacity:.8; white-space:nowrap }
.psh_field{ display:flex; flex-direction:column; gap:4px }
.psh_fieldLabel{ font-size:12px; opacity:.85 }
.psh_input, .psh_select{ font:inherit; font-size:13px; padding:5px 8px; border-radius:6px;
	border:1px solid var(--dsw-alias-border-l1); background:var(--dsw-alias-bg-base); color:inherit; width:100%; box-sizing:border-box }
.psh_checkRow{ display:flex; align-items:center; gap:8px; font-size:13px }
.psh_actions{ display:flex; gap:8px; justify-content:flex-end; align-items:center }
.psh_btn{ font:inherit; font-size:12px; padding:4px 12px; border-radius:6px; cursor:pointer;
	border:1px solid var(--dsw-alias-border-l1); background:transparent; color:inherit }
.psh_btn:hover:not(:disabled){ background:var(--dsw-alias-bg-hover, rgba(127,127,127,.15)) }
.psh_btn:disabled{ opacity:.5; cursor:default }
.psh_btnPrimary{ background:var(--dsw-alias-bg-inverse, #3b6ef0); border-color:transparent;
	color:var(--dsw-alias-fg-inverse, #fff) }
.psh_note{ font-size:12px; opacity:.75 }
.psh_error{ font-size:12px; color:var(--dsw-alias-fg-danger, #d64545) }
.psh_ok{ font-size:12px; color:var(--dsw-alias-fg-success, #2e9e5b) }
.psh_row{ display:flex; align-items:flex-start; justify-content:space-between; gap:10px;
	border:1px solid var(--dsw-alias-border-l1); border-radius:10px; padding:10px 12px }
.psh_rowMain{ display:flex; flex-direction:column; gap:4px; min-width:0 }
.psh_rowTitle{ font-size:13px; font-weight:600; word-break:break-all }
.psh_rowDesc{ font-size:12px; opacity:.8; word-break:break-all }
.psh_mono{ font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:11px; opacity:.75;
	word-break:break-all }
.psh_badges{ display:flex; gap:6px; flex-wrap:wrap }
.psh_empty{ font-size:13px; opacity:.75; text-align:center; padding:18px 0 }
.psh_nsRow{ border:1px solid var(--dsw-alias-border-l1); border-radius:10px; overflow:hidden;
	display:flex; flex-direction:column }
.psh_nsHeader{ appearance:none; width:100%; font:inherit; color:inherit; background:transparent;
	border:none; cursor:pointer; display:flex; align-items:center; justify-content:space-between; gap:8px;
	padding:10px 12px; text-align:left }
.psh_nsHeader:hover{ background:var(--dsw-alias-bg-hover, rgba(127,127,127,.15)) }
.psh_nsTitle{ font-size:13px; font-weight:600; word-break:break-all }
.psh_chevron{ font-size:12px; opacity:.7; flex:none }
.psh_nsBody{ border-top:1px solid var(--dsw-alias-border-l1); padding:10px 12px;
	display:flex; flex-direction:column; gap:8px }
`;
		const CSS_ID = "dsh-plugin-settings-hub/hub.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(CSS_ID) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "dsh-plugin-settings-hub";
			tag.dataset.pluginCss = CSS_ID;
			tag.textContent = cssText;
			document.head.appendChild(tag);
		}
		const css = {
			layer: "psh_layer", panel: "psh_panel", header: "psh_header", title: "psh_title",
			close: "psh_close", body: "psh_body", badge: "psh_badge", icon: "psh_icon",
			card: "psh_card", cardHead: "psh_cardHead", cardTitle: "psh_cardTitle", tag: "psh_tag",
			field: "psh_field", fieldLabel: "psh_fieldLabel", input: "psh_input", select: "psh_select",
			checkRow: "psh_checkRow", actions: "psh_actions", btn: "psh_btn", btnPrimary: "psh_btnPrimary",
			note: "psh_note", error: "psh_error", ok: "psh_ok", row: "psh_row", rowMain: "psh_rowMain",
			rowTitle: "psh_rowTitle", rowDesc: "psh_rowDesc", mono: "psh_mono", badges: "psh_badges",
			empty: "psh_empty", nsRow: "psh_nsRow", nsHeader: "psh_nsHeader", nsTitle: "psh_nsTitle",
			chevron: "psh_chevron", nsBody: "psh_nsBody"
		};
		//#endregion

		//#region locale
		const zh = {
			"entry.settings": "插件",
			"entry.skills": "技能",
			"entry.mcp": "MCP",
			"panel.close": "关闭",
			"panel.retry": "重试",
			"panel.refresh": "刷新",
			"panel.loading": "正在加载…",
			"panel.error": "加载失败：{message}",
			"panel.settings.title": "插件设置",
			"panel.settings.empty": "没有插件注册设置命名空间",
			"panel.settings.save": "保存",
			"panel.settings.saving": "保存中…",
			"panel.settings.saved": "已保存「{ns}」的设置",
			"panel.settings.reset": "恢复默认",
			"panel.settings.resetDone": "已恢复「{ns}」的默认设置",
			"panel.settings.appliesLive": "即时生效",
			"panel.settings.appliesRestart": "重启后生效",
			"panel.settings.readonly": "当前配置为只读，无法写回",
			"panel.settings.unsupported": "暂不支持在面板中编辑（类型：{type}）",
			"panel.settings.secretSet": "已设置（输入新值以替换）",
			"panel.settings.secretUnset": "未设置",
			"panel.skills.title": "技能",
			"panel.skills.empty": "未发现技能",
			"panel.skills.unavailable": "技能服务不可用",
			"panel.skills.modelInvocable": "模型可调用",
			"panel.skills.userOnly": "仅用户调用",
			"panel.skills.source.project-dsh": "项目 (.dsh)",
			"panel.skills.source.project-agents": "项目 (.agents)",
			"panel.skills.source.user-dsh": "用户 (.dsh)",
			"panel.skills.source.user-agents": "用户 (.agents)",
			"panel.skills.source.bundled": "内置",
			"panel.skills.source.runtime": "运行时",
			"panel.skills.source.custom": "自定义",
			"panel.mcp.title": "MCP 服务器",
			"panel.mcp.empty": "未配置 MCP server（在 cordis.yml 中添加 dsh-mcp-client 实例）",
			"panel.mcp.enable": "启用",
			"panel.mcp.disable": "停用",
			"panel.mcp.working": "处理中…",
			"panel.mcp.disabled": "已停用",
			"panel.mcp.status.active": "运行中",
			"panel.mcp.status.failed": "启动失败",
			"panel.mcp.status.loading": "启动中",
			"panel.mcp.status.pending": "等待中",
			"panel.mcp.status.unloading": "停止中",
			"panel.mcp.status.stopped": "未运行"
		};
		const en = {
			"entry.settings": "Plugin settings",
			"entry.skills": "Skills",
			"entry.mcp": "MCP",
			"panel.close": "Close",
			"panel.retry": "Retry",
			"panel.refresh": "Refresh",
			"panel.loading": "Loading…",
			"panel.error": "Failed to load: {message}",
			"panel.settings.title": "Plugin settings",
			"panel.settings.empty": "No plugin has registered a settings namespace",
			"panel.settings.save": "Save",
			"panel.settings.saving": "Saving…",
			"panel.settings.saved": "Saved settings for \"{ns}\"",
			"panel.settings.reset": "Reset to defaults",
			"panel.settings.resetDone": "Reset \"{ns}\" to defaults",
			"panel.settings.appliesLive": "Applies live",
			"panel.settings.appliesRestart": "Requires restart",
			"panel.settings.readonly": "The configuration is read-only right now",
			"panel.settings.unsupported": "Editing this type in the panel is not supported (type: {type})",
			"panel.settings.secretSet": "Set (type a new value to replace)",
			"panel.settings.secretUnset": "Not set",
			"panel.skills.title": "Skills",
			"panel.skills.empty": "No skills found",
			"panel.skills.unavailable": "Skills service unavailable",
			"panel.skills.modelInvocable": "Model-invocable",
			"panel.skills.userOnly": "User only",
			"panel.skills.source.project-dsh": "Project (.dsh)",
			"panel.skills.source.project-agents": "Project (.agents)",
			"panel.skills.source.user-dsh": "User (.dsh)",
			"panel.skills.source.user-agents": "User (.agents)",
			"panel.skills.source.bundled": "Bundled",
			"panel.skills.source.runtime": "Runtime",
			"panel.skills.source.custom": "Custom",
			"panel.mcp.title": "MCP servers",
			"panel.mcp.empty": "No MCP server configured (add dsh-mcp-client instances in cordis.yml)",
			"panel.mcp.enable": "Enable",
			"panel.mcp.disable": "Disable",
			"panel.mcp.working": "Working…",
			"panel.mcp.disabled": "Disabled",
			"panel.mcp.status.active": "Running",
			"panel.mcp.status.failed": "Failed",
			"panel.mcp.status.loading": "Starting",
			"panel.mcp.status.pending": "Pending",
			"panel.mcp.status.unloading": "Stopping",
			"panel.mcp.status.stopped": "Stopped"
		};
		//#endregion

		//#region schema helpers (schemastery toJSON envelope: { uid, refs })
		function resolveNode(refs, uid) {
			if (uid === void 0 || uid === null || !refs) return null;
			return refs[String(uid)] ?? null;
		}

		function enumOptions(node, refs) {
			if (node?.type !== "union" || !Array.isArray(node.list)) return null;
			const options = [];
			for (const ref of node.list) {
				const inner = resolveNode(refs, ref);
				if (inner?.type !== "const") return null;
				options.push(inner.value);
			}
			return options;
		}

		/** Classify one schema node into a renderable field kind. */
		function fieldKind(node, refs) {
			if (!node) return { kind: "unsupported", type: "unknown" };
			const meta = node.meta ?? {};
			if (node.type === "string" && meta.role === "secret") return { kind: "secret" };
			switch (node.type) {
				case "string": return { kind: "string" };
				case "number": return { kind: "number" };
				case "boolean": return { kind: "boolean" };
				case "union": {
					const options = enumOptions(node, refs);
					return options ? { kind: "enum", options } : { kind: "unsupported", type: "union" };
				}
				case "array": {
					const inner = resolveNode(refs, node.inner);
					if (inner?.type === "string") return { kind: "stringArray" };
					return { kind: "unsupported", type: "array" };
				}
				default: return { kind: "unsupported", type: node.type };
			}
		}

		function secretSetPaths(view) {
			const set = new Set();
			for (const secret of view.secrets ?? []) {
				if (secret.set && Array.isArray(secret.path) && secret.path.length === 1) set.add(secret.path[0]);
			}
			return set;
		}
		//#endregion

		//#region settings panel
		function FieldControl({ field, value, onChange, t }) {
			switch (field.kind) {
				case "boolean":
					return h("label", { className: css.checkRow },
						h("input", { type: "checkbox", checked: Boolean(value), onChange: (e) => onChange(e.target.checked) }),
						h("span", null, field.label));
				case "number":
					return h("input", {
						className: css.input, type: "number",
						value: value ?? "",
						onChange: (e) => { if (e.target.value !== "" && !Number.isNaN(e.target.valueAsNumber)) onChange(e.target.valueAsNumber); }
					});
				case "enum":
					return h("select", {
						className: css.select, value: value ?? "",
						onChange: (e) => onChange(e.target.value)
					}, field.options.map((option) => h("option", { key: String(option), value: option }, String(option))));
				case "secret":
					return h("input", {
						className: css.input, type: "password", value: value ?? "",
						placeholder: field.secretSet ? t("panel.settings.secretSet") : t("panel.settings.secretUnset"),
						autoComplete: "off",
						onChange: (e) => onChange(e.target.value)
					});
				case "stringArray":
					return h("input", {
						className: css.input, type: "text",
						value: Array.isArray(value) ? value.join(", ") : value ?? "",
						onChange: (e) => onChange(e.target.value.split(/[,，]/).map((item) => item.trim()).filter(Boolean))
					});
				case "string":
					return h("input", {
						className: css.input, type: "text", value: value ?? "",
						onChange: (e) => onChange(e.target.value)
					});
				default:
					return h("div", { className: css.note }, t("panel.settings.unsupported", { type: field.type ?? "?" }));
			}
		}

		function SettingsCard({ view, draft, onDraft, onSave, onReset, saving, t }) {
			const refs = view.schema?.refs ?? {};
			const root = resolveNode(refs, view.schema?.uid);
			const secrets = secretSetPaths(view);
			if (root?.type !== "object" || !root.dict) {
				return h("div", { className: css.card },
					h("div", { className: css.cardHead }, h("span", { className: css.cardTitle }, view.ns)),
					h("div", { className: css.note }, t("panel.settings.unsupported", { type: root?.type ?? "?" })));
			}
			const entries = Object.entries(root.dict);
			const fields = entries.map(([key, ref]) => {
				const node = resolveNode(refs, ref);
				const meta = node?.meta ?? {};
				return {
					key,
					label: meta.description || key,
					secretSet: secrets.has(key),
					...fieldKind(node, refs)
				};
			});
			const dirty = Object.keys(draft).length > 0;
			return h("div", { className: css.card },
				h("div", { className: css.cardHead },
					h("span", { className: css.cardTitle }, view.ns),
					h("span", { className: css.tag }, view.applies === "restart" ? t("panel.settings.appliesRestart") : t("panel.settings.appliesLive"))),
				fields.map((field) => {
					const current = Object.hasOwn(draft, field.key) ? draft[field.key] : view.value?.[field.key];
					return h("div", { key: field.key, className: css.field },
						field.kind === "boolean" ? null : h("label", { className: css.fieldLabel }, field.label),
						h(FieldControl, { field, value: current, onChange: (next) => onDraft(view.ns, field.key, next), t }));
				}),
				h("div", { className: css.actions },
					h("button", { type: "button", className: css.btn, onClick: () => onReset(view), disabled: saving }, t("panel.settings.reset")),
					h("button", {
						type: "button", className: `${css.btn} ${css.btnPrimary}`,
						onClick: () => onSave(view), disabled: !dirty || saving
					}, saving ? t("panel.settings.saving") : t("panel.settings.save"))));
		}

		function SettingsPanel({ t, describeSettings, mutateSettings, replaceSettings }) {
			const [state, setState] = useState({ status: "loading", writable: true, namespaces: [], error: null });
			const [drafts, setDrafts] = useState({});
			const [savingNs, setSavingNs] = useState(null);
			const [notice, setNotice] = useState(null);
			const [openNs, setOpenNs] = useState(null);

			const load = useCallback(async () => {
				setState((prev) => ({ ...prev, status: "loading", error: null }));
				try {
					const result = await describeSettings();
					if (!result?.ok) throw new Error(result?.error?.message ?? "settings.describe failed");
					setState({
						status: "ready",
						writable: Boolean(result.value?.writable),
						namespaces: result.value?.namespaces ?? [],
						error: null
					});
				} catch (error) {
					setState({ status: "error", writable: true, namespaces: [], error: String(error?.message ?? error) });
				}
			}, [describeSettings]);

			useEffect(() => { load(); }, [load]);

			const onDraft = useCallback((ns, key, value) => {
				setDrafts((prev) => ({ ...prev, [ns]: { ...(prev[ns] ?? {}), [key]: value } }));
			}, []);

			const onSave = useCallback(async (view) => {
				const draft = drafts[view.ns] ?? {};
				const refs = view.schema?.refs ?? {};
				const root = resolveNode(refs, view.schema?.uid);
				const ops = [];
				for (const [key, value] of Object.entries(draft)) {
					const node = resolveNode(refs, root?.dict?.[key]);
					if (node?.type === "string" && node?.meta?.role === "secret" && value === "") continue;
					ops.push({ op: "set", path: [key], value });
				}
				if (!ops.length) return;
				setSavingNs(view.ns);
				setNotice(null);
				try {
					const result = await mutateSettings({ ns: view.ns, ops, expectedRevision: view.revision });
					if (!result?.ok) throw new Error(result?.error?.message ?? "settings.mutate failed");
					setNotice({ kind: "ok", text: t("panel.settings.saved", { ns: view.ns }) });
					setDrafts((prev) => ({ ...prev, [view.ns]: {} }));
				} catch (error) {
					setNotice({ kind: "error", text: String(error?.message ?? error) });
				} finally {
					setSavingNs(null);
					load();
				}
			}, [drafts, mutateSettings, load, t]);

			const onReset = useCallback(async (view) => {
				setSavingNs(view.ns);
				setNotice(null);
				try {
					const result = await replaceSettings({ ns: view.ns, section: {} });
					if (!result?.ok) throw new Error(result?.error?.message ?? "settings.replace failed");
					setNotice({ kind: "ok", text: t("panel.settings.resetDone", { ns: view.ns }) });
					setDrafts((prev) => ({ ...prev, [view.ns]: {} }));
				} catch (error) {
					setNotice({ kind: "error", text: String(error?.message ?? error) });
				} finally {
					setSavingNs(null);
					load();
				}
			}, [replaceSettings, load, t]);

			if (state.status === "loading") return h("div", { className: css.empty }, t("panel.loading"));
			if (state.status === "error") {
				return h("div", { className: css.field },
					h("div", { className: css.error }, t("panel.error", { message: state.error })),
					h("div", { className: css.actions }, h("button", { type: "button", className: css.btn, onClick: load }, t("panel.retry"))));
			}
			return h(React.Fragment, null,
				!state.writable && h("div", { className: css.note }, t("panel.settings.readonly")),
				notice && h("div", { className: notice.kind === "ok" ? css.ok : css.error }, notice.text),
				state.namespaces.length === 0
					? h("div", { className: css.empty }, t("panel.settings.empty"))
					: state.namespaces.map((view) => {
						const isOpen = openNs === view.ns;
						return h("div", { key: view.ns, className: css.nsRow },
							h("button", {
								type: "button",
								className: css.nsHeader,
								"aria-expanded": isOpen,
								onClick: () => setOpenNs(isOpen ? null : view.ns)
							},
								h("span", { className: css.nsTitle }, view.ns),
								h("span", { className: css.chevron }, isOpen ? "▾" : "▸")),
							isOpen && h("div", { className: css.nsBody },
								h(SettingsCard, {
									view,
									draft: drafts[view.ns] ?? {},
									onDraft, onSave, onReset,
									saving: savingNs === view.ns, t
								})));
					}));
		}
		//#endregion

		//#region hub-state hook (skills + mcp share one host endpoint)
		function useHubState(fetchHubState) {
			const [state, setState] = useState({ status: "loading", data: null, error: null });
			const load = useCallback(async () => {
				setState((prev) => ({ ...prev, status: "loading", error: null }));
				try {
					const data = await fetchHubState();
					setState({ status: "ready", data, error: null });
				} catch (error) {
					setState({ status: "error", data: null, error: String(error?.message ?? error) });
				}
			}, [fetchHubState]);
			useEffect(() => { load(); }, [load]);
			return [state, load];
		}

		function StateGate({ state, t, onRetry, children }) {
			if (state.status === "loading") return h("div", { className: css.empty }, t("panel.loading"));
			if (state.status === "error") {
				return h("div", { className: css.field },
					h("div", { className: css.error }, t("panel.error", { message: state.error })),
					h("div", { className: css.actions }, h("button", { type: "button", className: css.btn, onClick: onRetry }, t("panel.retry"))));
			}
			return children;
		}
		//#endregion

		//#region skills panel
		const KNOWN_SOURCES = new Set(["project-dsh", "project-agents", "user-dsh", "user-agents", "bundled", "runtime", "custom"]);

		function skillSourceLabel(source, t) {
			return KNOWN_SOURCES.has(source) ? t(`panel.skills.source.${source}`) : source ?? "?";
		}

		function SkillsPanel({ t, fetchHubState }) {
			const [state, reload] = useHubState(fetchHubState);
			return h(StateGate, { state, t, onRetry: reload },
				state.data && h(React.Fragment, null,
					h("div", { className: css.actions },
						h("button", { type: "button", className: css.btn, onClick: reload }, t("panel.refresh"))),
					state.data.skills === null
						? h("div", { className: css.empty }, t("panel.skills.unavailable"))
						: state.data.skills.length === 0
							? h("div", { className: css.empty }, t("panel.skills.empty"))
							: state.data.skills.map((skill) => h("div", { key: skill.name, className: css.row },
								h("div", { className: css.rowMain },
									h("span", { className: css.rowTitle }, skill.name),
									skill.description && h("span", { className: css.rowDesc }, skill.description),
									h("span", { className: css.badges },
										h("span", { className: css.tag }, skillSourceLabel(skill.source, t)),
										h("span", { className: css.tag }, skill.modelInvocable ? t("panel.skills.modelInvocable") : t("panel.skills.userOnly"))),
									skill.path && h("span", { className: css.mono }, skill.path))))));
		}
		//#endregion

		//#region mcp panel
		const KNOWN_PHASES = new Set(["active", "failed", "loading", "pending", "unloading"]);

		function mcpStatusLabel(server, t) {
			if (!server.enabled) return t("panel.mcp.disabled");
			return KNOWN_PHASES.has(server.phase) ? t(`panel.mcp.status.${server.phase}`) : t("panel.mcp.status.stopped");
		}

		function McpPanel({ t, fetchHubState, toggleMcp }) {
			const [state, reload] = useHubState(fetchHubState);
			const [busyId, setBusyId] = useState(null);
			const [notice, setNotice] = useState(null);

			const onToggle = useCallback(async (server) => {
				setBusyId(server.id);
				setNotice(null);
				try {
					await toggleMcp(server.id, !server.enabled);
					await reload();
				} catch (error) {
					setNotice(String(error?.message ?? error));
				} finally {
					setBusyId(null);
				}
			}, [toggleMcp, reload]);

			return h(StateGate, { state, t, onRetry: reload },
				state.data && h(React.Fragment, null,
					h("div", { className: css.actions },
						h("button", { type: "button", className: css.btn, onClick: reload }, t("panel.refresh"))),
					notice && h("div", { className: css.error }, notice),
					(state.data.mcp ?? []).length === 0
						? h("div", { className: css.empty }, t("panel.mcp.empty"))
						: state.data.mcp.map((server) => h("div", { key: server.id, className: css.row },
							h("div", { className: css.rowMain },
								h("span", { className: css.rowTitle }, server.serverName),
								h("span", { className: css.badges },
									h("span", { className: css.tag }, server.transport ?? "?"),
									h("span", { className: css.tag }, mcpStatusLabel(server, t))),
								server.target && h("span", { className: css.mono }, server.target)),
							h("button", {
								type: "button", className: css.btn,
								disabled: busyId === server.id,
								onClick: () => onToggle(server)
							}, busyId === server.id ? t("panel.mcp.working") : server.enabled ? t("panel.mcp.disable") : t("panel.mcp.enable"))))));
		}
		//#endregion

		//#region footer entries
		const PANEL_TITLES = {
			settings: "panel.settings.title",
			skills: "panel.skills.title",
			mcp: "panel.mcp.title"
		};

		function HubPanel(props) {
			const { t, kind, onClose } = props;
			return h("section", { className: css.panel, "aria-label": t(PANEL_TITLES[kind]) },
				h("header", { className: css.header },
					h("h2", { className: css.title }, t(PANEL_TITLES[kind])),
					h("button", { type: "button", className: css.close, onClick: onClose, "aria-label": t("panel.close") }, "×")),
				h("div", { className: css.body },
					kind === "settings" ? h(SettingsPanel, props)
						: kind === "skills" ? h(SkillsPanel, props)
							: h(McpPanel, props)));
		}

		function HubEntry(props) {
			const { wide, t, kind, icon, labelKey } = props;
			const [open, setOpen] = useState(false);

			useEffect(() => {
				const onCloseOthers = (event) => { if (event.detail !== kind) setOpen(false); };
				window.addEventListener(CLOSE_EVENT, onCloseOthers);
				return () => window.removeEventListener(CLOSE_EVENT, onCloseOthers);
			}, [kind]);

			const toggle = () => setOpen((value) => {
				if (!value) window.dispatchEvent(new CustomEvent(CLOSE_EVENT, { detail: kind }));
				return !value;
			});

			return h("div", { className: css.layer },
				open && h(HubPanel, { ...props, onClose: () => setOpen(false) }),
				h("button", {
					type: "button", className: css.badge,
					"aria-expanded": open, title: t(labelKey), onClick: toggle
				},
					h("span", { className: css.icon }, icon),
					wide ? h("span", null, t(labelKey)) : null));
		}

		const ENTRIES = [
			{ id: "settings-hub-plugins", kind: "settings", icon: "⚙", labelKey: "entry.settings", order: 90 },
			{ id: "settings-hub-skills", kind: "skills", icon: "✦", labelKey: "entry.skills", order: 91 },
			{ id: "settings-hub-mcp", kind: "mcp", icon: "⬡", labelKey: "entry.mcp", order: 92 }
		];
		//#endregion

		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "settings-hub: dictionaries");

			// All data flows through this plugin's host endpoints: the official
			// settings RPC hides third-party namespaces behind an exposure
			// allowlist, so self-built plugin settings are only reachable host-side.
			const postHub = async (path, payload) => {
				const res = await fetch(path, {
					method: "POST",
					headers: { "content-type": "application/json", "x-dsh-settings-hub": "1" },
					body: JSON.stringify(payload)
				});
				const data = await res.json().catch(() => ({}));
				if (!res.ok) return { ok: false, error: { message: data.error ?? `POST ${path} → ${res.status}` } };
				return { ok: true, value: data };
			};
			const shared = {
				describeSettings: async () => {
					try {
						const data = await shared.fetchHubState();
						if (!data.settings) return { ok: false, error: { message: data.settingsError ?? "settings unavailable" } };
						return { ok: true, value: data.settings };
					} catch (error) {
						return { ok: false, error: { message: String(error?.message ?? error) } };
					}
				},
				mutateSettings: (payload) => postHub(SETTINGS_MUTATE_PATH, payload),
				replaceSettings: (payload) => postHub(SETTINGS_REPLACE_PATH, payload),
				fetchHubState: async () => {
					const res = await fetch(STATE_PATH, { headers: { accept: "application/json" } });
					if (!res.ok) throw new Error(`GET ${STATE_PATH} → ${res.status}`);
					return res.json();
				},
				toggleMcp: async (id, enabled) => {
					const result = await postHub(TOGGLE_PATH, { id, enabled });
					if (!result.ok) throw new Error(result.error.message);
					return result.value;
				}
			};

			ctx.slots.inject("sidebar.footer.action", function* () {
				for (const entry of ENTRIES) {
					yield ctx.slots.register({
						name: "sidebar.footer.action",
						id: entry.id,
						order: entry.order,
						locale: NS,
						inject: () => ({ kind: entry.kind, icon: entry.icon, labelKey: entry.labelKey, ...shared })
					}, HubEntry);
				}
			});
		}

		const inject = ["slots", "locale"];

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
