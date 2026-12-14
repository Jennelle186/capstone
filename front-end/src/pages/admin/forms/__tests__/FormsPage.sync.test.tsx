import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";

import FormsPage from "@/pages/admin/forms/FormsPage";
import { createEmptyStructuredDocument } from "@/lib/formLayout";
import type { FormRecord, SyncSchemaResult } from "@/types/form";

const { mockFetch, mockToast } = vi.hoisted(() => ({
    mockFetch: vi.fn(),
    mockToast: { error: vi.fn(), success: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

vi.mock("@clerk/clerk-react", () => ({
    useAuth: () => ({
        getToken: vi.fn().mockResolvedValue("mock-token"),
        isLoaded: true,
        isSignedIn: true,
    }),
}));

vi.mock("@/lib/api", () => ({
    fetchWithClerkAuth: mockFetch,
}));

vi.mock("sonner", () => ({
    toast: mockToast,
}));

function jsonResponse(data: unknown, status = 200): Response {
    return { ok: status >= 200 && status < 300, status, json: async () => data } as Response;
}

const LINKED_FORM = {
    id: "form-1",
    name: "Admission Form",
    description: null,
    creation_mode: "structured",
    document_type_id: null,
    document_json: createEmptyStructuredDocument(),
    pdf_file_key: null,
    extraction_schema_id: "schema-1",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
} as FormRecord;

const PREVIEW: SyncSchemaResult = {
    added: ["agree_to_terms"],
    updated: [],
    removed: ["general_average"],
    blocked_removals: [],
    schema_id: "schema-1",
    schema_name: "Report Card v1",
    schema_status: "active",
    dry_run: true,
};

function syncCalls() {
    return mockFetch.mock.calls
        .map(([path]) => path as string)
        .filter((path) => path.includes("/sync-schema"));
}

// confirmResponses: what each confirm (non-dry-run sync) returns, in order. By default it succeeds.
// saveStatus: the status the form save (PATCH) answers with.
function installApi(preview: SyncSchemaResult, confirmResponses: Response[] = [], saveStatus = 200) {
    mockFetch.mockImplementation(async (path: string, _token: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (path === "/api/admin/forms" && method === "GET") return jsonResponse([LINKED_FORM]);
        if (path === "/api/admin/forms/form-1" && method === "PATCH") {
            if (saveStatus !== 200) return jsonResponse({ detail: "save failed" }, saveStatus);
            const sent = JSON.parse(init?.body as string) as { document_json: unknown };
            return jsonResponse({ ...LINKED_FORM, document_json: sent.document_json });
        }
        if (path.startsWith("/api/admin/forms/form-1/sync-schema") && method === "POST") {
            if (path.includes("dry_run=true")) return jsonResponse(preview);
            return confirmResponses.shift() ?? jsonResponse({ ...preview, dry_run: false });
        }
        if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
        return jsonResponse({ detail: "not mocked" }, 404);
    });
}

async function openLinkedForm() {
    render(
        <MemoryRouter>
            <FormsPage />
        </MemoryRouter>,
    );
    fireEvent.click(await screen.findByText("Admission Form"));
    return screen.findByRole("button", { name: "Sync fields" });
}

describe("FormsPage Sync fields", () => {
    beforeEach(() => {
        mockFetch.mockReset();
        Object.values(mockToast).forEach((fn) => fn.mockReset());
    });

    afterEach(() => {
        cleanup();
    });

    it("previews the changes and changes nothing until the admin confirms", async () => {
        installApi(PREVIEW);
        fireEvent.click(await openLinkedForm());

        const dialog = await screen.findByRole("alertdialog");
        expect(within(dialog).getByText("Update Report Card v1?")).toBeTruthy();
        expect(within(dialog).getByText(/This is the active schema/)).toBeTruthy();
        expect(within(dialog).getByText("general_average")).toBeTruthy();
        expect(within(dialog).getByText("agree_to_terms")).toBeTruthy();
        expect(syncCalls()).toEqual(["/api/admin/forms/form-1/sync-schema?dry_run=true"]);

        fireEvent.click(within(dialog).getByRole("button", { name: "Sync fields" }));

        await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("Schema synced: 1 added, 1 removed."));
        expect(syncCalls()).toEqual([
            "/api/admin/forms/form-1/sync-schema?dry_run=true",
            "/api/admin/forms/form-1/sync-schema",
        ]);
    });

    it("Cancel leaves the schema unchanged", async () => {
        installApi(PREVIEW);
        fireEvent.click(await openLinkedForm());

        const dialog = await screen.findByRole("alertdialog");
        fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
        expect(syncCalls()).toEqual(["/api/admin/forms/form-1/sync-schema?dry_run=true"]);
        expect(mockToast.success).not.toHaveBeenCalled();
    });

    it("says the schema is already in sync without asking when nothing would change", async () => {
        installApi({ ...PREVIEW, added: [], removed: [] });
        fireEvent.click(await openLinkedForm());

        await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("Schema already in sync."));
        expect(screen.queryByRole("alertdialog")).toBeNull();
        expect(syncCalls()).toHaveLength(1);
    });

    it("sends the previewed changes with the confirm", async () => {
        installApi(PREVIEW);
        fireEvent.click(await openLinkedForm());
        const dialog = await screen.findByRole("alertdialog");
        fireEvent.click(within(dialog).getByRole("button", { name: "Sync fields" }));

        await waitFor(() => expect(mockToast.success).toHaveBeenCalled());
        const confirm = mockFetch.mock.calls.find(([path]) => path === "/api/admin/forms/form-1/sync-schema");
        expect(JSON.parse(confirm![2].body as string)).toEqual({
            added: ["agree_to_terms"],
            updated: [],
            removed: ["general_average"],
        });
    });

    it("shows the new changes when the form changed since the preview, and saves nothing until confirmed again", async () => {
        const newPreview: SyncSchemaResult = { ...PREVIEW, removed: ["general_average", "student_lrn"] };
        installApi(PREVIEW, [
            jsonResponse(
                {
                    detail: {
                        message: "The form or its schema changed since the preview. Review the changes again.",
                        preview: newPreview,
                    },
                },
                409,
            ),
        ]);
        fireEvent.click(await openLinkedForm());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sync fields" }));

        const dialog = await screen.findByRole("alertdialog");
        await waitFor(() => expect(within(dialog).getByText("student_lrn")).toBeTruthy());
        expect(within(dialog).getByRole("alert").textContent).toContain("changed since the preview");
        expect(within(dialog).getByRole("alert").textContent).toContain("Nothing was saved");
        expect(mockToast.success).not.toHaveBeenCalled();
        expect(mockToast.error).not.toHaveBeenCalled();

        // Confirming the new changes sends them.
        fireEvent.click(within(dialog).getByRole("button", { name: "Sync fields" }));
        await waitFor(() => expect(mockToast.success).toHaveBeenCalled());
        const confirms = mockFetch.mock.calls.filter(([path]) => path === "/api/admin/forms/form-1/sync-schema");
        expect(JSON.parse(confirms[1][2].body as string).removed).toEqual(["general_average", "student_lrn"]);
    });

});

describe("FormsPage Sync fields with unsaved edits", () => {
    beforeEach(() => {
        mockFetch.mockReset();
        Object.values(mockToast).forEach((fn) => fn.mockReset());
    });

    afterEach(() => {
        cleanup();
    });

    function saveCalls() {
        return mockFetch.mock.calls.filter(([path, , init]) => path === "/api/admin/forms/form-1" && init?.method === "PATCH");
    }

    async function editTitle() {
        const syncButton = await openLinkedForm();
        fireEvent.change(screen.getByPlaceholderText("Form title"), { target: { value: "Admission Form 2027" } });
        return syncButton;
    }

    it("offers to save first instead of syncing the old saved form", async () => {
        installApi(PREVIEW);
        fireEvent.click(await editTitle());

        const prompt = await screen.findByRole("alertdialog");
        expect(within(prompt).getByText("Save your changes first?")).toBeTruthy();
        expect(syncCalls()).toEqual([]);
        expect(saveCalls()).toHaveLength(0);
        expect(mockToast.success).not.toHaveBeenCalledWith("Schema already in sync.");
    });

    it("cancelling saves nothing and syncs nothing", async () => {
        installApi(PREVIEW);
        fireEvent.click(await editTitle());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Cancel" }));

        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
        expect(saveCalls()).toHaveLength(0);
        expect(syncCalls()).toEqual([]);
    });

    it("Save and sync saves the edits, then previews the sync of the saved form", async () => {
        installApi(PREVIEW);
        fireEvent.click(await editTitle());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save and sync" }));

        await waitFor(() => expect(syncCalls()).toEqual(["/api/admin/forms/form-1/sync-schema?dry_run=true"]));
        const sent = JSON.parse(saveCalls()[0][2]!.body as string) as { document_json: { title: string } };
        expect(sent.document_json.title).toBe("Admission Form 2027");
        expect(await screen.findByText("Update Report Card v1?")).toBeTruthy();
        // The save came before the preview.
        const order = mockFetch.mock.calls.map(([path, , init]) => `${init?.method ?? "GET"} ${path}`);
        expect(order.indexOf("PATCH /api/admin/forms/form-1")).toBeLessThan(
            order.indexOf("POST /api/admin/forms/form-1/sync-schema?dry_run=true"),
        );
    });

    it("does not sync when the save fails", async () => {
        installApi(PREVIEW, [], 500);
        fireEvent.click(await editTitle());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save and sync" }));

        await waitFor(() => expect(mockToast.error).toHaveBeenCalled());
        expect(syncCalls()).toEqual([]);
    });

    it("syncs straight away once the edits are saved", async () => {
        installApi(PREVIEW);
        const syncButton = await editTitle();
        fireEvent.click(screen.getByRole("button", { name: /^Save$/ }));
        await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("Form saved."));

        fireEvent.click(syncButton);

        expect(await screen.findByText("Update Report Card v1?")).toBeTruthy();
        expect(screen.queryByText("Save your changes first?")).toBeNull();
    });

    it("leaves another form alone when it is opened while a save is still running", async () => {
        const OTHER_FORM = { ...LINKED_FORM, id: "form-2", name: "Report Card Form", extraction_schema_id: "schema-2" } as FormRecord;
        let finishSave: (response: Response) => void = () => {};
        mockFetch.mockImplementation(async (path: string, _token: string, init?: RequestInit) => {
            const method = init?.method ?? "GET";
            if (path === "/api/admin/forms" && method === "GET") return jsonResponse([LINKED_FORM, OTHER_FORM]);
            if (path === "/api/admin/forms/form-1" && method === "PATCH") {
                const sent = JSON.parse(init?.body as string) as { document_json: unknown };
                return new Promise<Response>((resolve) => {
                    finishSave = () => resolve(jsonResponse({ ...LINKED_FORM, document_json: sent.document_json }));
                });
            }
            if (path.includes("/sync-schema")) return jsonResponse(PREVIEW);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            return jsonResponse({ detail: "not mocked" }, 404);
        });

        fireEvent.click(await editTitle());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save and sync" }));
        await waitFor(() => expect(saveCalls()).toHaveLength(1));

        // Form B is opened before form A's save finishes.
        fireEvent.click(screen.getByText("Report Card Form"));
        await act(async () => {
            finishSave(jsonResponse({}));
        });
        await waitFor(() => expect(mockToast.success).toHaveBeenCalledWith("Form saved."));

        // Form A's sync did not go ahead, and form B is shown as it was opened, with no unsaved changes.
        expect(syncCalls()).toEqual([]);
        expect((screen.getByPlaceholderText("Form title") as HTMLInputElement).value).toBe("Untitled Form");
        fireEvent.click(screen.getByRole("button", { name: "Sync fields" }));
        expect(await screen.findByText("Update Report Card v1?")).toBeTruthy();
        expect(screen.queryByText("Save your changes first?")).toBeNull();
        expect(syncCalls()).toEqual(["/api/admin/forms/form-2/sync-schema?dry_run=true"]);
    });

    /** A save that waits until finishSave is called. */
    function installSlowSave(forms: FormRecord[] = [LINKED_FORM]) {
        const pending: { finish: () => void } = { finish: () => {} };
        mockFetch.mockImplementation(async (path: string, _token: string, init?: RequestInit) => {
            const method = init?.method ?? "GET";
            if (path === "/api/admin/forms" && method === "GET") return jsonResponse(forms);
            if (path === "/api/admin/forms/form-1" && method === "PATCH") {
                const sent = JSON.parse(init?.body as string) as { document_json: unknown };
                return new Promise<Response>((resolve) => {
                    pending.finish = () => resolve(jsonResponse({ ...LINKED_FORM, document_json: sent.document_json }));
                });
            }
            if (path.includes("/sync-schema")) return jsonResponse(PREVIEW);
            if (path.startsWith("/api/admin/document-types")) return jsonResponse([]);
            return jsonResponse({ detail: "not mocked" }, 404);
        });
        return pending;
    }

    it("shows the saved copy when the same form is opened again while it saves", async () => {
        const pending = installSlowSave();
        fireEvent.click(await editTitle());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save and sync" }));
        await waitFor(() => expect(saveCalls()).toHaveLength(1));

        // Reopened from the list, which still has the copy from before the save.
        fireEvent.click(screen.getByText("Admission Form"));
        expect((screen.getByPlaceholderText("Form title") as HTMLInputElement).value).toBe("Untitled Form");
        await act(async () => {
            pending.finish();
        });

        await waitFor(() =>
            expect((screen.getByPlaceholderText("Form title") as HTMLInputElement).value).toBe("Admission Form 2027"),
        );
        expect(syncCalls()).toEqual([]);
        // The saved copy is shown with no unsaved changes, so Sync goes straight to the preview.
        fireEvent.click(screen.getByRole("button", { name: "Sync fields" }));
        expect(await screen.findByText("Update Report Card v1?")).toBeTruthy();
        expect(screen.queryByText("Save your changes first?")).toBeNull();
    });

    it("asks again instead of syncing when the form is edited while it saves", async () => {
        const pending = installSlowSave();
        fireEvent.click(await editTitle());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Save and sync" }));
        await waitFor(() => expect(saveCalls()).toHaveLength(1));

        fireEvent.change(screen.getByPlaceholderText("Form title"), { target: { value: "Admission Form 2028" } });
        await act(async () => {
            pending.finish();
        });

        expect(await screen.findByText("Save your changes first?")).toBeTruthy();
        expect(syncCalls()).toEqual([]);
    });

    it("Sync saved version previews the saved form and keeps the edits unsaved", async () => {
        installApi(PREVIEW);
        fireEvent.click(await editTitle());
        fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Sync saved version" }));

        expect(await screen.findByText("Update Report Card v1?")).toBeTruthy();
        expect(saveCalls()).toHaveLength(0);
        expect((screen.getByPlaceholderText("Form title") as HTMLInputElement).value).toBe("Admission Form 2027");
    });

    it("still lets the saved version be synced when the edits cannot be saved", async () => {
        const withUnresolved = {
            ...LINKED_FORM,
            document_json: {
                ...LINKED_FORM.document_json,
                sections: [
                    {
                        id: "s1",
                        heading: "General",
                        fields: [],
                        blocks: [{ type: "unresolved_field", id: "u1", field_key: "invented", label: "Invented" }],
                    },
                ],
            },
        } as FormRecord;
        installSlowSave([withUnresolved]);
        fireEvent.click(await editTitle());

        const prompt = await screen.findByRole("alertdialog");
        expect(prompt.textContent).toContain("cannot be saved yet");
        expect(within(prompt).queryByRole("button", { name: "Save and sync" })).toBeNull();
        fireEvent.click(within(prompt).getByRole("button", { name: "Sync saved version" }));

        expect(await screen.findByText("Update Report Card v1?")).toBeTruthy();
        expect(saveCalls()).toHaveLength(0);
    });
});

