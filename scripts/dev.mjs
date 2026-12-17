// 미리보기: 화면(vite, 5173)을 바로 띄우고, 로컬 D1 준비 → wrangler dev(8787, /api)는 그 뒤에 병렬로.
// dist 가 없으면 wrangler 가 assets.directory 오류로 죽으므로 먼저 만든다. 한쪽이 죽어도 다른 쪽은 유지한다.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

mkdirSync("dist", { recursive: true });
const source = process.env.BAZE_SECRETS_FILE ?? join(homedir(), ".config/factchat/project.env");
const privateDir = mkdtempSync(join(tmpdir(), "mow-worker-"));
const envFile = join(privateDir, "bindings.env");
const forwarded = ["BAZE_API_BASE", "BAZE_API_KEY", "ADMIN_TOKEN"];
const procs = new Set();
const run = (cmd, args) => {
  const p = spawn(cmd, args, { stdio: "inherit" });
  procs.add(p);
  p.on("exit", () => procs.delete(p));
  return p;
};
let api;
let stopping = false;
function startApi() {
  const vars = Object.fromEntries(forwarded.map(name => [name, process.env[name]]));
  if (existsSync(source)) {
    const values = execFileSync("bash", ["-c", 'set -a; . "$0" >/dev/null 2>&1; env -0', source], { env: {} }).toString("utf8");
    for (const field of values.split("\0")) {
      const i = field.indexOf("=");
      const name = field.slice(0, i);
      if (forwarded.includes(name)) vars[name] = field.slice(i + 1);
    }
  }
  writeFileSync(envFile, Object.entries(vars).filter(([, value]) => typeof value === "string").map(([name, value]) => `${name}=${JSON.stringify(value)}`).join("\n"), { mode: 0o600 });
  const args = ["node_modules/wrangler/bin/wrangler.js", "dev", "--ip", "0.0.0.0", "--port", "8787"];
  for (const file of [".env", ".dev.vars", envFile].filter(existsSync)) args.push("--env-file", file);
  const instance = api = run(process.execPath, args);
  instance.on("exit", () => { if (instance === api) api = undefined; });
}
function restartApi() {
  if (stopping) return;
  if (!api) { startApi(); return; }
  api.once("exit", () => { if (!stopping && !api) startApi(); });
  api.kill("SIGTERM");
}
run(process.execPath, ["node_modules/vite/bin/vite.js", "--strictPort"]);
run(process.execPath, ["scripts/db-init.mjs"]).on("exit", code => {
  if (stopping) return;
  if (code) console.error(`db-init exited ${code}; starting the API anyway`);
  startApi();
  watchFile(source, { interval: 1000 }, (now, previous) => { if (now.mtimeMs !== previous.mtimeMs) restartApi(); });
});
const stop = () => {
  stopping = true;
  unwatchFile(source);
  for (const p of procs) p.kill("SIGTERM");
  rmSync(envFile, { force: true });
  rmSync(privateDir, { force: true, recursive: true });
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
