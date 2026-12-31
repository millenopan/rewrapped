# PyInstaller recipe for the ready-made apps (the GitHub release workflow runs this).
#   pyinstaller --noconfirm rewrapped.spec
# Windows: dist/Rewrapped/Rewrapped.exe (a console window shows progress; close it to stop).
# macOS:   dist/Rewrapped.app (no window: the page has a "Stop Rewrapped" button).
import sys
from PyInstaller.utils.hooks import collect_data_files, collect_submodules

datas = [("frontend", "frontend")]
datas += collect_data_files("pykakasi")
datas += collect_data_files("tzdata")
hiddenimports = collect_submodules("uvicorn") + ["server", "build", "fetch_artwork"]

a = Analysis(
    ["rewrapped.py"],
    datas=datas,
    hiddenimports=hiddenimports,
    excludes=["pytest", "tkinter", "matplotlib", "IPython"],
)
pyz = PYZ(a.pure)
mac = sys.platform == "darwin"
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name="Rewrapped",
    console=not mac,
)
coll = COLLECT(exe, a.binaries, a.datas, name="Rewrapped")
if mac:
    app = BUNDLE(
        coll,
        name="Rewrapped.app",
        bundle_identifier="io.github.millenopan.rewrapped",
        info_plist={"CFBundleShortVersionString": "1.0.0", "LSApplicationCategoryType": "public.app-category.music"},
    )
