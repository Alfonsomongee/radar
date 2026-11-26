import { readFileSync } from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { PARAMS } from "./params";

// The YAML in pipeline/ is the source of truth of the numbers; this mirror must never drift from it.
const yamlPath = path.resolve(process.cwd(), "..", "pipeline", "config", "analyzer_rules_v1.yaml");

describe("analyzer-v1 mirror", () => {
  it("is identical to pipeline/config/analyzer_rules_v1.yaml", () => {
    const y = parse(readFileSync(yamlPath, "utf8")) as Record<string, unknown>;
    expect(JSON.parse(JSON.stringify(PARAMS))).toEqual(y);
  });
});
