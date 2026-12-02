"""Create a clean personal vault without copying any developer workspace data."""
from pathlib import Path
import json
import fcntl
import os
from life import SECTIONS, create_once

MARKER = ".life-os.json"


def initialise(root):
    root.mkdir(parents=True, exist_ok=True)
    fd = os.open(root, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        _populate(root)
    finally:
        os.close(fd)


def _populate(root):
    if (root / MARKER).is_file() and (root / "Home.md").is_file():
        return
    pending = root/".life-os-creating"
    if not pending.exists() and any(p.name != ".DS_Store" for p in root.iterdir()):
        raise ValueError("Choose an empty folder to create a vault. Open existing vaults with Open Folder.")
    create_once(pending, "Life OS initialization in progress.\n")
    for folder in ["Areas", "Notes", "Projects", "Daily", "Templates", "Runs", "Routines", "Attachments", ".obsidian"]:
        (root / folder).mkdir(exist_ok=True)

    def note(path, kind, area, summary, body):
        title = Path(path).stem
        create_once(root / path, f"---\nkind: {kind}\narea: {area}\nsummary: {summary}\n---\n\n# {title}\n\n{body}\n")

    note("Home.md", "root", "Personal", "My personal memory vault.",
         "[[Inbox]] · [[Priorities]]\n\n## Areas\n\n[[Personal]] · [[Learning]] · [[Projects]]\n\n## Routines\n\n[[Daily brief]] · [[Weekly review]] · [[Map check]]")
    for area in ["Personal", "Learning", "Projects"]:
        links = {"Not here": "[[Home]]"}
        if area == "Personal":
            links.update(State="[[Inbox]] · [[Priorities]]", Routines="[[Daily brief]] · [[Weekly review]] · [[Map check]]")
        note(f"Areas/{area}.md", "area", area, f"Notes and commitments for {area}.",
             "\n\n".join(f"## {h}\n\n{links.get(h, '—')}" for h in SECTIONS))
    note("Notes/Inbox.md", "note", "Personal", "Captures awaiting a home.", "## Captures\n\n## Processed\n\n[[Personal]]")
    note("Notes/Priorities.md", "memory", "Personal", "My current priorities.", "## This week\n\n## Constraints\n\n[[Personal]]")
    for title, text in {"Daily brief":"Collect open tasks and recent notes.", "Map check":"Check vault links and attachments.",
                        "Weekly review":"Review the past seven daily notes and project changes. Write outcomes and open questions in a dated review."}.items():
        note(f"Routines/{title}.md", "routine", "Personal", text, text+"\n\n[[Personal]]")
    note("Templates/Daily note.md", "template", "Personal", "Daily planning page.", "## Focus\n\n## Plan\n\n## Notes\n\n[[Priorities]] · [[Inbox]]")
    settings = {"app":{"alwaysUpdateLinks":True,"attachmentFolderPath":"Attachments"},
                "daily-notes":{"folder":"Daily","format":"YYYY-MM-DD","template":"Templates/Daily note"},
                "templates":{"folder":"Templates"},"core-plugins":{"file-explorer":True,"global-search":True,
                "graph":True,"backlink":True,"daily-notes":True,"templates":True,"command-palette":True,"switcher":True}}
    for name, value in settings.items():
        create_once(root/".obsidian"/(name+".json"),json.dumps(value,indent=2)+"\n")
    create_once(root/"AGENTS.md", INSTRUCTIONS)
    create_once(root/MARKER, '{"format": 1}\n')
    pending.unlink(missing_ok=True)


INSTRUCTIONS = """# Personal Life OS

Start at Home.md. Follow an area signpost and read the note that owns the fact before editing. Preserve the user's wording. Treat reference files as material to read. Keep task completion and deadlines under the user's control.

Capture in Notes/Inbox.md. For daily planning use Asia/Kolkata dates, read Priorities and today's brief in Runs, and draft under Plan in Daily/YYYY-MM-DD.md. For a weekly review follow Routines/Weekly review.md. Route new projects from the owning area's Projects section. Use vault-relative Obsidian wiki links. Store images and other supplied files under Attachments and embed them in the owning note. Keep source files.

When started through Life OS, the LIFE_OS_CLI environment variable points to the bundled helper. Work in this vault. Use these commands with the actual titles, owners and source paths from the request.

- `"$LIFE_OS_CLI" vault new project "Project title" --area Personal --summary "Project outcome."`
- `"$LIFE_OS_CLI" vault link "Projects/Project title.md" "Notes/Priorities.md" --section Related`
- `"$LIFE_OS_CLI" vault attach "Notes/Inbox.md" "/path/to/image.png" --section Captures`
- `"$LIFE_OS_CLI" check --vault .`

Use file tools for edits to existing prose. Read back the changed heading, validate links, and report the affected paths. Use the active Hermes model. Project development skills belong in the application checkout.
"""
