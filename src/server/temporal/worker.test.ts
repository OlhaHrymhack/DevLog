import { spawnSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";

describe("процес worker-а", () => {
  it("DEV-020 AC-7: `npm run worker` завантажує весь граф модулів поза Next.js і без адреси пояснює причину", () => {
    vi.stubEnv("TEMPORAL_ADDRESS", "");
    vi.stubEnv("AI_MODE", "demo");
    const run = spawnSync("npm", ["run", "worker"], { encoding: "utf8", timeout: 60_000 });
    vi.unstubAllEnvs();
    const output = `${run.stdout}${run.stderr}`;
    expect(output).toContain("TEMPORAL_ADDRESS не заданий");
    expect(output).not.toContain("TypeError");
    expect(run.status).toBe(1);
  }, 90_000);
});
