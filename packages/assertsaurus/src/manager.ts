import { existsSync } from "node:fs";
import { join } from "node:path";

export type Manager = "npm" | "pnpm" | "yarn";

const LOCKFILES: [string, Manager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["package-lock.json", "npm"],
];

export const COMMANDS: Record<Manager, { install: string; ciInstall: string; exec: string }> = {
  npm: { install: "npm install", ciInstall: "npm ci", exec: "npx" },
  pnpm: {
    install: "pnpm install",
    ciInstall: "npm install -g pnpm && pnpm install --frozen-lockfile",
    exec: "pnpm exec",
  },
  yarn: { install: "yarn install", ciInstall: "npm install -g yarn && yarn", exec: "yarn" },
};

/** The first lockfile found in `folders` decides, then whichever manager started this process. */
export function detectManager(folders: string[]): Manager {
  for (const folder of folders) {
    const found = LOCKFILES.find(([file]) => existsSync(join(folder, file)));
    if (found) return found[1];
  }
  const running = /^(pnpm|yarn)\//.exec(process.env.npm_config_user_agent ?? "")?.[1];
  return (running as Manager | undefined) ?? "npm";
}
