import { describe, expect, it } from "vitest";
import {
  AppleScriptError,
  appleScriptDateLines,
  buildCompleteScript,
  buildUpdateScript,
  escapeAppleScriptString,
  runAppleScript,
} from "../applescript.js";

describe("escapeAppleScriptString", () => {
  it("escapes backslashes before quotes", () => {
    expect(escapeAppleScriptString("a\\b")).toBe("a\\\\b");
    expect(escapeAppleScriptString('say "hi"')).toBe('say \\"hi\\"');
    expect(escapeAppleScriptString('\\"')).toBe('\\\\\\"');
  });

  it("escapes line breaks and tabs", () => {
    expect(escapeAppleScriptString("a\nb\rc\td")).toBe("a\\nb\\rc\\td");
  });
});

describe("appleScriptDateLines", () => {
  it("builds the date from numbers, day first set to 1 so no month overflows", () => {
    expect(appleScriptDateLines("d", "2026-12-24")).toEqual([
      "set d to current date",
      "set day of d to 1",
      "set year of d to 2026",
      "set month of d to 12",
      "set day of d to 24",
      "set time of d to 0",
    ]);
  });

  it("drops leading zeros", () => {
    expect(appleScriptDateLines("d", "2027-01-05").slice(2, 5)).toEqual([
      "set year of d to 2027",
      "set month of d to 1",
      "set day of d to 5",
    ]);
  });

  it("refuses anything that is not a plain date", () => {
    expect(() => appleScriptDateLines("d", '2026-12-24" & (do shell script "id") & "')).toThrow(/YYYY-MM-DD/);
  });
});

describe("buildUpdateScript", () => {
  const script = buildUpdateScript({ taskId: "a.1", name: 'Say "hi"\\', flagged: false, dueDate: "2027-01-05" });

  it("addresses the task by id inside the default document", () => {
    expect(script).toContain('tell application "OmniFocus"');
    expect(script).toContain("tell default document");
    expect(script).toContain('first flattened task whose id is "a.1"');
  });

  it("sets only the given properties, escaped", () => {
    expect(script).toContain('set name of theTask to "Say \\"hi\\"\\\\"');
    expect(script).toContain("set flagged of theTask to false");
    expect(script).not.toContain("set note of theTask");
  });

  it("sets the due date from numeric components, never from a date string", () => {
    expect(script).toContain("set year of d to 2027");
    expect(script).toContain("set due date of theTask to d");
    expect(script).not.toContain('date "');
  });

  it("can clear a note and leaves the rest alone", () => {
    const noteOnly = buildUpdateScript({ taskId: "x", note: "" });
    expect(noteOnly).toContain('set note of theTask to ""');
    expect(noteOnly).not.toContain("set name of theTask");
    expect(noteOnly).not.toContain("due date");
    expect(noteOnly).not.toContain("current date");
  });

  it("escapes the task id", () => {
    expect(buildUpdateScript({ taskId: 'x" & "y', flagged: true })).toContain('whose id is "x\\" & \\"y"');
  });
});

describe("buildCompleteScript", () => {
  it("uses the mark complete command", () => {
    const script = buildCompleteScript("x");
    expect(script).toContain('first flattened task whose id is "x"');
    expect(script).toContain("mark complete theTask");
    expect(script).not.toContain("set completed");
  });
});

describe("runAppleScript", () => {
  it("returns the script's output", async () => {
    await expect(runAppleScript('return "ok"')).resolves.toBe("ok");
  });

  it("stops a script that does not answer in time", async () => {
    const started = Date.now();
    await expect(runAppleScript("delay 5", 200)).rejects.toThrow(/did not answer within 0\.2 s/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("reports the Pro requirement for error -1743", async () => {
    const run = runAppleScript('error "Scripting OmniFocus is a Pro feature." number -1743');
    await expect(run).rejects.toThrow(AppleScriptError);
    await expect(run).rejects.toThrow("OmniFocus Pro is required to change tasks through AppleScript.");
  });

  it("passes other script errors on", async () => {
    await expect(runAppleScript('error "task not found" number 42')).rejects.toThrow(/task not found/);
  });
});
