#!/usr/bin/env python3
"""Serve an Obsidian vault as a read-only map and write daily pulse notes."""
import argparse
from collections import defaultdict
from datetime import datetime, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
from urllib.parse import quote, unquote, urlsplit
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent
VAULT = Path.cwd()
ASSETS = ROOT / "dashboard"
ZONE = ZoneInfo("Asia/Kolkata")
PORT = 8741
SECTIONS = ["Projects", "State", "Skills", "Memory", "Routines", "Not here"]
WIKI = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]")
# Obsidian supports both embeds and ordinary links to these attachments.
MEDIA = {
    **dict.fromkeys(".png .jpg .jpeg .gif .webp .avif .bmp .svg .tif .tiff .heic".split(), "Images"),
    **dict.fromkeys(".mp3 .wav .m4a .ogg .flac .aac .3gp".split(), "Audio"),
    **dict.fromkeys(".mp4 .mov .mkv .webm .ogv".split(), "Video"),
    ".pdf": "Documents",
}
TASK = re.compile(r"^\s*[-*+]\s+\[ \]\s+(.+)")
DUE = re.compile(r"📅\s*(\d{4}-\d\d-\d\d)")
FILES = {"/": ("index.html", "text/html"), "/map.js": ("map.js", "text/javascript"),
         "/network.js": ("network.js", "text/javascript"), "/app.js": ("app.js", "text/javascript"), "/style.css": ("style.css", "text/css")}


def properties(text):
    """Read the simple scalar Obsidian properties used by the dashboard."""
    match = re.match(r"\A---\r?\n(.*?)\r?\n---(?:\r?\n|$)", text, re.S)
    if not match:
        return {}, text
    props = {}
    for line in match[1].splitlines():
        key, sep, value = line.partition(":")
        if sep and key in {"area", "kind", "summary", "location", "cadence", "date", "routine"}:
            props[key] = value.strip().strip("\"'")
    return props, text[match.end():]


def vault_files(root):
    """Stay within one vault and prune development trees before enumeration."""
    for directory, folders, files in os.walk(root):
        here = Path(directory)
        folders[:] = [name for name in folders
                      if not name.startswith(".") and name not in {"node_modules", "__pycache__"}
                      and not (here/name).is_symlink()
                      and not any((here/name/marker).exists() for marker in (".git", ".obsidian", ".life-os.json"))]
        for name in files:
            if name.startswith(".") or name.casefold() in {"agents.md", "agents.override.md", "claude.md"}:
                continue
            file = here/name
            if file.suffix.lower() in MEDIA or file.suffix.lower() == ".md":
                if not file.is_symlink() and file.is_file():
                    yield file


def scan(vault=VAULT):
    vault = vault.resolve()
    now = datetime.now(ZONE)
    nodes, tasks, issues, edges = [], [], [], set()
    titles = defaultdict(list)
    bodies = {}
    files = sorted(vault_files(vault))
    for file in files:
        if file.suffix.lower() != ".md":
            continue
        relative = file.relative_to(vault)
        key = relative.as_posix()
        try:
            props, body = properties(file.read_text(encoding="utf-8-sig"))
            changed = file.stat().st_mtime
        except FileNotFoundError:
            continue
        except (UnicodeDecodeError, PermissionError):
            issues.append(key+" could not be read as UTF-8 Markdown.")
            continue
        folder = relative.parts[0]
        kind = props.get("kind", "note")
        if folder == "Templates":
            kind = "template"
        elif folder == "Daily":
            kind = "note"
        area = props.get("area", "Personal" if folder == "Daily" else "System")
        node = dict(id=key, label=file.stem, kind=kind, area=area,
                    summary=props.get("summary", ""), changed=changed, date=props.get("date",""),
                    cadence=props.get("cadence", ""), routine=props.get("routine", ""), path=str(file),
                    uri="obsidian://open?path="+quote(str(file), safe=""))
        nodes.append(node)
        titles[file.stem.casefold()].append(key)
        clean = re.sub(r"(?ms)^\s*(`{3,}|~{3,})[^\n]*\n.*?^\s*\1\s*$", "", body)
        bodies[key] = re.sub(r"`[^`\n]*`", "", clean)
        if props.get("location") and not Path(props["location"]).is_dir():
            issues.append(key+" points to a missing project folder.")
        if kind == "skill":
            for path in re.findall(r"\]\((file://[^)]+)\)", body):
                if not Path(unquote(urlsplit(path).path)).is_file():
                    issues.append(key+" has a missing skill file: "+unquote(path))
        if kind == "area" and re.findall(r"^## (.+)$", body, re.M) != SECTIONS:
            issues.append(key+" has missing or reordered signpost sections.")
        if kind in {"template", "run"}:
            continue
        for line in bodies[key].splitlines():
            task = TASK.match(line)
            if task:
                value = task[1]
                due = DUE.search(value)
                tasks.append(dict(text=WIKI.sub(lambda m: m[1], DUE.sub("", value)).strip(),
                                  due=due[1] if due else "", source=key))
    paths = {n["id"].casefold(): n["id"] for n in nodes}
    media_paths = {}
    media_names = defaultdict(list)
    for file in files:
        if file.suffix.lower() not in MEDIA:
            continue
        relative = file.relative_to(vault)
        name = relative.as_posix()
        media_paths[name.casefold()] = name
        media_names[file.name.casefold()].append(name)
    routed = set()
    for key, body in bodies.items():
        for match in WIKI.finditer(body):
            target = match[1].strip()
            if Path(target).suffix.lower() in MEDIA:
                relative = os.path.normpath(str(Path(key).parent/target))
                if target.casefold() in media_paths or relative.casefold() in media_paths:
                    continue
                candidates = media_names.get(target.casefold(), [])
                if len(candidates) != 1:
                    reason = "ambiguous" if candidates else "missing"
                    issues.append(f"{key} → {target} ({reason} attachment)")
                continue
            target = target.removesuffix(".md")
            options = [target+".md", str(Path(key).parent/(target+".md"))]
            dest = next((paths[p.casefold()] for p in options if p.casefold() in paths), None)
            candidates = titles.get(target.casefold(), [])
            if not dest and len(candidates) == 1:
                dest = candidates[0]
            if dest:
                if dest != key:
                    edges.add((key,dest))
                if key.startswith("Areas/") and re.search(r"(?m)^## Projects\s*$", body[:match.start()]):
                    section = re.findall(r"(?m)^## (.+)$",body[:match.start()])
                    if section and section[-1] == "Projects":
                        routed.add(dest)
            else:
                issues.append(f"{key} → {target} ({'ambiguous' if candidates else 'missing'})")
    for n in nodes:
        if n["kind"] == "project" and n["id"] not in routed:
            issues.append(n["id"]+" is missing from an area’s Projects section.")
    return dict(generated=now.isoformat(), today=now.date().isoformat(), nodes=nodes,
                edges=sorted(edges), tasks=sorted(tasks,key=lambda t:t["due"] or "9999"),
                issues=sorted(set(issues)))


def create_once(file, content):
    """Publish a complete note without overwriting a concurrent or earlier run."""
    file.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=file.parent, prefix=".pulse-", delete=False) as tmp:
        tmp.write(content)
    try:
        os.link(tmp.name, file)
    except FileExistsError:
        pass
    finally:
        os.unlink(tmp.name)


def pulse(vault=VAULT):
    if (vault/"Runs").is_symlink():
        raise ValueError("Runs must be a folder inside this vault.")
    data = scan(vault)
    today = data["today"]
    section = {"Overdue": [], "Due today": [], "Undated next actions": []}
    for t in data["tasks"]:
        due = t["due"]
        group = "Undated next actions" if not due else "Overdue" if due < today else "Due today" if due == today else None
        if group:
            section[group].append(f'- {t["text"]} · [[{t["source"][:-3]}]]'+(" · "+due if due else ""))
    recent = datetime.fromisoformat(data["generated"]) - timedelta(days=1)
    section["Changed in the last 24 hours"] = [
        f'- [[{n["id"][:-3]}]]' for n in sorted(data["nodes"], key=lambda n:-n["changed"])
        if n["changed"] >= recent.timestamp() and n["kind"] not in {"template","run"}][:10]
    sections = "\n\n".join("## "+k+"\n\n"+("\n".join(v) or "None recorded.") for k,v in section.items())
    outputs = [("Daily brief", sections, "Personal"), ("Map check",
               "\n".join("- "+i for i in data["issues"]) or "All checked links, project signposts and skill paths resolved.", "System")]
    for routine,body,area in outputs:
        file=vault/"Runs"/(today+" "+routine+".md")
        create_once(file,f'---\nkind: run\nroutine: {routine}\narea: {area}\ndate: {today}\nsummary: "{routine} recorded on {today}."\n---\n\n# {routine} · {today}\n\n[[Routines/{routine}]] · {data["generated"][:16]} IST\n\n{body}\n')
    return today


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if urlsplit("//" + self.headers.get("Host", "")).hostname not in {"localhost", "127.0.0.1"}:
            self.send_error(403)
            return
        route = urlsplit(self.path).path
        if route == "/data":
            data = scan(self.server.vault)
            data["vaultName"] = self.server.vault.name
            data["vaultUri"] = "obsidian://open?vault="+quote(self.server.vault.name, safe="")
            content = json.dumps(data,ensure_ascii=False).encode()
            mime = "application/json"
        elif route in FILES:
            name,mime = FILES[route]
            content = (ASSETS/name).read_bytes()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Type",mime+"; charset=utf-8")
        self.send_header("Content-Length",str(len(content)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.end_headers()
        try:
            self.wfile.write(content)
        except (BrokenPipeError,ConnectionResetError):
            pass

    def log_message(self, *args):
        pass


def serve(vault, port):
    server=ThreadingHTTPServer(("127.0.0.1",port), Handler)
    server.vault = vault
    managed = (vault/".life-os.json").is_file()
    last_day=pulse(vault) if managed else None
    done=threading.Event()
    def daily():
        nonlocal last_day
        while not done.wait(30):
            if managed and datetime.now(ZONE).date().isoformat()!=last_day:
                try:
                    last_day=pulse(vault)
                except (OSError, ValueError) as error:
                    print("Daily pulse will retry:",error,file=sys.stderr)
    threading.Thread(target=daily,daemon=True).start()
    print(f"http://127.0.0.1:{server.server_port}/",flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        done.set()
        server.server_close()


def main():
    if sys.argv[1:2] == ["vault"]:
        import vault as operations
        del sys.argv[1]
        return operations.main()
    from starter import initialise
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["init", "check", "pulse", "serve"])
    parser.add_argument("--vault", type=Path, required=True, help="Personal vault folder")
    parser.add_argument("--port", type=int, default=PORT)
    args = parser.parse_args()
    root = args.vault.expanduser().resolve()
    if args.command == "init":
        try:
            initialise(root)
        except (ValueError, OSError) as exc:
            parser.exit(1, str(exc)+"\n")
        return 0
    if not root.is_dir():
        parser.error("The vault folder does not exist.")
    if args.command == "serve":
        serve(root, args.port)
    elif args.command == "pulse":
        print("Daily pulse recorded for", pulse(root))
    else:
        data = scan(root)
        print(f'{len(data["nodes"])} notes · {len(data["edges"])} references · {len(data["issues"])} issues')
        for issue in data["issues"]:
            print(issue)
        return int(bool(data["issues"]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
