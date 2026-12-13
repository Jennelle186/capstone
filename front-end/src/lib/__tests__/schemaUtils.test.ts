import { describe, expect, it } from "vitest";

import {
  createField,
  fieldsMissingLabel,
  normalizeFieldKey,
  removeSchemaField,
  restoreSchemaField,
  takeSchemaFieldNode, sampleLinkExpired
} from "@/lib/schema-utils";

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

describe("takeSchemaFieldNode and restoreSchemaField", () => {
  const schema = {
    type: "object",
    properties: {
      first_name: { type: "string", description: "First name", title: "First name" },
      middle_name: { type: "string", description: "Middle name", maxLength: 40 },
    },
    required: ["middle_name"],
  };
  const middle = { ...createField(), key: "middle_name", required: true };

  it("copies a field's entry without changing the schema", () => {
    const before = JSON.stringify(schema);

    const node = takeSchemaFieldNode(schema, middle);

    expect(node).toEqual({ type: "string", description: "Middle name", maxLength: 40 });
    expect(JSON.stringify(schema)).toBe(before);
  });

  it("returns null for a field with no entry or no key", () => {
    expect(takeSchemaFieldNode(schema, { ...createField(), key: "suffix" })).toBeNull();
    expect(takeSchemaFieldNode(schema, { ...createField(), key: "  " })).toBeNull();
  });

  it("puts a removed entry back, with its required flag", () => {
    const node = takeSchemaFieldNode(schema, middle)!;
    const removed = removeSchemaField(schema, middle);
    expect((removed.properties as Record<string, unknown>).middle_name).toBeUndefined();
    expect(removed.required).toBeUndefined();

    const restored = restoreSchemaField(removed, middle, node);

    expect((restored.properties as Record<string, unknown>).middle_name).toEqual(node);
    expect(restored.required).toEqual(["middle_name"]);
    expect((removed.properties as Record<string, unknown>).middle_name).toBeUndefined();
  });
});

describe("sampleLinkExpired", () => {
  const now = 1_000_000;

  it("is false with no expiry time", () => {
    expect(sampleLinkExpired(undefined, now)).toBe(false);
  });

  it("is false while more than half a minute is left", () => {
    expect(sampleLinkExpired(now + 30_001, now)).toBe(false);
  });

  it("is true within the last half minute, and after", () => {
    expect(sampleLinkExpired(now + 30_000, now)).toBe(true);
    expect(sampleLinkExpired(now - 1, now)).toBe(true);
  });
});
