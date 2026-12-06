import { render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import SchemaBuilderView from "../SchemaBuilderView";
import { mergeGroupSuggestions } from "@/lib/schema-utils";

type BuilderProps = ComponentProps<typeof SchemaBuilderView>;

function baseProps(overrides: Record<string, unknown> = {}) {
  return {
    formState: {
      name: "Admission",
      status: "draft",
      fields_json: [],
      schema_json: {},
      document_type_id: null,
    },
    documentTypes: [],
    selectedSchemaId: null,
    isSaving: false,
    isGenerating: false,
    isActionPending: false,
    formError: "",
    generateError: "",
    maximized: false,
    onToggleMaximize: vi.fn(),
    onFormStatePatch: vi.fn(),
    onDocumentTypeChange: vi.fn(),
    onSave: vi.fn(),
    onGenerate: vi.fn(),
    onAutoGenerate: vi.fn(),
    onAddField: vi.fn(),
    onAddSection: vi.fn(),
    onFieldUpdate: vi.fn(),
    onRemoveField: vi.fn(),
    ...overrides,
  } as unknown as BuilderProps;
}

describe("SchemaBuilderView generation error", () => {
  it("shows a neutral heading with the server's message underneath", () => {
    render(<SchemaBuilderView {...baseProps({ generateError: "Gemini quota exceeded" })} />);

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Schema generation failed.");
    expect(alert).toHaveTextContent("Gemini quota exceeded");
  });

  it("shows no banner when there is no generation error", () => {
    render(<SchemaBuilderView {...baseProps()} />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("mergeGroupSuggestions", () => {
  it("adds a group typed on an unsaved field to the saved groups, once and sorted", () => {
    const merged = mergeGroupSuggestions(
      ["Academic"],
      [
        { analytics_group: "Demographics" },
        { analytics_group: "Demographics" },
        { analytics_group: null },
        { analytics_group: "   " },
      ],
    );
    expect(merged).toEqual(["Academic", "Demographics"]);
  });

  it("treats a group with stray spaces as the same group", () => {
    expect(
      mergeGroupSuggestions(["Demographics"], [{ analytics_group: "Demographics " }, { analytics_group: " Demographics" }]),
    ).toEqual(["Demographics"]);
  });

  it("returns the saved groups when no field has one", () => {
    expect(mergeGroupSuggestions(["Demographics"], [{ analytics_group: null }])).toEqual(["Demographics"]);
  });
});
