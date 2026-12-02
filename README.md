# Life OS

Life OS maps an Obsidian vault into six interactive views and shows open actions, routines and note relationships. The macOS app reads the selected folder directly. Personal notes, attachments and agent instructions live in that folder.

## Open a vault

1. Download the macOS arm64 ZIP from Releases, extract it, and move **Life OS.app** into Applications. Version 0.0.1 is an ad-hoc signed Apple Silicon build. macOS may ask you to approve it under **System Settings → Privacy & Security** on first launch.
2. Choose an existing Obsidian vault, or choose a new empty folder to initialize a personal vault. Use **File → Open Folder…** or **⌘O** to switch. The app remembers the last folder on this Mac. Open the same folder as a vault in Obsidian to use the note links.
3. A newly initialized vault contains Home, Inbox, Priorities, area signposts, daily templates, routines and an AGENTS.md for Hermes. The app writes a daily brief and map check to Runs once per Kolkata day while a managed vault is open. Existing folders opened without the Life OS marker are browsed read-only. The map skips nested Git projects, other Obsidian vaults, hidden agent directories and dependency folders.

## Hermes

Install and configure Hermes with your preferred model, then choose **File → Open Hermes in Vault**. Terminal opens in the selected vault. Hermes reads that vault’s AGENTS.md. The launcher sets LIFE_OS_CLI to the bundled executable, which provides note creation, linking, attachment import and validation. Closing the dashboard leaves your Markdown and attachments available to Obsidian and Hermes. Switching folders starts a separate dashboard session. Any already open Hermes terminal stays in its original folder.

## Run from source

Python 3.9+ can run the dashboard and note tools. Supply a vault outside the checkout.

```sh
python3 life.py init --vault "$HOME/Documents/Life OS Memory"
python3 life.py serve --vault "$HOME/Documents/Life OS Memory"
python3 life.py check --vault "$HOME/Documents/Life OS Memory"
python3 life.py vault --vault "$HOME/Documents/Life OS Memory" new note "Field notes" --area Learning --summary "Learning journal."
python3 -m unittest discover -s tests
```

The source server defaults to port 8741. The desktop app starts its own loopback server on an available port. The vault toolbar reports the source note and link counts for the active filters.

## Build

On Apple Silicon, install Xcode Command Line Tools and a macOS 13-compatible Python distribution. The release uses a standalone CPython 3.11 runtime.

```sh
uv venv --managed-python --python 3.11 .venv
uv pip install --python .venv/bin/python pyinstaller==6.17.0
PYTHON=.venv/bin/python ./scripts/build-macos.sh
```

The build emits an app ZIP and SHA-256 checksum under dist. Only the dashboard assets, compiled app, runtime, notices and generic starter logic ship in the ZIP. Verify the downloaded asset with `shasum -a 256 -c Life-OS-0.0.1-macos-arm64.zip.sha256` from its directory.

The map views draw on [Pav’s AI OS Maps Guide](https://github.com/pavrus117/ai-os-maps-guide). The dashboard layout was developed using [Dashboard Design](https://github.com/abdiraimov-otabek/dashboard-design-skill).
