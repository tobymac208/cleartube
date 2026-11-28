import { describe, expect, it } from "vitest";
import { createLogger } from "./logger";

describe("createLogger", () => {
  it("writes one JSON object per line, filtered by level", () => {
    const lines: string[] = [];
    const log = createLogger({ level: "info", write: (l) => lines.push(l) });
    log.debug("hidden");
    log.info("shown", { a: 1 });
    log.child({ requestId: "r1" }).warn("child", { b: 2 });
    const parsed = lines.map((l) => JSON.parse(l));
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ level: "info", msg: "shown", a: 1 });
    expect(parsed[1]).toMatchObject({ level: "warn", msg: "child", requestId: "r1", b: 2 });
    expect(typeof parsed[0].time).toBe("string");
  });

  it("serialises errors with their message and stack", () => {
    const lines: string[] = [];
    createLogger({ write: (l) => lines.push(l) }).error("boom", { err: new Error("bad") });
    const { err } = JSON.parse(lines[0]!);
    expect(err).toMatchObject({ name: "Error", message: "bad" });
    expect(err.stack).toContain("bad");
  });
});
