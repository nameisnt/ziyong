"""校验九套 App 图片图标：文件集一致、144x144、无损 WebP、透明角、覆盖率与绿幕残留。

用法：python scripts/validate-app-image-icons.py [图标根目录]
需要 Pillow。
"""

from __future__ import annotations

import glob
import os
import sys

from PIL import Image

PAPERS = ('a4', 'graphite', 'parchment', 'velvet', 'xuan', 'cypress', 'sky', 'ocean', 'cardstock')


def main() -> int:
    root = sys.argv[1] if len(sys.argv) > 1 else 'src/assets/app-icons'
    errors: list[str] = []
    files: dict[str, list[str]] = {}
    for paper in PAPERS:
        files[paper] = sorted(glob.glob(f'{root}/{paper}/*.webp'))
    expected = [os.path.basename(path) for path in files[PAPERS[0]]]

    for paper in PAPERS:
        names = [os.path.basename(path) for path in files[paper]]
        if names != expected:
            errors.append(f'{paper} 的文件集与 {PAPERS[0]} 不一致')
            continue
        for path in files[paper]:
            name = os.path.basename(path)
            with Image.open(path) as image:
                rgba = image.convert('RGBA')
                if rgba.size != (144, 144):
                    errors.append(f'{paper}/{name} 不是 144x144：{rgba.size}')
                    continue
                if not path.lower().endswith('.webp'):
                    errors.append(f'{paper}/{name} 不是 WebP')
                for x, y in ((0, 0), (143, 0), (0, 143), (143, 143)):
                    if rgba.getpixel((x, y))[3] > 5:
                        errors.append(f'{paper}/{name} 有非透明角')
                        break
                pixels = rgba.load()
                foreground = 0
                green_residue = 0
                for y in range(144):
                    for x in range(144):
                        r, g, b, alpha = pixels[x, y]
                        if alpha > 20:
                            foreground += 1
                        if alpha > 100 and g > 140 and g - r > 50 and g - b > 50:
                            green_residue += 1
                coverage = foreground / (144 * 144)
                if coverage < 0.08 or coverage > 0.9:
                    errors.append(f'{paper}/{name} 前景覆盖率异常：{coverage:.3f}')
                if green_residue:
                    errors.append(f'{paper}/{name} 有 {green_residue} 个绿幕像素')

    if errors:
        for error in errors:
            print(error, file=sys.stderr)
        return 1
    print(f'App 图片图标校验通过：{len(expected)} 个 App × {len(PAPERS)} 套纸色。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
