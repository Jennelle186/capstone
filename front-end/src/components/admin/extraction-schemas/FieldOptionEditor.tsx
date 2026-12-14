import { Plus, X } from "lucide-react";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { normalizeFieldKey } from "@/lib/schema-utils";
import type { ExtractionSchemaField } from "@/types/extractionSchema";

/** Text as option matching sees it: case and extra spacing ignored, symbols kept. */
function comparable(text: string): string {
    return text.trim().toLowerCase().replace(/\s+/g, " ");
}

/** The stored value for a new option. Usually the label as a key ("Grade 7" becomes "grade_7"). Key form
 *  drops symbols, so when that value is taken or empty ("A-" after "A+", which is stored as "a"), the
 *  symbols are kept ("a-"), and if that is taken too a number is added ("a_2"). */
function autoValue(label: string, isTaken: (value: string) => boolean): string {
    const asKey = normalizeFieldKey(label);
    if (asKey && !isTaken(asKey)) return asKey;
    const withSymbols = label.toLowerCase().replace(/\s+/g, "_");
    if (!isTaken(withSymbols)) return withSymbols;
    for (let n = 2; ; n += 1) {
        const numbered = `${withSymbols}_${n}`;
        if (!isTaken(numbered)) return numbered;
    }
}

export default function FieldOptionEditor({
    options,
    onOptionsChange,
    readOnly,
}: {
    options: ExtractionSchemaField["options"];
    onOptionsChange: (options: ExtractionSchemaField["options"]) => void;
    readOnly?: boolean;
}) {
    const [newLabel, setNewLabel] = useState("");
    const [newValue, setNewValue] = useState("");
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [duplicateError, setDuplicateError] = useState("");

    const currentOptions = options ?? [];

    const addOption = () => {
        const label = newLabel.trim();
        if (!label) return;
        // Extraction matches the AI's answer to an option label first, ignoring case and extra spacing, so two
        // labels that differ only in those ("MALE" from the AI, "Male" typed here) cannot be told apart.
        // Symbols do count: "A+", "A-" and "A" are different answers.
        const sameLabel = currentOptions.find((opt) => comparable(opt.label) === comparable(label));
        if (sameLabel) {
            setDuplicateError(`"${sameLabel.label}" is already an option.`);
            return;
        }
        // Each option is stored and counted in analytics by its value, so values must be unique too.
        const valueTaken = (candidate: string) => currentOptions.find((opt) => comparable(opt.value) === comparable(candidate));
        const typedValue = showAdvanced ? newValue.trim() : "";
        if (typedValue) {
            const usedBy = valueTaken(typedValue);
            if (usedBy) {
                setDuplicateError(`The value "${typedValue}" is already used by "${usedBy.label}".`);
                return;
            }
        }
        onOptionsChange([...currentOptions, { value: typedValue || autoValue(label, (v) => !!valueTaken(v)), label }]);
        setNewLabel("");
        setNewValue("");
        setDuplicateError("");
    };

    const changeLabel = (label: string) => {
        setNewLabel(label);
        setDuplicateError("");
    };

    const changeValue = (value: string) => {
        setNewValue(value);
        setDuplicateError("");
    };

    const removeOption = (index: number) => {
        onOptionsChange(currentOptions.filter((_, i) => i !== index));
    };

    return (
        <div className="space-y-1.5">
            <p className="text-xs font-medium text-muted-foreground">Options</p>
            {currentOptions.length > 0 && (
                <div className="flex flex-wrap gap-1">
                    {currentOptions.map((opt, i) => (
                        <Badge key={`${opt.value}-${i}`} variant="secondary" className="h-6 gap-1 pr-1 text-xs">
                            {opt.label}
                            <button
                                type="button"
                                onClick={() => removeOption(i)}
                                disabled={readOnly}
                                aria-label={`Remove option ${opt.label}`}
                                className="text-muted-foreground hover:text-destructive disabled:opacity-30 disabled:pointer-events-none"
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </Badge>
                    ))}
                </div>
            )}
            {showAdvanced ? (
                <div className="max-w-xl space-y-2 pt-2 border-t border-slate-200">
                    <div className="grid grid-cols-2 gap-2">
                        <Input
                            placeholder="Display Label (e.g., First Year Student)"
                            value={newLabel}
                            onChange={(e) => changeLabel(e.target.value)}
                            disabled={readOnly}
                            className="h-7 text-xs"
                        />
                        <Input
                            placeholder="Stored Value (e.g., freshman_year_1)"
                            value={newValue}
                            onChange={(e) => changeValue(e.target.value)}
                            disabled={readOnly}
                            className="h-7 text-xs"
                        />
                    </div>
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full text-xs gap-1"
                        onClick={addOption}
                        disabled={readOnly}
                    >
                        <Plus className="h-3.5 w-3.5" /> Add
                    </Button>
                </div>
            ) : (
                <div className="flex max-w-md items-center gap-1.5">
                    <Input
                        aria-label="New option"
                        placeholder="Type option and press Enter (e.g., Regular, Probational)"
                        value={newLabel}
                        onChange={(e) => changeLabel(e.target.value)}
                        disabled={readOnly}
                        className="h-8 text-xs flex-1"
                        aria-invalid={duplicateError ? true : undefined}
                        onKeyDown={(e) => { if (e.key === "Enter") addOption(); }}
                    />
                    <Button
                        type="button"
                        variant="outline"
                        size="icon"
                        className="h-8 w-8 shrink-0"
                        aria-label="Add option"
                        onClick={addOption}
                        disabled={readOnly}
                    >
                        <Plus className="h-3.5 w-3.5" />
                    </Button>
                </div>
            )}
            {duplicateError && (
                <p role="alert" className="text-xs text-destructive">
                    {duplicateError}
                </p>
            )}
            <button
                type="button"
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
                {showAdvanced ? "Hide advanced" : "Show advanced (separate label/value)"}
            </button>
        </div>
    );
}
