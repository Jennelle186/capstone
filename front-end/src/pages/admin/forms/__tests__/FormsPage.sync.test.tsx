import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
function installApi(preview: SyncSchemaResult, confirmResponses: Response[] = []) {
    mockFetch.mockImplementation(async (path: string, _token: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        if (path === "/api/admin/forms" && method === "GET") return jsonResponse([LINKED_FORM]);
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
