"""Entrypoint module allowing `python -m tools.mission_cli` invocation."""
import sys
from pathlib import Path

CLI_DIR = Path(__file__).resolve().parent / "mission-cli"
if str(CLI_DIR) not in sys.path:
    sys.path.insert(0, str(CLI_DIR))

from cli import main

if __name__ == "__main__":
    sys.exit(main())
