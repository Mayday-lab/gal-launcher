"""生成启动器图标：圆角方块 + 播放三角。输出 src-tauri/icons/icon.ico 和 icon.png。"""
import os
from PIL import Image, ImageDraw, ImageFilter

S = 1024
out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "src-tauri", "icons")
os.makedirs(out, exist_ok=True)

# 背景：对角渐变（靛蓝 → 玫紫）
grad = Image.new("RGBA", (S, S))
px = grad.load()
for y in range(S):
    for x in range(S):
        t = (x + y) / (2 * S - 2)
        px[x, y] = (int(42 + (176 - 42) * t), int(23 + (38 - 23) * t), int(102 + (127 - 102) * t), 255)
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * 0.23), fill=255)
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
img.paste(grad, (0, 0), mask)

# 播放三角：先画再模糊后取阈值，得到圆角
tri = Image.new("L", (S, S), 0)
cx, cy, r = S * 0.5, S * 0.5, S * 0.27
ImageDraw.Draw(tri).polygon([(cx - r * 0.62, cy - r), (cx - r * 0.62, cy + r), (cx + r * 0.98, cy)], fill=255)
tri = tri.filter(ImageFilter.GaussianBlur(S * 0.028)).point(lambda v: 255 if v > 112 else 0)
img.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), tri)

icon = img.resize((256, 256), Image.LANCZOS)
icon.save(os.path.join(out, "icon.ico"), sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
img.resize((512, 512), Image.LANCZOS).save(os.path.join(out, "icon.png"))
print("icon written to", os.path.abspath(out))
