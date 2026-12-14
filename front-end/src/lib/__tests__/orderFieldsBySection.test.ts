import { describe, expect, it } from "vitest";

import { createField, orderFieldsBySection, preparePayload, createEmptyPayload } from "@/lib/schema-utils";
import type { ExtractionSchemaField } from "@/types/extractionSchema";

function field(id: string, sectionId: string | null): ExtractionSchemaField {
  return { ...createField(), id, key: id, section_id: sectionId, section_title: sectionId };
}

describe("orderFieldsBySection", () => {
  it("puts fields in the order the builder shows them", () => {
    const fields = [field("a1", "a"), field("loose", null), field("b1", "b"), field("a2", "a")];

    expect(orderFieldsBySection(fields).map((f) => f.id)).toEqual(["loose", "a1", "a2", "b1"]);
  });

  it("returns the same array when it is already in order", () => {
    const fields = [field("loose", null), field("a1", "a"), field("a2", "a")];

    expect(orderFieldsBySection(fields)).toBe(fields);
  });

  it("saves the fields in display order", () => {
    const payload = preparePayload({
      ...createEmptyPayload(),
      name: "Report Card",
      fields_json: [field("a1", "a"), field("b1", "b"), field("a2", "a")],
    });

    expect(payload.fields_json.map((f) => f.id)).toEqual(["a1", "a2", "b1"]);
  });
});
