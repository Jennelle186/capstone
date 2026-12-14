import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeAll, describe, expect, it, vi } from "vitest";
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

    expect(screen.getByRole("alert")).toHaveTextContent("Add field");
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

  it("shows a saved schema's sample, which has no storage key in the form", () => {
    render(
      <SchemaBuilderView
        {...baseProps({
          formState: { name: "Admission", status: "active", fields_json: [], schema_json: {}, document_type_id: null, source_file_name: "admission.pdf" },
          samplePreview: { url: "https://signed.example/saved", error: "", loading: false },
        })}
      />,
    );

    expect(screen.getByTitle("Sample preview of admission.pdf")).toHaveAttribute("src", "https://signed.example/saved");
  });

  it("asks for a new link when it is shown with one that has run out", () => {
    const onRefresh = vi.fn();
    render(
      <SchemaBuilderView
        {...withSample({
          samplePreview: { url: "https://signed.example/old", error: "", loading: false, expiresAt: Date.now() - 1000 },
          onRefreshSamplePreview: onRefresh,
        })}
      />,
    );

    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it("does not ask for a new link while the current one is still good, even across renders", () => {
    const onRefresh = vi.fn();
    const props = withSample({
      samplePreview: { url: "https://signed.example/ok", error: "", loading: false, expiresAt: Date.now() + 10 * 60_000 },
      onRefreshSamplePreview: onRefresh,
    });
    const { rerender } = render(<SchemaBuilderView {...props} />);
    // The page passes a new refresh function on every render.
    rerender(<SchemaBuilderView {...props} onRefreshSamplePreview={() => onRefresh()} />);

    expect(onRefresh).not.toHaveBeenCalled();
  });

  it("asks once for a new link when an image sample fails, and again only after an image has loaded", () => {
    const onRefresh = vi.fn();
    const formState = { name: "A", status: "draft", fields_json: [], schema_json: {}, document_type_id: null, sample_file_key: "k", source_file_name: "scan.png" };
    const { rerender } = render(
      <SchemaBuilderView
        {...withSample({ formState, samplePreview: { url: "https://signed.example/one", error: "", loading: false }, onRefreshSamplePreview: onRefresh })}
      />,
    );
    const image = () => screen.getByRole("img", { name: "Sample preview of scan.png" });

    fireEvent.error(image());
    expect(onRefresh).toHaveBeenCalledTimes(1);

    rerender(
      <SchemaBuilderView
        {...withSample({ formState, samplePreview: { url: "https://signed.example/two", error: "", loading: false }, onRefreshSamplePreview: onRefresh })}
      />,
    );
    fireEvent.error(image());
    expect(onRefresh).toHaveBeenCalledTimes(1);

    fireEvent.load(image());
    fireEvent.error(image());
    expect(onRefresh).toHaveBeenCalledTimes(2);
  });

  it("is hidden when there is no sample", () => {
    render(<SchemaBuilderView {...baseProps()} />);

    expect(screen.queryByRole("heading", { name: "Sample preview" })).toBeNull();
  });

  it("folds away from a button in its heading, and keeps the loaded sample while folded", () => {
    render(<SchemaBuilderView {...withSample({ samplePreview: { url: "https://signed.example/form", error: "", loading: false } })} />);
    const toggle = within(screen.getByRole("heading", { name: "Sample preview" })).getByRole("button", { name: "Sample preview" });
    const frame = screen.getByTitle("Sample preview of form.pdf");
    const body = document.getElementById(toggle.getAttribute("aria-controls") ?? "");

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(body).toContainElement(frame);
    expect(body).toBeVisible();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(body).not.toBeVisible();
    // Hidden, not removed, so the PDF does not reload when it is opened again.
    expect(screen.getByTitle("Sample preview of form.pdf")).toBe(frame);
    expect(screen.getByText("form.pdf")).toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(body).toBeVisible();
  });

  it("says the sample could not be loaded in its header line while folded", () => {
    render(
      <SchemaBuilderView
        {...withSample({ samplePreview: { url: null, error: "The sample file is no longer stored.", loading: false } })}
      />,
    );
    expect(screen.queryByText("Couldn't load the sample")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Sample preview" }));

    expect(screen.getByText("Couldn't load the sample")).toBeInTheDocument();
  });

  it("stays folded when another schema's sample is opened", () => {
    const props = withSample({ samplePreview: { url: "https://signed.example/form", error: "", loading: false } });
    const { rerender } = render(<SchemaBuilderView {...props} />);
    fireEvent.click(screen.getByRole("button", { name: "Sample preview" }));

    rerender(
      <SchemaBuilderView
        {...props}
        formState={{ ...props.formState, sample_file_key: "admin-samples/xyz/cet.pdf", source_file_name: "cet.pdf" }}
        samplePreview={{ url: "https://signed.example/cet", error: "", loading: false }}
      />,
    );

    expect(screen.getByRole("button", { name: "Sample preview" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("cet.pdf")).toBeInTheDocument();
  });
});

describe("SchemaBuilderView unsaved changes, sections and empty state", () => {
  // Radix Select relies on pointer-capture and scroll APIs that jsdom does not implement.
  beforeAll(() => {
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = () => {};
    Element.prototype.releasePointerCapture = () => {};
    Element.prototype.scrollIntoView = () => {};
  });

  const sectionFields = [
    { id: "f1", key: "Full name", type: "string", description: "", required: false, section_id: "personal", section_title: "Personal data" },
    { id: "f2", key: "Birth date", type: "string", description: "", required: false, section_id: "personal", section_title: "Personal data" },
  ];

  it("shows Unsaved changes beside Save only when there are unsaved edits", () => {
    const { rerender } = render(<SchemaBuilderView {...baseProps()} />);
    expect(screen.queryByText("Unsaved changes")).toBeNull();

    rerender(<SchemaBuilderView {...baseProps({ isDirty: true })} />);
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
  });

  it("uses the plain titles for the two cards", () => {
    render(<SchemaBuilderView {...baseProps()} />);
    expect(screen.getByText("Schema details")).toBeInTheDocument();
    expect(screen.getByText("Fields")).toBeInTheDocument();
    expect(screen.getByText("The values the system reads from each file")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add field" })).toBeInTheDocument();
  });

  it("offers an empty state with buttons when there are no fields", () => {
    const props = baseProps();
    render(<SchemaBuilderView {...props} />);

    expect(screen.getByText("No fields yet")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add first field" }));
    fireEvent.click(screen.getByRole("button", { name: "Add section" }));

    expect(props.onAddField).toHaveBeenCalledWith();
    expect(props.onAddSection).toHaveBeenCalledWith();
  });

  it("collapses a section from a keyboard-reachable button that reports its state", () => {
    render(
      <SchemaBuilderView
        {...baseProps({ formState: { name: "Admission", status: "draft", fields_json: sectionFields, schema_json: {}, document_type_id: null } })}
      />,
    );
    const toggle = screen.getByRole("button", { expanded: true });
    expect(toggle).toHaveAccessibleName("Personal data, 2 fields");
    const controlled = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    expect(controlled).not.toBeNull();
    expect(controlled).toContainElement(screen.getByDisplayValue("Full name"));
    expect(screen.getByDisplayValue("Full name")).toBeInTheDocument();

    fireEvent.click(toggle);

    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByDisplayValue("Full name")).toBeNull();
  });

  it("points each section toggle at its own fields, even when the section id has spaces", () => {
    // Section ids come from the AI as free text. A space must not end up in aria-controls.
    const fields = [
      { id: "a1", key: "Full name", type: "string", description: "", required: false, section_id: "personal data", section_title: "Personal data" },
      { id: "b1", key: "School", type: "string", description: "", required: false, section_id: "school info", section_title: "School info" },
    ];
    render(<SchemaBuilderView {...baseProps({ formState: { name: "Admission", status: "draft", fields_json: fields, schema_json: {}, document_type_id: null } })} />);

    const personal = screen.getByRole("button", { name: "Personal data, 1 field" });
    const school = screen.getByRole("button", { name: "School info, 1 field" });
    const personalId = personal.getAttribute("aria-controls") ?? "";
    const schoolId = school.getAttribute("aria-controls") ?? "";

    expect(personalId).not.toMatch(/\s/);
    expect(personalId).not.toBe(schoolId);
    expect(document.getElementById(personalId)).toContainElement(screen.getByDisplayValue("Full name"));
    expect(document.getElementById(schoolId)).toContainElement(screen.getByDisplayValue("School"));
  });

  it("names the section lock button and locks every field in the section", () => {
    const props = baseProps({ formState: { name: "Admission", status: "draft", fields_json: sectionFields, schema_json: {}, document_type_id: null } });
    render(<SchemaBuilderView {...props} />);

    const lock = screen.getByRole("button", { name: "Lock all fields in Personal data for students" });
    expect(lock).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(lock);

    expect(props.onFieldUpdate).toHaveBeenCalledWith("f1", { readOnly: true });
    expect(props.onFieldUpdate).toHaveBeenCalledWith("f2", { readOnly: true });
  });

  it("keeps Add Field and Add Section in the page between fields, so the keyboard can reach them", () => {
    render(
      <SchemaBuilderView
        {...baseProps({ formState: { name: "Admission", status: "draft", fields_json: sectionFields, schema_json: {}, document_type_id: null } })}
      />,
    );

    // One insert gap after each field, plus one at the end.
    expect(screen.getAllByRole("button", { name: "Add Field" })).toHaveLength(3);
    expect(screen.getAllByRole("button", { name: "Add Section" })).toHaveLength(3);
  });

  it("asks a new schema to choose a document type, with no legacy option", async () => {
    const user = userEvent.setup();
    render(<SchemaBuilderView {...baseProps({ documentTypes: [{ id: "dt-1", name: "Admission Form", status: "active" }] })} />);

    const trigger = screen.getByLabelText("Document Type");
    expect(trigger).toHaveTextContent("Choose a document type");
    await user.click(trigger);

    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByRole("option", { name: "Admission Form" })).toBeInTheDocument();
    expect(within(listbox).queryByRole("option", { name: /No document type/ })).toBeNull();
    expect(within(listbox).queryByRole("option", { name: /Legacy/ })).toBeNull();
  });

  it("shows the column names once per section, and hides them when the section is collapsed", () => {
    render(
      <SchemaBuilderView
        {...baseProps({ formState: { name: "Admission", status: "draft", fields_json: sectionFields, schema_json: {}, document_type_id: null } })}
      />,
    );
    // Two fields, one header: the names are not repeated inside each row.
    expect(screen.getAllByText("What the AI should look for")).toHaveLength(1);
    expect(screen.getByLabelText("What the AI should look for, field 1")).toBeInTheDocument();
    expect(screen.getByLabelText("What the AI should look for, field 2")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { expanded: true }));

    expect(screen.queryByText("What the AI should look for")).toBeNull();
  });

  it("shows the column names above fields that are not in a section", () => {
    const loose = sectionFields.map((f) => ({ ...f, section_id: null, section_title: null }));
    render(
      <SchemaBuilderView
        {...baseProps({ formState: { name: "Admission", status: "draft", fields_json: loose, schema_json: {}, document_type_id: null } })}
      />,
    );

    expect(screen.getAllByText("Label Name")).toHaveLength(1);
  });

  it("keeps No document type selectable for a saved schema that already has none", () => {
    render(<SchemaBuilderView {...baseProps({ allowNoDocumentType: true })} />);

    expect(screen.getByLabelText("Document Type")).toHaveTextContent("No document type (older schema)");
  });
});

describe("SchemaBuilderView Add field", () => {
  const field = (id: string, section: string | null, key = id) => ({
    id,
    key,
    type: "string" as const,
    description: "",
    required: false,
    section_id: section,
    section_title: section ? section.toUpperCase() : null,
  });

  function setup() {
    const fields = [field("a1", "a", "Full name"), field("b1", "b", "Remarks")];
    const added = field("new-field", "b", "");
    const props = baseProps({
      formState: { name: "Admission", status: "draft", fields_json: fields, schema_json: {}, document_type_id: null },
    });
    const view = render(<SchemaBuilderView {...props} />);
    // The page adds the field to the end of the last section, as ExtractionSchemasPage.addField does.
    (props.onAddField as ReturnType<typeof vi.fn>).mockImplementation(() => {
      view.rerender(
        <SchemaBuilderView
          {...props}
          formState={{ ...props.formState, fields_json: [...fields, added] }}
        />,
      );
    });
    return { props, view };
  }

  it("opens the collapsed section the new field is in and focuses its Label Name", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /^B, 1 field/ }));
    expect(screen.getByRole("button", { name: /^B, 1 field/ })).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(screen.getByRole("button", { name: "Add field" }));

    expect(screen.getByRole("button", { name: /^B, 2 fields/ })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByLabelText("Label Name for field 3")).toHaveFocus();
  });

  it("scrolls the new field into view", () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      setup();
      fireEvent.click(screen.getByRole("button", { name: "Add field" }));
      expect(scroll).toHaveBeenCalled();
      expect(scroll.mock.contexts.at(-1)).toBe(screen.getByLabelText("Label Name for field 3"));
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it("does not move focus when the fields change without Add field", () => {
    const { props, view } = setup();
    const before = document.activeElement;

    // A generation or Undo changes the fields without the builder's Add field.
    view.rerender(
      <SchemaBuilderView
        {...props}
        formState={{ ...props.formState, fields_json: [...props.formState.fields_json, field("other", null, "")] }}
      />,
    );

    expect(document.activeElement).toBe(before);
  });

  it("does not move focus on a later change when Add field added nothing", async () => {
    const { props, view } = setup();
    // The page refused the add, for example while read-only.
    (props.onAddField as ReturnType<typeof vi.fn>).mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Add field" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const before = document.activeElement;

    // Later, an Undo restores one field.
    view.rerender(
      <SchemaBuilderView
        {...props}
        formState={{ ...props.formState, fields_json: [...props.formState.fields_json, field("restored", "b", "")] }}
      />,
    );

    expect(document.activeElement).toBe(before);
  });
});
