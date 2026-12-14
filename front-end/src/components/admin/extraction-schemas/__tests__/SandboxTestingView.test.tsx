import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

import SandboxTestingView from "@/components/admin/extraction-schemas/SandboxTestingView";
import type { SandboxExtractionResponse } from "@/types/extractionSchema";

function response(overrides: { detectedId?: string | null; schemaTypeId?: string | null } = {}): SandboxExtractionResponse {
  const { detectedId = "type-birth", schemaTypeId = "type-report" } = overrides;
  return {
    classification: {
      document_type_id: detectedId,
      document_type_name: detectedId ? "PSA Birth Certificate" : "",
      document_type_code: detectedId ? "PSA_BIRTH" : "",
      confidence: 0.98,
      reasoning: "",
    },
    schema_info: {
      id: "schema-1",
      name: "Report Card v1",
      source: "open",
      document_type_id: schemaTypeId,
      document_type_name: schemaTypeId === "type-report" ? "Report Card" : schemaTypeId ? "PSA Birth Certificate" : "",
    },
    fields: [{ key: "days_present", label: "Days present", type: "number", value: "", confidence: 0.2 }],
  };
}

function renderWith(sandboxResponse: SandboxExtractionResponse) {
  render(
    <SandboxTestingView
      sampleFiles={[]}
      samplePreviewUrls={[]}
      currentPageIndex={0}
      isExtracting={false}
      sandboxResponse={sandboxResponse}
      maximized={false}
      onToggleMaximize={vi.fn()}
      onPageChange={vi.fn()}
      onSampleFilesChange={vi.fn()}
      onClearSampleFiles={vi.fn()}
      onRemoveFileAt={vi.fn()}
      onRunExtraction={vi.fn()}
    />,
  );
}

describe("SandboxTestingView document type warning", () => {
  it("warns when the file was classified as a different type than the schema is for", () => {
    renderWith(response());

    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain("This file looks like a PSA Birth Certificate");
    expect(alert.textContent).toContain("the schema tested is for Report Card");
    // The results are still shown.
    expect(screen.getByText("Days present")).toBeTruthy();
  });

  it("does not warn when the types match", () => {
    renderWith(response({ schemaTypeId: "type-birth" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not warn when the open schema has no document type yet", () => {
    renderWith(response({ schemaTypeId: null }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("does not warn when the file could not be classified", () => {
    renderWith(response({ detectedId: null }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("SandboxTestingView failed requests", () => {
  it("says extraction failed instead of showing an empty result", () => {
    renderWith({ ...response({ schemaTypeId: "type-birth" }), fields: [], extraction_failed: true });

    expect(screen.getByRole("alert").textContent).toContain("Extraction failed");
    expect(screen.queryByText("No fields were extracted from the document.")).toBeNull();
  });

  it("says classification failed, not that the type was inconclusive", () => {
    const failed = response({ detectedId: null, schemaTypeId: "type-report" });
    renderWith({ ...failed, classification: { ...failed.classification, failed: true } });

    expect(screen.getByText("Classification Failed")).toBeTruthy();
    expect(screen.queryByText("Classification Inconclusive")).toBeNull();
    // The open schema's results are still shown.
    expect(screen.getByText("Days present")).toBeTruthy();
  });

  it("explains that no schema was used when classification failed for a blank draft", () => {
    const failed = response({ detectedId: null });
    renderWith({ ...failed, classification: { ...failed.classification, failed: true }, schema_info: null, fields: [] });

    expect(screen.getByText(/No schema was used because the file could not be classified/)).toBeTruthy();
  });

  it("still shows an inconclusive classification as before when the request worked", () => {
    renderWith({ ...response({ detectedId: null }), fields: [] });

    expect(screen.getByText("Classification Inconclusive")).toBeTruthy();
    expect(screen.getByText("No fields were extracted from the document.")).toBeTruthy();
  });
});

