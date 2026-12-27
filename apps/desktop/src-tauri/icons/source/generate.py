"""用两张定稿图重新生成 ../ 下的全部图标：python3 apps/desktop/src-tauri/icons/source/generate.py

需要 Pillow，以及 apps/desktop 里装好的 npm 依赖。
- aiolist-icon-macos-1024.png（已套圆角、四周留白）→ 桌面端的 icns、ico 和各尺寸 png
- aiolist-icon-1024.png（直角满版、不透明）→ ios/ 与 android/

`tauri icon` 有两处默认结果不能直接用，在这里补上：
- iOS 图标带着透明通道，App Store 不收；
- 安卓自适应图标的前景铺满了 108dp，而系统只露出中间 72dp，图案会被放大裁边。
"""
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

SOURCE = Path(__file__).resolve().parent
ICONS = SOURCE.parent
DESKTOP_APP = ICONS.parent.parent
FULL = SOURCE / "aiolist-icon-1024.png"
ROUNDED = SOURCE / "aiolist-icon-macos-1024.png"


def tauri_icon(source: Path, output: Path) -> None:
    subprocess.run(["npx", "tauri", "icon", str(source), "-o", str(output)], cwd=DESKTOP_APP, check=True)


def main() -> None:
    art = Image.open(FULL).convert("RGB")
    ground = art.getpixel((0, 0))
    with tempfile.TemporaryDirectory() as tmp:
        desktop, mobile = Path(tmp, "desktop"), Path(tmp, "mobile")
        tauri_icon(ROUNDED, desktop)
        manifest = Path(tmp, "mobile.json")
        manifest.write_text(json.dumps({"default": str(FULL), "bg_color": "#%02X%02X%02X" % ground}))
        tauri_icon(manifest, mobile)

        for path in (mobile / "ios").glob("*.png"):
            Image.open(path).convert("RGB").save(path, optimize=True)
        for path in (mobile / "android").glob("*/ic_launcher_foreground.png"):
            size = Image.open(path).width
            visible = round(size * 72 / 108)
            canvas = Image.new("RGB", (size, size), ground)
            canvas.paste(art.resize((visible, visible), Image.LANCZOS), ((size - visible) // 2,) * 2)
            canvas.save(path, optimize=True)

        for path in desktop.iterdir():
            if path.is_file():
                shutil.copy(path, ICONS / path.name)
        for name in ("ios", "android"):
            shutil.copytree(mobile / name, ICONS / name, dirs_exist_ok=True)


if __name__ == "__main__":
    main()
