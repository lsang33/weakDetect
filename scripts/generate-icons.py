"""Generate PWA icons with vermilion seal '集' on paper background for '错题集'"""
import os, sys
from PIL import Image, ImageDraw, ImageFont

PAPER = (247, 245, 240)       # #F7F5F0 宣纸底
VERMILION = (201, 59, 43)     # #C93B2B 朱砂红


def create_icon(size: int, out_path: str):
    img = Image.new('RGB', (size, size), PAPER)
    draw = ImageDraw.Draw(img)

    # 外圈朱砂方章边框
    inset = int(size * 0.125)
    radius = int(size * 0.11)
    stroke = max(4, int(size * 0.052))
    draw.rounded_rectangle(
        [inset, inset, size - inset, size - inset],
        radius=radius,
        outline=VERMILION,
        width=stroke,
    )

    text = "集"
    font_size = int(size * 0.50)

    # macOS 衬线中文字体优先（与网页 font-serif-cn 呼应）
    font_paths = [
        '/System/Library/Fonts/Supplemental/Songti.ttc',
        '/System/Library/Fonts/Songti.ttc',
        '/System/Library/Fonts/STHeiti Medium.ttc',
        '/System/Library/Fonts/PingFang.ttc',
        '/System/Library/Fonts/Hiragino Sans GB.ttc',
    ]
    font = None
    for fp in font_paths:
        if os.path.exists(fp):
            try:
                font = ImageFont.truetype(fp, font_size)
                break
            except Exception:
                continue
    if font is None:
        font = ImageFont.load_default()

    bbox = draw.textbbox((0, 0), text, font=font)
    tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = (size - tw) / 2 - bbox[0]
    y = (size - th) / 2 - bbox[1]

    draw.text((x, y), text, fill=VERMILION, font=font)
    img.save(out_path, 'PNG')
    print(f'  {out_path} ({os.path.getsize(out_path)} bytes)')


if __name__ == '__main__':
    out_dir = sys.argv[1] if len(sys.argv) > 1 else 'dist'
    for size in [192, 512]:
        create_icon(size, os.path.join(out_dir, f'icon-{size}.png'))
