import { fireEvent, render, screen } from "@testing-library/react";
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

describe("SchemaBuilderView accessibility and upload", () => {
  it("links each core property label to its control", () => {
    render(<SchemaBuilderView {...baseProps()} />);

    expect(screen.getByLabelText("Schema Display Name")).toHaveValue("Admission");
    expect(screen.getByLabelText("Version")).toBeInTheDocument();
    expect(screen.getByLabelText("Effective Date")).toBeInTheDocument();
    expect(screen.getByLabelText("Description")).toBeInTheDocument();
    expect(screen.getByLabelText(/Generation Prompt/)).toBeInTheDocument();
  });

  it("the drop zone can be reached and opened from the keyboard", () => {
    render(<SchemaBuilderView {...baseProps()} />);
    const zone = screen.getByRole("button", { name: "Choose a sample file to generate schema fields" });
    const input = zone.querySelector('input[type="file"]') as HTMLInputElement;
    const clickSpy = vi.spyOn(input, "click").mockImplementation(() => {});

    expect(zone).toHaveAttribute("tabindex", "0");
    fireEvent.keyDown(zone, { key: "Enter" });
    fireEvent.keyDown(zone, { key: " " });

    expect(clickSpy).toHaveBeenCalledTimes(2);
  });

  it("the banner tells the admin what to try next", () => {
    render(<SchemaBuilderView {...baseProps({ generateError: "Gemini failed." })} />);

    expect(screen.getByRole("alert")).toHaveTextContent("Add Field Row");
  });
});

describe("SchemaBuilderView sample preview", () => {
  function withSample(overrides: Record<string, unknown>) {
    return baseProps({
      formState: {
        name: "Admission",
        status: "draft",
        fields_json: [],
        schema_json: {},
        document_type_id: null,
        sample_file_key: "admin-samples/abc/form.pdf",
        source_file_name: "form.pdf",
      },
      ...overrides,
    });
  }

  it("shows a PDF sample in a frame", () => {
    render(<SchemaBuilderView {...withSample({ samplePreview: { url: "https://signed.example/form", error: "", loading: false } })} />);

    expect(screen.getByRole("heading", { name: "Sample preview" })).toBeInTheDocument();
    expect(screen.getByTitle("Sample preview of form.pdf")).toHaveAttribute("src", "https://signed.example/form");
  });

  it("shows a PNG or JPG sample as an image", () => {
    render(
      <SchemaBuilderView
        {...withSample({
          formState: { name: "A", status: "draft", fields_json: [], schema_json: {}, document_type_id: null, sample_file_key: "k", source_file_name: "scan.png" },
          samplePreview: { url: "https://signed.example/scan", error: "", loading: false },
        })}
      />,
    );

    expect(screen.getByRole("img", { name: "Sample preview of scan.png" })).toHaveAttribute("src", "https://signed.example/scan");
  });

  it("shows the error with a try-again button that asks for a new link", async () => {
    const onRefresh = vi.fn();
    render(
      <SchemaBuilderView
        {...withSample({
          samplePreview: { url: null, error: "The sample file is no longer stored.", loading: false },
          onRefreshSamplePreview: onRefresh,
        })}
      />,
    );

    expect(screen.getByText("The sample file is no longer stored.")).toBeInTheDocument();
    const { default: userEvent } = await import("@testing-library/user-event");
    await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("is hidden when there is no sample", () => {
    render(<SchemaBuilderView {...baseProps()} />);

    expect(screen.queryByRole("heading", { name: "Sample preview" })).toBeNull();
  });
});
