import { useEffect, useId, useRef, useState } from "react";
import {
    BarChart3,
    ChevronDown,
    ChevronRight,
    Code,
    ListRestart,
    Loader2,
    Lock,
    Maximize2,
    Minimize2,
    Plus,
    Save,
    Sparkles,
    Unlock,
    Upload,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { findDuplicateCanonicalKeys } from "@/lib/analytics-utils";
import { getPreviewSchema, groupBySection, mergeGroupSuggestions, sampleLinkExpired, statusLabel } from "@/lib/schema-utils";
import type { CanonicalKeyItem, CanonicalKeyRegistrationPayload } from "@/types/analytics";
import type { DocumentTypeApiRecord } from "@/types/documentType";
import type { ExtractionSchemaField, ExtractionSchemaPayload, SamplePreviewState } from "@/types/extractionSchema";
import FieldEditorRow, { FieldListHeader } from "@/components/admin/extraction-schemas/FieldEditorRow";
import InsertZone from "@/components/admin/extraction-schemas/InsertZone";

interface SchemaBuilderViewProps {
    formState: ExtractionSchemaPayload;
    documentTypes: DocumentTypeApiRecord[];
    selectedSchemaId: string | null;
    isSaving: boolean;
    saveLocked?: boolean;
    isGenerating: boolean;
    isActionPending: boolean;
    formError: string;
    generateError: string;
    samplePreview?: SamplePreviewState;
    onRefreshSamplePreview?: () => void;
    /** True when the open schema has edits that are not saved. */
    isDirty?: boolean;
    /** Offer "No document type" only for a saved schema that already has none. */
    allowNoDocumentType?: boolean;
    maximized: boolean;
    onToggleMaximize: () => void;
    onFormStatePatch: (patch: Partial<ExtractionSchemaPayload>) => void;
    onDocumentTypeChange: (documentTypeId: string | null) => void;
    onSave: () => void;
    onGenerate: () => void;
    onAutoGenerate: (files: File[]) => void;
    onAddField: (afterFieldId?: string) => void;
    onAddSection: (afterFieldId?: string) => void;
    onFieldUpdate: (fieldId: string, next: Partial<ExtractionSchemaField>) => void;
    onRemoveField: (fieldId: string) => void;
    canonicalKeySuggestions?: CanonicalKeyItem[];
    analyticsGroupSuggestions?: string[];
    onRegisterCanonicalKey?: (payload: CanonicalKeyRegistrationPayload) => Promise<CanonicalKeyItem>;
}

/** The stored sample, shown in the builder so the admin can check it against the fields.
 *  It folds away to its header line, so the fields can be reached without scrolling past it. */
function SamplePreview({
  fileName,
  preview,
  onRefresh,
  open,
  onOpenChange,
}: {
  fileName: string | null | undefined;
  preview: SamplePreviewState;
  onRefresh?: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const label = fileName || "Stored sample";
  const isImage = /\.(png|jpe?g)$/i.test(label);
  const bodyId = useId();
  // The link is not renewed on a timer, because a new link reloads an open PDF. A link that has run out by the
  // time the preview is shown (for example after coming back from Live File Testing) is renewed instead.
  // Checked when the preview is shown and when its link changes. onRefresh is read through a ref, because the page
  // passes a new function on every render, which would otherwise rerun the check each time.
  const onRefreshRef = useRef(onRefresh);
  // Kept current from an effect, not during render. It runs before the check below, as effects run in order.
  useEffect(() => {
    onRefreshRef.current = onRefresh;
  });
  useEffect(() => {
    if (preview.url && sampleLinkExpired(preview.expiresAt)) {
      onRefreshRef.current?.();
    }
  }, [preview.url, preview.expiresAt]);
  // An image whose link has run out fails to load, and asks for a new link. Only once until an image loads:
  // every link is new, so a sample that is gone for good would otherwise ask again and again.
  const retriedRef = useRef(false);
  const onImageError = () => {
    if (!preview.url || retriedRef.current) return;
    retriedRef.current = true;
    onRefresh?.();
  };
  return (
    <section aria-labelledby="sample-preview-title" className="mb-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className={`flex items-center gap-2 px-2 py-1.5 ${open ? "border-b border-slate-100" : ""}`}>
        <h3 id="sample-preview-title" className="text-sm font-semibold text-slate-800">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={bodyId}
            onClick={() => onOpenChange(!open)}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {open
              ? <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />
              : <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />}
            Sample preview
          </button>
        </h3>
        <p className="min-w-0 truncate text-xs text-slate-500" title={label}>{label}</p>
        {/* Folded away, a failed load would otherwise go unnoticed. */}
        {!open && preview.error ? (
          <p className="ml-auto shrink-0 text-xs font-medium text-destructive">Couldn't load the sample</p>
        ) : null}
      </div>
      {/* Hidden rather than removed when folded, so the loaded sample and its place in a PDF are kept. */}
      <div id={bodyId} hidden={!open} className="h-[480px] bg-slate-100">
        {preview.loading && !preview.url ? (
          <p className="p-4 text-sm text-slate-500">Loading the sample…</p>
        ) : null}
        {preview.error ? (
          <div className="p-4 text-sm text-destructive">
            <p>{preview.error}</p>
            {onRefresh ? (
              <Button variant="outline" size="sm" className="mt-3 rounded-xl" onClick={onRefresh}>
                Try again
              </Button>
            ) : null}
          </div>
        ) : null}
        {preview.url && isImage ? (
          <img src={preview.url} alt={`Sample preview of ${label}`} onError={onImageError} onLoad={() => (retriedRef.current = false)} className="h-full w-full object-contain" />
        ) : null}
        {preview.url && !isImage ? (
          <iframe title={`Sample preview of ${label}`} src={preview.url} className="h-full w-full" />
        ) : null}
      </div>
    </section>
  );
}

export default function SchemaBuilderView({
    formState,
    documentTypes,
    isSaving,
    saveLocked = false,
    isGenerating,
    formError,
    generateError,
    samplePreview = { url: null, error: "", loading: false },
    onRefreshSamplePreview,
    isDirty = false,
    allowNoDocumentType = false,
    maximized,
    onToggleMaximize,
    onFormStatePatch,
    onDocumentTypeChange,
    onSave,
    onGenerate,
    onAutoGenerate,
    onAddField,
    onAddSection,
    onFieldUpdate,
    onRemoveField,
    canonicalKeySuggestions = [],
    analyticsGroupSuggestions = [],
    onRegisterCanonicalKey,
}: SchemaBuilderViewProps) {
    const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
    const [showJsonPreview, setShowJsonPreview] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const idPrefix = useId();
    // Kept here, not in the preview, so the choice stays when another schema (and its sample) is opened.
    const [samplePreviewOpen, setSamplePreviewOpen] = useState(true);

    const activeDocTypes = documentTypes.filter((dt) => dt.status === "active");
    const sections = groupBySection(formState.fields_json);

    const analyticsEnabledFields = formState.fields_json.filter((f) => f.is_analytics);
    const fieldsWithSuggestion = formState.fields_json.filter(
        (f) => !f.is_analytics && f.canonical_key,
    );
    const duplicateKeyFields = findDuplicateCanonicalKeys(formState.fields_json);

    // Groups typed on this schema's fields also count as suggestions. A group then needs typing only once,
    // even before the schema is saved or registered.
    const groupSuggestions = mergeGroupSuggestions(analyticsGroupSuggestions, formState.fields_json);

    // A field added here may land far down the list, or in a collapsed section. So Add field opens the section
    // the field goes into, and once it is shown, its Label Name box is scrolled into view and focused. Only adds
    // made from the builder do this: Undo, a generation, or the guide changing fields does not move the focus.
    const pendingAddRef = useRef<Set<string> | null>(null);

    const addField = (afterFieldId?: string) => {
        // The same section the page adds to: the section of the field it follows, or else the last section shown.
        const shown = sections.flatMap((group) => group.fields);
        const anchor = afterFieldId ? shown.find((f) => f.id === afterFieldId) : shown[shown.length - 1];
        const sid = anchor?.section_id ?? "__nosection__";
        setCollapsedSections((prev) => {
            if (!prev.has(sid)) return prev;
            const next = new Set(prev);
            next.delete(sid);
            return next;
        });
        const pending = new Set(formState.fields_json.map((f) => f.id));
        pendingAddRef.current = pending;
        if (afterFieldId === undefined) onAddField();
        else onAddField(afterFieldId);
        // If no field was added, forget the click, so a later change such as Undo does not move the cursor.
        setTimeout(() => {
            if (pendingAddRef.current === pending) pendingAddRef.current = null;
        }, 0);
    };

    useEffect(() => {
        const before = pendingAddRef.current;
        if (!before) return;
        pendingAddRef.current = null;
        const added = formState.fields_json.filter((f) => !before.has(f.id));
        // Exactly one new field is the one just added. None means the add was refused (a generation is running);
        // more than one means something else replaced the fields, so focus is left alone.
        if (added.length !== 1) return;
        const row = document.querySelector<HTMLElement>(`[data-field-row="${CSS.escape(added[0].id)}"]`);
        const input = row?.querySelector<HTMLInputElement>('input[aria-label^="Label Name"]');
        if (!input) return;
        input.scrollIntoView?.({ block: "center", behavior: "smooth" });
        input.focus({ preventScroll: true });
    }, [formState.fields_json]);

    const toggleSection = (sid: string) => {
        setCollapsedSections((prev) => {
            const next = new Set(prev);
            if (next.has(sid)) next.delete(sid);
            else next.add(sid);
            return next;
        });
    };

    const handleFileDrop = (files: FileList | null) => {
        if (!files || files.length === 0) return;
        onAutoGenerate(Array.from(files));
        if (fileInputRef.current) {
            fileInputRef.current.value = "";
        }
    };

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault();
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onAutoGenerate(Array.from(e.dataTransfer.files));
        }
    };

    const content = (
        <div className={maximized ? "flex-1 overflow-y-auto p-6 space-y-6" : "space-y-6"}>
            <div
                data-tour="schema-drop-zone"
                role="button"
                tabIndex={0}
                aria-label="Choose a sample file to generate schema fields"
                onDragOver={handleDragOver}
                onDrop={handleDrop}
                onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        fileInputRef.current?.click();
                    }
                }}
                className="rounded-xl border-2 border-dashed border-slate-200 bg-slate-50/50 p-5 text-center hover:bg-muted/40 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => fileInputRef.current?.click()}
            >
                <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.png,.jpg,.jpeg"
                    className="hidden"
                    onChange={(e) => handleFileDrop(e.target.files)}
                />
                {isGenerating ? (
                    <div className="flex items-center justify-center gap-2 text-sm text-slate-500">
                        <Loader2 className="h-5 w-5 animate-spin" />
                        Auto-generating schema fields...
                    </div>
                ) : (
                    <div className="flex items-center justify-center gap-4">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-slate-100 text-slate-500 shadow-sm border border-slate-200/40">
                            <Upload className="h-5 w-5" />
                        </div>
                        <div className="text-left">
                            <p className="text-sm font-semibold text-slate-700">Drop a document to auto-generate schema fields</p>
                            <p className="text-xs text-slate-400">or click to choose a file. Supported types: PDF, PNG, JPG.</p>
                        </div>
                    </div>
                )}
            </div>
            {/* Shown for any sample the page is loading or showing: a new generation, or the saved schema's own sample. */}
            {formState.sample_file_key || samplePreview.loading || samplePreview.url || samplePreview.error ? (
                <SamplePreview
                    fileName={formState.source_file_name}
                    preview={samplePreview}
                    onRefresh={onRefreshSamplePreview}
                    open={samplePreviewOpen}
                    onOpenChange={setSamplePreviewOpen}
                />
            ) : null}
            {generateError ? (
                <div role="alert" className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
                    <p className="font-semibold">Schema generation failed.</p>
                    <p className="mt-1">{generateError}</p>
                    <p className="mt-1 text-xs">Try a different file, or add the fields by hand with Add field.</p>
                </div>
            ) : null}
            <Card className="border-slate-200 shadow-xs">
                <CardHeader className="border-b border-slate-100 pb-5">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                        <div>
                            <CardTitle className="text-lg">Schema details</CardTitle>
                            <CardDescription>Define the metadata and AI instructions for this extraction.</CardDescription>
                        </div>
                        <div className="flex items-center gap-2">
                            {isDirty ? (
                                <span role="status" className="whitespace-nowrap text-xs font-medium text-amber-700">
                                    Unsaved changes
                                </span>
                            ) : null}
                            <Badge variant={formState.status === "active" ? "default" : "secondary"} className="h-6 text-xs">
                                {statusLabel(formState.status)}
                            </Badge>
                            <Button onClick={onToggleMaximize} variant="outline" size="sm" className="rounded-xl border-slate-200 font-bold text-slate-700 hover:bg-slate-50 text-xs gap-1.5 cursor-pointer">
                                {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
                                {maximized ? "Minimize" : "Maximize"}
                            </Button>
                            <Button data-tour="schema-save" onClick={onSave} disabled={isSaving || isGenerating || saveLocked} title={saveLocked ? "Saving is turned off during the guide" : isGenerating ? "Wait for the schema generation to finish" : undefined} variant="default" size="sm" className="rounded-xl px-4 font-bold bg-primary hover:bg-emerald-700 text-white cursor-pointer">
                                {isSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                                {isSaving ? "Saving..." : "Save Schema"}
                            </Button>
                        </div>
                    </div>
                </CardHeader>
                <CardContent className="pt-6 space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
                        <div className="md:col-span-3 space-y-1.5 text-left">
                            <Label htmlFor="schema-document-type">Document Type</Label>
                            <Select
                                value={formState.document_type_id ?? (allowNoDocumentType ? "__none__" : "")}
                                onValueChange={(v) => onDocumentTypeChange(v === "__none__" ? null : v)}
                            >
                                <SelectTrigger id="schema-document-type" data-tour="schema-document-type" className="w-full"><SelectValue placeholder="Choose a document type" /></SelectTrigger>
                                <SelectContent>
                                    {allowNoDocumentType ? (
                                        <SelectItem value="__none__">No document type (older schema)</SelectItem>
                                    ) : null}
                                    {activeDocTypes.map((dt) => (
                                        <SelectItem key={dt.id} value={dt.id}>{dt.name}</SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="md:col-span-4 space-y-1.5 text-left">
                            <Label htmlFor="schema-name">Schema Display Name</Label>
                            <Input id="schema-name" data-tour="schema-name" value={formState.name} onChange={(e) => onFormStatePatch({ name: e.target.value })} />
                        </div>
                        <div className="md:col-span-2 space-y-1.5 text-left">
                            <Label htmlFor="schema-version">Version</Label>
                            <Input id="schema-version" value={formState.version_label || ""} onChange={(e) => onFormStatePatch({ version_label: e.target.value })} />
                        </div>
                        <div className="md:col-span-3 space-y-1.5 text-left">
                            <Label htmlFor="schema-effective-date">Effective Date</Label>
                            <Input
                                id="schema-effective-date"
                                type="date"
                                value={formState.effective_date || ""}
                                onChange={(e) => onFormStatePatch({ effective_date: e.target.value })}
                            />
                        </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="space-y-1.5 text-left">
                            <Label htmlFor="schema-description">Description</Label>
                            <Textarea id="schema-description" value={formState.description || ""} onChange={(e) => onFormStatePatch({ description: e.target.value })} className="min-h-[80px]" />
                        </div>
                        <div className="space-y-1.5 text-left">
                            <Label htmlFor="schema-generation-prompt" className="flex items-center gap-1.5 text-slate-700 font-bold">
                                <Sparkles className="h-3.5 w-3.5 text-emerald-600" /> Generation Prompt <span className="text-xs font-normal text-muted-foreground">(optional)</span>
                            </Label>
                            <Textarea
                                id="schema-generation-prompt"
                                data-tour="schema-generation-prompt"
                                value={formState.generation_prompt || ""}
                                onChange={(e) => onFormStatePatch({ generation_prompt: e.target.value })}
                                placeholder='Defaults to "extract all key-value pairs" if left blank.'
                                className="min-h-[80px]"
                            />
                        </div>
                    </div>
                </CardContent>
            </Card>

            {(analyticsEnabledFields.length > 0 || fieldsWithSuggestion.length > 0) && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 text-xs">
                    <BarChart3 className="h-4 w-4 text-emerald-600" />
                    <span className="font-semibold text-emerald-800">
                        {analyticsEnabledFields.length} analytics field{analyticsEnabledFields.length !== 1 ? "s" : ""} configured
                    </span>
                    {fieldsWithSuggestion.length > 0 && (
                        <>
                            <span className="text-emerald-700/60">·</span>
                            <span className="text-emerald-700">
                                {fieldsWithSuggestion.length} suggested (enable to apply)
                            </span>
                        </>
                    )}
                    {duplicateKeyFields.size > 0 && (
                        <>
                            <span className="text-emerald-700/60">·</span>
                            <span className="font-semibold text-destructive">
                                {duplicateKeyFields.size} field{duplicateKeyFields.size !== 1 ? "s" : ""} with duplicate keys
                            </span>
                        </>
                    )}
                </div>
            )}

            <Card className="border-slate-200 shadow-xs">
                <CardHeader className="border-b border-slate-100 pb-4 bg-slate-50/50">
                    <div className="flex items-center justify-between">
                        <div>
                            <CardTitle className="text-base font-extrabold flex items-center gap-2">
                                <ListRestart className="h-5 w-5 text-primary" /> Fields
                            </CardTitle>
                            <CardDescription className="text-xs text-slate-500 font-medium">The values the system reads from each file</CardDescription>
                        </div>
                        <div className="flex items-center gap-2">
                            <Button data-tour="schema-draft-ai" onClick={onGenerate} disabled={isGenerating} variant="outline" size="sm" className="rounded-xl border-emerald-200 font-bold text-emerald-700 hover:bg-emerald-50 text-xs gap-1.5 shadow-sm cursor-pointer">
                                {isGenerating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5 text-emerald-600" />}
                                {isGenerating ? "AI Drafting..." : "Draft Fields with AI"}
                            </Button>
                            <Button data-tour="schema-add-field" onClick={() => addField()} variant="outline" size="sm" className="rounded-xl bg-white text-slate-700 border-slate-200 text-xs font-semibold gap-1 shrink-0 cursor-pointer">
                                <Plus className="h-4 w-4 text-emerald-600" /> Add field
                            </Button>
                        </div>
                    </div>
                </CardHeader>
                <CardContent className="pt-6 space-y-4">
                    {formState.fields_json.length === 0 ? (
                        <div className="rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center">
                            <p className="text-sm font-medium text-slate-700">No fields yet</p>
                            <p className="mt-1 text-xs text-muted-foreground">
                                Add them by hand, or drop a sample file above to generate them.
                            </p>
                            <div className="mt-4 flex justify-center gap-2">
                                <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => addField()}>
                                    <Plus className="h-4 w-4" /> Add first field
                                </Button>
                                <Button type="button" variant="outline" size="sm" className="gap-1" onClick={() => onAddSection()}>
                                    <Plus className="h-4 w-4" /> Add section
                                </Button>
                            </div>
                        </div>
                    ) : (
                        sections.map((section, sectionIndex) => {
                            const sid = section.sectionId ?? "__nosection__";
                            const isCollapsed = collapsedSections.has(sid);
                            const sectionTitle = section.sectionTitle ?? `Section: ${section.sectionId}`;
                            const allLocked = section.fields.every((f) => f.readOnly);
                            // The section id comes from the AI and may hold spaces, which would break aria-controls.
                            const sectionBodyId = `${idPrefix}-section-${sectionIndex}-fields`;
                            const fieldCountText = `${section.fields.length} field${section.fields.length !== 1 ? "s" : ""}`;
                            return (
                                <div key={sid} className="space-y-0">
                                    {section.sectionId && (
                                        <div className="flex items-center gap-2 rounded-lg border bg-muted/30 py-1 pl-1 pr-2 hover:bg-muted/50">
                                            <button
                                                type="button"
                                                aria-expanded={!isCollapsed}
                                                aria-controls={sectionBodyId}
                                                aria-label={`${sectionTitle}, ${fieldCountText}`}
                                                onClick={() => toggleSection(sid)}
                                                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                            >
                                                {isCollapsed
                                                    ? <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                                                    : <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" />}
                                                <span title={sectionTitle} className="min-w-0 truncate text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                                                    {sectionTitle}
                                                </span>
                                                <span className="shrink-0 whitespace-nowrap text-xs font-normal text-muted-foreground">
                                                    ({fieldCountText})
                                                </span>
                                            </button>
                                            <button
                                                type="button"
                                                aria-pressed={allLocked}
                                                aria-label={`Lock all fields in ${sectionTitle} for students`}
                                                title={allLocked ? "Unlock all fields in this section" : "Lock all fields in this section"}
                                                onClick={() => {
                                                    section.fields.forEach((f) => onFieldUpdate(f.id, { readOnly: !allLocked }));
                                                }}
                                                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                                                    allLocked
                                                        ? "border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                                                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground"
                                                }`}
                                            >
                                                {allLocked ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                                            </button>
                                        </div>
                                    )}

                                    <div id={sectionBodyId} hidden={isCollapsed}>
                                    {/* Column names once per section, instead of inside every field row. */}
                                    {!isCollapsed && section.fields.length > 0 ? <FieldListHeader /> : null}
                                    {!isCollapsed && section.fields.map((field) => (
                                        <div key={field.id} data-field-row={field.id}>
                                            <FieldEditorRow
                                                field={field}
                                                index={formState.fields_json.findIndex((f) => f.id === field.id)}
                                                allFields={formState.fields_json}
                                                isLast={formState.fields_json.length === 1}
                                                onUpdate={onFieldUpdate}
                                                onDelete={onRemoveField}
                                                canonicalKeySuggestions={canonicalKeySuggestions}
                                                analyticsGroupSuggestions={groupSuggestions}
                                                onRegisterCanonicalKey={onRegisterCanonicalKey}
                                                duplicateWith={duplicateKeyFields.get(field.id) ?? []}
                                            />
                                            <InsertZone
                                                afterFieldId={field.id}
                                                onAddField={addField}
                                                onAddSection={onAddSection}
                                            />
                                        </div>
                                    ))}
                                    </div>
                                </div>
                            );
                        })
                    )}
                    {formState.fields_json.length > 0 && (
                        <InsertZone
                            afterFieldId={formState.fields_json[formState.fields_json.length - 1]?.id}
                            onAddField={addField}
                            onAddSection={onAddSection}
                        />
                    )}

                    {formError ? <p className="text-sm text-destructive font-medium">{formError}</p> : null}
                </CardContent>
            </Card>

            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-900/5 p-4 dark:border-slate-800 dark:bg-slate-950/20">
                <button
                    type="button"
                    onClick={() => setShowJsonPreview(!showJsonPreview)}
                    className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                >
                    <Code className="h-4 w-4" />
                    {showJsonPreview ? "Hide" : "Show"} JSON Schema Preview
                </button>
                {showJsonPreview && (
                    <pre className="max-h-64 overflow-auto rounded-lg border bg-slate-950 p-4 text-xs text-slate-100 font-mono leading-relaxed shadow-inner mt-3">
                        {JSON.stringify(getPreviewSchema(formState), null, 2)}
                    </pre>
                )}
            </div>
        </div>
    );

    if (maximized) {
        return (
            <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-md p-4 md:p-8 flex items-center justify-center overflow-hidden">
                <div className="bg-slate-50 border border-slate-200/50 shadow-2xl rounded-2xl w-full max-w-7xl h-full flex flex-col overflow-hidden text-left">
                    <div className="bg-primary/95 text-white py-3.5 px-6 flex items-center justify-between shadow-md shrink-0 select-none border-b border-white/10">
                        <span className="text-xs font-black uppercase tracking-wider">Maximized Schema Builder Workspace</span>
                        <Button onClick={onToggleMaximize} variant="outline" size="sm" className="h-7 text-xs font-extrabold border-white/20 text-white bg-white/10 hover:bg-white/20 rounded-lg cursor-pointer">
                            <Minimize2 className="h-3.5 w-3.5 mr-1" /> Minimize
                        </Button>
                    </div>
                    {content}
                </div>
            </div>
        );
    }

    return content;
}
