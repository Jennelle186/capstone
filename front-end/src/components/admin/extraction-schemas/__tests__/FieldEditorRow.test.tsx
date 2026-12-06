import { describe, it, expect, vi, beforeAll } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import FieldEditorRow, { FieldListHeader } from "@/components/admin/extraction-schemas/FieldEditorRow";
import type { ExtractionSchemaField } from "@/types/extractionSchema";

// Radix Select relies on pointer-capture and scroll APIs that jsdom does not implement.
beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.setPointerCapture = () => {};
  Element.prototype.releasePointerCapture = () => {};
  Element.prototype.scrollIntoView = () => {};
  // Radix Tooltip measures its trigger with ResizeObserver, which jsdom lacks.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const field: ExtractionSchemaField = {
  id: "field-1",
  key: "gender",
  type: "string",
  description: "Gender",
  required: false,
  is_analytics: true,
  analytics_mode: null,
  analytics_group: "Demographics",
};

function renderRow(overrides: Partial<ExtractionSchemaField> = {}) {
  const onUpdate = vi.fn();
  render(
    <FieldEditorRow
      field={{ ...field, ...overrides }}
      index={0}
      allFields={[field]}
      onUpdate={onUpdate}
      onDelete={() => {}}
      isLast
      analyticsGroupSuggestions={["Demographics", "Academics"]}
    />,
  );
  return { onUpdate };
}

async function openAddGroupInput(user: ReturnType<typeof userEvent.setup>) {
  const column = screen.getByText("Analytics Group").parentElement as HTMLElement;
  const trigger = within(column).getByRole("combobox");
  await user.click(trigger);
  await user.click(await screen.findByRole("option", { name: /add new group/i }));
  return screen.getByPlaceholderText("New group name");
}

describe("FieldEditorRow analytics group", () => {
  it("disables Save for an empty new group so the current group is not cleared", async () => {
    const user = userEvent.setup();
    const { onUpdate } = renderRow();

    const input = await openAddGroupInput(user);
    const addGroupForm = input.parentElement as HTMLElement;
    const save = within(addGroupForm).getByRole("button", { name: "Save" });

    expect(save).toBeDisabled();
    await user.click(save);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("saves a trimmed new group name", async () => {
    const user = userEvent.setup();
    const { onUpdate } = renderRow();

    const input = await openAddGroupInput(user);
    await user.type(input, "  Health  ");
    const save = within(input.parentElement as HTMLElement).getByRole("button", { name: "Save" });
    expect(save).toBeEnabled();
    await user.click(save);

    expect(onUpdate).toHaveBeenCalledWith("field-1", { analytics_group: "Health" });
  });

  it("lists a group saved with stray spaces once, under its trimmed name", async () => {
    const user = userEvent.setup();
    renderRow({ analytics_group: "Demographics " });

    const column = screen.getByText("Analytics Group").parentElement as HTMLElement;
    await user.click(within(column).getByRole("combobox"));

    expect(await screen.findAllByRole("option", { name: "Demographics" })).toHaveLength(1);
  });
});

describe("FieldEditorRow compact layout and accessibility", () => {
  it("gives every input a name with the field number, without a visible label in the row", () => {
    renderRow();

    expect(screen.getByLabelText("Label Name for field 1")).toHaveValue("gender");
    expect(screen.getByLabelText("Type for field 1")).toBeInTheDocument();
    expect(screen.getByLabelText("What the AI should look for, field 1")).toHaveValue("Gender");
    expect(screen.queryByText("Label Name")).toBeNull();
    // The analytics panel keeps its visible labels.
    expect(screen.getByLabelText("Chart type")).toBeInTheDocument();
    expect(screen.getByLabelText("Display Label")).toBeInTheDocument();
  });

  it("makes the AI instructions a one-line box that grows with its text", () => {
    renderRow();

    const ai = screen.getByLabelText("What the AI should look for, field 1");
    expect(ai.tagName).toBe("TEXTAREA");
    expect(ai).toHaveAttribute("rows", "1");
  });

  it("shows the variable key only when it differs from the label", () => {
    renderRow({ key: "Type of Admission" });

    expect(screen.getAllByText("type_of_admission")[0]).toBeVisible();
    expect(screen.getByLabelText("Label Name for field 1")).toHaveAccessibleDescription("Variable key: type_of_admission");
  });

  it("hides the variable key when it is the same as the label", () => {
    renderRow({ key: "email_address" });

    expect(screen.queryByText(/Variable key/)).toBeNull();
    expect(screen.getByLabelText("Label Name for field 1")).not.toHaveAttribute("aria-describedby");
  });

  it("groups the settings as named icon buttons that report whether they are on", () => {
    renderRow({ required: true, is_analytics: false });

    const group = screen.getByRole("group", { name: "Settings for gender" });
    expect(within(group).getByRole("button", { name: "Required" })).toHaveAttribute("aria-pressed", "true");
    expect(within(group).getByRole("button", { name: "Analytics" })).toHaveAttribute("aria-pressed", "false");
    expect(within(group).getByRole("button", { name: "Computed" })).toHaveAttribute("aria-pressed", "false");
    expect(within(group).getByRole("button", { name: "Locked for students" })).toHaveAttribute("aria-pressed", "false");
    expect(within(group).getByRole("button", { name: "Remove gender" })).toBeInTheDocument();
  });

  it("keeps the tour targets on the settings buttons", () => {
    renderRow();

    expect(screen.getByRole("button", { name: "Required" })).toHaveAttribute("data-tour", "field-required");
    expect(screen.getByRole("button", { name: "Analytics" })).toHaveAttribute("data-tour", "field-analytics");
    expect(screen.getByRole("button", { name: "Computed" })).toHaveAttribute("data-tour", "field-computed");
    expect(screen.getByRole("button", { name: "Locked for students" })).toHaveAttribute("data-tour", "field-lock");
  });

  it("shows a settings button's name and state in a tooltip on keyboard focus", async () => {
    const user = userEvent.setup();
    renderRow({ required: true });

    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    await user.tab();
    expect(screen.getByRole("button", { name: "Required" })).toHaveFocus();

    expect(await screen.findByRole("tooltip")).toHaveTextContent("Required: on");
  });

  it("turns Required on from its button", async () => {
    const user = userEvent.setup();
    const { onUpdate } = renderRow({ required: false });

    await user.click(screen.getByRole("button", { name: "Required" }));

    expect(onUpdate).toHaveBeenCalledWith("field-1", { required: true });
  });

  it("folds select options into a summary that opens the editor", async () => {
    const user = userEvent.setup();
    renderRow({
      type: "select",
      options: [
        { value: "regular", label: "Regular" },
        { value: "transferee", label: "Transferee" },
      ],
    });

    const summary = screen.getByRole("button", { name: "2 options · Edit" });
    expect(summary).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: "Remove option Regular" })).toBeNull();

    await user.click(summary);

    expect(screen.getByRole("button", { name: "Close options" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: "Remove option Regular" })).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "New option" })).toBeInTheDocument();
  });

  it("offers Add options for a select field with none yet, and nothing for a text field", () => {
    const { unmount } = render(
      <FieldEditorRow field={{ ...field, type: "select", options: [] }} index={0} allFields={[field]} onUpdate={vi.fn()} onDelete={vi.fn()} isLast />,
    );
    expect(screen.getByRole("button", { name: "Add options" })).toBeInTheDocument();
    unmount();

    renderRow({ type: "string", options: [] });
    expect(screen.queryByRole("button", { name: /options/ })).toBeNull();
  });

  it("names the field in its remove button", () => {
    render(
      <FieldEditorRow
        field={{ ...field, key: "Full name" }}
        index={2}
        allFields={[field]}
        onUpdate={vi.fn()}
        onDelete={vi.fn()}
        isLast={false}
      />,
    );

    expect(screen.getByRole("button", { name: "Remove Full name" })).toBeEnabled();
  });

  it("offers Ranges instead of Bucketized as a chart type", async () => {
    const user = userEvent.setup();
    renderRow();

    await user.click(screen.getByLabelText("Chart type"));

    expect(await screen.findByRole("option", { name: "Ranges (numeric)" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /bucketized/i })).toBeNull();
  });
});

describe("FieldEditorRow flat list styling", () => {
  // These pin the look agreed for the field list: a flat list with hairline dividers, borderless cells,
  // plain icons for settings that are off, and tinted panels with a line down the left.
  function rowElement() {
    return screen.getByRole("group", { name: "Settings for gender" }).closest('[class~="@container"]') as HTMLElement;
  }

  it("parts rows with a hairline instead of a box, and tints them on hover", () => {
    renderRow({ is_analytics: false });
    const row = rowElement();

    expect(row).toHaveClass("border-b", "border-slate-100", "hover:bg-slate-50/60");
    expect(row).not.toHaveClass("rounded-lg");
    expect(row).not.toHaveClass("border");
  });

  it("shows the row's own inputs as borderless cells that gain a border on hover", () => {
    renderRow({ is_analytics: false });

    for (const control of [
      screen.getByRole("textbox", { name: "Label Name for field 1" }),
      screen.getByRole("combobox", { name: "Type for field 1" }),
      screen.getByRole("textbox", { name: "What the AI should look for, field 1" }),
    ]) {
      expect(control).toHaveClass("border-transparent", "bg-transparent", "hover:border-input");
    }
  });

  it("draws a setting that is off as a plain icon, and one that is on in its colour", () => {
    renderRow({ is_analytics: false, required: true });

    expect(screen.getByRole("button", { name: "Analytics" })).toHaveClass("border-transparent", "bg-transparent");
    expect(screen.getByRole("button", { name: "Required" })).toHaveClass("border-amber-300", "bg-amber-50");
  });

  it("opens analytics settings in a tinted panel with a line down the left, not a box", () => {
    renderRow();
    const panel = screen.getByText("Canonical Key").closest(".border-l-2") as HTMLElement;

    expect(panel).not.toBeNull();
    expect(panel).toHaveClass("bg-slate-50", "border-emerald-300", "rounded-r-md");
    expect(panel).not.toHaveClass("rounded-md");
  });

  it("opens computed settings in the same kind of panel", () => {
    renderRow({ is_analytics: false, is_computed: true, type: "number" });
    const panel = screen.getByText("Computed Field Configuration").parentElement as HTMLElement;

    expect(panel).toHaveClass("border-l-2", "bg-slate-50", "border-purple-300");
  });
});

describe("FieldEditorRow review fixes", () => {
  it("builds screen-reader ids without spaces, even when the field id has them", () => {
    renderRow({ id: "date of birth", key: "Date of Birth", type: "select", options: [{ value: "a", label: "a" }], is_analytics: false });
    const label = screen.getByRole("textbox", { name: "Label Name for field 1" });
    const describedBy = label.getAttribute("aria-describedby") ?? "";
    const optionsButton = screen.getByRole("button", { name: "1 option · Edit" });
    const controls = optionsButton.getAttribute("aria-controls") ?? "";

    expect(describedBy).not.toMatch(/\s/);
    expect(controls).not.toMatch(/\s/);
    expect(label).toHaveAccessibleDescription("Variable key: date_of_birth");
  });

  it("takes a locked field's settings out of the Tab order and ignores clicks, but still explains them on hover", async () => {
    const user = userEvent.setup();
    const { onUpdate } = renderRow({ readOnly: true, is_analytics: false });
    const required = screen.getByRole("button", { name: "Required" });

    expect(required).toHaveAttribute("aria-disabled", "true");
    expect(required).toHaveAttribute("tabindex", "-1");
    for (const name of ["Analytics", "Computed"]) {
      expect(screen.getByRole("button", { name })).toHaveAttribute("tabindex", "-1");
    }

    await user.hover(required);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Unlock the field to change this.");

    await user.click(required);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it("goes from the lock straight past the locked settings with Tab", async () => {
    const user = userEvent.setup();
    renderRow({ readOnly: true, is_analytics: false });
    const lock = screen.getByRole("button", { name: "Locked for students" });

    lock.focus();
    await user.tab({ shift: true });

    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Computed" }));
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Analytics" }));
    expect(document.activeElement).not.toBe(screen.getByRole("button", { name: "Required" }));
  });

  it("says on the lock what a locked field keeps from changing", async () => {
    const user = userEvent.setup();
    renderRow({ readOnly: true, is_analytics: false });

    await user.hover(screen.getByRole("button", { name: "Locked for students" }));

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Unlock it to change Required, Analytics or Computed, or to remove it.",
    );
  });

  it("keeps an unlocked field's settings in the Tab order", () => {
    renderRow({ readOnly: false, is_analytics: false });

    expect(screen.getByRole("button", { name: "Required" })).not.toHaveAttribute("tabindex");
  });

  it("still lets the lock itself be changed on a locked field", async () => {
    const user = userEvent.setup();
    const { onUpdate } = renderRow({ readOnly: true, is_analytics: false });

    await user.click(screen.getByRole("button", { name: "Locked for students" }));

    expect(onUpdate).toHaveBeenCalledWith("field-1", { readOnly: false });
  });
});

describe("FieldListHeader", () => {
  it("names the columns once, hidden from screen readers because each input has its own name", () => {
    const { container } = render(<FieldListHeader />);

    const header = container.firstElementChild as HTMLElement;
    expect(header).toHaveAttribute("aria-hidden", "true");
    expect(header).toHaveTextContent("Label Name");
    expect(header).toHaveTextContent("Type");
    expect(header).toHaveTextContent("What the AI should look for");
    expect(header).toHaveTextContent("Settings");
  });

  it("indents each column name like the text in the cells below it", () => {
    const { container } = render(<FieldListHeader />);
    for (const name of ["Label Name", "Type", "What the AI should look for"]) {
      expect(within(container).getByText(name)).toHaveClass("pl-[11px]");
    }
  });
});
