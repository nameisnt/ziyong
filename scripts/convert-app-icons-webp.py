"""把 App 图标 PNG 无损转换为 WebP（逐像素校验后删除 PNG）。

用法：python scripts/convert-app-icons-webp.py
需要 Pillow。转换使用 lossless WebP，保留透明通道；像素不一致时保留 PNG 并报错。
"""

from __future__ import annotations

import glob
import os
import sys

from PIL import Image

ROOTS = ('src/assets/app-icons', 'src/assets/resource-bundle-icons')


def convert(path: str) -> tuple[int, int]:
    image = Image.open(path).convert('RGBA')
    tmp = f'{path[:-4]}.webp.part'
    image.save(tmp, 'WEBP', lossless=True, quality=100, exact=True, method=6)
    restored = Image.open(tmp).convert('RGBA')
    if restored.tobytes() != image.tobytes():
        os.remove(tmp)
        raise RuntimeError(f'像素校验失败，保留 PNG: {path}')
    before = os.path.getsize(path)
    after = os.path.getsize(tmp)
    os.replace(tmp, f'{path[:-4]}.webp')
    os.remove(path)
    return before, after


def main() -> int:
    targets: list[str] = []
    for root in ROOTS:
        targets.extend(sorted(glob.glob(f'{root}/**/*.png', recursive=True)))
    if not targets:
        print('没有需要转换的 PNG 图标。')
        return 0
    total_before = total_after = 0
    for path in targets:
        before, after = convert(path)
        total_before += before
        total_after += after
    ratio = total_after / total_before if total_before else 1
    print(f'已转换 {len(targets)} 个图标：{total_before} -> {total_after} 字节（{ratio:.1%}）。')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except RuntimeError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
