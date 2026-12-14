import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { toast } from "sonner";
import { createMemoryRouter, RouterProvider } from "react-router";
import { StrictMode, type ComponentProps } from "react";
import type ExtractionLayout from "@/components/admin/extraction-schemas/ExtractionLayout";

/**
 * The props the page passes to the builder layout, which the mock below captures. The layout types its handlers
 * loosely (they return void, and some are optional), but the page always passes these, and its handlers are async,
 * so a test can wait for them.
 */
type LayoutProps = Omit<
    ComponentProps<typeof ExtractionLayout>,
    "onSave" | "onAutoGenerate" | "onActivate" | "onArchive" | "samplePreview" | "onRefreshSamplePreview" | "onClearGenerateError"
> & {
    onSave: () => Promise<void>;
    onAutoGenerate: (files: File[]) => Promise<void>;
    onActivate: (schemaId: string) => Promise<void>;
    onArchive: (schemaId: string) => Promise<void>;
    samplePreview: SamplePreviewState;
    onRefreshSamplePreview: () => void;
    onClearGenerateError: () => void;
};

import type { SamplePreviewState } from "@/types/extractionSchema";
import type { TourStartRequest } from "@/types/tutorial";
import { createField } from "@/lib/schema-utils";

const hoisted = vi.hoisted(() => ({
    latestProps: null as null | LayoutProps,
    fetchMock: null as null | Mock<(path: string, token: string, init?: RequestInit) => Promise<unknown>>,
    useRealBlocker: false,
}));

vi.mock("@clerk/clerk-react", () => ({
    useAuth: () => ({
        getToken: async () => "test-token",
        isLoaded: true,
        isSignedIn: true,
    }),
}));

vi.mock("@/lib/api", () => ({
    fetchWithClerkAuth: (path: string, token: string, init?: RequestInit) => hoisted.fetchMock!(path, token, init),
}));

vi.mock("react-router", async (importOriginal) => {
    const actual = await importOriginal<typeof import("react-router")>();
    return {
        ...actual,
        useSearchParams: () => [new URLSearchParams(), vi.fn()],
        // Most tests render the page without a router, where the real useBlocker throws. Those get an
        // unblocked stub. Tests that render inside a memory router set useRealBlocker.
        useBlocker: (...args: Parameters<typeof actual.useBlocker>) =>
            hoisted.useRealBlocker
                ? actual.useBlocker(...args)
                : { state: "unblocked", proceed: undefined, reset: undefined, location: undefined },
    };
});

vi.mock("sonner", () => ({
    // toast is also called on its own, for the "Removed" message with Undo.
    toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }),
}));

vi.mock("@/components/admin/extraction-schemas/ExtractionLayout", () => ({
    default: (props: LayoutProps) => {
        hoisted.latestProps = props;
        return null;
    },
}));

import ExtractionSchemasPage from "../ExtractionSchemasPage";

function jsonResponse(data: unknown) {
    return { ok: true, status: 200, json: async () => data };
}

function activeSchemaRecord() {
    const field = { ...createField(), id: "field-units", key: "units_taken", label: "Units taken" };
    return {
        id: "schema-admission",
        name: "Admission Schema",
        version_label: "1",
        effective_date: null,
        description: null,
        schema_json: { type: "object", properties: {} },
        fields_json: [field],
        document_type_id: null,
        status: "active",
        source_file_name: null,
        generation_prompt: null,
    };
}

function setupFetch(schemas: unknown[]) {
    hoisted.fetchMock = vi.fn(async (path: string) => {
        if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse(schemas);
        if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
        if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
        return jsonResponse({});
    });
}

/** Calls that write (anything other than GET). fetchWithClerkAuth is called as (path, token, init). */
function writeCalls() {
    return hoisted.fetchMock!.mock.calls.filter(
        ([, , init]) => init && (init as RequestInit).method && (init as RequestInit).method !== "GET",
    );
}

function emitRequest(): TourStartRequest {
    const request: TourStartRequest = {
        moduleKey: "extraction-schemas",
        handled: false,
        proceed: vi.fn(),
    };
    act(() => {
        window.dispatchEvent(new CustomEvent("admin-tour:request-start", { detail: request }));
    });
    return request;
}

async function renderPage() {
    hoisted.latestProps = null;
    render(<ExtractionSchemasPage />);
    await waitFor(() => expect(hoisted.latestProps).not.toBeNull());
}

describe("ExtractionSchemasPage guided tour prompts", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
    });

    describe("when a saved schema is open", () => {
        beforeEach(async () => {
            setupFetch([activeSchemaRecord()]);
            await renderPage();
            await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        });

        it("asks before starting and takes over the start", () => {
            const request = emitRequest();

            expect(request.handled).toBe(true);
            expect(request.proceed).not.toHaveBeenCalled();
            const dialog = screen.getByRole("alertdialog");
            expect(within(dialog).getByText("Start the tour with a blank draft?")).toBeTruthy();
            expect(within(dialog).getByText("The schema you have open is not changed.")).toBeTruthy();
        });

        it("Cancel closes the dialog and does not start the tour", () => {
            const request = emitRequest();

            fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

            expect(request.proceed).not.toHaveBeenCalled();
            expect(screen.queryByRole("alertdialog")).toBeNull();
            expect(hoisted.latestProps?.formState.name).toBe("Admission Schema");
        });

        it("Keep my schema starts the tour without changing the open schema", () => {
            const request = emitRequest();

            fireEvent.click(screen.getByRole("button", { name: "Keep my schema" }));

            expect(request.proceed).toHaveBeenCalledTimes(1);
            expect(screen.queryByRole("alertdialog")).toBeNull();
            expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission");
            expect(hoisted.latestProps?.formState.name).toBe("Admission Schema");
        });

        it("Start with a blank draft opens a blank draft and starts the tour", () => {
            const request = emitRequest();

            fireEvent.click(screen.getByRole("button", { name: "Start with a blank draft" }));

            expect(request.proceed).toHaveBeenCalledTimes(1);
            expect(hoisted.latestProps?.selectedSchemaId).toBeNull();
            expect(hoisted.latestProps?.formState.name).toBe("Default Schema");
            expect(hoisted.latestProps?.formState.status).toBe("draft");
        });

        it("the Admission Schema on the server is never saved or activated by the tour", () => {
            emitRequest();
            fireEvent.click(screen.getByRole("button", { name: "Start with a blank draft" }));

            expect(writeCalls()).toHaveLength(0);
        });
    });

    describe("when no saved schema is open", () => {
        beforeEach(async () => {
            setupFetch([]);
            await renderPage();
        });

        it("starts straight away with no dialog", () => {
            const request = emitRequest();

            expect(request.handled).toBe(false);
            expect(screen.queryByRole("alertdialog")).toBeNull();
        });

        it("offers to remove only the fields added during the tour", async () => {
            const request = emitRequest();
            act(() => {
                window.dispatchEvent(new CustomEvent("admin-tour:start", { detail: { moduleKey: "extraction-schemas" } }));
            });
            expect(request.handled).toBe(false);

            act(() => {
                hoisted.latestProps?.onAddField();
            });
            await waitFor(() => expect(hoisted.latestProps?.formState.fields_json).toHaveLength(2));

            act(() => {
                window.dispatchEvent(new CustomEvent("admin-tour:end", { detail: { moduleKey: "extraction-schemas" } }));
            });

            const dialog = await screen.findByRole("alertdialog");
            expect(within(dialog).getByText(/Remove the 1 field added during the tour\?/)).toBeTruthy();

            fireEvent.click(within(dialog).getByRole("button", { name: "Remove them" }));

            await waitFor(() => expect(hoisted.latestProps?.formState.fields_json).toHaveLength(1));
            expect(screen.queryByRole("alertdialog")).toBeNull();
        });

        it("Keep them leaves the added field in place", async () => {
            emitRequest();
            act(() => {
                window.dispatchEvent(new CustomEvent("admin-tour:start", { detail: { moduleKey: "extraction-schemas" } }));
            });
            act(() => {
                hoisted.latestProps?.onAddField();
            });
            await waitFor(() => expect(hoisted.latestProps?.formState.fields_json).toHaveLength(2));

            act(() => {
                window.dispatchEvent(new CustomEvent("admin-tour:end", { detail: { moduleKey: "extraction-schemas" } }));
            });
            const dialog = await screen.findByRole("alertdialog");
            fireEvent.click(within(dialog).getByRole("button", { name: "Keep them" }));

            expect(screen.queryByRole("alertdialog")).toBeNull();
            expect(hoisted.latestProps?.formState.fields_json).toHaveLength(2);
        });
    });
});

describe("ExtractionSchemasPage save, activate, new and sections", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
        vi.clearAllMocks();
    });

    it("blocks saving a field with a blank label and sends no write", async () => {
        setupFetch([]);
        await renderPage();

        await act(async () => {
            await hoisted.latestProps?.onSave();
        });

        expect(hoisted.latestProps?.formError).toMatch(/needs a Label Name before saving/);
        expect(writeCalls()).toHaveLength(0);
    });

    it("blocks saving while the guide runs", async () => {
        setupFetch([]);
        await renderPage();
        act(() => {
            window.dispatchEvent(new CustomEvent("admin-tour:start", { detail: { moduleKey: "extraction-schemas" } }));
        });

        await act(async () => {
            await hoisted.latestProps?.onSave();
        });

        expect(hoisted.latestProps?.formError).toBe("Saving is turned off during the guide. Finish or skip the guide to save.");
        expect(writeCalls()).toHaveLength(0);
    });

    it("blocks activating while the guide runs and shows a toast", async () => {
        setupFetch([{ ...activeSchemaRecord(), status: "draft" }]);
        await renderPage();
        act(() => {
            window.dispatchEvent(new CustomEvent("admin-tour:start", { detail: { moduleKey: "extraction-schemas" } }));
        });

        await act(async () => {
            await hoisted.latestProps?.onActivate("schema-admission");
        });

        expect(toast.error).toHaveBeenCalledWith(
            "Activating is turned off during the guide. Finish or skip the guide first.",
        );
        expect(writeCalls()).toHaveLength(0);
    });

    it("New resets an open saved schema to a blank draft", async () => {
        setupFetch([activeSchemaRecord()]);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));

        act(() => {
            hoisted.latestProps?.onNewSchema();
        });

        expect(hoisted.latestProps?.selectedSchemaId).toBeNull();
        expect(hoisted.latestProps?.formState.name).toBe("Default Schema");
        expect(hoisted.latestProps?.formState.status).toBe("draft");
        expect(writeCalls()).toHaveLength(0);
    });

    it("Add Section asks for the name in a dialog and adds the section field", async () => {
        setupFetch([]);
        await renderPage();
        const before = hoisted.latestProps!.formState.fields_json.length;
        const promptSpy = vi.spyOn(window, "prompt");

        act(() => {
            hoisted.latestProps?.onAddSection();
        });
        const dialog = await screen.findByRole("dialog", { name: "Add a section" });
        fireEvent.change(within(dialog).getByLabelText("Section name"), { target: { value: "Enrolment load" } });
        fireEvent.click(within(dialog).getByRole("button", { name: "Add section" }));

        expect(promptSpy).not.toHaveBeenCalled();
        const fields = hoisted.latestProps!.formState.fields_json;
        expect(fields).toHaveLength(before + 1);
        const added = fields[fields.length - 1];
        expect(added.section_id).toBe("enrolment_load");
        expect(added.section_title).toBe("Enrolment load");
        expect(added.key).toBe("");
        expect(writeCalls()).toHaveLength(0);
    });

    it("Add Section with Cancel adds nothing", async () => {
        setupFetch([]);
        await renderPage();
        const before = hoisted.latestProps!.formState.fields_json.length;

        act(() => {
            hoisted.latestProps?.onAddSection();
        });
        const dialog = await screen.findByRole("dialog", { name: "Add a section" });
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

        expect(screen.queryByRole("dialog", { name: "Add a section" })).toBeNull();
        expect(hoisted.latestProps?.formState.fields_json).toHaveLength(before);
    });

    it("activating a schema demotes the previously active schema of the same document type", async () => {
        const current = { ...activeSchemaRecord(), id: "schema-old", name: "Old", status: "active" };
        const next = { ...activeSchemaRecord(), id: "schema-new", name: "New", status: "draft" };
        hoisted.fetchMock = vi.fn(async (path: string, _token: string, init?: RequestInit) => {
            if (path.endsWith("/schema-new/activate") && init?.method === "POST") {
                return jsonResponse({ ...next, status: "active" });
            }
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([current, next]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        await renderPage();

        await act(async () => {
            await hoisted.latestProps?.onActivate("schema-new");
        });

        const schemas = hoisted.latestProps!.schemas;
        expect(schemas.find((s) => s.id === "schema-new")?.status).toBe("active");
        expect(schemas.find((s) => s.id === "schema-old")?.status).toBe("draft");
        expect(writeCalls()).toHaveLength(1);
    });
});

describe("ExtractionSchemasPage guide timing and guarded writes", () => {
  beforeEach(() => {
    hoisted.latestProps = null;
    vi.clearAllMocks();
  });

  it("holds a guide request made while the schemas are loading, then asks about the open schema", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    hoisted.fetchMock = vi.fn(async (path: string) => {
      await gate;
      if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([activeSchemaRecord()]);
      if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
      if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
      return jsonResponse({});
    });
    render(<ExtractionSchemasPage />);

    const request: TourStartRequest = { moduleKey: "extraction-schemas", handled: false, proceed: vi.fn() };
    act(() => {
      window.dispatchEvent(new CustomEvent("admin-tour:request-start", { detail: request }));
    });
    expect(request.handled).toBe(true);
    expect(request.proceed).not.toHaveBeenCalled();

    await act(async () => {
      release();
    });

    expect(await screen.findByText("Start the tour with a blank draft?")).toBeTruthy();
    expect(request.proceed).not.toHaveBeenCalled();
  });

  it("blocks Archive while a guide runs, and sends no write", async () => {
    setupFetch([activeSchemaRecord()]);
    await renderPage();
    await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
    act(() => {
      window.dispatchEvent(new CustomEvent("admin-tour:start", { detail: { moduleKey: "extraction-schemas" } }));
    });

    await act(async () => {
      await hoisted.latestProps?.onArchive("schema-admission");
    });

    expect(toast.error).toHaveBeenCalledWith("Archiving is turned off during the guide. Finish or skip the guide first.");
    expect(writeCalls()).toHaveLength(0);
  });
});

describe("ExtractionSchemasPage generation order and save guard", () => {
    const generated = (fileId: string) => ({
        file_id: fileId,
        schema_json: { form_name: "Generated Form", form_control_id: "GF-1", properties: {} },
        fields_json: [],
        source_file_name: "sample.pdf",
        document_type_id: null,
        effective_date: null,
    });
    const sampleFile = () => new File(["%PDF-1.4"], "sample.pdf", { type: "application/pdf" });

    /** Routes generate calls to `onGenerate`; discard and other calls are answered as the server would. */
    function setupGenerate(onGenerate: () => Promise<unknown>) {
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path === "/api/admin/extraction-schemas/generate") return onGenerate();
            if (path.startsWith("/api/admin/extraction-schemas/samples/discard")) return jsonResponse({});
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
    }

    function discardCalls() {
        return hoisted.fetchMock!.mock.calls.filter(([path]) =>
            String(path).startsWith("/api/admin/extraction-schemas/samples/discard"),
        );
    }

    beforeEach(() => {
        hoisted.latestProps = null;
    });

    it("keeps the old sample until the new generation succeeds, then discards only the old one", async () => {
        let call = 0;
        setupGenerate(async () => jsonResponse(generated(call++ === 0 ? "sample-old" : "sample-new")));
        await renderPage();

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-old");
        expect(discardCalls()).toHaveLength(0);

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-new");
        expect(discardCalls()).toHaveLength(1);
        expect(JSON.parse((discardCalls()[0][2] as RequestInit).body as string)).toEqual({ file_id: "sample-old" });
    });

    it("keeps the old sample when the new generation fails and shows the error", async () => {
        let call = 0;
        setupGenerate(async () => {
            if (call++ === 0) return jsonResponse(generated("sample-old"));
            return { ok: false, status: 502, json: async () => ({ detail: "Gemini could not read the file." }) };
        });
        await renderPage();

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });

        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-old");
        expect(discardCalls()).toHaveLength(0);
        expect(hoisted.latestProps?.generateError).toContain("Gemini could not read the file.");
    });

    it("refuses Save while a generation is running and sends no write", async () => {
        let release: (value: unknown) => void = () => {};
        setupGenerate(() => new Promise((resolve) => (release = resolve)));
        await renderPage();

        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));

        const writesBefore = writeCalls().length;
        await act(async () => {
            await hoisted.latestProps!.onSave();
        });
        expect(writeCalls().length).toBe(writesBefore);

        await act(async () => {
            release(jsonResponse(generated("sample-new")));
            await pending;
        });
        expect(hoisted.latestProps?.isGenerating).toBe(false);
    });

    it("clears the generation error when the admin switches tabs", async () => {
        setupGenerate(async () => ({ ok: false, status: 502, json: async () => ({ detail: "Gemini failed." }) }));
        await renderPage();

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        expect(hoisted.latestProps?.generateError).toBeTruthy();

        act(() => {
            hoisted.latestProps!.onClearGenerateError();
        });
        expect(hoisted.latestProps?.generateError).toBe("");
    });
});

describe("ExtractionSchemasPage schema switches and sandbox uploads during a generation", () => {
    const generatedResponse = (fileId: string) => ({
        file_id: fileId,
        schema_json: { form_name: "Generated Form", form_control_id: "GF-2", properties: {} },
        fields_json: [],
        source_file_name: "sample.pdf",
        document_type_id: null,
        effective_date: null,
    });
    const sampleFile = () => new File(["%PDF-1.4"], "sample.pdf", { type: "application/pdf" });

    /** Holds the generate call open until `release` is called, so the test runs while a generation is in flight. */
    function setupHeldGenerate(schemas: unknown[]) {
        let release: (value: unknown) => void = () => {};
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path === "/api/admin/extraction-schemas/generate") {
                return new Promise((resolve) => (release = resolve));
            }
            if (path.startsWith("/api/admin/extraction-schemas/samples/discard")) return jsonResponse({});
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse(schemas);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        return { release: (fileId: string) => release(jsonResponse(generatedResponse(fileId))) };
    }

    function discardCalls() {
        return hoisted.fetchMock!.mock.calls.filter(([path]) =>
            String(path).startsWith("/api/admin/extraction-schemas/samples/discard"),
        );
    }

    beforeEach(() => {
        hoisted.latestProps = null;
    });

    it("refuses to switch to another schema while a generation runs, so the result stays with the open schema", async () => {
        const other = { ...activeSchemaRecord(), id: "schema-other", name: "Other Schema" };
        const { release } = setupHeldGenerate([activeSchemaRecord(), other]);
        await renderPage();
        // The first schema is opened on load.
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));

        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));

        act(() => {
            hoisted.latestProps!.onSchemaSelect("schema-other");
        });
        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission");
        expect(toast.error).toHaveBeenCalledWith("Wait for the schema generation to finish before switching schemas.");

        await act(async () => {
            release("sample-new");
            await pending;
        });
        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission");
        expect(hoisted.latestProps?.formState.name).toBe("Admission Schema");
        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-new");
    });

    it("refuses New while a generation runs", async () => {
        const { release } = setupHeldGenerate([activeSchemaRecord()]);
        await renderPage();
        act(() => {
            hoisted.latestProps!.onSchemaSelect("schema-admission");
        });
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));

        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));

        act(() => {
            hoisted.latestProps!.onNewSchema();
        });
        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission");
        expect(toast.error).toHaveBeenCalledWith("Wait for the schema generation to finish before starting a new schema.");

        await act(async () => {
            release("sample-new");
            await pending;
        });
    });

    it("does not start the guide while a generation runs", async () => {
        const { release } = setupHeldGenerate([]);
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));

        const request = emitRequest();

        expect(request.handled).toBe(true);
        expect(request.proceed).not.toHaveBeenCalled();
        expect(toast.error).toHaveBeenCalledWith("Wait for the schema generation to finish before starting the guide.");

        await act(async () => {
            release("sample-new");
            await pending;
        });
    });

    it("a Live File Testing upload keeps the generated sample and discards nothing", async () => {
        const { release } = setupHeldGenerate([]);
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([sampleFile()]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));
        await act(async () => {
            release("sample-kept");
            await pending;
        });
        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-kept");

        act(() => {
            hoisted.latestProps!.onSampleFilesChange([new File(["test"], "test.pdf", { type: "application/pdf" })]);
        });

        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-kept");
        expect(discardCalls()).toHaveLength(0);
        expect(hoisted.latestProps?.sampleFiles.map((f: File) => f.name)).toEqual(["test.pdf"]);
    });
});

describe("ExtractionSchemasPage save message and failed sandbox restore", () => {
    const generatedResponse = (fileId: string) => ({
        file_id: fileId,
        schema_json: { form_name: "Generated Form", form_control_id: "GF-3", properties: {} },
        fields_json: [],
        source_file_name: "sample.pdf",
        document_type_id: null,
        effective_date: null,
    });
    const namedFile = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });

    beforeEach(() => {
        hoisted.latestProps = null;
    });

    it("Save during a generation says why nothing was saved and sends no write", async () => {
        let release: (value: unknown) => void = () => {};
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path === "/api/admin/extraction-schemas/generate") return new Promise((resolve) => (release = resolve));
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([namedFile("a.pdf")]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));
        const writesBefore = writeCalls().length;

        await act(async () => {
            await hoisted.latestProps!.onSave();
        });

        expect(toast.error).toHaveBeenCalledWith("Wait for the schema generation to finish before saving.");
        expect(writeCalls().length).toBe(writesBefore);
        await act(async () => {
            release(jsonResponse(generatedResponse("sample-x")));
            await pending;
        });
    });

    it("a failed generation restores the files the sandbox was using before the upload", async () => {
        let call = 0;
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path === "/api/admin/extraction-schemas/generate") {
                if (call++ === 0) return jsonResponse(generatedResponse("sample-1"));
                return { ok: false, status: 502, json: async () => ({ detail: "Gemini failed." }) };
            }
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        await renderPage();
        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([namedFile("first.pdf")]);
        });
        expect(hoisted.latestProps?.sampleFiles.map((f: File) => f.name)).toEqual(["first.pdf"]);

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([namedFile("second.pdf")]);
        });

        expect(hoisted.latestProps?.sampleFiles.map((f: File) => f.name)).toEqual(["first.pdf"]);
        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-1");
    });
});

describe("ExtractionSchemasPage review fixes", () => {
    const generatedResponse = (fileId: string) => ({
        file_id: fileId,
        schema_json: { form_name: "Generated Form", form_control_id: "GF-4", properties: {} },
        fields_json: [],
        source_file_name: "sample.pdf",
        document_type_id: null,
        effective_date: null,
    });
    const namedFile = (name: string) => new File(["%PDF-1.4"], name, { type: "application/pdf" });

    function setupHeld() {
        let release: (value: unknown) => void = () => {};
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path === "/api/admin/extraction-schemas/generate") return new Promise((resolve) => (release = resolve));
            if (path.startsWith("/api/admin/extraction-schemas/samples/discard")) return jsonResponse({});
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        return {
            finish: (fileId: string) => release(jsonResponse(generatedResponse(fileId))),
            fail: () => release({ ok: false, status: 502, json: async () => ({ detail: "Gemini failed." }) }),
        };
    }

    function discardCalls() {
        return hoisted.fetchMock!.mock.calls.filter(([path]) =>
            String(path).startsWith("/api/admin/extraction-schemas/samples/discard"),
        );
    }

    beforeEach(() => {
        hoisted.latestProps = null;
    });

    it("refuses field edits while a generation runs, so the generated fields cannot overwrite them", async () => {
        const held = setupHeld();
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([namedFile("a.pdf")]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));

        const fieldsBefore = hoisted.latestProps!.formState.fields_json.length;

        act(() => {
            hoisted.latestProps!.onAddField();
        });

        expect(toast.error).toHaveBeenCalledWith("Wait for the schema generation to finish before editing fields.");
        expect(hoisted.latestProps?.formState.fields_json).toHaveLength(fieldsBefore);
        await act(async () => {
            held.finish("sample-x");
            await pending;
        });
    });

    it("a field edit after a failed generation keeps the error banner", async () => {
        const held = setupHeld();
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([namedFile("a.pdf")]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));
        await act(async () => {
            held.fail();
            await pending;
        });
        expect(hoisted.latestProps?.generateError).toContain("Gemini failed.");

        act(() => {
            hoisted.latestProps!.onFormStatePatch({ name: "Typed name" });
            hoisted.latestProps!.onFieldUpdate("missing-field", { description: "x" });
        });

        expect(hoisted.latestProps?.generateError).toContain("Gemini failed.");
    });

    it("Clear in Live File Testing empties the test files and keeps the generated sample", async () => {
        const held = setupHeld();
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([namedFile("a.pdf")]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));
        await act(async () => {
            held.finish("sample-kept");
            await pending;
        });

        act(() => {
            hoisted.latestProps!.onClearSampleFiles();
        });

        expect(hoisted.latestProps?.sampleFiles).toEqual([]);
        expect(hoisted.latestProps?.formState.sample_file_key).toBe("sample-kept");
        expect(discardCalls()).toHaveLength(0);
    });

    it("a failed generation does not replace files the admin staged in the sandbox meanwhile", async () => {
        const held = setupHeld();
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([namedFile("builder.pdf")]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));
        act(() => {
            hoisted.latestProps!.onSampleFilesChange([namedFile("sandbox.pdf")]);
        });
        await act(async () => {
            held.fail();
            await pending;
        });

        expect(hoisted.latestProps?.sampleFiles.map((f: File) => f.name)).toEqual(["sandbox.pdf"]);
    });
});

describe("ExtractionSchemasPage upload while a generation runs", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
    });

    it("a second upload during a generation is refused with a message and sends no request", async () => {
        let release: (value: unknown) => void = () => {};
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path === "/api/admin/extraction-schemas/generate") return new Promise((resolve) => (release = resolve));
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        await renderPage();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([new File(["%PDF"], "a.pdf", { type: "application/pdf" })]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));
        const generateCallsBefore = hoisted.fetchMock.mock.calls.filter(([p]) => p === "/api/admin/extraction-schemas/generate").length;

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([new File(["%PDF"], "b.pdf", { type: "application/pdf" })]);
        });

        expect(toast.error).toHaveBeenCalledWith("Wait for the current generation to finish before uploading another file.");
        const generateCallsAfter = hoisted.fetchMock.mock.calls.filter(([p]) => p === "/api/admin/extraction-schemas/generate").length;
        expect(generateCallsAfter).toBe(generateCallsBefore);
        await act(async () => {
            release(jsonResponse({
                file_id: "sample-z",
                schema_json: { form_name: "F", form_control_id: "F", properties: {} },
                fields_json: [],
                source_file_name: "a.pdf",
                document_type_id: null,
                effective_date: null,
            }));
            await pending;
        });
    });
});

describe("ExtractionSchemasPage sample preview", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
    });

    it("asks for a link to the stored sample, and passes the link to the builder", async () => {
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path.startsWith("/api/admin/extraction-schemas/samples/url")) {
                return jsonResponse({ url: "https://signed.example/sample", expires_in: 900 });
            }
            if (path === "/api/admin/extraction-schemas/generate") {
                return jsonResponse({
                    file_id: "admin-samples/xyz/form.pdf",
                    schema_json: { form_name: "F", form_control_id: "F", properties: {} },
                    fields_json: [],
                    source_file_name: "form.pdf",
                    document_type_id: null,
                    effective_date: null,
                });
            }
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        await renderPage();

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([new File(["%PDF"], "form.pdf", { type: "application/pdf" })]);
        });

        await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/sample"));
        const previewCall = hoisted.fetchMock.mock.calls.find(([p]) => String(p).startsWith("/api/admin/extraction-schemas/samples/url"));
        expect(previewCall?.[0]).toBe(
            `/api/admin/extraction-schemas/samples/url?file_id=${encodeURIComponent("admin-samples/xyz/form.pdf")}`,
        );
    });
});

describe("ExtractionSchemasPage unsaved changes and undo", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
        vi.clearAllMocks();
    });

    function twoSchemas() {
        return [
            activeSchemaRecord(),
            { ...activeSchemaRecord(), id: "schema-cet", name: "CET Schema", status: "draft" },
        ];
    }

    async function openFirstSchema(schemas: unknown[] = twoSchemas()) {
        setupFetch(schemas);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
    }

    function editDescription(text = "Total units this term") {
        act(() => {
            hoisted.latestProps?.onFieldUpdate("field-units", { description: text });
        });
    }

    it("has no unsaved changes after loading, and has them after an edit", async () => {
        await openFirstSchema();
        expect(hoisted.latestProps?.isDirty).toBe(false);

        editDescription();

        expect(hoisted.latestProps?.isDirty).toBe(true);
    });

    it("switches schema without asking when nothing has changed", async () => {
        await openFirstSchema();

        act(() => {
            hoisted.latestProps?.onSchemaSelect("schema-cet");
        });

        expect(screen.queryByRole("alertdialog")).toBeNull();
        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-cet");
    });

    it("asks before switching schema with unsaved changes, and Keep editing keeps them", async () => {
        await openFirstSchema();
        editDescription();

        act(() => {
            hoisted.latestProps?.onSchemaSelect("schema-cet");
        });
        const dialog = await screen.findByRole("alertdialog");
        expect(within(dialog).getByText("Discard unsaved changes?")).toBeTruthy();
        expect(within(dialog).getByText("Your changes to Admission Schema have not been saved.")).toBeTruthy();
        fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));

        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission");
        expect(hoisted.latestProps?.formState.fields_json[0].description).toBe("Total units this term");
        expect(hoisted.latestProps?.isDirty).toBe(true);
    });

    it("Discard changes opens the other schema with no unsaved changes", async () => {
        await openFirstSchema();
        editDescription();

        act(() => {
            hoisted.latestProps?.onSchemaSelect("schema-cet");
        });
        const dialog = await screen.findByRole("alertdialog");
        fireEvent.click(within(dialog).getByRole("button", { name: "Discard changes" }));

        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-cet");
        expect(hoisted.latestProps?.formState.name).toBe("CET Schema");
        expect(hoisted.latestProps?.isDirty).toBe(false);
        expect(writeCalls()).toHaveLength(0);
    });

    it("asks before New with unsaved changes", async () => {
        await openFirstSchema();
        editDescription();

        act(() => {
            hoisted.latestProps?.onNewSchema();
        });
        const dialog = await screen.findByRole("alertdialog");
        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission");

        fireEvent.click(within(dialog).getByRole("button", { name: "Discard changes" }));
        expect(hoisted.latestProps?.selectedSchemaId).toBeNull();
        expect(hoisted.latestProps?.isDirty).toBe(false);
    });

    it("asks the browser to confirm closing the tab only while there are unsaved changes", async () => {
        await openFirstSchema();
        const clean = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(clean);
        expect(clean.defaultPrevented).toBe(false);

        editDescription();

        const dirty = new Event("beforeunload", { cancelable: true });
        window.dispatchEvent(dirty);
        expect(dirty.defaultPrevented).toBe(true);
    });

    it("has no unsaved changes after a successful save", async () => {
        const record = activeSchemaRecord();
        hoisted.fetchMock = vi.fn(async (path: string, _token: string, init?: RequestInit) => {
            if (init?.method === "PATCH") {
                return jsonResponse({ ...record, ...JSON.parse(String(init.body)), id: record.id });
            }
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([record]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        editDescription();
        expect(hoisted.latestProps?.isDirty).toBe(true);

        await act(async () => {
            await hoisted.latestProps?.onSave();
        });

        expect(writeCalls()).toHaveLength(1);
        expect(hoisted.latestProps?.isDirty).toBe(false);
    });

    it("needs a document type to save a new schema", async () => {
        setupFetch([]);
        await renderPage();
        expect(hoisted.latestProps?.allowNoDocumentType).toBe(false);
        const fieldId = hoisted.latestProps!.formState.fields_json[0].id;
        act(() => {
            hoisted.latestProps?.onFieldUpdate(fieldId, { key: "Full name" });
        });

        await act(async () => {
            await hoisted.latestProps?.onSave();
        });

        expect(hoisted.latestProps?.formError).toBe("Choose a document type before saving.");
        expect(writeCalls()).toHaveLength(0);
    });

    it("lets a saved schema with no document type keep it, but not a new draft", async () => {
        await openFirstSchema();
        expect(hoisted.latestProps?.allowNoDocumentType).toBe(true);

        act(() => {
            hoisted.latestProps?.onNewSchema();
        });

        expect(hoisted.latestProps?.allowNoDocumentType).toBe(false);
    });

    function schemaWithThreeFields() {
        const fields = ["first_name", "middle_name", "last_name"].map((key) => ({
            ...createField(),
            id: `field-${key}`,
            key,
            description: `The ${key}`,
        }));
        const properties = Object.fromEntries(
            fields.map((field) => [field.key, { type: "string", description: field.description, title: field.key }]),
        );
        return {
            ...activeSchemaRecord(),
            fields_json: fields,
            schema_json: { type: "object", properties, required: ["middle_name"] },
        };
    }

    // Fields of a schema with JSON properties are rebuilt from those properties, so look them up by key.
    function fieldIdFor(key: string): string {
        return hoisted.latestProps!.formState.fields_json.find((f) => f.key === key)!.id;
    }

    function lastUndo() {
        const calls = (toast as unknown as Mock).mock.calls;
        const [message, options] = calls[calls.length - 1];
        return { message, onUndo: options.action.onClick as () => void, label: options.action.label };
    }

    it("Undo puts a removed field back in its place with its schema entry", async () => {
        await openFirstSchema([schemaWithThreeFields()]);

        act(() => {
            hoisted.latestProps?.onRemoveField(fieldIdFor("middle_name"));
        });
        expect(hoisted.latestProps?.formState.fields_json.map((f: { key: string }) => f.key)).toEqual(["first_name", "last_name"]);
        expect((hoisted.latestProps!.formState.schema_json.properties as Record<string, unknown>).middle_name).toBeUndefined();

        const undo = lastUndo();
        expect(undo.message).toBe("Removed middle_name.");
        expect(undo.label).toBe("Undo");
        act(() => undo.onUndo());

        const state = hoisted.latestProps!.formState;
        expect(state.fields_json.map((f: { key: string }) => f.key)).toEqual(["first_name", "middle_name", "last_name"]);
        expect((state.schema_json.properties as Record<string, unknown>).middle_name).toEqual({
            type: "string",
            description: "The middle_name",
            title: "middle_name",
        });
        expect(hoisted.latestProps?.isDirty).toBe(false);
    });

    it("refuses Undo after another schema has been opened", async () => {
        await openFirstSchema([
            schemaWithThreeFields(),
            { ...activeSchemaRecord(), id: "schema-cet", name: "CET Schema", status: "draft" },
        ]);
        act(() => {
            hoisted.latestProps?.onRemoveField(fieldIdFor("middle_name"));
        });
        const undo = lastUndo();
        act(() => {
            hoisted.latestProps?.onSchemaSelect("schema-cet");
        });
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));

        act(() => undo.onUndo());

        expect(toast.error).toHaveBeenCalledWith("That field was in a schema that is no longer open, so it can't be restored.");
        expect(hoisted.latestProps?.formState.name).toBe("CET Schema");
        expect(hoisted.latestProps?.formState.fields_json.some((f: { key: string }) => f.key === "middle_name")).toBe(false);
    });

    it("refuses Undo when another field now uses the removed field's variable key", async () => {
        await openFirstSchema([schemaWithThreeFields()]);
        act(() => {
            hoisted.latestProps?.onRemoveField(fieldIdFor("middle_name"));
        });
        const undo = lastUndo();
        // A new field is given the same name. Its schema entry must not be replaced by the removed one.
        act(() => {
            hoisted.latestProps?.onAddField();
        });
        const added = hoisted.latestProps?.formState.fields_json.find(
            (f: { key: string }) => !["first_name", "last_name"].includes(f.key),
        );
        act(() => {
            hoisted.latestProps?.onFieldUpdate(added!.id, { key: "Middle Name", description: "New middle name" });
        });
        const before = hoisted.latestProps?.formState;

        act(() => undo.onUndo());

        expect(toast.error).toHaveBeenCalledWith(
            "middle_name can't be restored because another field already uses the variable key middle_name.",
        );
        expect(hoisted.latestProps?.formState).toBe(before);
    });

    it("refuses Undo while a generation runs", async () => {
        let release: (value: unknown) => void = () => {};
        const record = schemaWithThreeFields();
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path === "/api/admin/extraction-schemas/generate") return new Promise((resolve) => (release = resolve));
            if (path.startsWith("/api/admin/extraction-schemas/samples/discard")) return jsonResponse({});
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse([record]);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        act(() => {
            hoisted.latestProps?.onRemoveField(fieldIdFor("middle_name"));
        });
        const undo = lastUndo();
        let pending: Promise<void> = Promise.resolve();
        act(() => {
            pending = hoisted.latestProps!.onAutoGenerate([new File(["%PDF-1.4"], "a.pdf", { type: "application/pdf" })]);
        });
        await waitFor(() => expect(hoisted.latestProps?.isGenerating).toBe(true));

        act(() => undo.onUndo());

        expect(toast.error).toHaveBeenCalledWith("Wait for the schema generation to finish before editing fields.");
        expect(hoisted.latestProps?.formState.fields_json.some((f: { key: string }) => f.key === "middle_name")).toBe(false);
        await act(async () => {
            release({ ok: false, status: 502, json: async () => ({ detail: "Gemini failed." }) });
            await pending;
        });
    });

    /** Fetch where each PATCH waits until the test lets it finish. */
    function setupHeldSave(records: Array<{ id: string } & Record<string, unknown>>) {
        let finish: () => void = () => {};
        hoisted.fetchMock = vi.fn(async (path: string, _token: string, init?: RequestInit) => {
            if (init?.method === "PATCH") {
                const record = records.find((r) => path.endsWith(r.id))!;
                const body = { ...record, ...JSON.parse(String(init.body)), id: record.id };
                return new Promise((resolve) => (finish = () => resolve(jsonResponse(body))));
            }
            if (path.startsWith("/api/admin/extraction-schemas")) return jsonResponse(records);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        return { finish: () => finish() };
    }

    it("Undo still works after a save, and counts as an unsaved change", async () => {
        const record = schemaWithThreeFields();
        const held = setupHeldSave([record]);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        act(() => {
            hoisted.latestProps?.onRemoveField(fieldIdFor("middle_name"));
        });
        const undo = lastUndo();
        let saving: Promise<void> = Promise.resolve();
        act(() => {
            saving = hoisted.latestProps!.onSave();
        });
        await waitFor(() => expect(writeCalls()).toHaveLength(1));
        await act(async () => {
            held.finish();
            await saving;
        });
        expect(hoisted.latestProps?.isDirty).toBe(false);

        act(() => undo.onUndo());

        expect(hoisted.latestProps?.formState.fields_json.map((f: { key: string }) => f.key)).toEqual([
            "first_name",
            "middle_name",
            "last_name",
        ]);
        expect(hoisted.latestProps?.isDirty).toBe(true);
    });

    it("keeps edits made while a save runs, and still counts them as unsaved", async () => {
        const held = setupHeldSave([activeSchemaRecord()]);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        editDescription("Saved text");
        let saving: Promise<void> = Promise.resolve();
        act(() => {
            saving = hoisted.latestProps!.onSave();
        });
        await waitFor(() => expect(writeCalls()).toHaveLength(1));

        editDescription("Typed during the save");
        await act(async () => {
            held.finish();
            await saving;
        });

        const field = hoisted.latestProps?.formState.fields_json.find((f: { id: string }) => f.id === "field-units");
        expect(field!.description).toBe("Typed during the save");
        expect(hoisted.latestProps?.isDirty).toBe(true);
        // Putting back what was saved means nothing is left unsaved.
        editDescription("Saved text");
        expect(hoisted.latestProps?.isDirty).toBe(false);
    });

    it("leaves another schema alone when it was opened while a save ran", async () => {
        const first = activeSchemaRecord();
        const second = { ...activeSchemaRecord(), id: "schema-cet", name: "CET Schema", status: "draft" };
        const held = setupHeldSave([first, second]);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        editDescription("Saved text");
        let saving: Promise<void> = Promise.resolve();
        act(() => {
            saving = hoisted.latestProps!.onSave();
        });
        await waitFor(() => expect(writeCalls()).toHaveLength(1));
        act(() => {
            hoisted.latestProps?.onSchemaSelect("schema-cet");
        });
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));

        await act(async () => {
            held.finish();
            await saving;
        });

        expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-cet");
        expect(hoisted.latestProps?.formState.name).toBe("CET Schema");
        expect(hoisted.latestProps?.isDirty).toBe(false);
    });
});

describe("ExtractionSchemasPage loading twice", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
        vi.clearAllMocks();
    });

    it("a second load that finishes late keeps the edits made after the first one", async () => {
        // StrictMode runs the load effect twice in development. The second list request is held back.
        const record = activeSchemaRecord();
        const lists: Array<(value: unknown) => void> = [];
        hoisted.fetchMock = vi.fn(async (path: string) => {
            if (path.startsWith("/api/admin/extraction-schemas?")) {
                if (lists.length === 0) {
                    lists.push(() => {});
                    return jsonResponse([record]);
                }
                return new Promise((resolve) => lists.push(resolve));
            }
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
        render(
            <StrictMode>
                <ExtractionSchemasPage />
            </StrictMode>,
        );
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        await waitFor(() => expect(lists).toHaveLength(2));
        act(() => {
            hoisted.latestProps?.onFieldUpdate("field-units", { description: "Edited after load" });
        });

        await act(async () => {
            lists[1](jsonResponse([record]));
        });

        const field = hoisted.latestProps?.formState.fields_json.find((f: { id: string }) => f.id === "field-units");
        expect(field!.description).toBe("Edited after load");
        expect(hoisted.latestProps?.isDirty).toBe(true);
    });
});

describe("ExtractionSchemasPage leaving the page with unsaved changes", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
        hoisted.useRealBlocker = true;
        vi.clearAllMocks();
    });

    afterEach(() => {
        hoisted.useRealBlocker = false;
    });

    async function renderInRouter() {
        setupFetch([activeSchemaRecord()]);
        const router = createMemoryRouter(
            [
                { path: "/admin/extraction-schemas", element: <ExtractionSchemasPage /> },
                { path: "/admin/forms", element: <p>Forms page</p> },
            ],
            { initialEntries: ["/admin/extraction-schemas"] },
        );
        render(<RouterProvider router={router} />);
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        return router;
    }

    function makeDirty() {
        act(() => {
            hoisted.latestProps?.onFieldUpdate("field-units", { description: "Edited" });
        });
    }

    it("leaves without asking when nothing has changed", async () => {
        const router = await renderInRouter();

        await act(async () => {
            await router.navigate("/admin/forms");
        });

        expect(router.state.location.pathname).toBe("/admin/forms");
        expect(screen.queryByRole("alertdialog")).toBeNull();
    });

    it("asks before leaving, and Keep editing stays with the edits", async () => {
        const router = await renderInRouter();
        makeDirty();

        await act(async () => {
            await router.navigate("/admin/forms");
        });
        const dialog = await screen.findByRole("alertdialog");
        expect(within(dialog).getByText("Discard unsaved changes?")).toBeTruthy();

        fireEvent.click(within(dialog).getByRole("button", { name: "Keep editing" }));

        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
        expect(router.state.location.pathname).toBe("/admin/extraction-schemas");
        expect(hoisted.latestProps?.isDirty).toBe(true);
    });

    it("Discard changes leaves the page", async () => {
        const router = await renderInRouter();
        makeDirty();

        await act(async () => {
            await router.navigate("/admin/forms");
        });
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));

        await waitFor(() => expect(router.state.location.pathname).toBe("/admin/forms"));
        expect(screen.getByText("Forms page")).toBeTruthy();
    });

    it("asks again on the next try after Keep editing", async () => {
        const router = await renderInRouter();
        makeDirty();
        await act(async () => {
            await router.navigate("/admin/forms");
        });
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep editing" }));
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());

        await act(async () => {
            await router.navigate("/admin/forms");
        });

        expect(await screen.findByRole("alertdialog")).toBeTruthy();
        expect(router.state.location.pathname).toBe("/admin/extraction-schemas");
    });
});


describe("ExtractionSchemasPage sample, status and discard fixes", () => {
    beforeEach(() => {
        hoisted.latestProps = null;
        vi.clearAllMocks();
    });

    type Route = (path: string, init?: RequestInit) => unknown | undefined;

    /** Answers the page's requests: the test's own routes first, then the schema list and the usual lookups. */
    function setupRoutes(schemas: unknown[], route: Route = () => undefined) {
        hoisted.fetchMock = vi.fn(async (path: string, _token: string, init?: RequestInit) => {
            const answer = route(path, init);
            if (answer !== undefined) return answer;
            if (path.startsWith("/api/admin/extraction-schemas/samples/discard")) return jsonResponse({ deleted: true });
            if (path.startsWith("/api/admin/extraction-schemas?")) return jsonResponse(schemas);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            if (path.startsWith("/api/admin/analytics/canonical-keys")) return jsonResponse({ keys: [] });
            return jsonResponse({});
        });
    }

    function callsTo(prefix: string) {
        return hoisted.fetchMock!.mock.calls.filter(([path]) => String(path).startsWith(prefix));
    }

    const pdf = (name = "form.pdf") => new File(["%PDF"], name, { type: "application/pdf" });

    function generated(fileId: string) {
        return jsonResponse({
            file_id: fileId,
            schema_json: { form_name: "Generated", form_control_id: "G-1", properties: {} },
            fields_json: [],
            source_file_name: "form.pdf",
            document_type_id: null,
            effective_date: null,
        });
    }

    // Finding 1: Activate and Archive from the list change the open form only for the open schema.
    describe("status of the open schema", () => {
        const docType = "doc-admission";
        const open = () => ({ ...activeSchemaRecord(), id: "schema-a", name: "A", status: "draft", document_type_id: docType });
        const other = (status = "draft") => ({ ...activeSchemaRecord(), id: "schema-b", name: "B", status, document_type_id: docType });

        it("activating another schema leaves the open form's status alone", async () => {
            setupRoutes([open(), other()], (path, init) =>
                path.endsWith("/schema-b/activate") && init?.method === "POST" ? jsonResponse({ ...other(), status: "active" }) : undefined,
            );
            await renderPage();
            act(() => hoisted.latestProps?.onSchemaSelect("schema-a"));
            await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-a"));

            await act(async () => {
                await hoisted.latestProps?.onActivate("schema-b");
            });

            expect(hoisted.latestProps?.formState.status).toBe("draft");
        });

        it("shows the open schema as draft when activating another one demoted it, so a save cannot reactivate it", async () => {
            const openActive = { ...open(), status: "active" };
            setupRoutes([openActive, other()], (path, init) => {
                if (path.endsWith("/schema-b/activate") && init?.method === "POST") return jsonResponse({ ...other(), status: "active" });
                if (path.endsWith("/schema-a") && init?.method === "PATCH") return jsonResponse({ ...openActive, ...JSON.parse(String(init.body)) });
                return undefined;
            });
            await renderPage();
            await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-a"));
            expect(hoisted.latestProps?.formState.status).toBe("active");

            await act(async () => {
                await hoisted.latestProps?.onActivate("schema-b");
            });
            expect(hoisted.latestProps?.formState.status).toBe("draft");
            expect(hoisted.latestProps?.isDirty).toBe(false);

            await act(async () => {
                await hoisted.latestProps?.onSave();
            });
            const patch = writeCalls().find(([path, , init]) => String(path).endsWith("/schema-a") && (init as RequestInit).method === "PATCH");
            expect(JSON.parse(String((patch?.[2] as RequestInit).body)).status).toBe("draft");
        });

        it("archiving another schema leaves the open form's status alone", async () => {
            setupRoutes([open(), other()], (path, init) =>
                path.endsWith("/schema-b") && init?.method === "PATCH" ? jsonResponse({ ...other(), status: "archived" }) : undefined,
            );
            await renderPage();
            act(() => hoisted.latestProps?.onSchemaSelect("schema-a"));
            await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-a"));

            await act(async () => {
                await hoisted.latestProps?.onArchive("schema-b");
            });

            expect(hoisted.latestProps?.formState.status).toBe("draft");
        });

        it("archiving the open schema shows it as archived", async () => {
            setupRoutes([open(), other()], (path, init) =>
                path.endsWith("/schema-a") && init?.method === "PATCH" ? jsonResponse({ ...open(), status: "archived" }) : undefined,
            );
            await renderPage();
            act(() => hoisted.latestProps?.onSchemaSelect("schema-a"));
            await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-a"));

            await act(async () => {
                await hoisted.latestProps?.onArchive("schema-a");
            });

            expect(hoisted.latestProps?.formState.status).toBe("archived");
        });
    });

    // Findings 2, 3 and 5: the builder's sample preview.
    describe("sample preview", () => {
        it("shows a saved schema's sample through the schema's own link", async () => {
            const saved = { ...activeSchemaRecord(), has_sample: true, source_file_name: "admission.pdf" };
            setupRoutes([saved], (path) =>
                path === "/api/admin/extraction-schemas/schema-admission/sample-url"
                    ? jsonResponse({ url: "https://signed.example/saved", expires_in: 900 })
                    : undefined,
            );
            await renderPage();

            await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/saved"));
            expect(callsTo("/api/admin/extraction-schemas/samples/url")).toHaveLength(0);
            expect(hoisted.latestProps?.samplePreview.expiresAt).toBeGreaterThan(Date.now());
        });

        it("shows nothing for a saved schema without a sample", async () => {
            setupRoutes([{ ...activeSchemaRecord(), has_sample: false }]);
            await renderPage();
            await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));

            expect(callsTo("/api/admin/extraction-schemas/schema-admission/sample-url")).toHaveLength(0);
            expect(hoisted.latestProps?.samplePreview).toEqual({ url: null, error: "", loading: false });
        });

        it("drops the replaced sample's preview as soon as a new sample is generated", async () => {
            let releaseSecond: (value: unknown) => void = () => {};
            setupRoutes([], (path) => {
                if (path === "/api/admin/extraction-schemas/generate") {
                    return hoisted.fetchMock!.mock.calls.filter(([p]) => p === path).length === 1 ? generated("admin-samples/one/form.pdf") : generated("admin-samples/two/form.pdf");
                }
                if (path.includes("samples/url") && path.includes("one")) return jsonResponse({ url: "https://signed.example/one", expires_in: 900 });
                if (path.includes("samples/url") && path.includes("two")) return new Promise((resolve) => (releaseSecond = resolve));
                return undefined;
            });
            await renderPage();
            await act(async () => {
                await hoisted.latestProps!.onAutoGenerate([pdf()]);
            });
            await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/one"));

            await act(async () => {
                await hoisted.latestProps!.onAutoGenerate([pdf("second.pdf")]);
            });

            // The second link is still on its way. The first sample, now deleted, is not shown meanwhile.
            expect(hoisted.latestProps?.samplePreview.url).toBeNull();
            expect(hoisted.latestProps?.samplePreview.loading).toBe(true);
            await act(async () => {
                releaseSecond(jsonResponse({ url: "https://signed.example/two", expires_in: 900 }));
            });
            await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/two"));
        });

        it("keeps a preview that is showing when asking for a new link fails", async () => {
            let linkCalls = 0;
            setupRoutes([], (path) => {
                if (path === "/api/admin/extraction-schemas/generate") return generated("admin-samples/one/form.pdf");
                if (path.includes("samples/url")) {
                    linkCalls += 1;
                    return linkCalls === 1
                        ? jsonResponse({ url: "https://signed.example/one", expires_in: 900 })
                        : { ok: false, status: 503, json: async () => ({ detail: "Storage is unavailable." }) };
                }
                return undefined;
            });
            await renderPage();
            await act(async () => {
                await hoisted.latestProps!.onAutoGenerate([pdf()]);
            });
            await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/one"));

            act(() => hoisted.latestProps?.onRefreshSamplePreview());
            await waitFor(() => expect(linkCalls).toBe(2));
            await waitFor(() => expect(hoisted.latestProps?.samplePreview.loading).toBe(false));

            expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/one");
            expect(hoisted.latestProps?.samplePreview.error).toBe("");
        });

        it("does not ask for a new link on a timer", async () => {
            vi.useFakeTimers({ shouldAdvanceTime: true });
            try {
                setupRoutes([], (path) => {
                    if (path === "/api/admin/extraction-schemas/generate") return generated("admin-samples/one/form.pdf");
                    if (path.includes("samples/url")) return jsonResponse({ url: "https://signed.example/one", expires_in: 120 });
                    return undefined;
                });
                await renderPage();
                await act(async () => {
                    await hoisted.latestProps!.onAutoGenerate([pdf()]);
                });
                await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/one"));

                await act(async () => {
                    vi.advanceTimersByTime(30 * 60_000);
                });

                expect(callsTo("/api/admin/extraction-schemas/samples/url")).toHaveLength(1);
            } finally {
                vi.useRealTimers();
            }
        });
    });

    // Finding 4: Discard changes also removes the draft's unsaved sample.
    it("Discard changes asks the server to remove the draft's generated sample", async () => {
        setupRoutes([], (path) => (path === "/api/admin/extraction-schemas/generate" ? generated("admin-samples/draft/form.pdf") : undefined));
        await renderPage();
        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([pdf()]);
        });
        expect(hoisted.latestProps?.isDirty).toBe(true);

        act(() => hoisted.latestProps?.onNewSchema());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));

        await waitFor(() => expect(callsTo("/api/admin/extraction-schemas/samples/discard")).toHaveLength(1));
        const [, , init] = callsTo("/api/admin/extraction-schemas/samples/discard")[0];
        expect(JSON.parse(String((init as RequestInit).body))).toEqual({ file_id: "admin-samples/draft/form.pdf" });
        expect(hoisted.latestProps?.formState.sample_file_key).toBeUndefined();
    });

    it("Discard changes during a save leaves the sample that save is storing", async () => {
        let finishSave: () => void = () => {};
        setupRoutes([], (path, init) => {
            if (path === "/api/admin/extraction-schemas/generate") {
                return jsonResponse({
                    file_id: "admin-samples/draft/form.pdf",
                    schema_json: { form_name: "Generated", form_control_id: "G-1", properties: {} },
                    fields_json: [{ id: "f-name", key: "Full Name", type: "string", description: "Full name", required: false }],
                    source_file_name: "form.pdf",
                    document_type_id: null,
                    effective_date: null,
                });
            }
            if (path === "/api/admin/extraction-schemas" && init?.method === "POST") {
                const body = JSON.parse(String(init.body));
                return new Promise((resolve) => (finishSave = () => resolve(jsonResponse({ ...activeSchemaRecord(), ...body, id: "schema-new" }))));
            }
            return undefined;
        });
        await renderPage();
        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([pdf()]);
        });
        act(() => hoisted.latestProps?.onDocumentTypeChange("doc-1"));
        let saving: Promise<void> = Promise.resolve();
        act(() => {
            saving = hoisted.latestProps!.onSave();
        });
        await waitFor(() => expect(hoisted.latestProps?.isSaving).toBe(true));
        const [, , postInit] = writeCalls().find(([path]) => path === "/api/admin/extraction-schemas")!;
        expect(JSON.parse(String((postInit as RequestInit).body)).sample_file_key).toBe("admin-samples/draft/form.pdf");

        // The form still counts as unsaved until the save returns, so New asks first.
        act(() => hoisted.latestProps?.onNewSchema());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
        await act(async () => {
            finishSave();
            await saving;
        });

        expect(callsTo("/api/admin/extraction-schemas/samples/discard")).toHaveLength(0);
        // The blank draft opened by Discard stays open. The save did not pull the saved schema back in.
        expect(hoisted.latestProps?.selectedSchemaId).toBeNull();
        expect(hoisted.latestProps?.formState.sample_file_key).toBeUndefined();
    });

    it("Keep editing removes nothing", async () => {
        setupRoutes([], (path) => (path === "/api/admin/extraction-schemas/generate" ? generated("admin-samples/draft/form.pdf") : undefined));
        await renderPage();
        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([pdf()]);
        });

        act(() => hoisted.latestProps?.onNewSchema());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Keep editing" }));

        expect(callsTo("/api/admin/extraction-schemas/samples/discard")).toHaveLength(0);
        expect(hoisted.latestProps?.formState.sample_file_key).toBe("admin-samples/draft/form.pdf");
    });

    // Second review, 1: a failed save's banner stays with the form that was saved.
    it("a save that fails after another schema was opened shows a toast, not a banner on that schema", async () => {
        const first = { ...activeSchemaRecord(), id: "schema-a", name: "A", status: "draft" };
        const second = { ...activeSchemaRecord(), id: "schema-b", name: "B", status: "draft" };
        let failSave: () => void = () => {};
        setupRoutes([first, second], (path, init) =>
            path.endsWith("/schema-a") && init?.method === "PATCH"
                ? new Promise((resolve) => (failSave = () => resolve({ ok: false, status: 500, json: async () => ({ detail: "Database is unavailable." }) })))
                : undefined,
        );
        await renderPage();
        act(() => hoisted.latestProps?.onSchemaSelect("schema-a"));
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-a"));
        act(() => hoisted.latestProps?.onFormStatePatch({ description: "Edited" }));
        let saving: Promise<void> = Promise.resolve();
        act(() => {
            saving = hoisted.latestProps!.onSave();
        });
        await waitFor(() => expect(hoisted.latestProps?.isSaving).toBe(true));

        act(() => hoisted.latestProps?.onSchemaSelect("schema-b"));
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Discard changes" }));
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-b"));
        await act(async () => {
            failSave();
            await saving;
        });

        expect(toast.error).toHaveBeenCalledWith("Database is unavailable.");
        expect(hoisted.latestProps?.formError).toBe("");
    });

    it("a save that fails on the open schema still shows its banner", async () => {
        const record = { ...activeSchemaRecord(), status: "draft" };
        setupRoutes([record], (_path, init) =>
            init?.method === "PATCH" ? { ok: false, status: 500, json: async () => ({ detail: "Database is unavailable." }) } : undefined,
        );
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));

        await act(async () => {
            await hoisted.latestProps!.onSave();
        });

        expect(hoisted.latestProps?.formError).toBe("Database is unavailable.");
    });

    // Second review, 2: a link that has run out is not shown while a new one loads.
    it("drops a link that has run out while the new one loads", async () => {
        let linkCalls = 0;
        let releaseSecond: (value: unknown) => void = () => {};
        setupRoutes([], (path) => {
            if (path === "/api/admin/extraction-schemas/generate") return generated("admin-samples/one/form.pdf");
            if (path.includes("samples/url")) {
                linkCalls += 1;
                // The first link is already inside the half-minute margin, so it counts as run out.
                if (linkCalls === 1) return jsonResponse({ url: "https://signed.example/old", expires_in: 10 });
                return new Promise((resolve) => (releaseSecond = resolve));
            }
            return undefined;
        });
        await renderPage();
        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([pdf()]);
        });
        await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/old"));

        act(() => hoisted.latestProps?.onRefreshSamplePreview());

        expect(hoisted.latestProps?.samplePreview).toMatchObject({ url: null, loading: true });
        await waitFor(() => expect(linkCalls).toBe(2));
        await act(async () => {
            releaseSecond(jsonResponse({ url: "https://signed.example/new", expires_in: 900 }));
        });
        await waitFor(() => expect(hoisted.latestProps?.samplePreview.url).toBe("https://signed.example/new"));
    });

    // Second review, 3: Activate reads the schema list as it is when the response arrives.
    it("Activate does not mark the open schema draft when a save changed it while Activate was running", async () => {
        const docType = "doc-admission";
        const open = { ...activeSchemaRecord(), id: "schema-a", name: "A", status: "active", document_type_id: docType };
        const other = { ...activeSchemaRecord(), id: "schema-b", name: "B", status: "draft", document_type_id: docType };
        let finishActivate: () => void = () => {};
        setupRoutes([open, other], (path, init) => {
            if (path.endsWith("/schema-b/activate")) {
                return new Promise((resolve) => (finishActivate = () => resolve(jsonResponse({ ...other, status: "active" }))));
            }
            if (path.endsWith("/schema-a") && init?.method === "PATCH") return jsonResponse({ ...open, ...JSON.parse(String(init.body)) });
            return undefined;
        });
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-a"));

        let activating: Promise<void> = Promise.resolve();
        act(() => {
            activating = hoisted.latestProps!.onActivate("schema-b");
        });
        // While Activate runs, the open schema is saved as archived.
        act(() => hoisted.latestProps?.onFormStatePatch({ status: "archived" }));
        await act(async () => {
            await hoisted.latestProps!.onSave();
        });
        expect((hoisted.latestProps?.schemas as Array<{ id: string; status: string }>).find((s) => s.id === "schema-a")?.status).toBe("archived");

        await act(async () => {
            finishActivate();
            await activating;
        });

        expect(hoisted.latestProps?.formState.status).toBe("archived");
        expect(hoisted.latestProps?.isDirty).toBe(false);
    });

    // Second review, 4: a generation that finishes after the admin left removes its own sample.
    it("removes the new sample when the generation finishes after the admin has left the page", async () => {
        let finishGenerate: () => void = () => {};
        setupRoutes([], (path) =>
            path === "/api/admin/extraction-schemas/generate"
                ? new Promise((resolve) => (finishGenerate = () => resolve(generated("admin-samples/late/form.pdf"))))
                : undefined,
        );
        hoisted.latestProps = null;
        const view = render(<ExtractionSchemasPage />);
        await waitFor(() => expect(hoisted.latestProps).not.toBeNull());
        let generating: Promise<void> = Promise.resolve();
        act(() => {
            generating = hoisted.latestProps!.onAutoGenerate([pdf()]);
        });
        await waitFor(() => expect(callsTo("/api/admin/extraction-schemas/generate")).toHaveLength(1));

        view.unmount();
        await act(async () => {
            finishGenerate();
            await generating;
        });

        const discards = callsTo("/api/admin/extraction-schemas/samples/discard");
        expect(discards).toHaveLength(1);
        expect(JSON.parse(String((discards[0][2] as RequestInit).body))).toEqual({ file_id: "admin-samples/late/form.pdf" });
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("a generation that fails after the admin left shows nothing", async () => {
        let failGenerate: () => void = () => {};
        setupRoutes([], (path) =>
            path === "/api/admin/extraction-schemas/generate"
                ? new Promise((resolve) => (failGenerate = () => resolve({ ok: false, status: 502, json: async () => ({ detail: "Gemini is unavailable." }) })))
                : undefined,
        );
        hoisted.latestProps = null;
        const view = render(<ExtractionSchemasPage />);
        await waitFor(() => expect(hoisted.latestProps).not.toBeNull());
        let generating: Promise<void> = Promise.resolve();
        act(() => {
            generating = hoisted.latestProps!.onAutoGenerate([pdf()]);
        });
        await waitFor(() => expect(callsTo("/api/admin/extraction-schemas/generate")).toHaveLength(1));

        view.unmount();
        await act(async () => {
            failGenerate();
            await generating;
        });

        expect(toast.error).not.toHaveBeenCalled();
        expect(callsTo("/api/admin/extraction-schemas/samples/discard")).toHaveLength(0);
    });

    // Finding 6: no generation while a save runs.
    it("refuses to generate while a save runs", async () => {
        let finishSave: () => void = () => {};
        const record = { ...activeSchemaRecord(), document_type_id: "doc-1" };
        setupRoutes([record], (_path, init) => {
            if (init?.method === "PATCH") return new Promise((resolve) => (finishSave = () => resolve(jsonResponse(record))));
            return undefined;
        });
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        let saving: Promise<void> = Promise.resolve();
        act(() => {
            saving = hoisted.latestProps!.onSave();
        });
        await waitFor(() => expect(hoisted.latestProps?.isSaving).toBe(true));

        await act(async () => {
            await hoisted.latestProps!.onAutoGenerate([pdf()]);
        });

        expect(toast.error).toHaveBeenCalledWith("Wait for the save to finish before generating a schema.");
        expect(callsTo("/api/admin/extraction-schemas/generate")).toHaveLength(0);
        await act(async () => {
            finishSave();
            await saving;
        });
    });
});

describe("ExtractionSchemasPage tour start with unsaved changes", () => {
    beforeEach(async () => {
        setupFetch([activeSchemaRecord()]);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
        act(() => {
            hoisted.latestProps?.onFieldUpdate("field-units", { description: "Unsaved edit" });
        });
    });

    it("warns that the unsaved changes are lost before starting with a blank draft", () => {
        emitRequest();

        const dialog = screen.getByRole("alertdialog");
        expect(within(dialog).getByText(/Your unsaved changes to Admission Schema will be lost/)).toBeTruthy();
        expect(within(dialog).queryByRole("button", { name: "Start with a blank draft" })).toBeNull();
        expect(within(dialog).getByRole("button", { name: "Discard changes and start blank" })).toBeTruthy();
    });

    it("Discard changes and start blank opens a blank draft, and the closing dialog keeps its wording", () => {
        const request = emitRequest();

        fireEvent.click(screen.getByRole("button", { name: "Discard changes and start blank" }));

        expect(request.proceed).toHaveBeenCalledTimes(1);
        expect(hoisted.latestProps?.selectedSchemaId).toBeNull();
        expect(hoisted.latestProps?.isDirty).toBe(false);
        // The form is now a clean blank draft. A dialog still closing must not switch to the clean-form wording
        // or name the blank draft.
        expect(screen.queryByText("The schema you have open is not changed.")).toBeNull();
        expect(screen.queryByText(/unsaved changes to Default Schema/)).toBeNull();
        expect(screen.queryByRole("button", { name: "Start with a blank draft" })).toBeNull();
    });

    it("Keep my schema starts the tour with the unsaved edit still open", () => {
        const request = emitRequest();

        fireEvent.click(screen.getByRole("button", { name: "Keep my schema" }));

        expect(request.proceed).toHaveBeenCalledTimes(1);
        expect(hoisted.latestProps?.formState.fields_json[0].description).toBe("Unsaved edit");
    });
});

describe("ExtractionSchemasPage field order", () => {
    function sectionedRecord() {
        const make = (id: string, section: string | null) => ({
            ...createField(),
            id,
            key: id,
            section_id: section,
            section_title: section ? section.toUpperCase() : null,
        });
        return {
            ...activeSchemaRecord(),
            // Saved before fields were kept in section order: section "a" is split by section "b".
            fields_json: [make("a1", "a"), make("b1", "b"), make("a2", "a")],
        };
    }

    beforeEach(async () => {
        setupFetch([sectionedRecord()]);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
    });

    it("opens a saved schema in display order without marking it changed", () => {
        expect(hoisted.latestProps?.formState.fields_json.map((f) => f.id)).toEqual(["a1", "a2", "b1"]);
        expect(hoisted.latestProps?.isDirty).toBe(false);
    });

    it("Add field puts the new field last, in the last section", () => {
        act(() => {
            hoisted.latestProps?.onAddField();
        });

        const fields = hoisted.latestProps!.formState.fields_json;
        expect(fields.slice(0, 3).map((f) => f.id)).toEqual(["a1", "a2", "b1"]);
        expect(fields[3].section_id).toBe("b");
    });

    it("a field added after a field joins that field's section, directly after it", () => {
        act(() => {
            hoisted.latestProps?.onAddField("a1");
        });

        const fields = hoisted.latestProps!.formState.fields_json;
        expect(fields[1].section_id).toBe("a");
        expect([fields[0].id, fields[2].id, fields[3].id]).toEqual(["a1", "a2", "b1"]);
    });
});

describe("ExtractionSchemasPage Live File Testing", () => {
    beforeEach(async () => {
        vi.mocked(toast.success).mockClear();
        vi.mocked(toast.warning).mockClear();
        setupFetch([activeSchemaRecord()]);
        await renderPage();
        await waitFor(() => expect(hoisted.latestProps?.selectedSchemaId).toBe("schema-admission"));
    });

    function mockRun(result: unknown) {
        const base = hoisted.fetchMock!.getMockImplementation()!;
        hoisted.fetchMock!.mockImplementation(async (path: string, token: string, init?: RequestInit) =>
            path === "/api/admin/extractions/run" ? jsonResponse(result) : base(path, token, init),
        );
    }

    async function runTest() {
        act(() => {
            hoisted.latestProps?.onSampleFilesChange([new File(["%PDF"], "card.pdf", { type: "application/pdf" })]);
        });
        await act(async () => {
            await hoisted.latestProps?.onRunExtraction?.();
        });
        const call = hoisted.fetchMock!.mock.calls.find(([path]) => path === "/api/admin/extractions/run");
        return call![2]!.body as FormData;
    }

    it("tests the open schema, unsaved edits included", async () => {
        mockRun({ classification: {}, schema_info: { id: "schema-admission", name: "Admission Schema", source: "open" }, fields: [{ key: "units_taken", label: "", type: "string", value: "21", confidence: 0.9 }] });
        act(() => {
            hoisted.latestProps?.onFieldUpdate("field-units", { description: "Unsaved edit" });
        });

        const body = await runTest();

        const sent = JSON.parse(body.get("fields_json") as string) as { key: string; description: string }[];
        expect(sent.map((f) => f.key)).toEqual(["units_taken"]);
        expect(sent[0].description).toBe("Unsaved edit");
        expect(body.get("schema_id")).toBe("schema-admission");
        expect(body.get("schema_name")).toBe("Admission Schema");
        // This schema has no document type, so none is sent and no mismatch warning can be shown.
        expect(body.get("document_type_id")).toBeNull();
        expect(toast.success).toHaveBeenCalledWith("Extraction completed successfully.");
    });

    it("warns instead of reporting success when the file is a different document type", async () => {
        mockRun({
            classification: { document_type_id: "type-birth", document_type_name: "PSA Birth Certificate", document_type_code: "BIRTH_CERT", confidence: 1, reasoning: "" },
            schema_info: { id: "schema-admission", name: "Admission Schema", source: "open", document_type_id: "type-report", document_type_name: "Report Card" },
            fields: [{ key: "units_taken", label: "", type: "string", value: "", confidence: 0.1 }],
        });

        await runTest();

        expect(toast.success).not.toHaveBeenCalledWith("Extraction completed successfully.");
        expect(toast.warning).toHaveBeenCalledWith("The test finished, but the file looks like a different document type.");
    });

    it("reports a failed extraction as an error, not as no fields", async () => {
        mockRun({ classification: {}, schema_info: { id: "s", name: "Admission Schema", source: "open" }, fields: [], extraction_failed: true });

        await runTest();

        expect(toast.error).toHaveBeenCalledWith("The fields could not be read from the file. Run the test again.");
        expect(toast.warning).not.toHaveBeenCalled();
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("reports a failed classification with no schema used as an error", async () => {
        mockRun({ classification: { failed: true }, schema_info: null, fields: [] });

        await runTest();

        expect(toast.error).toHaveBeenCalledWith("The file could not be classified, so no schema was used. Run the test again.");
        expect(toast.warning).not.toHaveBeenCalled();
    });

    it("warns when the fields were read but the classification failed", async () => {
        mockRun({
            classification: { failed: true },
            schema_info: { id: "s", name: "Admission Schema", source: "open" },
            fields: [{ key: "units_taken", label: "", type: "string", value: "21", confidence: 0.9 }],
        });

        await runTest();

        expect(toast.warning).toHaveBeenCalledWith("The fields were read, but the document type could not be checked.");
        expect(toast.success).not.toHaveBeenCalled();
    });

    it("does not report success when no fields came back", async () => {
        mockRun({ classification: {}, schema_info: null, fields: [] });

        await runTest();

        expect(toast.success).not.toHaveBeenCalledWith("Extraction completed successfully.");
        expect(toast.warning).toHaveBeenCalledWith("The test finished, but no fields were extracted.");
    });
});
