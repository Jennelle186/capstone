import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";

import FieldOptionEditor from "@/components/admin/extraction-schemas/FieldOptionEditor";
import type { ExtractionSchemaField } from "@/types/extractionSchema";

type Options = NonNullable<ExtractionSchemaField["options"]>;

/** Keeps the options in state like the builder does, and reports every change, so several can be added. */
function renderStateful(initial: Options = []) {
  const seen: Options[] = [];
  function Harness() {
    const [options, setOptions] = useState<Options>(initial);
    return (
      <FieldOptionEditor
        options={options}
        onOptionsChange={(next) => {
          seen.push(next ?? []);
          setOptions(next ?? []);
        }}
      />
    );
  }
  render(<Harness />);
  const add = (label: string) => {
    const input = screen.getByLabelText("New option");
    fireEvent.change(input, { target: { value: label } });
    fireEvent.keyDown(input, { key: "Enter" });
  };
  return { add, latest: () => seen[seen.length - 1] ?? initial };
}

describe("FieldOptionEditor", () => {
  it("refuses an option whose stored value is already used, and says why", () => {
    const onOptionsChange = vi.fn();
    render(<FieldOptionEditor options={[{ value: "male", label: "MALE" }]} onOptionsChange={onOptionsChange} />);

    const input = screen.getByLabelText("New option");
    fireEvent.change(input, { target: { value: "Male" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOptionsChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe('"MALE" is already an option.');

    // Typing again clears the message.
    fireEvent.change(input, { target: { value: "Female" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("treats an option that differs only in case as a duplicate, like extraction does", () => {
    const onOptionsChange = vi.fn();
    // AI-generated options keep the document's text as their value.
    render(<FieldOptionEditor options={[{ value: "MALE", label: "MALE" }]} onOptionsChange={onOptionsChange} />);

    const input = screen.getByLabelText("New option");
    fireEvent.change(input, { target: { value: "Male" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOptionsChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe('"MALE" is already an option.');
  });

  it("adds a new option", () => {
    const onOptionsChange = vi.fn();
    render(<FieldOptionEditor options={[{ value: "male", label: "MALE" }]} onOptionsChange={onOptionsChange} />);

    const input = screen.getByLabelText("New option");
    fireEvent.change(input, { target: { value: "Female" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOptionsChange).toHaveBeenCalledWith([
      { value: "male", label: "MALE" },
      { value: "female", label: "Female" },
    ]);
  });

  it("shows options saved with a repeated value without a duplicate key error", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <FieldOptionEditor
        options={[
          { value: "male", label: "MALE" },
          { value: "male", label: "Male" },
        ]}
        onOptionsChange={vi.fn()}
      />,
    );

    expect(screen.getAllByRole("button", { name: /Remove option/ })).toHaveLength(2);
    expect(errors.mock.calls.some((args) => String(args[0]).includes("same key"))).toBe(false);
    errors.mockRestore();
  });

  it("allows options that differ only in a symbol, and stores them as different answers", () => {
    const onOptionsChange = vi.fn();
    render(<FieldOptionEditor options={[{ value: "a", label: "A+" }]} onOptionsChange={onOptionsChange} />);

    const input = screen.getByLabelText("New option");
    fireEvent.change(input, { target: { value: "A-" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.queryByRole("alert")).toBeNull();
    expect(onOptionsChange).toHaveBeenCalledWith([
      { value: "a", label: "A+" },
      { value: "a-", label: "A-" },
    ]);
  });

  it("allows a grade with and without a plus", () => {
    const onOptionsChange = vi.fn();
    render(<FieldOptionEditor options={[{ value: "b+", label: "B+" }]} onOptionsChange={onOptionsChange} />);

    const input = screen.getByLabelText("New option");
    fireEvent.change(input, { target: { value: "B" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOptionsChange).toHaveBeenCalledWith([
      { value: "b+", label: "B+" },
      { value: "b", label: "B" },
    ]);
  });

  it("refuses a repeated option made only of symbols", () => {
    const onOptionsChange = vi.fn();
    render(<FieldOptionEditor options={[{ value: "+", label: "+" }]} onOptionsChange={onOptionsChange} />);

    const input = screen.getByLabelText("New option");
    fireEvent.change(input, { target: { value: " + " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(onOptionsChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe('"+" is already an option.');
  });

  it("adds a plain option after its symbol variant, in either order, with a different stored value", () => {
    const first = renderStateful();
    first.add("A+");
    first.add("A");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(first.latest()).toEqual([
      { value: "a", label: "A+" },
      { value: "a_2", label: "A" },
    ]);
  });

  it("adds a symbol variant after the plain option", () => {
    const { add, latest } = renderStateful();
    add("A");
    add("A+");
    expect(latest()).toEqual([
      { value: "a", label: "A" },
      { value: "a+", label: "A+" },
    ]);
  });

  it("keeps every blood type separate, and every stored value unique", () => {
    const { add, latest } = renderStateful();
    for (const type of ["O+", "O-", "O", "AB+", "AB-", "AB"]) add(type);

    expect(screen.queryByRole("alert")).toBeNull();
    const options = latest();
    expect(options.map((o) => o.label)).toEqual(["O+", "O-", "O", "AB+", "AB-", "AB"]);
    expect(new Set(options.map((o) => o.value.toLowerCase())).size).toBe(6);
  });

  it("still gives ordinary options the same stored value as before", () => {
    const { add, latest } = renderStateful();
    add("Grade 7 (Junior)");
    add("Regular");
    expect(latest()).toEqual([
      { value: "grade_7_junior", label: "Grade 7 (Junior)" },
      { value: "regular", label: "Regular" },
    ]);
  });

  it("allows a label that matches another option's stored value, and gives it its own value", () => {
    const { add, latest } = renderStateful([{ value: "m", label: "Male" }]);
    add("M");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(latest()).toEqual([
      { value: "m", label: "Male" },
      { value: "m_2", label: "M" },
    ]);
  });

  it("refuses an advanced stored value that another option already uses", () => {
    const onOptionsChange = vi.fn();
    render(<FieldOptionEditor options={[{ value: "freshman", label: "First Year" }]} onOptionsChange={onOptionsChange} />);

    fireEvent.click(screen.getByText("Show advanced (separate label/value)"));
    fireEvent.change(screen.getByPlaceholderText("Display Label (e.g., First Year Student)"), { target: { value: "Year 1" } });
    fireEvent.change(screen.getByPlaceholderText("Stored Value (e.g., freshman_year_1)"), { target: { value: "FRESHMAN" } });
    fireEvent.click(screen.getByRole("button", { name: /Add/ }));

    expect(onOptionsChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toBe('The value "FRESHMAN" is already used by "First Year".');
  });

  it("uses an advanced stored value that is free", () => {
    const onOptionsChange = vi.fn();
    render(<FieldOptionEditor options={[{ value: "freshman", label: "First Year" }]} onOptionsChange={onOptionsChange} />);

    fireEvent.click(screen.getByText("Show advanced (separate label/value)"));
    fireEvent.change(screen.getByPlaceholderText("Display Label (e.g., First Year Student)"), { target: { value: "Second Year" } });
    fireEvent.change(screen.getByPlaceholderText("Stored Value (e.g., freshman_year_1)"), { target: { value: "sophomore" } });
    fireEvent.click(screen.getByRole("button", { name: /Add/ }));

    expect(onOptionsChange).toHaveBeenCalledWith([
      { value: "freshman", label: "First Year" },
      { value: "sophomore", label: "Second Year" },
    ]);
  });
});
