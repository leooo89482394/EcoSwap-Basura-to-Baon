"""Copy canonical shared frontend assets into each standalone portal web root."""
from pathlib import Path
import shutil

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "frontend" / "shared"
PORTALS = ("student", "stall-owner", "point-manager", "point-leader")
FILES = ("api.js", "clock.js", "password.js", "portal.js", "common.css")

for portal in PORTALS:
    target = ROOT / "frontend" / portal / "shared"
    target.mkdir(parents=True, exist_ok=True)
    for filename in FILES:
        shutil.copy2(SOURCE / filename, target / filename)
print("Shared frontend assets synchronized to all four portal roots.")
