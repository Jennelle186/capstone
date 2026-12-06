import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import SchemaSidebar from "@/components/admin/extraction-schemas/SchemaSidebar";
import type { ExtractionSchemaRecord } from "@/types/extractionSchema";

function schema(overrides: Partial<ExtractionSchemaRecord> = {}): ExtractionSchemaRecord {
  return {
    id: "schema-1",
    name: "Admission Form",
    version_label: "v1",
    effective_date: null,
    description: null,
    schema_json: {},
    fields_json: [],
    document_type_id: null,
    status: "draft",
    source_file_name: "admission-form.pdf",
    generation_prompt: null,
    has_sample: true,
    sample_content_type: "application/pdf",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function renderSidebar(
  schemas: ExtractionSchemaRecord[],
  requestSampleUrl = vi.fn(async () => ({ url: "https://signed.example/sample", expires_in: 900 })),
) {
  const onSchemaSelect = vi.fn();
  render(
    <SchemaSidebar
      schemas={schemas}
      selectedSchemaId={null}
      onSchemaSelect={onSchemaSelect}
      onActivate={vi.fn()}
      onArchive={vi.fn()}
      onNewSchema={vi.fn()}
      isActionPending={false}
      requestSampleUrl={requestSampleUrl}
    />,
  );
  return { onSchemaSelect, requestSampleUrl };
}

describe("SchemaSidebar sample preview", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the preview button only on schemas that have a sample", () => {
    renderSidebar([schema(), schema({ id: "schema-2", name: "Blank Form", has_sample: false })]);

    expect(screen.getByRole("button", { name: "Preview sample for Admission Form" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Preview sample for Blank Form" })).toBeNull();
  });

  it("opens the sample in a frame for a PDF, requesting the link for that schema", async () => {
    const { requestSampleUrl } = renderSidebar([schema()]);

    fireEvent.click(screen.getByRole("button", { name: "Preview sample for Admission Form" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Sample for Admission Form")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByTitle("Sample for Admission Form")).toHaveAttribute("src", "https://signed.example/sample"),
    );
    expect(requestSampleUrl).toHaveBeenCalledWith("schema-1");
  });

  it("shows an image sample as an image", async () => {
    renderSidebar([schema({ sample_content_type: "image/png", source_file_name: "scan.png" })]);

    fireEvent.click(screen.getByRole("button", { name: "Preview sample for Admission Form" }));

    expect(await screen.findByRole("img", { name: "Sample for Admission Form" })).toHaveAttribute(
      "src",
      "https://signed.example/sample",
    );
  });

  it("shows the reason when the sample cannot be loaded", async () => {
    renderSidebar([schema()], vi.fn(async () => { throw new Error("The sample file is no longer stored."); }));

    fireEvent.click(screen.getByRole("button", { name: "Preview sample for Admission Form" }));

    expect(await screen.findByText("The sample file is no longer stored.")).toBeInTheDocument();
  });

  it("opening the preview does not also select the schema", () => {
    const { onSchemaSelect } = renderSidebar([schema()]);

    fireEvent.click(screen.getByRole("button", { name: "Preview sample for Admission Form" }));

    expect(onSchemaSelect).not.toHaveBeenCalled();
  });

  it("asks for a new link before the current one expires, and shows it", async () => {
    vi.useFakeTimers();
    const requestSampleUrl = vi
      .fn()
      .mockResolvedValueOnce({ url: "https://signed.example/first", expires_in: 120 })
      .mockResolvedValueOnce({ url: "https://signed.example/second", expires_in: 120 });
    renderSidebar([schema()], requestSampleUrl);

    fireEvent.click(screen.getByRole("button", { name: "Preview sample for Admission Form" }));
    await act(async () => {});
    expect(screen.getByTitle("Sample for Admission Form")).toHaveAttribute("src", "https://signed.example/first");

    // 120 seconds minus the 60-second margin: the refresh comes at 60 seconds.
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    await act(async () => {});

    expect(requestSampleUrl).toHaveBeenCalledTimes(2);
    expect(screen.getByTitle("Sample for Admission Form")).toHaveAttribute("src", "https://signed.example/second");
  });

  it("stops refreshing once the dialog is closed", async () => {
    vi.useFakeTimers();
    const requestSampleUrl = vi.fn(async () => ({ url: "https://signed.example/sample", expires_in: 120 }));
    renderSidebar([schema()], requestSampleUrl);

    fireEvent.click(screen.getByRole("button", { name: "Preview sample for Admission Form" }));
    await act(async () => {});
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await act(async () => {});

    await act(async () => {
      vi.advanceTimersByTime(10 * 60_000);
    });

    expect(requestSampleUrl).toHaveBeenCalledTimes(1);
  });
});
