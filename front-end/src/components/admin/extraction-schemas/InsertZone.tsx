import { Plus } from "lucide-react";

import { Button } from "@/components/ui/button";

/**
 * The boundary between two fields. Its buttons are always in the page, so keyboard users can tab to them.
 * They stay hidden until the boundary is hovered or one of them has focus.
 *
 * It takes no height, so the rows sit flush and only their dividers part them. The 12px hover strip lies
 * across the divider, inside the 6px padding of the rows on either side, so it never covers their controls.
 */
export default function InsertZone({
    afterFieldId,
    onAddField,
    onAddSection,
}: {
    afterFieldId?: string;
    onAddField: (afterFieldId?: string) => void;
    onAddSection: (afterFieldId?: string) => void;
}) {
    const buttonClass =
        "h-6 gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 shadow-sm hover:bg-slate-50 focus-visible:ring-2 focus-visible:ring-ring";

    return (
        <div className="relative h-0">
            <div data-tour="field-insert-zone" className="group absolute inset-x-0 -top-1.5 z-10 flex h-3 items-center justify-center">
                <div className="pointer-events-none flex w-full items-center justify-center gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
                    <div className="h-px flex-1 bg-slate-200" />
                    <Button type="button" variant="ghost" size="sm" className={buttonClass} onClick={() => onAddField(afterFieldId)}>
                        <Plus className="h-3 w-3" />
                        Add Field
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className={buttonClass} onClick={() => onAddSection(afterFieldId)}>
                        <Plus className="h-3 w-3" />
                        Add Section
                    </Button>
                    <div className="h-px flex-1 bg-slate-200" />
                </div>
            </div>
        </div>
    );
}
