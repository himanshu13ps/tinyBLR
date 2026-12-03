"""Take screenshots of a running tinyBLR for visual checks.

Usage: python3 scripts/screenshot.py http://localhost:8080 out_dir [query]
Prints console errors; exits non-zero if the page logged any.
"""
import sys
from playwright.sync_api import sync_playwright

base, out = sys.argv[1], sys.argv[2]
query = sys.argv[3] if len(sys.argv) > 3 else ""
errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
    for name, vw, vh in [("desktop", 1440, 900), ("mobile", 390, 844)]:
        page = browser.new_page(viewport={"width": vw, "height": vh})
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(f"{base}/{query}")
        page.wait_for_timeout(3500)
        page.screenshot(path=f"{out}/{name}.png")
        if name == "desktop":
            # Zoomed-in look at the terminal area and a hover tooltip.
            page.keyboard.press("=")
            page.keyboard.press("=")
            page.keyboard.press("=")
            page.wait_for_timeout(800)
            page.screenshot(path=f"{out}/desktop-zoom.png")
            info = page.evaluate("() => ({planes: window.tinyBLR.tracker.planes.size, mode: window.tinyBLR.state.mode})")
            print("state:", info)
        page.close()
    browser.close()
for e in errors:
    print("CONSOLE ERROR:", e)
sys.exit(1 if errors else 0)
