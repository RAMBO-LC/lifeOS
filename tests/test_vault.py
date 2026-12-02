import base64
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from life import ROOT, SECTIONS, scan


class VaultWorkflow(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "Life OS"
        (self.root/"Areas").mkdir(parents=True)
        (self.root/"Home.md").write_text("# Home\n\n[[Learning]] · [[Personal]]\n")
        for area in ["Learning", "Personal"]:
            sections = "\n\n".join("## " + heading + "\n\n—" for heading in SECTIONS)
            (self.root/"Areas"/(area + ".md")).write_text(
                f"---\nkind: area\narea: {area}\n---\n\n# {area}\n\n{sections}\n"
            )
        self.owner = "Notes/Workshop specimen.md"

    def run_tool(self, *args, success=True):
        result = subprocess.run([sys.executable, str(ROOT/"vault.py"), "--vault", str(self.root), *args],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode == 0, success, result.stderr)
        return result.stdout.strip()

    def test_route_link_attach_and_retry(self):
        args = ["new", "note", "Workshop specimen", "--area", "Learning", "--summary", "Scratch note."]
        self.run_tool(*args)
        self.run_tool("new", "project", "Workshop project", "--area", "Learning", "--summary", "Scratch project.")
        note = self.root/self.owner
        with note.open("a") as stream:
            stream.write("\nOriginal wording.\n")
        self.run_tool(*args)
        self.run_tool("link", self.owner, "Projects/Workshop project.md")
        self.run_tool("link", self.owner, "Projects/Workshop project.md")
        img = self.root.parent/"Sketch #1.png"
        img.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ad8AAAAASUVORK5CYII="))
        def attach(_):
            return self.run_tool("attach", self.owner, str(img), "--section", "Figures")
        with ThreadPoolExecutor(2) as pool:
            a, b = pool.map(attach, range(2))
        self.assertEqual(a, b)
        self.assertEqual((self.root/a).read_bytes(), img.read_bytes())
        self.assertEqual(note.read_text().count("![[" + a + "]]"), 1)
        self.assertEqual(note.read_text().count("[[Projects/Workshop project]]"), 1)
        self.assertIn("Original wording.", note.read_text())
        self.assertEqual((self.root/"Areas/Learning.md").read_text().count("[[Notes/Workshop specimen]]"), 1)
        self.assertEqual(scan(self.root)["issues"], [])
        (self.root/a).unlink()
        self.assertTrue(any("missing attachment" in issue for issue in scan(self.root)["issues"]))
        self.assertEqual(attach(None), a)
        self.assertEqual(scan(self.root)["issues"], [])

    def test_missing_inputs_and_conflict(self):
        self.run_tool("link", "Home.md", "../outside.md", success=False)
        self.run_tool("attach", "Home.md", "/no/such/image.png", success=False)
        self.run_tool("new", "note", "Workshop specimen", "--area", "Learning", "--summary", "One")
        self.run_tool("new", "note", "Workshop specimen", "--area", "Personal", "--summary", "Two", success=False)
        self.assertIn("One", (self.root/self.owner).read_text())
