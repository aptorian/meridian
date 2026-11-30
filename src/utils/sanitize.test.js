import { describe, it, expect } from "vitest";
import { sanitizeNoteHtml, isSafeHttpUrl } from "./sanitize";

describe("sanitizeNoteHtml", () => {
  it("strips script tags, event handlers, iframes, and non-checkbox inputs", () => {
    const dirty = [
      '<h1>Title</h1>',
      '<img src="x" onerror="alert(1)" />',
      '<script>alert("xss")</script>',
      '<iframe src="https://evil.test"></iframe>',
      '<input type="text" value="bad" />',
      '<div onclick="steal()">Safe text</div>',
    ].join("");

    const clean = sanitizeNoteHtml(dirty);
    expect(clean).toContain("<h1>Title</h1>");
    expect(clean).toContain("<div>Safe text</div>");
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("onerror");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain('type="text"');
  });

  it("preserves notepad rich formatting and checkboxes", () => {
    const note =
      '<ul style="list-style: none; padding-left: 20px;"><li style="text-decoration: line-through; opacity: 0.5;"><input type="checkbox" checked="" />Done task</li></ul>';
    const clean = sanitizeNoteHtml(note);
    expect(clean).toContain('type="checkbox"');
    expect(clean).toContain("checked");
    expect(clean).toContain("line-through");
    expect(clean).toContain("Done task");
  });

  it("strips unsafe CSS properties like background-image url()", () => {
    const dirty = '<div style="background: url(javascript:alert(1)); opacity: 0.5">Hi</div>';
    const clean = sanitizeNoteHtml(dirty);
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("background");
    expect(clean).toContain("opacity: 0.5");
  });
});

describe("isSafeHttpUrl", () => {
  it("accepts https and http URLs and rejects javascript/file schemes", () => {
    expect(isSafeHttpUrl("https://meet.google.com/abc-defg-hij")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:5173")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeHttpUrl("")).toBe(false);
  });
});
