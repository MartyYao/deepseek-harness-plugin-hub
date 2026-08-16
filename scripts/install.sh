#!/usr/bin/env bash
# dsh-plugin-settings-hub 安装脚本：装入 dsh profile（默认 web），幂等。
set -euo pipefail

PLUGIN_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROFILE="${DSH_PROFILE:-web}"
PROFILE_DIR="${DSH_HOME:-$HOME/.dsh}/profiles/${PROFILE}"
PKG="${PROFILE_DIR}/package.json"

if [ ! -d "${PROFILE_DIR}" ]; then
  echo "错误：profile 目录不存在：${PROFILE_DIR}" >&2
  echo "请先运行一次 dsh --profile ${PROFILE} 完成初始化。" >&2
  exit 1
fi

echo "==> 插件目录：${PLUGIN_DIR}"
echo "==> 目标 profile：${PROFILE_DIR}"

if grep -q '"dsh-plugin-settings-hub"' "${PKG}"; then
  echo "==> 插件已在 profile package.json 中，跳过 dsh plugin add"
else
  dsh plugin --profile "${PROFILE}" add "file:${PLUGIN_DIR}"
fi

# dsh plugin add（pnpm add）不会动 dsh.profile.bundles，必须手动加。
node - "${PKG}" <<'EOF'
const fs = require("fs");
const pkgPath = process.argv[2];
const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
pkg.dsh ??= {};
pkg.dsh.profile ??= {};
pkg.dsh.profile.bundles ??= [];
if (!pkg.dsh.profile.bundles.includes("dsh-plugin-settings-hub")) {
  pkg.dsh.profile.bundles.push("dsh-plugin-settings-hub");
  fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  console.log("==> 已追加 dsh.profile.bundles: dsh-plugin-settings-hub");
} else {
  console.log("==> bundles 条目已存在，跳过");
}
EOF

echo "==> 完成。重启 dsh（profile: ${PROFILE}）后生效。"
