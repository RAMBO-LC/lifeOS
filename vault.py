#!/usr/bin/env python3
"""Hermes operations for a personal Obsidian vault. Paths are relative to the vault."""
import argparse
from contextlib import contextmanager
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import sys
import tempfile

from life import MEDIA, VAULT, properties


def local(root, name):
    relative = Path(name)
    if relative.is_absolute() or any(p.startswith(".") or p == ".." for p in relative.parts):
        raise ValueError(f"Expected a visible vault-relative path: {name}")
    path = root / relative
    if path.resolve() != path or not path.is_relative_to(root):
        raise ValueError(f"Expected a path inside this vault: {name}")
    return path


def note(root, name):
    path = local(root, name)
    if path.suffix != ".md" or not path.is_file():
        raise ValueError(f"Expected an existing Markdown note: {name}")
    return path


def wiki(root, path):
    target = path.relative_to(root).as_posix()
    if re.search(r"[#|\[\]\r\n]", target):
        raise ValueError(f"Cannot use this path in an Obsidian wiki link: {target}")
    return "[[" + target.removesuffix(".md") + "]]"


@contextmanager
def staged(directory):
    fd, name = tempfile.mkstemp(prefix=".hermes-", dir=directory)
    os.close(fd)
    path = Path(name)
    try:
        yield path
    finally:
        path.unlink(missing_ok=True)


def add_to_section(path, section, entry, create_section=False):
    if not section.strip() or any(c in section for c in "\r\n"):
        raise ValueError("Supply one section heading.")
    original = path.read_bytes()
    text = original.decode("utf-8")
    newline = "\r\n" if "\r\n" in text else "\n"
    lines = text.splitlines(keepends=True)
    # Headings quoted as examples in code fences do not own vault content.
    headings = []
    fence = None
    for i, line in enumerate(lines):
        marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
        if marker:
            token, rest = marker.groups()
            if fence is None:
                fence = token
            elif token.startswith(fence) and not rest.strip():
                fence = None
            continue
        if not fence and line.startswith("## "):
            headings.append((i, line[3:].strip()))
    starts = [i for i, title in headings if title == section]
    if len(starts) > 1:
        raise ValueError(f"Multiple {section!r} headings in {path.name}")
    if not starts:
        if not create_section:
            raise ValueError(f"No {section!r} heading in {path.name}")
        updated = text.rstrip("\r\n") + newline * 2 + "## " + section + newline * 2 + entry + newline
    else:
        start = starts[0] + 1
        end = next((i for i, _ in headings if i >= start), len(lines))
        body = "".join(lines[start:end])
        if entry in body.splitlines():
            return
        if body.strip() == "—":
            body = ""
        addition = body.rstrip("\r\n")
        lines[start:end] = [(addition + newline if addition else newline) + entry + newline + (newline if end < len(lines) else "")]
        updated = "".join(lines)
    with staged(path.parent) as temp:
        temp.write_bytes(updated.encode("utf-8"))
        shutil.copymode(path, temp)
        if path.read_bytes() != original:
            raise ValueError(f"{path.name} changed during the edit. Reread and retry.")
        os.replace(temp, path)


def create(root, args):
    title, area = args.title, args.area
    if not title.strip() or title != title.strip() or re.search(r'[/\\:#|\[\]\r\n]', title):
        raise ValueError("Use a plain note title without path or link delimiters.")
    if Path(area).name != area:
        raise ValueError("Use an area name from Areas/.")
    signpost = note(root, f"Areas/{area}.md")
    folder, section = ("Projects", "Projects") if args.kind == "project" else ("Notes", "Memory")
    path = local(root, f"{folder}/{title}.md")
    parent_link = wiki(root, signpost)
    child_link = wiki(root, path)
    if any(c in args.summary for c in "\r\n"):
        raise ValueError("Use a one-line summary.")
    if path.exists():
        props, _ = properties(path.read_text())
        if props.get("area") != area or props.get("kind") != args.kind:
            raise ValueError(f"Existing note has a different kind or area: {path.name}")
    else:
        fields = {"kind": args.kind, "area": area, "summary": args.summary}
        front = "\n".join(f"{k}: {json.dumps(v, ensure_ascii=False)}" for k,v in fields.items())
        sections = "\n\n## Outcome\n\n## Evidence of completion\n\n## Next action\n" if args.kind == "project" else ""
        path.parent.mkdir(parents=True, exist_ok=True)
        with staged(path.parent) as temp:
            temp.write_text(f"---\n{front}\n---\n\n# {title}\n\n{parent_link}\n{sections}", encoding="utf-8")
            os.link(temp, path)
    add_to_section(signpost, section, "- " + child_link)
    print(path.relative_to(root))


def attach(root, args):
    owner = note(root, args.owner)
    source = Path(args.source).expanduser()
    suffix = source.suffix.lower()
    if not source.is_file() or suffix not in MEDIA:
        raise ValueError("Supply an existing image, audio, video or PDF file with a supported extension.")
    directory = local(root, "Attachments/" + MEDIA[suffix])
    directory.mkdir(parents=True, exist_ok=True)
    with staged(directory) as temp:
        shutil.copyfile(source, temp)
        digest = hashlib.sha256()
        with temp.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        stem = re.sub(r"[^\w-]+", "-", source.stem).strip("-")[:48] or "attachment"
        path = local(root, f"Attachments/{MEDIA[suffix]}/{stem}-{digest.hexdigest()[:16]}{suffix}")
        try:
            os.link(temp, path)
        except FileExistsError:
            import filecmp
            if not filecmp.cmp(path, temp, shallow=False):
                raise ValueError("Stored attachment differs from its source. Inspect before retrying.")
    add_to_section(owner, args.section, "!" + wiki(root, path), create_section=True)
    print(path.relative_to(root))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vault", type=Path, default=VAULT, help="Vault root (defaults to current directory)")
    actions = parser.add_subparsers(dest="action", required=True)
    new = actions.add_parser("new", help="Create or reconnect an area-owned note or project")
    new.add_argument("kind", choices=["note", "project"])
    new.add_argument("title")
    new.add_argument("--area", required=True)
    new.add_argument("--summary", required=True)
    link = actions.add_parser("link", help="Add a wiki link under a heading in its owning note")
    link.add_argument("owner")
    link.add_argument("target")
    link.add_argument("--section", default="Related")
    media = actions.add_parser("attach", help="Copy a source file into the vault and embed it in a note")
    media.add_argument("owner")
    media.add_argument("source")
    media.add_argument("--section", default="Attachments")
    args = parser.parse_args()
    root = args.vault.resolve()
    if not (root/"Home.md").is_file():
        parser.error("Vault root must contain Home.md")
    # Serialize helper invocations without placing a lock file in the vault.
    fd = os.open(root, os.O_RDONLY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX)
        if args.action == "new":
            create(root, args)
        elif args.action == "attach":
            attach(root, args)
        else:
            owner, target = note(root, args.owner), note(root, args.target)
            if owner == target:
                raise ValueError("Choose two distinct notes.")
            add_to_section(owner, args.section, "- " + wiki(root, target), create_section=True)
            print(owner.relative_to(root))
    except (OSError, ValueError) as error:
        print(error, file=sys.stderr)
        return 1
    finally:
        os.close(fd)
    return 0


if __name__ == "__main__":
    sys.exit(main())
