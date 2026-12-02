"""把 App 图标转换为 144px 无损 WebP（预乘 alpha 缩放，保留透明边缘）。

用法：
    python scripts/convert-app-icons-webp.py            # 已转换过的 .webp 也按 144px 重新缩放
    python scripts/convert-app-icons-webp.py --size 144

需要 Pillow。转换使用 lossless WebP，像素不一致时保留原图并报错。
"""

from __future__ import annotations

import argparse
import glob
import os
import sys

from PIL import Image, ImageChops

ROOTS = ('src/assets/app-icons', 'src/assets/resource-bundle-icons')
DEFAULT_SIZE = 144


def resize_transparent(image: Image.Image, size: int) -> Image.Image:
    if image.size == (size, size):
        return image
    # 预乘 alpha 再缩放，避免透明边缘出现暗边
    alpha = image.getchannel('A')
    alpha_rgb = Image.merge('RGB', (alpha, alpha, alpha))
    premultiplied = ImageChops.multiply(image.convert('RGB'), alpha_rgb).resize(
        (size, size), Image.Resampling.LANCZOS
    )
    scaled_alpha = alpha.resize((size, size), Image.Resampling.LANCZOS)
    # 反预乘：除以 alpha（透明处保持透明）
    r, g, b = premultiplied.split()
    a = scaled_alpha
    # Pillow 没有除法通道运算，改用逐像素列表转换
    rgb_pixels = list(Image.merge('RGB', (r, g, b)).getdata())
    alpha_pixels = list(a.getdata())
    output = [
        (0, 0, 0, 0) if alpha == 0 else (min(255, round(rr * 255 / alpha)), min(255, round(gg * 255 / alpha)), min(255, round(bb * 255 / alpha)), alpha)
        for (rr, gg, bb), alpha in zip(rgb_pixels, alpha_pixels)
    ]
    result = Image.new('RGBA', (size, size))
    result.putdata(output)
    return result


def convert(path: str, size: int) -> tuple[int, int, tuple[int, int]]:
    source = Image.open(path).convert('RGBA')
    image = resize_transparent(source, size)
    tmp = f'{path.rsplit(".", 1)[0]}.webp.part'
    image.save(tmp, 'WEBP', lossless=True, quality=100, exact=True, method=6)
    restored = Image.open(tmp).convert('RGBA')
    if restored.tobytes() != image.tobytes():
        os.remove(tmp)
        raise RuntimeError(f'像素校验失败，保留原图: {path}')
    before = os.path.getsize(path)
    after = os.path.getsize(tmp)
    os.replace(tmp, f'{path.rsplit(".", 1)[0]}.webp')
    if path.lower().endswith('.png'):
        os.remove(path)
    return before, after, source.size


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument('--size', type=int, default=DEFAULT_SIZE)
    args = parser.parse_args()
    targets: list[str] = []
    for root in ROOTS:
        targets.extend(sorted(glob.glob(f'{root}/**/*.png', recursive=True)))
        targets.extend(sorted(glob.glob(f'{root}/**/*.webp', recursive=True)))
    if not targets:
        print('没有需要转换的图标。')
        return 0
    total_before = total_after = 0
    resized = 0
    for path in targets:
        before, after, original = convert(path, args.size)
        total_before += before
        total_after += after
        if original != (args.size, args.size):
            resized += 1
    ratio = total_after / total_before if total_before else 1
    print(
        f'已处理 {len(targets)} 个图标（缩放 {resized} 个）：'
        f'{total_before} -> {total_after} 字节（{ratio:.1%}），目标 {args.size}px。'
    )
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except RuntimeError as error:
        print(error, file=sys.stderr)
        sys.exit(1)
