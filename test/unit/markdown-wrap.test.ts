// SPDX-FileCopyrightText: 2026 Tessellate contributors
// SPDX-License-Identifier: GPL-2.0-or-later
//
// tools/markdown_wrap.py, which `make lint` runs on every Markdown file
// (AGENTS.md, Rules: Markdown is never hard-wrapped).

import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { REPO_ROOT } from "../harness/session.js";
import { renderDoc } from "../spike/plasma-shortcuts.js";

const TOOL = path.join(REPO_ROOT, "tools/markdown_wrap.py");

/** The tool's `unwrap`: `text` joined, and the lines where the joined paragraphs start. */
function unwrap(text: string): { text: string; wrapped: number[] } {
    const script = "import json, sys; sys.path.insert(0, 'tools'); import markdown_wrap\n"
        + "text, wrapped = markdown_wrap.unwrap(sys.stdin.read()); print(json.dumps({'text': text, 'wrapped': wrapped}))";
    return JSON.parse(execFileSync("python3", ["-c", script], { cwd: REPO_ROOT, input: text, encoding: "utf8" })) as { text: string; wrapped: number[] };
}

const md = (...lines: string[]) => lines.join("\n") + "\n";

/** Expects `lines` to come out of a join as `joined`, and to come out of a second one unchanged. */
function expectJoined(lines: string[], joined: string[]): void {
    const result = unwrap(md(...lines));
    expect(result.text).toBe(md(...joined));
    expect(unwrap(result.text)).toEqual({ text: result.text, wrapped: [] });
}

function expectKept(...lines: string[]): void {
    expect(unwrap(md(...lines))).toEqual({ text: md(...lines), wrapped: [] });
}

describe("markdown_wrap.py: what it joins", () => {
    it("joins a paragraph's lines with one space, dropping their indentation and trailing spaces, and says where it starts", () => {
        expect(unwrap(md("Intro.", "", "One line ", "  and the next", "and the last."))).toEqual({
            text: md("Intro.", "", "One line and the next and the last."),
            wrapped: [3],
        });
    });

    it("keeps inline code and links that span lines whole", () => {
        expectJoined(
            ["Run `kwriteconfig6 --file", "kwinrc` and read [the", "notes](KWIN-NOTES.md) or <https://kde.org>."],
            ["Run `kwriteconfig6 --file kwinrc` and read [the notes](KWIN-NOTES.md) or <https://kde.org>."],
        );
    });

    it("joins a list item's indented continuation lines, and keeps its nested items and blocks apart", () => {
        expectJoined(
            [
                "- First item,", "  wrapped.",
                "  - Nested item,", "    wrapped too.",
                "",
                "  A second paragraph", "  of the first item.",
                "",
                "  ```sh", "  make lint", "  ```",
                "- Second item", "  wrapped.",
            ],
            [
                "- First item, wrapped.",
                "  - Nested item, wrapped too.",
                "",
                "  A second paragraph of the first item.",
                "",
                "  ```sh", "  make lint", "  ```",
                "- Second item wrapped.",
            ],
        );
    });

    it("joins ordered items, with their continuation under the text, and a lazy line not indented", () => {
        expectJoined(
            ["1. First,", "   wrapped.", "10. Tenth,", "    wrapped,", "lazily.", "2) Another list.", "- And another,", "lazily."],
            ["1. First, wrapped.", "10. Tenth, wrapped, lazily.", "2) Another list.", "- And another, lazily."],
        );
    });

    it("keeps a wrapped line that only looks like a list item in the paragraph, as CommonMark does", () => {
        expectJoined(["Released in", "2016. Then:", "- a list"], ["Released in 2016. Then:", "- a list"]);
    });

    it("joins a block quote's paragraphs, with or without > on each line, and keeps the quote's other blocks", () => {
        expectJoined(
            ["> A quote,", "> wrapped,", "lazily.", ">", "> - an item", ">   wrapped", "> ```", "> code", "> line", "> ```"],
            ["> A quote, wrapped, lazily.", ">", "> - an item wrapped", "> ```", "> code", "> line", "> ```"],
        );
    });
});

describe("markdown_wrap.py: what it keeps", () => {
    it("keeps fenced code, ``` and ~~~ with any info string, mermaid included, and a fence inside a longer one", () => {
        expectKept(
            "```sh", "make lint", "make test", "```",
            "",
            "~~~mermaid", "graph TD", "  A --> B", "~~~",
            "",
            "````markdown", "```", "inner", "```", "````",
            "",
            "```", "unclosed", "to the end",
        );
    });

    it("keeps indented code, after a blank line", () => {
        expectKept("Paragraph.", "", "    indented code", "    second line", "", "    after a blank");
    });

    it("keeps tables, also one that starts right under a paragraph's line", () => {
        expectKept(
            "| Key | What |", "| --- | --- |", "| `gap` | between | windows |", "row without pipes",
            "",
            "A paragraph.", "Key | What", ":-- | --:", "a | b",
        );
    });

    it("keeps headings: ATX, and setext ones whose text runs over lines", () => {
        expectKept("# Title", "", "## Section ##", "", "A heading", "on two lines", "===", "", "Another", "---");
    });

    it("keeps HTML blocks and comments, the SPDX header among them", () => {
        expectKept(
            "<!--", "SPDX-FileCopyrightText: 2026 Tessellate contributors", "SPDX-License-Identifier: GPL-2.0-or-later", "-->",
            "",
            "<details>", "<summary>More</summary>", "some", "text", "</details>",
            "",
            "<img src=\"a.png\" alt=\"a\">", "and *text*", "under it",
            "",
            "<!-- one line --> then", "<!-- another -->",
        );
    });

    it("keeps blank lines, and every line's ending", () => {
        expectKept("", "", "One.", "", "", "Two.", "", "");
        expect(unwrap("No newline at the end").text).toBe("No newline at the end");
    });

    it("keeps link reference definitions, with a title on the next line", () => {
        expectKept("[kwin]: https://invent.kde.org/plasma/kwin", "[notes]:", "  KWIN-NOTES.md", "  \"The notes\"", "Text [kwin] [notes].");
    });

    it("keeps hard line breaks, two spaces or a backslash, and joins the lines between them", () => {
        expectJoined(
            ["Line one  ", "line two\\", "line three", "and four.  "],
            ["Line one  ", "line two\\", "line three and four.  "],
        );
    });

    it("keeps lines that a join would turn into a block: an empty item after a hard break, a table's header", () => {
        expectKept("Text  ", "1.", "goes on.");
        expectKept("-", "a | b  ", "c", "| --- | --- |", "| --- | --- |");
        expectJoined(["Text  ", "and", "more."], ["Text  ", "and more."]);
    });

    it("keeps thematic breaks, and an item's blank start", () => {
        expectKept("Text.", "", "* * *", "", "-", "  item text", "", "---");
    });
});

describe("markdown_wrap.py check and fix", () => {
    it("check lists each hard-wrapped paragraph as FILE:LINE and fails; fix joins them, after which check passes", () => {
        const dir = mkdtempSync(path.join(tmpdir(), "tessellate-md-"));
        const wrapped = path.join(dir, "wrapped.md"), clean = path.join(dir, "clean.md");
        writeFileSync(wrapped, md("# T", "", "One", "two.", "", "- item", "  more"));
        writeFileSync(clean, md("# T", "", "One line."));
        const check = () => spawnSync("python3", [TOOL, "check", wrapped, clean], { encoding: "utf8" });

        const before = check();
        expect(before.status).toBe(1);
        expect(before.stdout).toContain(`${wrapped}:3: hard-wrapped paragraph\n${wrapped}:6: hard-wrapped paragraph\n`);
        expect(before.stdout).not.toContain(`${clean}:`);

        execFileSync("python3", [TOOL, "fix", wrapped, clean]);
        expect(readFileSync(wrapped, "utf8")).toBe(md("# T", "", "One two.", "", "- item more"));
        expect(check().status).toBe(0);
    });

    it("refuses a file indented with tabs, outside code blocks, whose tabs fix can't keep", () => {
        const dir = mkdtempSync(path.join(tmpdir(), "tessellate-md-"));
        const tabbed = path.join(dir, "tabbed.md"), code = path.join(dir, "code.md");
        writeFileSync(tabbed, md("- item", "\tmore"));
        writeFileSync(code, md("```make", "lint:", "\truff check", "```", "", "    indented:", "    \tcode"));
        for (const command of ["check", "fix"]) {
            const run = spawnSync("python3", [TOOL, command, tabbed, code], { encoding: "utf8" });
            expect(run.status).toBe(1);
            expect(run.stdout).toContain(`${tabbed}:2: a tab in the indentation: indent with spaces`);
            expect(run.stdout).not.toContain(`${code}:`);
        }
        expect(readFileSync(tabbed, "utf8")).toBe(md("- item", "\tmore"));
    });

    it("passes docs/plasma-shortcuts.md as `make shortcuts-doc` writes it", () => {
        const dir = mkdtempSync(path.join(tmpdir(), "tessellate-md-"));
        const doc = path.join(dir, "plasma-shortcuts.md");
        const shortcut = { component: "kwin", componentName: "KWin", action: "Overview", actionName: "Toggle Overview", keys: ["Meta+W"], defaultKeys: ["Meta+W"] };
        writeFileSync(doc, renderDoc({ shortcuts: [shortcut], optional: [], versions: ["kwin 6.8.3"] }));
        const check = spawnSync("python3", [TOOL, "check", doc], { encoding: "utf8" });
        expect(check.stdout).toBe("");
        expect(check.status).toBe(0);
    });
});
