import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/admin/extraction-schemas/SchemaSidebar", () => ({ default: () => null }));
vi.mock("@/components/admin/extraction-schemas/SchemaBuilderView", () => ({
    default: () => <div>builder view</div>,
}));
vi.mock("@/components/admin/extraction-schemas/SandboxTestingView", () => ({
    default: () => <div>sandbox view</div>,
}));

import ExtractionLayout from "@/components/admin/extraction-schemas/ExtractionLayout";

function renderLayout(onClearGenerateError: () => void) {
    // Only the props the layout reads matter here. The child views are stubbed above.
    const props = {
        schemas: [],
        documentTypes: [],
        selectedSchemaId: null,
        formState: {},
        sampleFiles: [],
        samplePreviewUrls: [],
        currentPageIndex: 0,
        isSaving: false,
        isGenerating: false,
        isActionPending: false,
        formError: "",
        generateError: "Gemini failed.",
        onSchemaSelect: vi.fn(),
        onFieldUpdate: vi.fn(),
        onRemoveField: vi.fn(),
        onAddField: vi.fn(),
        onAddSection: vi.fn(),
        onFormStatePatch: vi.fn(),
        onDocumentTypeChange: vi.fn(),
        onSave: vi.fn(),
        onGenerate: vi.fn(),
        onAutoGenerate: vi.fn(),
        onActivate: vi.fn(),
        onArchive: vi.fn(),
        onClearSampleFiles: vi.fn(),
        onPageChange: vi.fn(),
        onRemoveFileAt: vi.fn(),
        onSampleFilesChange: vi.fn(),
        onNewSchema: vi.fn(),
        onClearGenerateError,
    } as unknown as Parameters<typeof ExtractionLayout>[0];
    render(<ExtractionLayout {...props} />);
}

describe("ExtractionLayout tab switching and the generation banner", () => {
    it("a repeat click on the open Schema Builder keeps the generation error", () => {
        const clear = vi.fn();
        renderLayout(clear);

        fireEvent.click(screen.getByRole("button", { name: "Schema Builder" }));

        expect(clear).not.toHaveBeenCalled();
        expect(screen.getByText("builder view")).toBeTruthy();
    });

    it("leaving the Schema Builder for Live File Testing clears the error, and returning does not", () => {
        const clear = vi.fn();
        renderLayout(clear);

        fireEvent.click(screen.getByRole("button", { name: /Live File Testing/ }));
        expect(clear).toHaveBeenCalledTimes(1);

        fireEvent.click(screen.getByRole("button", { name: "Schema Builder" }));
        expect(clear).toHaveBeenCalledTimes(1);
        expect(screen.getByText("builder view")).toBeTruthy();
    });
});
