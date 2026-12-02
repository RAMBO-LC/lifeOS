import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from urllib.request import urlopen

from life import ROOT, scan
from starter import initialise


class FolderWorkflow(unittest.TestCase):
    def test_new_vault_is_personal_and_repeatable(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            initialise(root)
            (root/"Notes/Inbox.md").write_text("# Inbox\n\nA personal capture\n")
            initialise(root)
            self.assertIn("personal capture", (root/"Notes/Inbox.md").read_text())
            data = scan(root)
            self.assertEqual(data["issues"], [])
            self.assertTrue((root/"AGENTS.md").is_file())
            self.assertFalse(any(n["kind"] == "skill" or n["id"] == "AGENTS.md" for n in data["nodes"]))

    def test_other_vaults_and_development_files_are_outside_the_map(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/"Keep.md").write_text("# Keep")
            for child in ["project/.git", "journal/.obsidian", "node_modules/pkg", ".agents/skills"]:
                dst = root/child
                dst.mkdir(parents=True)
                owner = dst.parent if child.endswith((".git", ".obsidian")) else dst
                (owner/"Ignore.md").write_text("# Ignore")
            self.assertEqual([n["id"] for n in scan(root)["nodes"]], ["Keep.md"])

    def test_external_folder_is_read_only_and_scoped(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root/"Leaf.md").write_text("# Leaf\n")
            with self.assertRaises(ValueError):
                initialise(root)
            server = subprocess.Popen([sys.executable, str(ROOT/"life.py"), "serve",
                                       "--vault", folder, "--port", "0"],stdout=subprocess.PIPE,text=True)
            try:
                url = server.stdout.readline().strip()
                with urlopen(url+"data",timeout=5) as response:
                    data = json.load(response)
                self.assertEqual(data["vaultName"], root.name)
                self.assertEqual([n["id"] for n in data["nodes"]], ["Leaf.md"])
                self.assertEqual([p.name for p in root.iterdir()], ["Leaf.md"])
            finally:
                server.terminate()
                server.wait(timeout=5)
                server.stdout.close()
