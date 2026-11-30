#!/usr/bin/env node
// backend 파이썬 도구(ruff·mypy·pytest)를 실행한다. 사용: node scripts/pyrun.mjs mypy
// 기본은 로컬 `uv --directory backend run <도구>`.
// Windows 는 스마트 앱 컨트롤이 서명 없는 mypy 바이너리(mypy.exe·librt)를 막으므로
// 같은 명령을 리눅스 컨테이너에서 돌린다(venv·캐시는 도커 볼륨 ai-radar-devvenv 에 둔다).
// AI_RADAR_PY=local|docker 로 강제할 수 있다.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const IMAGE = "ghcr.io/astral-sh/uv:python3.13-bookworm-slim"; // backend/Dockerfile 과 같은 베이스
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "backend");
const args = process.argv.slice(2);
if (args.length === 0) {
  console.error("사용: node scripts/pyrun.mjs <도구> [인자...]");
  process.exit(2);
}

const mode = process.env.AI_RADAR_PY ?? (process.platform === "win32" ? "docker" : "local");
const [cmd, cmdArgs] =
  mode === "docker"
    ? [
        "docker",
        [
          "run", "--rm",
          "-v", `${backend}:/app`,
          "-v", "ai-radar-devvenv:/venv",
          "-e", "UV_PROJECT_ENVIRONMENT=/venv/env",
          "-e", "UV_CACHE_DIR=/venv/cache",
          "-e", "UV_LINK_MODE=copy",
          "-e", "MYPY_CACHE_DIR=/venv/mypy",
          "-w", "/app",
          IMAGE,
          "uv", "run", "--frozen", ...args,
        ],
      ]
    : ["uv", ["--directory", backend, "run", ...args]];

const res = spawnSync(cmd, cmdArgs, { stdio: "inherit" });
if (res.error) {
  console.error(`${cmd} 실행 실패: ${res.error.message}`);
  process.exit(1);
}
process.exit(res.status ?? 1);
