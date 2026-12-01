# SPDX-FileCopyrightText: 2026 Tessellate contributors
# SPDX-License-Identifier: GPL-2.0-or-later
"""Talking to the person doing the checks, or to a test through stdin.

When stdin is not a terminal, each prompt prints "HW_CHECK_ASK <id>",
"HW_CHECK_PAUSE <id>" or "HW_CHECK_CONFIRM <id>" and reads one line:
"ok|problem|skip [note]" for an answer, anything for a pause, "y" to
confirm (anything else declines: `yes ok | run.py` answers every check "ok"
and leaves the terminal as it is), and tabs switch without delays. test/integration/hw-check.itest.ts drives it that way.
"""

import sys
from dataclasses import dataclass


@dataclass
class Answer:
    id: str
    title: str
    answer: str  # ok, problem or skip
    note: str


class Ui:
    def __init__(self, interactive: bool) -> None:
        self.interactive = interactive
        #: Seconds between automatic tab switches.
        self.delay = 1.2 if interactive else 0.0
        self.answers: list[Answer] = []
        self.step = ""

    def say(self, *lines: str) -> None:
        for line in lines:
            print(f"  {line}", flush=True)

    def _line(self, marker: str, prompt_id: str, prompt: str) -> str:
        if self.interactive:
            return input(prompt)
        print(f"{marker} {prompt_id}", flush=True)
        return sys.stdin.readline().removesuffix("\n")

    def pause(self, prompt: str) -> None:
        self._line("HW_CHECK_PAUSE", self.step, f"  >> {prompt} [Enter] ")

    def confirm(self, confirm_id: str, question: str) -> bool:
        """Yes unless the answer starts with n (interactive), or only if it starts with y (stdin)."""
        reply = self._line("HW_CHECK_CONFIRM", confirm_id, f"  >> {question} [Y/n] ").strip().lower()
        return not reply.startswith("n") if self.interactive else reply.startswith("y")

    def ask(self, check_id: str, title: str, auto: str = "") -> None:
        """Asks OK / problem / skip and an optional note; `auto` is added to the note."""
        if self.interactive:
            choice = ""
            while choice not in ("o", "p", "s"):
                choice = input(f"  ?? {title}: OK, problem or skip? [o/p/s] ").strip().lower()[:1]
            answer = {"o": "ok", "p": "problem", "s": "skip"}[choice]
            note = input("  Note (optional): ").strip()
        else:
            print(f"HW_CHECK_ASK {check_id}", flush=True)
            line = sys.stdin.readline().strip() or "skip no answer"
            answer, _, note = line.partition(" ")
            if answer not in ("ok", "problem", "skip"):
                answer, note = "skip", f"unreadable answer: {line}"
        self.record(check_id, title, answer, "; ".join(n for n in (note, auto and f"auto: {auto}") if n))

    def record(self, check_id: str, title: str, answer: str, note: str) -> None:
        self.answers.append(Answer(check_id, title, answer, note))
