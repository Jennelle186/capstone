import { useAuth } from "@clerk/clerk-react";
import { Loader2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useBlocker, useSearchParams } from "react-router";
import { toast } from "sonner";

import ExtractionLayout from "@/components/admin/extraction-schemas/ExtractionLayout";
import { fetchWithClerkAuth } from "@/lib/api";
import { parseDocumentManagementApiError } from "@/lib/document-management-utils";
import {
    createEmptyPayload,
    createField,
    getSchemaFields,
    hasSchemaProperties,
    normalizeFieldKey,
    orderFieldsBySection,
    patchSchemaField,
    preparePayload,
    removeSchemaField,
    restoreSchemaField,
    sampleLinkExpired,
    takeSchemaFieldNode,
} from "@/lib/schema-utils";
import type { DocumentTypeApiRecord } from "@/types/documentType";
import { fieldsMissingLabel } from "@/lib/schema-utils";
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
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import type { TourStartRequest } from "@/types/tutorial";
import type {
    CanonicalKeyItem,
    CanonicalKeyRegistrationPayload,
    CanonicalKeysResponse,
} from "@/types/analytics";
import type {
    ExtractionSchemaField,
    ExtractionSchemaGenerateResponse,
    ExtractionSchemaSampleUrlResponse,
    SamplePreviewState,
    ExtractionSchemaPayload,
    ExtractionSchemaRecord,
    SandboxExtractionResponse,
} from "@/types/extractionSchema";

export default function ExtractionSchemasPage() {
    const { getToken: _getToken, isLoaded, isSignedIn } = useAuth();
    const getTokenRef = useRef(_getToken);
    getTokenRef.current = _getToken;

    const [schemas, setSchemas] = useState<ExtractionSchemaRecord[]>([]);
    const [documentTypes, setDocumentTypes] = useState<DocumentTypeApiRecord[]>([]);
    const [selectedSchemaId, setSelectedSchemaId] = useState<string | null>(null);
    const [initialForm] = useState<ExtractionSchemaPayload>(createEmptyPayload);
    const [formState, setFormState] = useState<ExtractionSchemaPayload>(initialForm);
    // The form as it was last loaded or saved. The form has unsaved changes when it differs from this.
    const [cleanSnapshot, setCleanSnapshot] = useState(() => formSnapshot(initialForm));
    const isDirty = useMemo(() => formSnapshot(formState) !== cleanSnapshot, [formState, cleanSnapshot]);
    // Changes whenever a different schema or a blank draft is opened, so an Undo from the old one is refused.
    const formSessionRef = useRef(0);
    // Replaces the whole form with a loaded, new or saved schema, and counts it as having no unsaved changes.
    const replaceForm = useCallback((loaded: ExtractionSchemaPayload) => {
        // A schema saved before fields were kept in section order is put in order here, so it does not
        // count as changed when opened.
        const next = { ...loaded, fields_json: orderFieldsBySection(loaded.fields_json) };
        setFormState(next);
        setCleanSnapshot(formSnapshot(next));
        formSessionRef.current += 1;
    }, []);
    const [isLoading, setIsLoading] = useState(true);
    const [isSaving, setIsSaving] = useState(false);
    // True while the guided tour runs. Saving and activating are off then, so nothing from a guide reaches the database.
    const [guideActive, setGuideActive] = useState(false);
    const [isGenerating, setIsGenerating] = useState(false);
    const [isActionPending, setIsActionPending] = useState(false);
    const [formError, setFormError] = useState("");
    // Shown under the upload area, and kept until the next upload, so a failed generation stays visible.
    const [generateError, setGenerateError] = useState("");
    const [sampleFiles, setSampleFiles] = useState<File[]>([]);
    const [samplePreviewUrls, setSamplePreviewUrls] = useState<string[]>([]);
    const [currentPageIndex, setCurrentPageIndex] = useState(0);
    const [isExtracting, setIsExtracting] = useState(false);
    const [sandboxResponse, setSandboxResponse] = useState<unknown>(null);
    const [canonicalKeySuggestions, setCanonicalKeySuggestions] = useState<CanonicalKeyItem[]>([]);
    const [analyticsGroupSuggestions, setAnalyticsGroupSuggestions] = useState<string[]>([]);

    const requestWithAdminAuth = useCallback(
        async (path: string, init?: RequestInit): Promise<unknown> => {
            const token = await getTokenRef.current();
            if (!token) throw new Error("Missing admin authentication token.");

            const response = await fetchWithClerkAuth(path, token, init);
            if (!response.ok) {
                let message = `Request failed with status ${response.status}.`;
                try {
                    const payload = (await response.json()) as unknown;
                    message = parseDocumentManagementApiError(payload, message);
                } catch {
                    // Ignore malformed payloads.
                }
                throw new Error(message);
            }
            return response.status === 204 ? null : ((await response.json()) as unknown);
        },
        [],
    );

    // False once the admin has left this page. A generation that finishes after that has no draft to fill.
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    // Deletes a generated sample that was never saved. The server refuses to delete a sample a schema still uses.
    const discardUnsavedSample = useCallback(
        async (fileId: string | null | undefined) => {
            if (!fileId) return;
            try {
                await requestWithAdminAuth("/api/admin/extraction-schemas/samples/discard", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ file_id: fileId }),
                });
            } catch {
                // The admin's work is not affected. The unused file is removed by the next cleanup.
                toast.error("Could not remove the replaced sample file. The next cleanup will remove it.");
            }
        },
        [requestWithAdminAuth],
    );

    const loadData = useCallback(async () => {
        setIsLoading(true);
        // The load may run twice (React StrictMode in development runs the effect twice), or finish after the
        // admin has already opened something. Only a load that finishes before any schema or draft is opened
        // opens the default schema, so a late one never replaces the open form and its edits.
        const sessionAtLoad = formSessionRef.current;
        try {
            const [schemaPayload, docTypePayload, canonicalKeysResult] = await Promise.allSettled([
                requestWithAdminAuth("/api/admin/extraction-schemas?status=all"),
                requestWithAdminAuth("/api/admin/document-types?status=all"),
                requestWithAdminAuth("/api/admin/analytics/canonical-keys"),
            ]);

            if (schemaPayload.status === "rejected") {
                toast.error(schemaPayload.reason instanceof Error ? schemaPayload.reason.message : "Failed to load extraction schemas.");
            }
            if (docTypePayload.status === "rejected") {
                toast.error(docTypePayload.reason instanceof Error ? docTypePayload.reason.message : "Failed to load document types.");
            }

            const payload = (schemaPayload.status === "fulfilled" ? schemaPayload.value : []) as ExtractionSchemaRecord[];
            setDocumentTypes((docTypePayload.status === "fulfilled" ? docTypePayload.value : []) as DocumentTypeApiRecord[]);
            setSchemas(payload);

            const canonicalKeys = canonicalKeysResult.status === "fulfilled"
                ? ((canonicalKeysResult.value as CanonicalKeysResponse | null)?.keys ?? [])
                : [];
            setCanonicalKeySuggestions(canonicalKeys);
            const groups = Array.from(
                new Set(
                    canonicalKeys
                        .map((item) => item.analytics_group)
                        .filter((g): g is string => typeof g === "string" && g.length > 0),
                ),
            ).sort();
            setAnalyticsGroupSuggestions(groups);

            const hasSchemaQuery = window.location.search.includes("s=");
            if (!hasSchemaQuery && payload.length > 0 && formSessionRef.current === sessionAtLoad) {
                const activeSchema = payload.find((schema) => schema.status === "active") ?? payload[0];
                setSelectedSchemaId(activeSchema.id);
                replaceForm({
                    name: activeSchema.name,
                    version_label: activeSchema.version_label ?? "",
                    effective_date: activeSchema.effective_date ?? "",
                    description: activeSchema.description ?? "",
                    schema_json: activeSchema.schema_json,
                    fields_json: getSchemaFields(activeSchema.schema_json, activeSchema.fields_json),
                    document_type_id: activeSchema.document_type_id ?? null,
                    status: activeSchema.status,
                    source_file_name: activeSchema.source_file_name,
                    generation_prompt: activeSchema.generation_prompt ?? "",
                });
            }
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to load extraction schemas.");
        } finally {
            setIsLoading(false);
        }
    }, [requestWithAdminAuth, replaceForm]);

    useEffect(() => {
        if (!isLoaded) return;
        if (!isSignedIn) {
            setIsLoading(false);
            return;
        }
        void loadData();
    }, [isLoaded, isSignedIn, loadData]);

    useEffect(() => {
        const urls = sampleFiles.map((file) => URL.createObjectURL(file));
        setSamplePreviewUrls(urls);
        return () => {
            urls.forEach((url) => URL.revokeObjectURL(url));
        };
    }, [sampleFiles]);

    // Preview of the sample in the builder.
    // A sample generated in this form (saved or not) is found by its storage key. The API does not send a saved
    // schema's key, so a saved schema with no new generation is found through the schema's own sample link.
    const [samplePreview, setSamplePreview] = useState<SamplePreviewState>({ url: null, error: "", loading: false });
    const [samplePreviewRefresh, setSamplePreviewRefresh] = useState(0);
    const savedSchemaHasSample = schemas.some((schema) => schema.id === selectedSchemaId && schema.has_sample);
    const samplePreviewPath = formState.sample_file_key
        ? `/api/admin/extraction-schemas/samples/url?file_id=${encodeURIComponent(formState.sample_file_key)}`
        : selectedSchemaId && savedSchemaHasSample
          ? `/api/admin/extraction-schemas/${selectedSchemaId}/sample-url`
          : null;

    // A new sample starts from an empty preview, so the one it replaced is never shown in the meantime.
    useEffect(() => {
        setSamplePreview({ url: null, error: "", loading: samplePreviewPath !== null });
    }, [samplePreviewPath]);

    // The link is asked for when the sample changes, and again only when the preview asks (Try again, or a link
    // that has expired by the time the preview is shown). Not on a timer: a new link would reload an open PDF and
    // lose the admin's page, and content that has loaded does not need the link any more.
    useEffect(() => {
        if (!samplePreviewPath) return;
        let cancelled = false;
        // A link that has run out is dropped while the new one loads. Shown again, it would load the storage
        // service's "access denied" page instead of the sample. A link that still works stays until the new one comes.
        setSamplePreview((prev) => ({
            ...prev,
            url: sampleLinkExpired(prev.expiresAt) ? null : prev.url,
            loading: true,
            error: "",
        }));
        requestWithAdminAuth(samplePreviewPath)
            .then((res) => {
                if (cancelled) return;
                const payload = res as ExtractionSchemaSampleUrlResponse;
                const expiresIn = Number.isFinite(payload.expires_in) ? payload.expires_in : 900;
                setSamplePreview({ url: payload.url, error: "", loading: false, expiresAt: Date.now() + expiresIn * 1000 });
            })
            .catch((error: unknown) => {
                if (cancelled) return;
                const message = error instanceof Error ? error.message : "Could not load the sample preview.";
                // A preview that is already showing stays. Only a sample with nothing to show gets the error.
                setSamplePreview((prev) => (prev.url ? { ...prev, loading: false } : { url: null, error: message, loading: false }));
            });
        return () => {
            cancelled = true;
        };
    }, [samplePreviewPath, samplePreviewRefresh, requestWithAdminAuth]);

    useEffect(() => {
        if (currentPageIndex >= sampleFiles.length) {
            setCurrentPageIndex(Math.max(0, sampleFiles.length - 1));
        }
    }, [sampleFiles.length, currentPageIndex]);

    const [searchParams] = useSearchParams();
    const initialParamAppliedRef = useRef(false);

    useEffect(() => {
        if (initialParamAppliedRef.current) return;
        if (schemas.length === 0) return;

        const schemaIdFromUrl = searchParams.get("s");
        if (!schemaIdFromUrl) return;

        const match = schemas.find((s) => s.id === schemaIdFromUrl);
        if (match) {
            setSelectedSchemaId(match.id);
            replaceForm({
                name: match.name,
                version_label: match.version_label ?? "",
                effective_date: match.effective_date ?? "",
                description: match.description ?? "",
                schema_json: match.schema_json,
                fields_json: getSchemaFields(match.schema_json, match.fields_json),
                document_type_id: match.document_type_id ?? null,
                status: match.status,
                source_file_name: match.source_file_name,
                generation_prompt: match.generation_prompt ?? "",
            });
            setSampleFiles([]);
            setCurrentPageIndex(0);
            setFormError("");
            setGenerateError("");
            initialParamAppliedRef.current = true;
        }
    }, [searchParams, schemas, replaceForm]);

    // Asks before unsaved changes are thrown away by opening another schema or a blank draft.
    type DiscardPrompt = { kind: "new" } | { kind: "select"; schemaId: string };
    const [discardPrompt, setDiscardPrompt] = useState<DiscardPrompt | null>(null);

    useEffect(() => {
        if (!isDirty) return;
        // Closing or reloading the tab would lose the edits, so the browser asks first.
        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            event.preventDefault();
            event.returnValue = "";
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }, [isDirty]);

    // Leaving for another page in the app (a sidebar link, Back) would also lose the edits, so it asks first.
    // A change to this page's own query string, such as ?schema=, is not leaving.
    const leaveBlocker = useBlocker(
        ({ currentLocation, nextLocation }) => isDirty && currentLocation.pathname !== nextLocation.pathname,
    );
    // Set when Discard changes is clicked, so the dialog closing afterwards does not cancel the navigation.
    const discardConfirmedRef = useRef(false);

    const startNewSchema = () => {
        // A generation fills the open draft when it finishes, so the draft must stay open until then.
        if (isGenerating) {
            toast.error("Wait for the schema generation to finish before starting a new schema.");
            return;
        }
        if (isDirty) {
            setDiscardPrompt({ kind: "new" });
            return;
        }
        openBlankDraft();
    };

    const openBlankDraft = () => {
        setSelectedSchemaId(null);
        replaceForm(createEmptyPayload());
        setSampleFiles([]);
        setCurrentPageIndex(0);
        setFormError("");
        setGenerateError("");
    };

    // Guided tour support. The tour starts from a blank draft (so it never edits a live schema
    // by accident), and when it ends it offers to remove only the fields it added.
    const formStateRef = useRef(formState);
    formStateRef.current = formState;
    const schemasRef = useRef(schemas);
    schemasRef.current = schemas;
    const selectedSchemaIdRef = useRef(selectedSchemaId);
    selectedSchemaIdRef.current = selectedSchemaId;
    const tourBaselineRef = useRef<Set<string> | null>(null);

    // Confirmation dialogs for the guide. "start" asks before a guide replaces the open schema;
    // "remove" asks before the fields added during a guide are removed.
    type TourPrompt =
        // unsavedName is set when the open schema had unsaved changes as the dialog opened. The dialog keeps that
        // wording while it closes, even though starting with a blank draft has by then cleared the changes.
        | { kind: "start"; request: TourStartRequest; unsavedName: string | null }
        | { kind: "remove"; ids: string[]; count: number };
    const [tourPrompt, setTourPrompt] = useState<TourPrompt | null>(null);
    // The prompt the dialog shows. It keeps the last prompt while the dialog closes, so the closing dialog
    // does not switch to the other prompt's text (such as "Remove the 0 fields") during its exit animation.
    const [shownTourPrompt, setShownTourPrompt] = useState<TourPrompt | null>(null);
    if (tourPrompt !== null && tourPrompt !== shownTourPrompt) setShownTourPrompt(tourPrompt);
    const promptDecidedRef = useRef(false);
    const isDirtyRef = useRef(isDirty);
    isDirtyRef.current = isDirty;
    // Reads only refs, so it never changes and the guide listeners below need not be set up again.
    const startPrompt = useCallback(
        (request: TourStartRequest): TourPrompt => ({
            kind: "start",
            request,
            unsavedName: isDirtyRef.current ? formStateRef.current.name.trim() || "this schema" : null,
        }),
        [],
    );

    const confirmTourPrompt = () => {
        const prompt = tourPrompt;
        if (!prompt) return;
        promptDecidedRef.current = true;
        setTourPrompt(null);
        if (prompt.kind === "start") {
            // The dialog told the admin that unsaved changes are lost. A sample generated in this form and never
            // saved goes with them, as with Discard changes.
            if (prompt.unsavedName !== null && !isSaving) void discardUnsavedSample(formStateRef.current.sample_file_key);
            const fresh = createEmptyPayload();
            setSelectedSchemaId(null);
            replaceForm(fresh);
            setSampleFiles([]);
            setCurrentPageIndex(0);
            setFormError("");
            setGenerateError("");
            tourBaselineRef.current = new Set(fresh.fields_json.map((field) => field.id));
            prompt.request.proceed();
            return;
        }
        const removeIds = new Set(prompt.ids);
        setFormState((prev) => ({
            ...prev,
            fields_json: prev.fields_json.filter((field) => !removeIds.has(field.id)),
        }));
    };

    const keepSchemaForTour = () => {
        const prompt = tourPrompt;
        if (!prompt || prompt.kind !== "start") return;
        promptDecidedRef.current = true;
        setTourPrompt(null);
        // Fields already saved in the schema are the baseline, so only fields added during the guide are offered for removal.
        tourBaselineRef.current = new Set(formStateRef.current.fields_json.map((field) => field.id));
        prompt.request.proceed();
    };

    const cancelTourPrompt = () => {
        const prompt = tourPrompt;
        promptDecidedRef.current = true;
        setTourPrompt(null);
        if (prompt?.kind === "start") tourBaselineRef.current = null;
    };

    const onTourPromptOpenChange = (open: boolean) => {
        if (open) return;
        // Closing after a button press is already handled. Closing any other way counts as cancel.
        if (!promptDecidedRef.current) cancelTourPrompt();
        promptDecidedRef.current = false;
    };

    // A guide requested while the schemas are still loading waits here until the open schema is known.
    const isLoadingRef = useRef(true);
    isLoadingRef.current = isLoading;
    const pendingStartRef = useRef<TourStartRequest | null>(null);
    // Archive and key registration are blocked during a guide, like Save and Activate.
    const guideActiveRef = useRef(false);
    guideActiveRef.current = guideActive;
    const isGeneratingRef = useRef(false);
    isGeneratingRef.current = isGenerating;
    // A generation replaces the draft's fields when it finishes, so edits made meanwhile would be lost.
    const refuseFieldEditWhileGenerating = () => {
        if (!isGeneratingRef.current) return false;
        toast.error("Wait for the schema generation to finish before editing fields.");
        return true;
    };

    useEffect(() => {
        // Runs before a guide starts. With no saved schema open, the guide starts straight away.
        // With a saved schema open, the admin chooses in a dialog first.
        const onRequestStart = (event: Event) => {
            const request = (event as CustomEvent<TourStartRequest>).detail;
            if (isGeneratingRef.current) {
                request.handled = true;
                toast.error("Wait for the schema generation to finish before starting the guide.");
                return;
            }
            // The schemas are still loading, so the open schema is not known yet. Wait for the load to finish.
            if (isLoadingRef.current) {
                request.handled = true;
                pendingStartRef.current = request;
                return;
            }
            if (!selectedSchemaIdRef.current) {
                tourBaselineRef.current = new Set(formStateRef.current.fields_json.map((field) => field.id));
                return;
            }
            request.handled = true;
            promptDecidedRef.current = false;
            setTourPrompt(startPrompt(request));
        };

        const onStart = () => {
            setGuideActive(true);
        };

        const onEnd = () => {
            setGuideActive(false);
            const baseline = tourBaselineRef.current;
            tourBaselineRef.current = null;
            if (!baseline) return;
            const added = formStateRef.current.fields_json.filter((field) => !baseline.has(field.id));
            if (added.length === 0) return;
            promptDecidedRef.current = false;
            setTourPrompt({
                kind: "remove",
                ids: added.map((field) => field.id),
                count: added.length,
            });
        };

        window.addEventListener("admin-tour:request-start", onRequestStart);
        window.addEventListener("admin-tour:start", onStart);
        window.addEventListener("admin-tour:end", onEnd);
        return () => {
            window.removeEventListener("admin-tour:request-start", onRequestStart);
            window.removeEventListener("admin-tour:start", onStart);
            window.removeEventListener("admin-tour:end", onEnd);
        };
    }, [startPrompt]);

    // Runs the start request that arrived during loading, once the schemas have loaded.
    useEffect(() => {
        if (isLoading) return;
        const request = pendingStartRef.current;
        if (!request) return;
        pendingStartRef.current = null;
        if (!selectedSchemaIdRef.current) {
            tourBaselineRef.current = new Set(formStateRef.current.fields_json.map((field) => field.id));
            request.proceed();
            return;
        }
        promptDecidedRef.current = false;
        setTourPrompt(startPrompt(request));
    }, [isLoading, startPrompt]);

    const selectSchema = (schema: ExtractionSchemaRecord) => {
        setSelectedSchemaId(schema.id);
        replaceForm({
            name: schema.name,
            version_label: schema.version_label ?? "",
            effective_date: schema.effective_date ?? "",
            description: schema.description ?? "",
            schema_json: schema.schema_json,
            fields_json: getSchemaFields(schema.schema_json, schema.fields_json),
            document_type_id: schema.document_type_id ?? null,
            status: schema.status,
            source_file_name: schema.source_file_name,
            generation_prompt: schema.generation_prompt ?? "",
        });
        setSampleFiles([]);
        setCurrentPageIndex(0);
        setFormError("");
        setGenerateError("");
    };

    // Signed link to a saved schema's sample, for the preview in the Available Schemas list.
    const requestSampleUrl = useCallback(
        async (schemaId: string) =>
            (await requestWithAdminAuth(`/api/admin/extraction-schemas/${schemaId}/sample-url`)) as ExtractionSchemaSampleUrlResponse,
        [requestWithAdminAuth],
    );

    const handleSchemaSelectChange = (schemaId: string) => {
        // A generation fills the open draft when it finishes. Switching now would merge it into the wrong schema.
        if (isGenerating) {
            toast.error("Wait for the schema generation to finish before switching schemas.");
            return;
        }
        const schema = schemas.find((item) => item.id === schemaId);
        if (!schema) return;
        if (isDirty) {
            setDiscardPrompt({ kind: "select", schemaId });
            return;
        }
        selectSchema(schema);
    };

    const confirmDiscard = () => {
        discardConfirmedRef.current = true;
        // A sample generated in this form and never saved would otherwise stay in storage until the next cleanup.
        // The server keeps a sample that a saved schema still uses, so this never removes a saved one.
        // Not while a save runs: that save may be storing this very sample, and the server only sees it as used
        // once the save has committed. If that save then fails, the next cleanup removes the sample.
        if (!isSaving) void discardUnsavedSample(formStateRef.current.sample_file_key);
        if (leaveBlocker.state === "blocked") {
            setDiscardPrompt(null);
            leaveBlocker.proceed();
            return;
        }
        const prompt = discardPrompt;
        setDiscardPrompt(null);
        if (!prompt) return;
        if (prompt.kind === "new") {
            openBlankDraft();
            return;
        }
        const schema = schemas.find((item) => item.id === prompt.schemaId);
        if (schema) selectSchema(schema);
    };

    // A saved schema that has no document type keeps that choice. Every other schema needs one.
    const allowNoDocumentType =
        selectedSchemaId !== null &&
        schemas.some((schema) => schema.id === selectedSchemaId && !schema.document_type_id);

    // Live File Testing files are test inputs only. The schema's sample stays the file it was generated from,
    // so a test upload never removes it. Only a new generation in the Builder replaces the sample.
    const handleSampleFilesChange = (files: File[]) => {
        setSampleFiles(files);
        setCurrentPageIndex(0);
    };

    // Clear empties the Live File Testing inputs only. The generated sample stays with the draft.
    const clearSampleFiles = () => {
        setSampleFiles([]);
        setCurrentPageIndex(0);
    };

    const removeFileAt = (index: number) => {
        setSampleFiles((prev) => prev.filter((_, i) => i !== index));
    };

    const handleDocumentTypeChange = useCallback((documentTypeId: string | null) => {
        setFormState((prev) => ({ ...prev, document_type_id: documentTypeId }));
    }, []);

    const handleFormPatch = useCallback((patch: Partial<ExtractionSchemaPayload>) => {
        setFormState((prev) => ({ ...prev, ...patch }));
    }, []);

    const updateField = (fieldId: string, next: Partial<ExtractionSchemaField>) => {
        if (refuseFieldEditWhileGenerating()) return;
        setFormState((prev) => {
            const previousField = prev.fields_json.find((field) => field.id === fieldId);
            const fields = prev.fields_json.map((field) =>
                field.id === fieldId ? { ...field, ...next } : field,
            );
            const nextField = fields.find((field) => field.id === fieldId);
            const schema_json =
                previousField && nextField && hasSchemaProperties(prev.schema_json)
                    ? patchSchemaField(prev.schema_json, previousField, nextField)
                    : prev.schema_json;

            return {
                ...prev,
                fields_json: fields,
                schema_json,
            };
        });
        setFormError("");
    };

    const removeField = (fieldId: string) => {
        if (refuseFieldEditWhileGenerating()) return;
        const current = formStateRef.current;
        if (current.fields_json.length <= 1) return;
        const index = current.fields_json.findIndex((field) => field.id === fieldId);
        if (index === -1) return;
        const removed = current.fields_json[index];
        // Kept so Undo can put back the field's JSON schema entry exactly as it was.
        const removedNode = hasSchemaProperties(current.schema_json)
            ? takeSchemaFieldNode(current.schema_json, removed)
            : null;
        const session = formSessionRef.current;

        setFormState((prev) => ({
            ...prev,
            fields_json: prev.fields_json.filter((field) => field.id !== fieldId),
            schema_json: hasSchemaProperties(prev.schema_json)
                ? removeSchemaField(prev.schema_json, removed)
                : prev.schema_json,
        }));

        const name = removed.key.trim() || `Field ${index + 1}`;
        toast(`Removed ${name}.`, {
            duration: 8000,
            action: {
                label: "Undo",
                onClick: () => {
                    if (formSessionRef.current !== session) {
                        toast.error("That field was in a schema that is no longer open, so it can't be restored.");
                        return;
                    }
                    if (refuseFieldEditWhileGenerating()) return;
                    // Two fields with one variable key would save as one value, and the restored entry would
                    // replace the other field's entry in the JSON schema. So Undo is refused instead.
                    const restoredKey = normalizeFieldKey(removed.key);
                    const keyTaken =
                        restoredKey !== "" &&
                        formStateRef.current.fields_json.some(
                            (field) => field.id !== removed.id && normalizeFieldKey(field.key) === restoredKey,
                        );
                    if (keyTaken) {
                        toast.error(
                            `${name} can't be restored because another field already uses the variable key ${restoredKey}.`,
                        );
                        return;
                    }
                    setFormState((prev) => {
                        if (prev.fields_json.some((field) => field.id === removed.id)) return prev;
                        const fields = [...prev.fields_json];
                        fields.splice(Math.min(index, fields.length), 0, removed);
                        return {
                            ...prev,
                            fields_json: orderFieldsBySection(fields),
                            schema_json:
                                removedNode && hasSchemaProperties(prev.schema_json)
                                    ? restoreSchemaField(prev.schema_json, removed, removedNode)
                                    : prev.schema_json,
                        };
                    });
                },
            },
        });
    };

    const registerCanonicalKey = useCallback(
        async (payload: CanonicalKeyRegistrationPayload): Promise<CanonicalKeyItem> => {
            if (guideActiveRef.current) {
                throw new Error("Registering keys is turned off during the guide. Finish or skip the guide first.");
            }
            const created = (await requestWithAdminAuth("/api/admin/analytics-dimensions", {
                method: "POST",
                body: JSON.stringify(payload),
            })) as {
                id: string;
                canonical_key: string;
                label: string;
                field_type: string;
                analytics_group: string | null;
                is_active: boolean;
            };

            const item: CanonicalKeyItem = {
                id: created.id,
                canonical_key: created.canonical_key,
                label: created.label,
                field_type: created.field_type,
                analytics_group: created.analytics_group,
                school_year_count: 0,
                document_types: [],
                is_active: created.is_active,
            };

            setCanonicalKeySuggestions((prev) =>
                prev.some((k) => k.canonical_key === item.canonical_key) ? prev : [...prev, item],
            );

            return item;
        },
        [requestWithAdminAuth],
    );

    const addField = useCallback((afterFieldId?: string) => {
        if (refuseFieldEditWhileGenerating()) return;
        setFormState((prev) => {
            const newField = createField();
            const current = orderFieldsBySection(prev.fields_json);
            const idx = afterFieldId ? current.findIndex((f) => f.id === afterFieldId) : -1;
            // With no field to follow, the new field goes at the very end: in the last section shown.
            const anchor = idx === -1 ? current[current.length - 1] : current[idx];
            const field = {
                ...newField,
                section_id: anchor?.section_id ?? null,
                section_title: anchor?.section_title ?? null,
            };
            const fields = [...current];
            fields.splice(idx === -1 ? fields.length : idx + 1, 0, field);
            return { ...prev, fields_json: orderFieldsBySection(fields) };
        });
    }, []);

    const insertSection = useCallback((title: string, afterFieldId?: string) => {
        const sectionKey = title.trim().toLowerCase().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
        const sectionField: ExtractionSchemaField = {
            ...createField(),
            section_id: sectionKey || "new_section",
            section_title: title.trim(),
        };
        setFormState((prev) => {
            // A section is shown as one block, so a new section starts after the whole section of the field
            // it was added after. Keeping fields_json in that order keeps the field numbers matching the screen.
            const current = orderFieldsBySection(prev.fields_json);
            const idx = afterFieldId ? current.findIndex((f) => f.id === afterFieldId) : -1;
            const fields = [...current];
            fields.splice(idx === -1 ? fields.length : idx + 1, 0, sectionField);
            return { ...prev, fields_json: orderFieldsBySection(fields) };
        });
    }, []);

    // Add Section asks for its name in the app's own dialog (not window.prompt). Cancel adds nothing.
    const [sectionPrompt, setSectionPrompt] = useState<{ afterFieldId?: string } | null>(null);
    const [sectionNameDraft, setSectionNameDraft] = useState("");

    const addSection = useCallback((afterFieldId?: string) => {
        if (refuseFieldEditWhileGenerating()) return;
        setSectionNameDraft("");
        setSectionPrompt({ afterFieldId });
    }, []);

    const confirmSection = () => {
        if (!sectionPrompt) return;
        if (refuseFieldEditWhileGenerating()) return;
        const title = sectionNameDraft.trim() || "New Section";
        insertSection(title, sectionPrompt.afterFieldId);
        setSectionPrompt(null);
    };

    const handleSave = async () => {
        // Saving during a generation could keep the old sample that the generation is about to discard.
        if (isGenerating) {
            toast.error("Wait for the schema generation to finish before saving.");
            return;
        }
        if (isSaving) return;
        if (guideActive) {
            setFormError("Saving is turned off during the guide. Finish or skip the guide to save.");
            return;
        }

        // Check labels on the form's own fields. preparePayload drops fields with no key, so checking
        // the prepared payload would never see a blank label.
        const payload = preparePayload(formState);
        if (!payload.name) {
            setFormError("Schema name is required.");
            return;
        }
        const missingLabel = fieldsMissingLabel(formState.fields_json);
        if (missingLabel.length > 0) {
            const first = missingLabel[0] + 1;
            setFormError(
                missingLabel.length === 1
                    ? `Field ${first} needs a Label Name before saving.`
                    : `${missingLabel.length} fields need a Label Name before saving. The first is field ${first}.`,
            );
            return;
        }
        if (payload.fields_json.length === 0) {
            setFormError("Add at least one schema field before saving.");
            return;
        }
        if (!payload.document_type_id && !allowNoDocumentType) {
            setFormError("Choose a document type before saving.");
            return;
        }

        // The form can still be edited while the request runs. These tell what changed by the time it returns.
        const formAtSave = formState;
        const sessionAtSave = formSessionRef.current;

        setIsSaving(true);
        try {
            let response: ExtractionSchemaRecord;
            if (selectedSchemaId) {
                response = (await requestWithAdminAuth(
                    `/api/admin/extraction-schemas/${selectedSchemaId}`,
                    {
                        method: "PATCH",
                        body: JSON.stringify(payload),
                    },
                )) as ExtractionSchemaRecord;
                setSchemas((prev) => prev.map((schema) => (schema.id === response.id ? response : schema)));
                toast.success("Extraction schema updated.");
            } else {
                response = (await requestWithAdminAuth("/api/admin/extraction-schemas", {
                    method: "POST",
                    body: JSON.stringify(payload),
                })) as ExtractionSchemaRecord;
                setSchemas((prev) => [response, ...prev]);
                toast.success("Extraction schema created.");
            }

            // Another schema or a blank draft was opened during the save. That form is left as it is.
            if (formSessionRef.current !== sessionAtSave) return;

            setSelectedSchemaId(response.id);
            if (formStateRef.current === formAtSave) {
                // No edits during the save: show the form as it was saved.
                replaceForm(payload);
            } else {
                // Edits made during the save are kept, and still count as unsaved.
                setCleanSnapshot(formSnapshot(formAtSave));
            }
            // Same schema, so an Undo from before the save may still restore a field.
            formSessionRef.current = sessionAtSave;
            setFormError("");
            setGenerateError("");
        } catch (error) {
            const message = error instanceof Error ? error.message : "Failed to save extraction schema.";
            // The banner belongs to the form that was saved. If another one is open now, the toast says it.
            if (formSessionRef.current === sessionAtSave) setFormError(message);
            toast.error(message);
        } finally {
            setIsSaving(false);
        }
    };

    const handleGenerateSchema = async () => {
        if (isGenerating) {
            toast.error("Wait for the current generation to finish before uploading another file.");
            return;
        }
        // A generation discards the form's previous sample, which the running save may be storing.
        if (isSaving) {
            toast.error("Wait for the save to finish before generating a schema.");
            return;
        }

        // The previous unsaved sample is removed only once the new one has been generated.
        const previousSample = formState.sample_file_key;

        const formData = new FormData();
        sampleFiles.forEach((file) => formData.append("files", file));
        if (formState.generation_prompt?.trim()) {
            formData.append("prompt", formState.generation_prompt.trim());
        }

        setIsGenerating(true);
        setGenerateError("");
        try {
            const response = (await requestWithAdminAuth(
                "/api/admin/extraction-schemas/generate",
                {
                    method: "POST",
                    body: formData,
                },
            )) as ExtractionSchemaGenerateResponse;
            // The admin left the page while the file was generating. The new sample has no draft to go to, so it is
            // removed now rather than left for the next cleanup. The previous one was dealt with on leaving.
            if (!mountedRef.current) {
                void discardUnsavedSample(response.file_id);
                return;
            }
            if (previousSample && previousSample !== response.file_id) {
                void discardUnsavedSample(previousSample);
            }

            setFormState((prev) => {
                const blueprint = response.schema_json as Record<string, unknown> | undefined;
                return {
                    ...prev,
                    schema_json: response.schema_json,
                    fields_json: orderFieldsBySection(
                        getSchemaFields(response.schema_json, response.fields_json.length > 0 ? response.fields_json : prev.fields_json),
                    ),
                    source_file_name: response.source_file_name ?? sampleFiles[0]?.name ?? prev.source_file_name,
                    sample_file_key: response.file_id || undefined,
                    name: prev.name || (blueprint?.form_name as string) || "",
                    version_label: prev.version_label || (blueprint?.form_control_id as string) || "",
                    document_type_id: response.document_type_id ?? prev.document_type_id,
                    effective_date: prev.effective_date || response.effective_date || "",
                };
            });
            setFormError("");
            setGenerateError("");
            toast.success("Schema generated. Review and edit the fields before saving.");
        } catch (error) {
            if (!mountedRef.current) return;
            const message = error instanceof Error ? error.message : "Failed to generate schema.";
            setGenerateError(message);
            toast.error(message);
        } finally {
            setIsGenerating(false);
        }
    };

    const handleAutoGenerate = useCallback(async (files: File[]) => {
        if (isGenerating) {
            toast.error("Wait for the current generation to finish before uploading another file.");
            return;
        }
        // A generation discards the form's previous sample, which the running save may be storing.
        if (isSaving) {
            toast.error("Wait for the save to finish before generating a schema.");
            return;
        }
        // The sandbox shows the new upload while it generates. If the generation fails, the previous files come back,
        // unless the admin has since changed the sandbox files.
        const previousSampleFiles = sampleFiles;
        setSampleFiles(files);
        setCurrentPageIndex(0);
        setIsGenerating(true);
        setGenerateError("");
        // The previous unsaved sample is removed only once the new one has been generated.
        const previousSample = formState.sample_file_key;
        try {
            const formData = new FormData();
            files.forEach((f) => formData.append("files", f));
            if (formState.generation_prompt?.trim()) {
                formData.append("prompt", formState.generation_prompt.trim());
            }
            const response = (await requestWithAdminAuth(
                "/api/admin/extraction-schemas/generate",
                { method: "POST", body: formData },
            )) as ExtractionSchemaGenerateResponse;
            // The admin left the page while the file was generating. The new sample has no draft to go to, so it is
            // removed now rather than left for the next cleanup. The previous one was dealt with on leaving.
            if (!mountedRef.current) {
                void discardUnsavedSample(response.file_id);
                return;
            }
            if (previousSample && previousSample !== response.file_id) {
                void discardUnsavedSample(previousSample);
            }
            setFormState((prev) => {
                const blueprint = response.schema_json as Record<string, unknown> | undefined;
                return {
                    ...prev,
                    schema_json: response.schema_json,
                    fields_json: orderFieldsBySection(getSchemaFields(response.schema_json, response.fields_json)),
                    source_file_name: response.source_file_name ?? files[0]?.name ?? prev.source_file_name,
                    sample_file_key: response.file_id || undefined,
                    name: prev.name || (blueprint?.form_name as string) || "",
                    version_label: prev.version_label || (blueprint?.form_control_id as string) || "",
                    document_type_id: response.document_type_id ?? prev.document_type_id,
                    effective_date: prev.effective_date || response.effective_date || "",
                };
            });
            setFormError("");
            setGenerateError("");
            toast.success("Schema auto-generated from uploaded file.");
        } catch (error) {
            if (!mountedRef.current) return;
            const message = error instanceof Error ? error.message : "Auto-generation failed.";
            setSampleFiles((current) => (current === files ? previousSampleFiles : current));
            setGenerateError(message);
            toast.error(message);
        } finally {
            setIsGenerating(false);
        }
    }, [isGenerating, isSaving, sampleFiles, formState.generation_prompt, formState.sample_file_key, requestWithAdminAuth, discardUnsavedSample]);

    const handleActivate = async (schemaId: string) => {
        if (!schemaId || isActionPending) return;
        if (guideActive) {
            toast.error("Activating is turned off during the guide. Finish or skip the guide first.");
            return;
        }

        setIsActionPending(true);
        try {
            const response = (await requestWithAdminAuth(
                `/api/admin/extraction-schemas/${schemaId}/activate`,
                { method: "POST" },
            )) as ExtractionSchemaRecord;
            // The server demotes the other active schema of the same document type. The list shows that here.
            const demoted = (schema: ExtractionSchemaRecord) =>
                schema.id !== response.id && schema.status === "active" && schema.document_type_id === response.document_type_id;
            const openId = selectedSchemaIdRef.current;
            // The latest list, not the one from when Activate was clicked: a save may have changed the open schema since.
            const openWasDemoted = schemasRef.current.some((schema) => schema.id === openId && demoted(schema));
            setSchemas((prev) =>
                prev.map((schema) =>
                    schema.id === response.id ? response : demoted(schema) ? { ...schema, status: "draft" } : schema,
                ),
            );
            // The open form's status follows only what happened to the open schema. Saving sends this status, so a
            // wrong one would activate the open schema (and demote the one just activated) on the next save.
            if (openId === response.id) {
                setFormState((prev) => ({ ...prev, status: "active" }));
            } else if (openWasDemoted) {
                setFormState((prev) => ({ ...prev, status: "draft" }));
            }
            toast.success("Extraction schema is now active.");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to activate extraction schema.");
        } finally {
            setIsActionPending(false);
        }
    };

    const handleArchive = async (schemaId: string) => {
        if (!schemaId || isActionPending) return;
        if (guideActive) {
            toast.error("Archiving is turned off during the guide. Finish or skip the guide first.");
            return;
        }

        setIsActionPending(true);
        try {
            const response = (await requestWithAdminAuth(
                `/api/admin/extraction-schemas/${schemaId}`,
                {
                    method: "PATCH",
                    body: JSON.stringify({ status: "archived" }),
                },
            )) as ExtractionSchemaRecord;
            setSchemas((prev) => prev.map((schema) => (schema.id === response.id ? response : schema)));
            // Only the open schema's form changes. Archiving another schema from the list leaves it alone.
            if (selectedSchemaIdRef.current === response.id) {
                setFormState((prev) => ({ ...prev, status: "archived" }));
            }
            toast.success("Extraction schema archived.");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to archive extraction schema.");
        } finally {
            setIsActionPending(false);
        }
    };

    const handleRunExtraction = useCallback(async () => {
        if (isExtracting || sampleFiles.length === 0) return;
        setIsExtracting(true);
        setSandboxResponse(null);
        try {
            const token = await getTokenRef.current();
            if (!token) throw new Error("Missing admin authentication token.");
            const formData = new FormData();
            sampleFiles.forEach((file) => formData.append("files", file));
            // The test uses the schema open in the builder, with any unsaved edits, so a draft can be tested
            // before it is activated. preparePayload gives the fields exactly as they would be saved.
            const openSchema = preparePayload(formStateRef.current);
            formData.append("fields_json", JSON.stringify(openSchema.fields_json));
            formData.append("schema_name", openSchema.name);
            if (selectedSchemaIdRef.current) formData.append("schema_id", selectedSchemaIdRef.current);
            // Sent so the result can warn when the file was classified as a different document type.
            if (openSchema.document_type_id) formData.append("document_type_id", openSchema.document_type_id);
            const response = await fetchWithClerkAuth("/api/admin/extractions/run", token, {
                method: "POST",
                body: formData,
            });
            if (!response.ok) {
                let message = "Extraction request failed.";
                try {
                    message = parseDocumentManagementApiError((await response.json()) as unknown, message);
                } catch {
                    // Ignore malformed payloads.
                }
                throw new Error(message);
            }
            const result = (await response.json()) as SandboxExtractionResponse;
            setSandboxResponse(result);
            const detectedTypeId = result.classification.document_type_id;
            const schemaTypeId = result.schema_info?.document_type_id;
            if (result.extraction_failed) {
                // A failed request, not a schema that found nothing.
                toast.error("The fields could not be read from the file. Run the test again.");
            } else if (result.classification.failed && !result.schema_info) {
                toast.error("The file could not be classified, so no schema was used. Run the test again.");
            } else if (result.classification.failed) {
                toast.warning("The fields were read, but the document type could not be checked.");
            } else if (detectedTypeId && schemaTypeId && detectedTypeId !== schemaTypeId) {
                // The results card explains the mismatch. A success toast would contradict it.
                toast.warning("The test finished, but the file looks like a different document type.");
            } else if (result.fields.length > 0) {
                toast.success("Extraction completed successfully.");
            } else {
                toast.warning("The test finished, but no fields were extracted.");
            }
        } catch (error) {
            const message = error instanceof Error ? error.message : "Extraction failed.";
            toast.error(message);
        } finally {
            setIsExtracting(false);
        }
    }, [isExtracting, sampleFiles]);

    if (isLoading) {
        return (
            <div className="flex items-center gap-2 text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" />
                Loading extraction schemas...
            </div>
        );
    }

    const removeCount = shownTourPrompt?.kind === "remove" ? shownTourPrompt.count : 0;

    return (
        <>
            <ExtractionLayout
                schemas={schemas}
                documentTypes={documentTypes}
                selectedSchemaId={selectedSchemaId}
                formState={formState}
                sampleFiles={sampleFiles}
                samplePreviewUrls={samplePreviewUrls}
                currentPageIndex={currentPageIndex}
                isSaving={isSaving}
                saveLocked={guideActive}
                isGenerating={isGenerating}
                isActionPending={isActionPending}
                formError={formError}
                generateError={generateError}
                isExtracting={isExtracting}
                sandboxResponse={sandboxResponse}
                onSchemaSelect={handleSchemaSelectChange}
                onFieldUpdate={updateField}
                onRemoveField={removeField}
                onAddField={addField}
                onAddSection={addSection}
                onFormStatePatch={handleFormPatch}
                onDocumentTypeChange={handleDocumentTypeChange}
                onSave={handleSave}
                onGenerate={handleGenerateSchema}
                onAutoGenerate={handleAutoGenerate}
                onActivate={handleActivate}
                onArchive={handleArchive}
                onClearSampleFiles={clearSampleFiles}
                onPageChange={setCurrentPageIndex}
                onRemoveFileAt={removeFileAt}
                onSampleFilesChange={handleSampleFilesChange}
                onNewSchema={startNewSchema}
                onClearGenerateError={() => setGenerateError("")}
                samplePreview={samplePreview}
                requestSampleUrl={requestSampleUrl}
                onRefreshSamplePreview={() => setSamplePreviewRefresh((n) => n + 1)}
                isDirty={isDirty}
                allowNoDocumentType={allowNoDocumentType}
                onRunExtraction={handleRunExtraction}
                canonicalKeySuggestions={canonicalKeySuggestions}
                analyticsGroupSuggestions={analyticsGroupSuggestions}
                onRegisterCanonicalKey={registerCanonicalKey}
            />
            <AlertDialog
                open={discardPrompt !== null || leaveBlocker.state === "blocked"}
                onOpenChange={(open) => {
                    if (open) return;
                    setDiscardPrompt(null);
                    // Keep editing (or Escape) stays on this page. Discard changes has already let the navigation go.
                    if (!discardConfirmedRef.current && leaveBlocker.state === "blocked") leaveBlocker.reset();
                    discardConfirmedRef.current = false;
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
                        <AlertDialogDescription>
                            Your changes to {formState.name.trim() || "this schema"} have not been saved.
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>Keep editing</AlertDialogCancel>
                        <AlertDialogAction variant="destructive" onClick={confirmDiscard}>
                            Discard changes
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
            <AlertDialog
                open={tourPrompt !== null}
                onOpenChange={onTourPromptOpenChange}
            >
                <AlertDialogContent>
                    {shownTourPrompt?.kind === "start" ? (
                        <>
                            <AlertDialogHeader>
                                <AlertDialogTitle>Start the tour with a blank draft?</AlertDialogTitle>
                                <AlertDialogDescription>
                                    {shownTourPrompt.unsavedName !== null
                                        ? `Your unsaved changes to ${shownTourPrompt.unsavedName} will be lost if you start with a blank draft. Keep my schema starts the tour with your changes still open.`
                                        : "The schema you have open is not changed."}
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter className="sm:flex-wrap">
                                <AlertDialogCancel onClick={cancelTourPrompt}>Cancel</AlertDialogCancel>
                                <Button variant="outline" onClick={keepSchemaForTour}>
                                    Keep my schema
                                </Button>
                                <AlertDialogAction
                                    variant={shownTourPrompt.unsavedName !== null ? "destructive" : "default"}
                                    onClick={confirmTourPrompt}
                                >
                                    {shownTourPrompt.unsavedName !== null ? "Discard changes and start blank" : "Start with a blank draft"}
                                </AlertDialogAction>
                            </AlertDialogFooter>
                        </>
                    ) : (
                        <>
                            <AlertDialogHeader>
                                <AlertDialogTitle>
                                    Remove the {removeCount} field{removeCount === 1 ? "" : "s"} added during the tour?
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                    They have not been saved.
                                </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                                <AlertDialogCancel onClick={cancelTourPrompt}>Keep them</AlertDialogCancel>
                                <AlertDialogAction onClick={confirmTourPrompt}>Remove them</AlertDialogAction>
                            </AlertDialogFooter>
                        </>
                    )}
                </AlertDialogContent>
            </AlertDialog>
            {/* Non-modal while the guide runs, so the guide panel is not hidden from screen readers and stays clickable. */}
            <Dialog
                open={sectionPrompt !== null}
                modal={!guideActive}
                onOpenChange={(open) => {
                    if (!open) setSectionPrompt(null);
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Add a section</DialogTitle>
                        <DialogDescription>
                            Name the section. Its first field opens right away, so give that field a Label Name.
                        </DialogDescription>
                    </DialogHeader>
                    <Input
                        aria-label="Section name"
                        placeholder="For example, Enrolment load"
                        value={sectionNameDraft}
                        onChange={(event) => setSectionNameDraft(event.target.value)}
                        onKeyDown={(event) => {
                            if (event.key === "Enter") {
                                event.preventDefault();
                                confirmSection();
                            }
                        }}
                        autoFocus
                    />
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setSectionPrompt(null)}>
                            Cancel
                        </Button>
                        <Button onClick={confirmSection}>Add section</Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    );
}

/** The parts of the form an admin edits. Status is left out because Activate and Archive save it straight away. */
function formSnapshot(form: ExtractionSchemaPayload): string {
    return JSON.stringify({
        name: form.name,
        version_label: form.version_label ?? "",
        effective_date: form.effective_date ?? "",
        description: form.description ?? "",
        document_type_id: form.document_type_id ?? null,
        generation_prompt: form.generation_prompt ?? "",
        fields_json: form.fields_json,
        sample_file_key: form.sample_file_key ?? null,
    });
}
