import { describe, expect, it } from "vitest";

import { fieldsMissingLabel, normalizeFieldKey } from "@/lib/schema-utils";

describe("fieldsMissingLabel", () => {
  it("returns no positions when every field has a label name", () => {
    expect(fieldsMissingLabel([{ key: "Units taken" }, { key: "extra_units" }])).toEqual([]);
  });

  it("flags blank and symbol-only label names by position", () => {
    expect(fieldsMissingLabel([{ key: "student_name" }, { key: "" }, { key: "   " }, { key: "@@" }])).toEqual([1, 2, 3]);
  });

  it("treats a label that normalises to nothing as missing", () => {
    expect(normalizeFieldKey("@@")).toBe("");
    expect(fieldsMissingLabel([{ key: "@@" }])).toEqual([0]);
  });
});

describe("preparePayload analytics group", () => {
  it("saves an analytics group with stray spaces trimmed, and keeps a missing group empty", async () => {
    const { preparePayload, createField } = await import("@/lib/schema-utils");
    const base = {
      name: "Form",
      version_label: null,
      effective_date: null,
      description: null,
      schema_json: {},
      fields_json: [
        { ...createField(), key: "gender", analytics_group: "  Demographics " },
        { ...createField(), key: "age", analytics_group: null },
      ],
      document_type_id: null,
      status: "draft",
      source_file_name: null,
      generation_prompt: null,
    } as unknown as Parameters<typeof preparePayload>[0];

    const payload = preparePayload(base);

    expect(payload.fields_json.map((f) => f.analytics_group)).toEqual(["Demographics", null]);
  });
});
