"use client";

import { useAuth } from "@clerk/clerk-react";
import { Download, Eye, FilePlus, Loader2, Pencil, Printer, RefreshCw, Save, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import CreateFormModal from "@/components/admin/forms/CreateFormModal";
import FormList from "@/components/admin/forms/FormList";
import FormPaper from "@/components/admin/forms/FormPaper";
import FormPrintRoot from "@/components/admin/forms/FormPrintRoot";
import PageSettingsPanel from "@/components/admin/forms/PageSettingsPanel";
import type { PrintMetrics } from "@/components/admin/forms/FormPrintDocument";
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { fetchWithClerkAuth } from "@/lib/api";
import { fieldsToBlocks, isPersistable, parseStructuredDocument, updatePageSettings } from "@/lib/formLayout";
import type { DocumentTypeApiRecord } from "@/types/documentType";
import type { FormPaperMode, FormRecord, FormUpdatePayload, StructuredFormDocument, SyncSchemaResult } from "@/types/form";
import type { LucideIcon } from "lucide-react";

export default function FormsPage() {
    const { getToken: _getToken, isLoaded, isSignedIn } = useAuth();
    const getTokenRef = useRef(_getToken);
    getTokenRef.current = _getToken;

    const [forms, setForms] = useState<FormRecord[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [selectedForm, setSelectedForm] = useState<FormRecord | null>(null);
    // Counts form openings, including opening the same form again. A save that finishes after a later opening
    // leaves the page alone, as the form shown is no longer the one that was saved.
    const openCountRef = useRef(0);
    const selectedIdRef = useRef<string | null>(null);
    selectedIdRef.current = selectedId;
    const [doc, setDoc] = useState<StructuredFormDocument | null>(null);
    const [isLegacy, setIsLegacy] = useState(false);
    const [mode, setMode] = useState<FormPaperMode>("edit");
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    const [createOpen, setCreateOpen] = useState(false);
    const [documentTypes, setDocumentTypes] = useState<DocumentTypeApiRecord[]>([]);
    const [printMetrics, setPrintMetrics] = useState<PrintMetrics | null>(null);
    // What Sync fields would change, shown for confirmation before the linked schema is changed.
    // changedNotice is set when a confirm was refused because the changes no longer matched the preview.
    const [syncPreview, setSyncPreview] = useState<{ formId: string; result: SyncSchemaResult; changedNotice?: string } | null>(null);
    const [isSyncing, setIsSyncing] = useState(false);
    // The form as last opened or saved. Sync reads the saved form, so edits made since are offered for saving first.
    const [savedSnapshot, setSavedSnapshot] = useState<string | null>(null);
    const docSnapshot = useMemo(() => (doc ? JSON.stringify(doc) : null), [doc]);
    const hasUnsavedChanges = docSnapshot !== null && docSnapshot !== savedSnapshot;
    // The form as currently edited, read after a save finishes, since the editor stays usable while it runs.
    const docSnapshotRef = useRef(docSnapshot);
    docSnapshotRef.current = docSnapshot;
    const hasUnsavedChangesRef = useRef(hasUnsavedChanges);
    hasUnsavedChangesRef.current = hasUnsavedChanges;
    const [saveBeforeSyncOpen, setSaveBeforeSyncOpen] = useState(false);

    // The guide shows the Create form dialog on its dialog steps, closes it on other steps and when it ends.
    // While the guide shows the dialog, a click outside it does not close it, so the guide panel stays usable.
    const [tourDialogOpen, setTourDialogOpen] = useState(false);
    useEffect(() => {
        const onStep = (event: Event) => {
            const detail = (event as CustomEvent<{ dialog: string | null }>).detail;
            const open = detail?.dialog === "create-form";
            setTourDialogOpen(open);
            setCreateOpen(open);
        };
        window.addEventListener("admin-tour:step", onStep);
        return () => window.removeEventListener("admin-tour:step", onStep);
    }, []);

    const request = useCallback(async (path: string, init?: RequestInit): Promise<Response> => {
        const token = await getTokenRef.current();
        if (!token) throw new Error("Missing admin authentication token.");
        return fetchWithClerkAuth(path, token, init);
    }, []);

    const handlePrintMeasured = useCallback((metrics: PrintMetrics) => {
        setPrintMetrics((prev) =>
            prev &&
            prev.pageCount === metrics.pageCount &&
            Math.abs(prev.scale - metrics.scale) < 0.001
                ? prev
                : metrics,
        );
    }, []);

    const loadForms = useCallback(async () => {
        setIsLoading(true);
        try {
            const res = await request("/api/admin/forms");
            if (!res.ok) throw new Error(`Failed to load forms (${res.status}).`);
            const list = (await res.json()) as FormRecord[];
            setForms(list);
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to load forms.");
        } finally {
            setIsLoading(false);
        }
    }, [request]);

    useEffect(() => {
        if (isLoaded && isSignedIn) {
            void loadForms();
        }
    }, [isLoaded, isSignedIn, loadForms]);

    useEffect(() => {
        if (!isLoaded || !isSignedIn) return;
        void (async () => {
            try {
                const res = await request("/api/admin/document-types?status=active");
                if (!res.ok) return;
                setDocumentTypes((await res.json()) as DocumentTypeApiRecord[]);
            } catch {
                // Non-fatal: the dropdown simply stays empty.
            }
        })();
    }, [isLoaded, isSignedIn, request]);

    const handleSelect = (form: FormRecord) => {
        openCountRef.current += 1;
        setSelectedId(form.id);
        setSelectedForm(form);
        const parsed = parseStructuredDocument(form.document_json);
        const normalized = parsed ? fieldsToBlocks(parsed) : null;
        setDoc(normalized);
        setSavedSnapshot(normalized ? JSON.stringify(normalized) : null);
        setIsLegacy(parsed === null);
        setMode("edit");
        setPrintMetrics(null);
    };

    const handleCreated = (form: FormRecord) => {
        void loadForms();
        handleSelect(form);
    };

    /** Saves the form. Resolves to the form as saved, or null when it was not saved or another form was
     *  opened meanwhile. */
    const saveForm = async (): Promise<string | null> => {
        if (!selectedForm || !doc) return null;
        if (!isPersistable(doc)) {
            toast.error("This form has unresolved AI-generated fields. Map or delete them before saving.");
            return null;
        }
        // The form as sent. Edits made while the save is in progress still count as unsaved afterwards.
        const sentSnapshot = JSON.stringify(doc);
        const openCount = openCountRef.current;
        setIsSaving(true);
        try {
            const payload: FormUpdatePayload = {
                name: selectedForm.name,
                description: selectedForm.description,
                document_type_id: selectedForm.document_type_id,
                document_json: doc,
            };
            const res = await request(`/api/admin/forms/${selectedForm.id}`, {
                method: "PATCH",
                body: JSON.stringify(payload),
            });
            if (!res.ok) throw new Error(`Save failed (${res.status}).`);
            const updated = (await res.json()) as FormRecord;
            setForms((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
            toast.success("Form saved.");
            // A form was opened while this one saved. The caller does not go on to sync what is no longer shown.
            if (openCountRef.current !== openCount) {
                // It was this same form again, opened from the list's copy from before the save. Unless it has been
                // edited since, show the saved copy, so a later Save does not write the older copy over it.
                if (selectedIdRef.current === updated.id && !hasUnsavedChangesRef.current) handleSelect(updated);
                return null;
            }
            setSelectedForm(updated);
            setSavedSnapshot(sentSnapshot);
            return sentSnapshot;
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to save form.");
            return null;
        } finally {
            setIsSaving(false);
        }
    };

    const handleSave = async () => {
        await saveForm();
    };

    const handleDelete = async (id: string) => {
        try {
            const res = await request(`/api/admin/forms/${id}`, { method: "DELETE" });
            if (!res.ok) throw new Error(`Delete failed (${res.status}).`);
            setForms((prev) => prev.filter((f) => f.id !== id));
            if (selectedId === id) {
                setSelectedId(null);
                setSelectedForm(null);
                openCountRef.current += 1;
                setDoc(null);
                setSavedSnapshot(null);
                setIsLegacy(false);
                setPrintMetrics(null);
            }
            toast.success("Form deleted.");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to delete form.");
        }
    };

    const handleDraftSchema = async () => {
        if (!selectedForm) return;
        try {
            const res = await request(`/api/admin/forms/${selectedForm.id}/draft-schema`, { method: "POST" });
            if (!res.ok) {
                const detail = (await res.json().catch(() => null)) as { detail?: string } | null;
                throw new Error(detail?.detail ?? `Draft schema failed (${res.status}).`);
            }
            toast.success("Draft extraction schema created from this form.");
            const fres = await request(`/api/admin/forms/${selectedForm.id}`);
            if (fres.ok) {
                const updated = (await fres.json()) as FormRecord;
                setForms((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
                handleSelect(updated);
            }
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to create draft schema.");
        }
    };

    // A dry run lists the changes. A confirm sends back the changes the admin saw, and the server applies the
    // sync only if it would make exactly those changes.
    const postSync = async (formId: string, confirmed: SyncSchemaResult | null): Promise<SyncSchemaResult> => {
        const res = await request(
            `/api/admin/forms/${formId}/sync-schema${confirmed ? "" : "?dry_run=true"}`,
            confirmed
                ? {
                      method: "POST",
                      body: JSON.stringify({
                          added: confirmed.added,
                          updated: confirmed.updated,
                          removed: confirmed.removed,
                      }),
                  }
                : { method: "POST" },
        );
        if (!res.ok) {
            const body = (await res.json().catch(() => null)) as { detail?: unknown } | null;
            const detail = body?.detail;
            if (res.status === 409 && detail && typeof detail === "object" && "preview" in detail) {
                const conflict = detail as { message?: string; preview: SyncSchemaResult };
                throw new SyncChangedError(conflict.message ?? "The form changed since the preview.", conflict.preview);
            }
            throw new Error(typeof detail === "string" ? detail : `Sync failed (${res.status}).`);
        }
        return (await res.json()) as SyncSchemaResult;
    };

    // Sync reads the saved form, so with unsaved edits it first offers to save them. Otherwise the preview
    // would leave them out, and could even say the schema is already in sync.
    const handleSyncSchema = async () => {
        if (!selectedForm || isSyncing || isSaving) return;
        if (hasUnsavedChanges) {
            setSaveBeforeSyncOpen(true);
            return;
        }
        await previewSync();
    };

    const saveThenSync = async () => {
        setSaveBeforeSyncOpen(false);
        const saved = await saveForm();
        if (saved === null) return;
        // The form was edited while it saved, so the saved copy is not what is shown. Ask again.
        if (docSnapshotRef.current !== saved) {
            setSaveBeforeSyncOpen(true);
            return;
        }
        await previewSync();
    };

    // Sync from the last saved form, leaving the unsaved edits as they are. The only way to sync while the
    // edits cannot be saved, such as with AI-generated fields that are not mapped yet.
    const syncSavedVersion = async () => {
        setSaveBeforeSyncOpen(false);
        await previewSync();
    };

    const canSaveEdits = doc !== null && isPersistable(doc);

    // Sync changes the linked schema, which may be the active one, so it first shows what would change.
    const previewSync = async () => {
        if (!selectedForm || isSyncing) return;
        setIsSyncing(true);
        try {
            const preview = await postSync(selectedForm.id, null);
            if (!preview.added.length && !preview.updated.length && !preview.removed.length) {
                toast.success(
                    preview.blocked_removals.length
                        ? `Schema already in sync. ${preview.blocked_removals.length} field(s) are kept because other fields use them.`
                        : "Schema already in sync.",
                );
                return;
            }
            setSyncPreview({ formId: selectedForm.id, result: preview });
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to sync schema.");
        } finally {
            setIsSyncing(false);
        }
    };

    const confirmSync = async () => {
        const pending = syncPreview;
        setSyncPreview(null);
        if (!pending) return;
        setIsSyncing(true);
        try {
            const result = await postSync(pending.formId, pending.result);
            const parts = [
                result.added.length ? `${result.added.length} added` : null,
                result.updated.length ? `${result.updated.length} updated` : null,
                result.removed.length ? `${result.removed.length} removed` : null,
                result.blocked_removals.length ? `${result.blocked_removals.length} kept (referenced)` : null,
            ].filter(Boolean);
            toast.success(parts.length ? `Schema synced: ${parts.join(", ")}.` : "Schema already in sync.");
        } catch (error) {
            if (error instanceof SyncChangedError) {
                const next = error.preview;
                if (!next.added.length && !next.updated.length && !next.removed.length) {
                    toast.info("The form changed since the preview, and the schema is now already in sync.");
                    return;
                }
                // Nothing was saved. The dialog opens again with the changes as they are now.
                setSyncPreview({ formId: pending.formId, result: next, changedNotice: error.message });
                return;
            }
            toast.error(error instanceof Error ? error.message : "Failed to sync schema.");
        } finally {
            setIsSyncing(false);
        }
    };

    const handleExportDocx = async () => {
        if (!selectedForm) return;
        try {
            const res = await request(`/api/admin/forms/${selectedForm.id}/export.docx`);
            if (!res.ok) throw new Error(`Export failed (${res.status}).`);
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = `${selectedForm.name || "form"}.docx`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            toast.success("Form exported as .docx.");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to export form.");
        }
    };

    return (
        // minmax(0, ...) lets each column shrink to the screen. Without it, the editor's wide page
        // sets the column width and pushes the whole page sideways on phones.
        <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[300px_minmax(0,1fr)]">
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
                {isLoading ? (
                    <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" />
                ) : (
                    <FormList
                        forms={forms}
                        selectedId={selectedId}
                        onSelect={handleSelect}
                        onDelete={handleDelete}
                        onCreate={() => setCreateOpen(true)}
                    />
                )}
            </div>

            <div className="min-w-0">
                {selectedForm && isLegacy ? (
                    <LegacyNotice />
                ) : selectedForm && doc ? (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-3">
                            <div className="grid w-full max-w-md gap-2">
                                <Input
                                    value={selectedForm.name}
                                    onChange={(e) => setSelectedForm((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
                                    className="h-8 font-semibold"
                                    placeholder="Form name"
                                />
                                <Textarea
                                    value={selectedForm.description ?? ""}
                                    onChange={(e) =>
                                        setSelectedForm((prev) => (prev ? { ...prev, description: e.target.value } : prev))
                                    }
                                    className="min-h-9 text-xs"
                                    placeholder="Description (optional)"
                                />
                            </div>
                            <div className="flex flex-wrap items-center gap-2">
                                {printMetrics && (
                                    <span
                                        title="Estimated printed pages"
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[10px] font-medium text-slate-500"
                                    >
                                        <Printer className="h-3.5 w-3.5" />
                                        {printMetrics.pageCount === 1 ? "1 page" : `~${printMetrics.pageCount} pages`}
                                        {Math.round(printMetrics.scale * 100) < 100 &&
                                            ` · ${Math.round(printMetrics.scale * 100)}%`}
                                    </span>
                                )}
                                <Select
                                    value={selectedForm.document_type_id ?? "__none__"}
                                    onValueChange={(value) =>
                                        setSelectedForm((prev) =>
                                            prev ? { ...prev, document_type_id: value === "__none__" ? null : value } : prev,
                                        )
                                    }
                                >
                                    <SelectTrigger className="h-8 w-48" title="Document type">
                                        <SelectValue placeholder="Document type" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="__none__">No document type</SelectItem>
                                        {documentTypes.map((type) => (
                                            <SelectItem key={type.id} value={type.id}>
                                                {type.name}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <div className="flex rounded-lg border border-slate-200 p-0.5">
                                    <SegmentButton
                                        active={mode === "edit"}
                                        onClick={() => setMode("edit")}
                                        icon={Pencil}
                                        label="Edit"
                                    />
                                    <SegmentButton
                                        active={mode === "preview"}
                                        onClick={() => setMode("preview")}
                                        icon={Eye}
                                        label="Preview"
                                    />
                                </div>
                                {selectedForm.extraction_schema_name && (
                                    <span
                                        title="Linked extraction schema"
                                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[10px] font-medium text-slate-500"
                                    >
                                        {selectedForm.extraction_schema_name}
                                    </span>
                                )}
                                {selectedForm.extraction_schema_id ? (
                                    <Button variant="outline" size="sm" onClick={() => void handleSyncSchema()} disabled={isSyncing} className="gap-1.5" data-tour="forms-sync">
                                        {isSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                                        Sync fields
                                    </Button>
                                ) : (
                                    <Button variant="outline" size="sm" onClick={handleDraftSchema} className="gap-1.5" data-tour="forms-draft-schema">
                                        <FilePlus className="h-3.5 w-3.5" />
                                        Draft schema
                                    </Button>
                                )}
                                <Button variant="outline" size="sm" onClick={handleExportDocx} className="gap-1.5">
                                    <Download className="h-3.5 w-3.5" />
                                    Export .docx
                                </Button>
                                <Button onClick={handleSave} disabled={isSaving} className="gap-1.5">
                                    {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                                    {isSaving ? "Saving…" : "Save"}
                                </Button>
                            </div>
                        </div>

                        <PageSettingsPanel
                            page={doc.page}
                            onChange={(patch) => setDoc((prev) => (prev ? updatePageSettings(prev, patch) : prev))}
                        />

                        <div className="overflow-x-auto rounded-2xl bg-slate-100/70 p-6">
                            <FormPaper doc={doc} mode={mode} onChange={setDoc} />
                        </div>
                    </div>
                ) : (
                    <div className="flex min-h-[400px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-slate-200 p-8 text-center">
                        <p className="text-sm text-slate-500">Select a form to edit, or create a new one.</p>
                        <Button onClick={() => setCreateOpen(true)}>Create form</Button>
                    </div>
                )}
            </div>

            {selectedForm && doc && !isLegacy && (
                <FormPrintRoot doc={doc} onMeasured={handlePrintMeasured} />
            )}

            <CreateFormModal
                open={createOpen}
                onOpenChange={setCreateOpen}
                onCreated={handleCreated}
                preventOutsideClose={tourDialogOpen}
            />

            <AlertDialog open={saveBeforeSyncOpen} onOpenChange={setSaveBeforeSyncOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Save your changes first?</AlertDialogTitle>
                        <AlertDialogDescription>
                            {canSaveEdits
                                ? "This form has unsaved changes. Sync fields uses the saved form. Save and sync includes your changes. Sync saved version leaves them out."
                                : "This form has unsaved changes that cannot be saved yet, because some AI-generated fields are not mapped. You can sync the saved version, which leaves your changes out."}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction variant="outline" onClick={() => void syncSavedVersion()}>
                            Sync saved version
                        </AlertDialogAction>
                        {canSaveEdits ? (
                            <AlertDialogAction onClick={() => void saveThenSync()}>Save and sync</AlertDialogAction>
                        ) : null}
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <AlertDialog open={syncPreview !== null} onOpenChange={(open) => { if (!open) setSyncPreview(null); }}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>
                            Update {syncPreview?.result.schema_name || "the linked schema"}?
                        </AlertDialogTitle>
                        <AlertDialogDescription>
                            {syncPreview?.result.schema_status === "active"
                                ? "This is the active schema. New submissions of this document type are extracted with it as soon as you sync."
                                : "The linked extraction schema is changed to match this form's saved fields."}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    {syncPreview?.changedNotice ? (
                        <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                            {syncPreview.changedNotice} Nothing was saved. These are the changes now.
                        </p>
                    ) : null}
                    {syncPreview ? <SyncChangeList result={syncPreview.result} /> : null}
                    <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                            variant={syncPreview?.result.removed.length ? "destructive" : "default"}
                            onClick={() => void confirmSync()}
                        >
                            Sync fields
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </div>
    );
}

/** A confirmed sync was refused because it would no longer make the previewed changes. */
class SyncChangedError extends Error {
    readonly preview: SyncSchemaResult;

    constructor(message: string, preview: SyncSchemaResult) {
        super(message);
        this.name = "SyncChangedError";
        this.preview = preview;
    }
}

function SyncChangeList({ result }: { result: SyncSchemaResult }) {
    const groups: { title: string; keys: string[]; tone: string }[] = [
        { title: "Added to the schema", keys: result.added, tone: "text-emerald-700" },
        { title: "Updated (label, type, options or section)", keys: result.updated, tone: "text-slate-700" },
        { title: "Removed from the schema", keys: result.removed, tone: "text-destructive" },
        { title: "Kept, because other fields use them", keys: result.blocked_removals, tone: "text-muted-foreground" },
    ];
    return (
        <div className="max-h-64 space-y-3 overflow-y-auto text-sm">
            {groups
                .filter((group) => group.keys.length > 0)
                .map((group) => (
                    <div key={group.title}>
                        <p className={`font-medium ${group.tone}`}>
                            {group.title} ({group.keys.length})
                        </p>
                        <ul className="mt-1 flex flex-wrap gap-1">
                            {group.keys.map((key) => (
                                <li key={key} className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
                                    {key}
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
        </div>
    );
}

function LegacyNotice() {
    return (
        <div className="flex min-h-[400px] flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-amber-300 bg-amber-50/50 p-8 text-center">
            <TriangleAlert className="h-6 w-6 text-amber-500" />
            <p className="text-sm font-medium text-amber-800">This form uses an older layout format.</p>
            <p className="max-w-sm text-xs text-amber-700">
                It was saved before the structured form designer. Recreate it with the current designer to edit its layout.
            </p>
        </div>
    );
}

function SegmentButton({
    active,
    onClick,
    icon: Icon,
    label,
}: {
    active: boolean;
    onClick: () => void;
    icon: LucideIcon;
    label: string;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                active ? "bg-primary text-primary-foreground shadow-sm" : "text-slate-500 hover:text-slate-800"
            }`}
        >
            <Icon className="h-3.5 w-3.5" />
            {label}
        </button>
    );
}
