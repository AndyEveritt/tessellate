#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Finds and joins hard-wrapped Markdown (AGENTS.md, Rules: Markdown is never hard-wrapped).

  check FILE...  lists each paragraph or list item written over several lines,
                 as FILE:LINE, and exits 1 if there is one (`make lint`)
  fix FILE...    joins them, each onto one line

A paragraph's lines are joined with one space, which renders as the line
break did. Paragraphs are found in list items (whose continuation lines are
indented under the item's text, or lazy: not indented) and block quotes too;
everything else stays as written: fenced and indented code blocks, tables,
headings (a paragraph underlined with === or --- is a heading), HTML blocks
and comments, link reference definitions and blank lines. A line ending in
two spaces or a backslash is a hard line break, which a join would lose: the
lines either side of it stay apart. The block structure is CommonMark's, with
GitHub's tables. A file indented with tabs (outside code blocks) is refused:
indent with spaces. Standard library only.
"""

import argparse
import re
import sys
from collections.abc import Sequence
from dataclasses import dataclass, field
from pathlib import Path

FENCE = re.compile(r" {0,3}(`{3,}|~{3,})(.*)")
ATX_HEADING = re.compile(r" {0,3}#{1,6}(?:[ \t]|$)")
THEMATIC_BREAK = re.compile(r" {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$")
SETEXT_UNDERLINE = re.compile(r" {0,3}(?:=+|-+)[ \t]*$")
BLOCKQUOTE = re.compile(r" {0,3}> ?")
LIST_ITEM = re.compile(r"( {0,3})([-+*]|\d{1,9}[.)])( +|$)")
LINK_DEFINITION = re.compile(r" {0,3}\[(?:[^\]\\]|\\.)+\]:")
TABLE_DELIMITER = re.compile(r" {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$")
# HTML blocks (CommonMark 4.6): types 1 to 5 end at a marker, 6 and 7 at a blank line.
# A tab before a line's text, or among its block quote and list markers.
STRUCTURAL_TAB = re.compile(r"[ >*+\-\d.)]*\t")
HTML_ENDS: list[tuple[re.Pattern[str], re.Pattern[str]]] = [
    (
        re.compile(r" {0,3}<(?:script|pre|style|textarea)(?:[ \t>]|$)", re.IGNORECASE),
        re.compile(r"</(?:script|pre|style|textarea)>", re.IGNORECASE),
    ),
    (re.compile(r" {0,3}<!--"), re.compile(r"-->")),
    (re.compile(r" {0,3}<\?"), re.compile(r"\?>")),
    (re.compile(r" {0,3}<![A-Za-z]"), re.compile(r">")),
    (re.compile(r" {0,3}<!\[CDATA\["), re.compile(r"\]\]>")),
]
HTML_BLOCK_TAGS = (
    "address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|"
    "figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|"
    "ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul"
)
HTML_TYPE_6 = re.compile(rf" {{0,3}}</?(?:{HTML_BLOCK_TAGS})(?:[ \t>]|/>|$)", re.IGNORECASE)
HTML_ATTRIBUTE = r"""(?:[ \t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:[^ \t"'=<>`]+|'[^']*'|"[^"]*"))?)"""
HTML_TYPE_7 = re.compile(rf" {{0,3}}(?:<[A-Za-z][A-Za-z0-9-]*{HTML_ATTRIBUTE}*[ \t]*/?>|</[A-Za-z][A-Za-z0-9-]*[ \t]*>)[ \t]*$")


@dataclass(frozen=True)
class Line:
    """A line of the file: `raw` as written, `text` what is left of it inside its containers (always a suffix of `raw`)."""

    number: int
    raw: str
    text: str
    # A lazy line continues a paragraph its container doesn't hold: it can't underline a heading.
    lazy: bool = False


@dataclass
class Verbatim:
    """Lines written out as they are."""

    lines: list[Line]


@dataclass
class Paragraph:
    lines: list[Line]
    following: str = ""  # the text of the line after it


@dataclass
class Container:
    """A list item or block quote: its blocks, which hold its lines."""

    blocks: list[Block] = field(default_factory=list)


type Block = Verbatim | Paragraph | Container


def is_blank(text: str) -> bool:
    return not text.strip()


def indent(text: str) -> int:
    return len(text) - len(text.lstrip(" "))


def table_cells(text: str) -> int:
    row = text.strip()
    row = row.removeprefix("|")
    if row.endswith("|") and not row.endswith("\\|"):
        row = row[:-1]
    return len(re.split(r"(?<!\\)\|", row))


def starts_table(lines: Sequence[Line], i: int) -> bool:
    """Whether a table's header row is line `i` (GitHub's tables: a delimiter row with as many cells under it)."""
    if i + 1 >= len(lines):
        return False
    header, delimiter = lines[i].text, lines[i + 1].text
    return (
        "|" in header
        and "|" in delimiter
        and indent(header) < 4
        and TABLE_DELIMITER.match(delimiter) is not None
        and table_cells(header) == table_cells(delimiter)
    )


def html_end(text: str) -> re.Pattern[str] | None:
    """The end marker of the HTML block that `text` starts, if it starts one of types 1 to 5."""
    for start, end in HTML_ENDS:
        if start.match(text):
            return end
    return None


def interrupts_paragraph(lines: Sequence[Line], i: int) -> bool:
    """Whether line `i` starts a block, after a paragraph's line, rather than continuing the paragraph."""
    text = lines[i].text
    if is_blank(text):
        return True
    if indent(text) >= 4:
        return False
    if (
        FENCE.match(text)
        or ATX_HEADING.match(text)
        or THEMATIC_BREAK.match(text)
        or BLOCKQUOTE.match(text)
        or html_end(text)
        or HTML_TYPE_6.match(text)
        or starts_table(lines, i)
    ):
        return True
    item = LIST_ITEM.match(text)
    # A list may start in a paragraph only with an item that has text and, if ordered, is number 1.
    return item is not None and not is_blank(text[item.end() :]) and (item.group(2) in "-+*" or int(item.group(2)[:-1]) == 1)


def lazy(lines: Sequence[Line], i: int) -> bool:
    """Whether line `i`, which its list item or block quote doesn't hold, still continues the paragraph open in it.

    The rules for paragraphs that a list item or an HTML block of type 7 can't
    interrupt are for the paragraph's own lines: such a line starts the block.
    """
    text = lines[i].text
    return not (interrupts_paragraph(lines, i) or LIST_ITEM.match(text) or HTML_TYPE_7.match(text))


def ends_in_paragraph(blocks: Sequence[Block]) -> bool:
    """Whether the last of `blocks` is a paragraph still open: one that a lazy line would continue."""
    if not blocks:
        return False
    last = blocks[-1]
    if isinstance(last, Container):
        return ends_in_paragraph(last.blocks)
    return isinstance(last, Paragraph)


def fence_end(lines: Sequence[Line], i: int) -> int:
    """The line after the fenced code block that starts at line `i`."""
    opening = FENCE.match(lines[i].text)
    assert opening is not None
    marker = opening.group(1)
    closing = re.compile(rf" {{0,3}}{re.escape(marker[0])}{{{len(marker)},}}[ \t]*$")
    j = i + 1
    while j < len(lines) and not closing.match(lines[j].text):
        j += 1
    return min(j + 1, len(lines))


def list_item(lines: Sequence[Line], i: int, item: re.Match[str]) -> tuple[Container, int]:
    """The list item that starts at line `i`, and the line after it."""
    text = lines[i].text
    marker_end = len(item.group(1)) + len(item.group(2))
    spaces = len(item.group(3))
    first_blank = is_blank(text[item.end() :])
    # Where its content starts: after the marker and its spaces, unless there are 5 or more
    # (then the content is indented code, after one space) or nothing follows the marker.
    width = marker_end + 1 if first_blank or spaces > 4 else marker_end + spaces
    inner = [Line(lines[i].number, lines[i].raw, text[width:], lines[i].lazy)]
    j = i + 1
    while j < len(lines):
        following = lines[j].text
        if is_blank(following):
            k = j
            while k < len(lines) and is_blank(lines[k].text):
                k += 1
            # An item may start with one blank line at most; after that, a blank line ends it unless more of it follows.
            if (first_blank and j == i + 1) or k == len(lines) or indent(lines[k].text) < width:
                break
            inner.extend(Line(line.number, line.raw, "") for line in lines[j:k])
            j = k
        elif indent(following) >= width:
            inner.append(Line(lines[j].number, lines[j].raw, following[width:], lines[j].lazy))
            j += 1
        elif ends_in_paragraph(parse(inner)) and lazy(lines, j):
            inner.append(Line(lines[j].number, lines[j].raw, lines[j].text, lazy=True))
            j += 1
        else:
            break
    return Container(parse(inner)), j


def blockquote(lines: Sequence[Line], i: int) -> tuple[Container, int]:
    """The block quote that starts at line `i`, and the line after it."""

    def unquote(line: Line) -> Line:
        quote = BLOCKQUOTE.match(line.text)
        assert quote is not None
        return Line(line.number, line.raw, line.text[quote.end() :], line.lazy)

    inner = [unquote(lines[i])]
    j = i + 1
    while j < len(lines):
        if BLOCKQUOTE.match(lines[j].text):
            inner.append(unquote(lines[j]))
        elif ends_in_paragraph(parse(inner)) and lazy(lines, j):
            inner.append(Line(lines[j].number, lines[j].raw, lines[j].text, lazy=True))
        else:
            break
        j += 1
    return Container(parse(inner)), j


def parse(lines: Sequence[Line]) -> list[Block]:
    """The blocks of `lines`, which are the content of the document or of one container."""
    blocks: list[Block] = []
    i = 0
    while i < len(lines):
        text = lines[i].text
        end = i + 1
        if is_blank(text) or ATX_HEADING.match(text) or THEMATIC_BREAK.match(text):
            blocks.append(Verbatim([lines[i]]))
        elif indent(text) >= 4:
            while end < len(lines) and (is_blank(lines[end].text) or indent(lines[end].text) >= 4):
                end += 1
            blocks.append(Verbatim(list(lines[i:end])))
        elif FENCE.match(text):
            end = fence_end(lines, i)
            blocks.append(Verbatim(list(lines[i:end])))
        elif marker := html_end(text):
            if not marker.search(text, text.index("<") + 1):
                while end < len(lines) and not marker.search(lines[end].text):
                    end += 1
                end = min(end + 1, len(lines))
            blocks.append(Verbatim(list(lines[i:end])))
        elif HTML_TYPE_6.match(text) or HTML_TYPE_7.match(text):
            while end < len(lines) and not is_blank(lines[end].text):
                end += 1
            blocks.append(Verbatim(list(lines[i:end])))
        elif BLOCKQUOTE.match(text):
            quote, end = blockquote(lines, i)
            blocks.append(quote)
        elif item := LIST_ITEM.match(text):
            container, end = list_item(lines, i, item)
            blocks.append(container)
        elif starts_table(lines, i):
            end = i + 2
            while end < len(lines) and not interrupts_paragraph(lines, end):
                end += 1
            blocks.append(Verbatim(list(lines[i:end])))
        elif LINK_DEFINITION.match(text):
            # Its destination may be on the next line, and its title on the lines after.
            definition = LINK_DEFINITION.match(text)
            assert definition is not None
            if is_blank(text[definition.end() :]) and end < len(lines) and not is_blank(lines[end].text):
                end += 1
            while end < len(lines) and lines[end].text.lstrip()[:1] in ("'", '"', "("):
                end += 1
            blocks.append(Verbatim(list(lines[i:end])))
        else:
            while end < len(lines) and not interrupts_paragraph(lines, end) and not underlines(lines[end]):
                end += 1
            if end < len(lines) and underlines(lines[end]):
                blocks.append(Verbatim(list(lines[i : end + 1])))  # a heading
                end += 1
            else:
                blocks.append(Paragraph(list(lines[i:end]), lines[end].text if end < len(lines) else ""))
        i = end
    return blocks


def underlines(line: Line) -> bool:
    """Whether `line` makes the paragraph above it a heading."""
    return not line.lazy and SETEXT_UNDERLINE.match(line.text) is not None


def hard_break(text: str) -> bool:
    return text.endswith(("  ", "\\"))


def render(blocks: Sequence[Block], out: list[str], wrapped: list[int]) -> None:
    """Appends the lines of `blocks` to `out`, each paragraph's joined, and the first line number of each paragraph joined to `wrapped`."""
    for block in blocks:
        if isinstance(block, Container):
            render(block.blocks, out, wrapped)
            continue
        if isinstance(block, Verbatim):
            out.extend(line.raw for line in block.lines)
            continue
        # A hard line break ends a run of lines to join.
        runs: list[list[Line]] = [[]]
        for line in block.lines:
            runs[-1].append(line)
            if hard_break(line.text):
                runs.append([])
        for n, run in enumerate(runs):
            if not run:
                continue
            first = run[0]
            parts = [first.text.rstrip()] + [line.text.strip() for line in run[1:-1]]
            if len(run) > 1:
                parts.append(run[-1].text.lstrip() if hard_break(run[-1].text) else run[-1].text.strip())
            joined = Line(first.number, first.raw, " ".join(parts))
            # Lines that would start a block once joined stay as they are: after a hard break, an
            # empty list item given text, and before one, lines that a table's delimiter row follows.
            following = runs[n + 1][0].text if n + 1 < len(runs) and runs[n + 1] else block.following
            delimiter_next = "|" in following and TABLE_DELIMITER.match(following)
            if len(run) == 1 or (n > 0 and interrupts_paragraph([joined], 0)) or delimiter_next:
                out.extend(line.raw for line in run)
                continue
            wrapped.append(first.number)
            out.append(first.raw[: len(first.raw) - len(first.text)] + joined.text)


class TabIndentError(ValueError):
    """A tab in a line's indentation, outside code blocks: where blocks start then depends on tab stops, which this tool doesn't follow."""

    def __init__(self, number: int) -> None:
        super().__init__(f"a tab in the indentation, line {number}: indent with spaces")
        self.number = number


def code_lines(blocks: Sequence[Block]) -> set[int]:
    """The numbers of the lines in code blocks, whose tabs are their content's."""
    numbers: set[int] = set()
    for block in blocks:
        if isinstance(block, Container):
            numbers |= code_lines(block.blocks)
        elif isinstance(block, Verbatim) and (FENCE.match(block.lines[0].text) or indent(block.lines[0].text) >= 4):
            numbers.update(line.number for line in block.lines)
    return numbers


def unwrap(text: str) -> tuple[str, list[int]]:
    """`text` with every hard-wrapped paragraph joined, and the line where each of those starts.

    Raises TabIndentError for a tab in the indentation outside code blocks.
    """
    raw = text.split("\n")
    blocks = parse([Line(n, line, line) for n, line in enumerate(raw, start=1)])
    code = code_lines(blocks)
    for number, line in enumerate(raw, start=1):
        if number not in code and STRUCTURAL_TAB.match(line):
            raise TabIndentError(number)
    out: list[str] = []
    wrapped: list[int] = []
    render(blocks, out, wrapped)
    return "\n".join(out), wrapped


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for name, help_text in (("check", "list hard-wrapped paragraphs; exit 1 if there are any"), ("fix", "join hard-wrapped paragraphs")):
        commands.add_parser(name, help=help_text).add_argument("files", nargs="+", type=Path, metavar="FILE")
    args = parser.parse_args(argv)
    unfixed: list[str] = []
    for path in args.files:
        original = path.read_text(encoding="utf-8")
        try:
            fixed, wrapped = unwrap(original)
        except TabIndentError as error:
            print(f"{path}:{error.number}: a tab in the indentation: indent with spaces")
            unfixed.append(str(path))
            continue
        if args.command == "fix":
            if fixed != original:
                path.write_text(fixed, encoding="utf-8")
                print(f"{path}: joined {len(wrapped)} hard-wrapped paragraph(s)")
            continue
        for number in wrapped:
            print(f"{path}:{number}: hard-wrapped paragraph")
        if wrapped:
            unfixed.append(str(path))
    if unfixed and args.command == "fix":
        return 1
    if unfixed:
        print(f"Markdown is never hard-wrapped (AGENTS.md, Rules). To join them: python3 tools/markdown_wrap.py fix {' '.join(unfixed)}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
