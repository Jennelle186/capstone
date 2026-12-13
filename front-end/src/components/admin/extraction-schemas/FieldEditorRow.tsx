import { Asterisk, BarChart3, GripVertical, Loader2, Lock, Plus, Sigma, Trash2, Unlock } from "lucide-react";
import { useId, useMemo, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { findSuggestedKey } from "@/lib/analytics-utils";
import { FIELD_TYPES, normalizeFieldKey } from "@/lib/schema-utils";
import type { CanonicalKeyItem, CanonicalKeyRegistrationPayload } from "@/types/analytics";
import type { ExtractionSchemaField, ExtractionSchemaFieldType } from "@/types/extractionSchema";
import BucketEditor from "./BucketEditor";
import CanonicalKeyInput from "./CanonicalKeyInput";
import FieldOptionEditor from "./FieldOptionEditor";

interface FieldEditorRowProps {
    field: ExtractionSchemaField;
    index: number;
    allFields: ExtractionSchemaField[];
    onUpdate: (fieldId: string, next: Partial<ExtractionSchemaField>) => void;
    onDelete: (fieldId: string) => void;
    isLast: boolean;
    canonicalKeySuggestions?: CanonicalKeyItem[];
    analyticsGroupSuggestions?: string[];
    duplicateWith?: string[];
    onRegisterCanonicalKey?: (payload: CanonicalKeyRegistrationPayload) => Promise<CanonicalKeyItem>;
}

export default function FieldEditorRow({
    field,
    index,
    allFields,
    onUpdate,
    onDelete,
    isLast,
    canonicalKeySuggestions = [],
    analyticsGroupSuggestions = [],
    duplicateWith = [],
    onRegisterCanonicalKey,
}: FieldEditorRowProps) {
    const [showAnalytics, setShowAnalytics] = useState(!!field.is_analytics);
    const [showComputed, setShowComputed] = useState(!!field.is_computed);
    // Option chips stay folded into a summary until opened, so select fields keep a one-line row.
    const [showOptions, setShowOptions] = useState(false);
    const [showRegisterForm, setShowRegisterForm] = useState(false);
    const [registerLabel, setRegisterLabel] = useState("");
    const [registerType, setRegisterType] = useState<ExtractionSchemaFieldType>("string");
    const [registerError, setRegisterError] = useState("");
    const [isRegistering, setIsRegistering] = useState(false);
    const [isAddingGroup, setIsAddingGroup] = useState(false);
    // Compare the trimmed group name with the suggestions. Otherwise a group saved with stray spaces appears twice.
    const trimmedGroup = field.analytics_group?.trim() || null;
    const [newGroup, setNewGroup] = useState("");
    const analyticsModeOptions = [
        { value: "__auto__", label: "Auto (inferred from type)" },
        { value: "distribution", label: "Distribution" },
        { value: "numeric_summary", label: "Numeric Summary" },
        { value: "boolean_summary", label: "Boolean Summary" },
        { value: "bucketized", label: "Ranges (numeric)" },
    ];

    const toggleAnalytics = () => {
        const next = !field.is_analytics;
        setShowAnalytics(next);
        if (!next) {
            onUpdate(field.id, { is_analytics: false, canonical_key: null });
            return;
        }
        const existing = field.canonical_key;
        if (existing) {
            onUpdate(field.id, { is_analytics: true });
            return;
        }
        const match = findSuggestedKey(field, canonicalKeySuggestions);
        if (match) {
            onUpdate(field.id, {
                is_analytics: true,
                canonical_key: match.item.canonical_key,
                analytics_group: match.item.analytics_group ?? field.analytics_group,
            });
        } else {
            onUpdate(field.id, {
                is_analytics: true,
                canonical_key: normalizeFieldKey(field.key),
            });
        }
    };

    const toggleComputed = () => {
        const next = !field.is_computed;
        setShowComputed(next);
        onUpdate(field.id, {
            is_computed: next,
            computation: next
                ? (field.computation ?? { operation: "average", dependencies: [] })
                : null,
        });
    };

    const handleDependencyToggle = (depId: string) => {
        const current = field.computation?.dependencies ?? [];
        const next = current.includes(depId)
            ? current.filter((d) => d !== depId)
            : [...current, depId];
        onUpdate(field.id, {
            computation: { ...(field.computation ?? { operation: "average" }), dependencies: next },
        });
    };

    const isUnregistered = useMemo(() => {
        if (!field.canonical_key) return false;
        const normalized = normalizeFieldKey(field.canonical_key);
        return !canonicalKeySuggestions.some(
            (item) => normalizeFieldKey(item.canonical_key) === normalized,
        );
    }, [field.canonical_key, canonicalKeySuggestions]);

    const openRegisterForm = () => {
        setRegisterLabel(field.description || field.key);
        setRegisterType(field.type);
        setRegisterError("");
        setShowRegisterForm(true);
    };

    const closeRegisterForm = () => {
        setShowRegisterForm(false);
        setRegisterError("");
    };

    const submitRegister = async () => {
        if (!onRegisterCanonicalKey || !field.canonical_key) return;
        if (!registerLabel.trim()) {
            setRegisterError("Label is required.");
            return;
        }
        setIsRegistering(true);
        setRegisterError("");
        try {
            await onRegisterCanonicalKey({
                canonical_key: field.canonical_key,
                label: registerLabel.trim(),
                field_type: registerType,
                analytics_group: field.analytics_group ?? null,
            });
            setShowRegisterForm(false);
        } catch (error) {
            setRegisterError(error instanceof Error ? error.message : "Failed to register key.");
        } finally {
            setIsRegistering(false);
        }
    };

    const normalizedKey = normalizeFieldKey(field.key);
    // The key is worth showing only when it adds something, for example "Type of Admission" -> type_of_admission.
    const showKey = normalizedKey !== "" && normalizedKey !== field.key;
    const fieldNumber = index + 1;
    const rowName = field.key.trim() || `field ${fieldNumber}`;
    const hasOptionsEditor =
        field.type === "select" || field.type === "multi-select" || (field.options ?? []).length > 0;
    const optionCount = (field.options ?? []).length;
    // Field ids from a loaded schema are property paths, which may hold spaces. A space would split an id
    // reference in aria-describedby or aria-controls, so these ids come from useId instead.
    const rowId = useId();
    const ids = {
        key: `${rowId}-key`,
        options: `${rowId}-options`,
    };

    return (
        // The row is a size container, so its columns follow the space the row actually has,
        // not the window width. The column names are in FieldListHeader, once per section.
        <TooltipProvider delayDuration={300}>
        {/* A flat list: rows are parted by a hairline, not boxed, and tint on hover or while one of their controls has focus. */}
        <div className={`@container border-b border-slate-100 px-3 py-1.5 transition-colors hover:bg-slate-50/60 focus-within:bg-slate-50/60 dark:border-slate-800 dark:hover:bg-slate-800/30 dark:focus-within:bg-slate-800/30 ${field.readOnly ? 'bg-slate-50/50 dark:bg-slate-900/30' : ''}`}>
        <div className={FIELD_GRID}>
            <div className="flex h-8 items-center gap-1">
                <button type="button" className="cursor-grab text-muted-foreground/40 hover:text-muted-foreground" aria-label="Drag to reorder">
                    <GripVertical className="h-3.5 w-3.5" />
                </button>
                <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-muted px-1 text-xs font-medium tabular-nums text-muted-foreground">
                    {fieldNumber}
                </span>
            </div>

            <div className="min-w-0">
                <Input
                    aria-label={`Label Name for field ${fieldNumber}`}
                    aria-describedby={showKey ? ids.key : undefined}
                    title={field.key || undefined}
                    value={field.key}
                    placeholder="e.g. Full Name"
                    onChange={(event) =>
                        onUpdate(field.id, { key: event.target.value })
                    }
                    disabled={field.readOnly}
                    className={`h-8 text-sm ${CELL_CONTROL}`}
                />
                {showKey ? (
                    <p className="mt-1 break-all font-mono text-xs text-muted-foreground">
                        <span id={ids.key} className="sr-only">{`Variable key: ${normalizedKey}`}</span>
                        <span aria-hidden="true">{normalizedKey}</span>
                    </p>
                ) : null}
            </div>

            <div className="min-w-0">
                <Select
                    value={field.type}
                    onValueChange={(value) =>
                        onUpdate(field.id, {
                            type: value as ExtractionSchemaFieldType,
                        })
                    }
                    disabled={field.readOnly}
                >
                    <SelectTrigger aria-label={`Type for field ${fieldNumber}`} className={`h-8 w-full text-sm ${CELL_CONTROL} data-[state=open]:border-ring`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {FIELD_TYPES.map((type) => (
                            <SelectItem key={type} value={type}>
                                {type}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                {hasOptionsEditor ? (
                    <button
                        type="button"
                        aria-expanded={showOptions}
                        aria-controls={ids.options}
                        onClick={() => setShowOptions((open) => !open)}
                        className="mt-1 rounded-sm text-xs font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                        {showOptions
                            ? "Close options"
                            : optionCount === 0
                              ? "Add options"
                              : `${optionCount} option${optionCount === 1 ? "" : "s"} · Edit`}
                    </button>
                ) : null}
            </div>

            {/* Below the label and type in a narrow row, beside them in a wider one. It starts one line tall and grows with its text. */}
            <div className="col-span-2 col-start-2 min-w-0 @md:col-span-1 @md:col-start-auto">
                <Textarea
                    aria-label={`What the AI should look for, field ${fieldNumber}`}
                    rows={1}
                    value={field.description}
                    placeholder="What the AI should look for"
                    onChange={(event) =>
                        onUpdate(field.id, { description: event.target.value })
                    }
                    disabled={field.readOnly}
                    className={`min-h-8 max-h-[5.75rem] resize-none px-2.5 py-[5px] text-sm leading-5 ${CELL_CONTROL}`}
                />
            </div>

            <div
                role="group"
                aria-label={`Settings for ${rowName}`}
                className="col-start-2 col-end-[-1] flex h-8 items-center gap-1 @md:col-start-4 @md:justify-end @[40rem]:col-start-auto"
            >
                <IconToggle
                    label="Required"
                    hint="The document must have this value."
                    pressed={!!field.required}
                    tone="amber"
                    disabled={field.readOnly}
                    data-tour="field-required"
                    onClick={() => onUpdate(field.id, { required: !field.required })}
                >
                    <Asterisk className="h-3.5 w-3.5" />
                </IconToggle>
                <IconToggle
                    label="Analytics"
                    hint="Counted on the Analytics page and in reports."
                    pressed={!!field.is_analytics}
                    tone="emerald"
                    disabled={field.readOnly}
                    data-tour="field-analytics"
                    onClick={toggleAnalytics}
                >
                    <BarChart3 className="h-3.5 w-3.5" />
                </IconToggle>
                <IconToggle
                    label="Computed"
                    hint="Calculated from other number fields, not read from the file."
                    pressed={!!field.is_computed}
                    tone="purple"
                    disabled={field.readOnly}
                    data-tour="field-computed"
                    onClick={toggleComputed}
                >
                    <Sigma className="h-3.5 w-3.5" />
                </IconToggle>
                <IconToggle
                    label="Locked for students"
                    hint={
                        field.readOnly
                            ? "Students can't edit this value. Unlock it to change Required, Analytics or Computed, or to remove it."
                            : "Students can't edit this value."
                    }
                    pressed={!!field.readOnly}
                    tone="indigo"
                    data-tour="field-lock"
                    onClick={() => onUpdate(field.id, { readOnly: !field.readOnly })}
                >
                    {field.readOnly ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                </IconToggle>

                <Button
                    type="button"
                    variant="ghost"
                    className="ml-1.5 h-7 w-7 shrink-0 p-0 text-muted-foreground hover:bg-muted hover:text-destructive"
                    disabled={isLast || field.readOnly}
                    onClick={() => onDelete(field.id)}
                    aria-label={`Remove ${rowName}`}
                    title="Remove field"
                >
                    <Trash2 className="h-3.5 w-3.5" />
                </Button>
            </div>

            {hasOptionsEditor && showOptions ? (
                <div id={ids.options} className={`${SUB_PANEL} border-slate-300 dark:border-slate-600`}>
                    <FieldOptionEditor
                        options={field.options}
                        onOptionsChange={(newOptions) =>
                            onUpdate(field.id, { options: newOptions })
                        }
                        readOnly={field.readOnly}
                    />
                </div>
            ) : null}
        {showAnalytics && field.is_analytics && (
            <div className={`${SUB_PANEL} grid grid-cols-1 gap-3 border-emerald-300 @lg:grid-cols-2 dark:border-emerald-700`}>
                <div className="min-w-0 space-y-1" data-tour="field-canonical-key">
                    <Label htmlFor={`field-${field.id}-canonical`} className="text-xs text-muted-foreground">Canonical Key</Label>
                    <CanonicalKeyInput
                        id={`field-${field.id}-canonical`}
                        value={field.canonical_key ?? null}
                        onChange={(value) =>
                            onUpdate(field.id, {
                                canonical_key: value ? normalizeFieldKey(value) : null,
                            })
                        }
                        suggestions={canonicalKeySuggestions}
                        disabled={field.readOnly}
                        duplicateWith={duplicateWith}
                    />
                    {isUnregistered && !field.readOnly && onRegisterCanonicalKey && !showRegisterForm && (
                        <button
                            type="button"
                            data-tour="field-register-key"
                            onClick={openRegisterForm}
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        >
                            <Plus className="h-3 w-3" /> Register this key
                        </button>
                    )}
                </div>
                <div className="min-w-0 space-y-1">
                    <Label htmlFor={`field-${field.id}-group`} className="text-xs text-muted-foreground">Analytics Group</Label>
                    {isAddingGroup ? (
                        <div className="flex items-center gap-1">
                            <Input
                                id={`field-${field.id}-group`}
                                value={newGroup}
                                onChange={(e) => setNewGroup(e.target.value)}
                                placeholder="New group name"
                                autoFocus
                                className="h-8 text-sm bg-white"
                            />
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 shrink-0 px-2"
                                disabled={!newGroup.trim()}
                                onClick={() => {
                                    const trimmed = newGroup.trim();
                                    if (!trimmed) return;
                                    onUpdate(field.id, { analytics_group: trimmed });
                                    setIsAddingGroup(false);
                                    setNewGroup("");
                                }}
                            >
                                Save
                            </Button>
                            <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8 shrink-0 px-2 text-muted-foreground"
                                onClick={() => {
                                    setIsAddingGroup(false);
                                    setNewGroup("");
                                }}
                            >
                                Cancel
                            </Button>
                        </div>
                    ) : (
                        <Select
                            value={trimmedGroup ?? "__none__"}
                            onValueChange={(value) => {
                                if (value === "__add__") {
                                    setNewGroup("");
                                    setIsAddingGroup(true);
                                    return;
                                }
                                onUpdate(field.id, { analytics_group: value === "__none__" ? null : value });
                            }}
                            disabled={field.readOnly}
                        >
                            <SelectTrigger id={`field-${field.id}-group`} className="h-8 w-full text-sm bg-white">
                                <SelectValue placeholder="Select group" />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="__none__">None</SelectItem>
                                {analyticsGroupSuggestions.map((group) => (
                                    <SelectItem key={group} value={group}>
                                        {group}
                                    </SelectItem>
                                ))}
                                {trimmedGroup && !analyticsGroupSuggestions.includes(trimmedGroup) && (
                                    <SelectItem key={trimmedGroup} value={trimmedGroup}>
                                        {trimmedGroup}
                                    </SelectItem>
                                )}
                                <SelectItem value="__add__">Add new group…</SelectItem>
                            </SelectContent>
                        </Select>
                    )}
                </div>
                <div className="min-w-0 space-y-1">
                    <Label htmlFor={`field-${field.id}-display`} className="text-xs text-muted-foreground">Display Label</Label>
                    <Input
                        id={`field-${field.id}-display`}
                        value={field.analytics_label ?? ""}
                        placeholder="Optional display label"
                        onChange={(e) =>
                            onUpdate(field.id, { analytics_label: e.target.value || null })
                        }
                        disabled={field.readOnly}
                        className="h-8 text-sm bg-white"
                    />
                </div>
                <div className="min-w-0 space-y-1">
                    <Label htmlFor={`field-${field.id}-mode`} className="text-xs text-muted-foreground">Chart type</Label>
                    <Select
                        value={field.analytics_mode ?? "__auto__"}
                        onValueChange={(value) =>
                            onUpdate(field.id, {
                                analytics_mode: (value === "__auto__" ? null : value) as ExtractionSchemaField["analytics_mode"],
                            })
                        }
                        disabled={field.readOnly}
                    >
                        <SelectTrigger id={`field-${field.id}-mode`} className="h-8 w-full text-sm bg-white">
                            <SelectValue placeholder="Auto" />
                        </SelectTrigger>
                        <SelectContent>
                            {analyticsModeOptions.map((opt) => (
                                <SelectItem key={opt.value} value={opt.value}>
                                    {opt.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                {field.analytics_mode === "bucketized" && (
                    <div className="min-w-0 space-y-1 @lg:col-span-2">
                        <BucketEditor
                            buckets={field.buckets}
                            onBucketsChange={(buckets) =>
                                onUpdate(field.id, { buckets })
                            }
                            readOnly={field.readOnly}
                        />
                    </div>
                )}
                {showRegisterForm && (
                    <div className="min-w-0 space-y-3 border-t border-slate-200 pt-3 @lg:col-span-2 dark:border-slate-700">
                        <p className="text-xs font-semibold text-muted-foreground">
                            Register canonical key
                        </p>
                        <div className="grid grid-cols-1 gap-3 @lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] @lg:items-end">
                            <div className="min-w-0 space-y-1">
                                <Label htmlFor={`field-${field.id}-register-label`} className="text-xs text-muted-foreground">Label</Label>
                                <Input
                                    id={`field-${field.id}-register-label`}
                                    value={registerLabel}
                                    onChange={(e) => setRegisterLabel(e.target.value)}
                                    placeholder="e.g. Religion"
                                    className="h-8 text-sm bg-white"
                                />
                            </div>
                            <div className="min-w-0 space-y-1">
                                <Label htmlFor={`field-${field.id}-register-type`} className="text-xs text-muted-foreground">Type</Label>
                                <Select
                                    value={registerType}
                                    onValueChange={(value) =>
                                        setRegisterType(value as ExtractionSchemaFieldType)
                                    }
                                >
                                    <SelectTrigger id={`field-${field.id}-register-type`} className="h-8 w-full text-sm bg-white">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {FIELD_TYPES.map((type) => (
                                            <SelectItem key={type} value={type}>
                                                {type}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            <div className="flex items-end gap-2">
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={closeRegisterForm}
                                    disabled={isRegistering}
                                >
                                    Cancel
                                </Button>
                                <Button
                                    type="button"
                                    size="sm"
                                    onClick={submitRegister}
                                    disabled={isRegistering}
                                >
                                    {isRegistering ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                    ) : (
                                        "Register"
                                    )}
                                </Button>
                            </div>
                        </div>
                        {registerError && (
                            <p className="text-xs font-medium text-destructive">{registerError}</p>
                        )}
                    </div>
                )}
            </div>
        )}

        {showComputed && field.is_computed && (
            <div className={`${SUB_PANEL} space-y-3 border-purple-300 dark:border-purple-700`}>
                <p className="text-xs font-semibold text-purple-800">Computed Field Configuration</p>
                <div className="grid grid-cols-1 gap-3 @lg:grid-cols-2">
                    <div className="min-w-0 space-y-1">
                        <Label htmlFor={`field-${field.id}-operation`} className="text-xs text-muted-foreground">Operation</Label>
                        <Select
                            value={field.computation?.operation ?? "average"}
                            onValueChange={(value) =>
                                onUpdate(field.id, {
                                    computation: {
                                        operation: value as "average" | "sum" | "max" | "min",
                                        dependencies: field.computation?.dependencies ?? [],
                                    },
                                })
                            }
                            disabled={field.readOnly}
                        >
                            <SelectTrigger id={`field-${field.id}-operation`} className="h-8 w-full text-sm bg-white">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="average">Average</SelectItem>
                                <SelectItem value="sum">Sum</SelectItem>
                                <SelectItem value="max">Max</SelectItem>
                                <SelectItem value="min">Min</SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                </div>
                <div className="space-y-1">
                    <p className="text-xs font-medium text-muted-foreground">Dependencies</p>
                    <div className="max-h-32 overflow-y-auto rounded-md border border-slate-200 bg-white p-2 space-y-0.5">
                        {allFields
                            .filter((f) => f.id !== field.id && (f.type === "number" || f.type === "integer"))
                            .map((f) => {
                                const checked = (field.computation?.dependencies ?? []).includes(f.id);
                                return (
                                    <label
                                        key={f.id}
                                        className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-slate-50 cursor-pointer text-xs"
                                    >
                                        <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() => handleDependencyToggle(f.id)}
                                            disabled={field.readOnly}
                                            className="h-3.5 w-3.5 rounded accent-purple-600"
                                        />
                                        <span className="text-slate-700 font-medium">{f.key || f.id}</span>
                                        <span className="ml-auto text-xs text-muted-foreground">{f.type}</span>
                                    </label>
                                );
                            })}
                        {allFields.filter((f) => f.id !== field.id && (f.type === "number" || f.type === "integer")).length === 0 && (
                            <p className="px-1.5 py-1 text-xs text-muted-foreground">No other fields available</p>
                        )}
                    </div>
                </div>
            </div>
        )}
        </div>
        </div>
        </TooltipProvider>
    );
}

/** One column template for the field rows and their shared header, so the columns line up.
 *  Narrow row: number | label | type, then the AI box and the settings on their own lines.
 *  From 28rem: the AI box joins the first line and the settings sit under it.
 *  From 40rem: everything fits on one line. The settings column has a fixed width (four 28px
 *  buttons, the gaps and Remove) so the header lines up with the rows; an auto width would follow
 *  each grid's own content and drift. */
/** A row's own inputs read as table cells: no border or fill at rest, a border on hover, the focus ring on focus.
 *  A locked row's controls keep the row's tint instead of the grey disabled fill. */
const CELL_CONTROL =
    "border-transparent bg-transparent shadow-none dark:bg-transparent hover:border-input focus-visible:border-ring disabled:bg-transparent dark:disabled:bg-transparent";

/** The settings that open under a row (options, analytics, computed). A light tint and a line down the left in
 *  the colour of the button that opened it, instead of a box inside the row. Only the right corners are rounded,
 *  so the line runs straight. */
const SUB_PANEL =
    "col-start-2 col-end-[-1] min-w-0 rounded-r-md border-l-2 bg-slate-50 py-3 pl-3 pr-3 dark:bg-slate-900/40";

export const FIELD_GRID =
    "grid items-start gap-x-2 gap-y-1.5 grid-cols-[2.5rem_minmax(0,1fr)_7.5rem] @md:grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_minmax(0,1fr)] @[40rem]:grid-cols-[2.5rem_minmax(0,1fr)_7.5rem_minmax(0,1fr)_10rem]";

/** The column names, shown once above the fields of a section instead of inside every row.
 *  Screen readers get the names from each input's own label, so this row is hidden from them. */
export function FieldListHeader() {
    return (
        // Same padding as a row, so the size container measures the same width. Each name is indented 11px,
        // like the text inside the cell below it, so the names line up with the values.
        <div aria-hidden="true" className="@container px-3 pb-1 pt-2">
            <div className={`${FIELD_GRID} text-xs font-medium text-muted-foreground`}>
                <span />
                <span className="pl-[11px]">Label Name</span>
                <span className="pl-[11px]">Type</span>
                <span className="hidden pl-[11px] @md:block">What the AI should look for</span>
                <span className="hidden text-right @[40rem]:block">Settings</span>
            </div>
        </div>
    );
}

const TOGGLE_TONES = {
    amber: "border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100 aria-disabled:hover:bg-amber-50",
    emerald: "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 aria-disabled:hover:bg-emerald-50",
    purple: "border-purple-300 bg-purple-50 text-purple-800 hover:bg-purple-100 aria-disabled:hover:bg-purple-50",
    indigo: "border-indigo-300 bg-indigo-50 text-indigo-800 hover:bg-indigo-100 aria-disabled:hover:bg-indigo-50",
} as const;

/** A small icon button for one field setting. Its name and state reach assistive technology through
 *  aria-label and aria-pressed; the tooltip repeats them on hover and keyboard focus. On is a coloured, outlined
 *  button; off is a plain grey icon. */
function IconToggle({
    label,
    hint,
    pressed,
    tone,
    disabled,
    "data-tour": tour,
    onClick,
    children,
}: {
    label: string;
    hint: string;
    pressed: boolean;
    tone: keyof typeof TOGGLE_TONES;
    /**
     * Shown as unavailable. Its tooltip still opens on hover to say why, but it leaves the Tab order, so a locked row
     * costs one Tab stop (the lock, which says what is locked) rather than four.
     */
    disabled?: boolean;
    "data-tour": string;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                {/* aria-disabled, not disabled: a disabled button gets no hover or focus, so its tooltip could not open. */}
                <button
                    type="button"
                    aria-label={label}
                    aria-pressed={pressed}
                    aria-disabled={disabled || undefined}
                    tabIndex={disabled ? -1 : undefined}
                    data-tour={tour}
                    onClick={() => {
                        if (!disabled) onClick();
                    }}
                    className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-not-allowed aria-disabled:opacity-50 ${
                        pressed
                            ? TOGGLE_TONES[tone]
                            : "border-transparent bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground"
                    }`}
                >
                    {children}
                </button>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={6}>
                <span className="font-medium">{label}: {pressed ? "on" : "off"}</span>
                <span className="block opacity-80">{hint}</span>
                {disabled ? <span className="block opacity-80">Unlock the field to change this.</span> : null}
            </TooltipContent>
        </Tooltip>
    );
}
