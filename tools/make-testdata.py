"""生成自测用的“假游戏”文件夹：不同布局、不同封面情况，覆盖扫描、选主程序、封面挑选等逻辑。
用法: python tools/make-testdata.py   （假游戏 exe 来自 VibeCodingToolkit\\scratch\\fakegame 的构建产物，没有就用占位文件）"""
import os
import shutil
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "testdata")
FAKE = r"E:\Projects\VibeCodingToolkit\scratch\fakegame\target\release\fakegame.exe"
FONT = r"C:\Windows\Fonts\NotoSansSC-VF.ttf"
os.makedirs(ROOT, exist_ok=True)


def art(path, w, h, c1, c2, label):
    im = Image.new("RGB", (w, h))
    px = im.load()
    for y in range(h):
        t = y / max(1, h - 1)
        col = tuple(int(c1[i] + (c2[i] - c1[i]) * t) for i in range(3))
        for x in range(w):
            px[x, y] = col
    d = ImageDraw.Draw(im)
    d.ellipse((w * 0.55, h * 0.12, w * 0.55 + min(w, h) * 0.3, h * 0.12 + min(w, h) * 0.3), fill=(255, 236, 190))
    f = ImageFont.truetype(FONT, max(14, int(min(w, h) * 0.09)))
    d.text((w * 0.08, h * 0.72), label, font=f, fill=(255, 255, 255))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    im.save(path)


def exe(path, pad=0):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    if os.path.exists(FAKE):
        shutil.copyfile(FAKE, path)
    else:
        with open(path, "wb") as f:
            f.write(b"MZ" + b"\0" * 1022)
    if pad:
        with open(path, "ab") as f:
            f.write(b"\0" * pad)


def text(path, s):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        f.write(s)


# 1) 命名带标签和版本号，根目录有竖版封面
g1 = os.path.join(ROOT, "[汉化硬盘版] 星屑的约定 Ver1.05")
exe(os.path.join(g1, "game.exe"), 2_000_000)
art(os.path.join(g1, "cover.jpg"), 600, 800, (10, 18, 56), (60, 90, 200), "星屑的约定")
text(os.path.join(g1, "使用说明.txt"), "测试用")

# 2) 主程序和卸载/安装程序混在一起，封面藏在一层子目录里（横版），另有两张不该被选中的小图
g2 = os.path.join(ROOT, "樱色季节")
exe(os.path.join(g2, "start.exe"), 3_000_000)
exe(os.path.join(g2, "unins000.exe"), 500_000)
exe(os.path.join(g2, "setup.exe"), 500_000)
art(os.path.join(g2, "data", "bg01.png"), 1280, 720, (243, 185, 198), (226, 120, 154), "樱色季节")
art(os.path.join(g2, "data", "btn_ok.png"), 64, 64, (200, 200, 200), (120, 120, 120), "x")
art(os.path.join(g2, "data", "logo.png"), 400, 120, (255, 255, 255), (220, 220, 220), "logo")

# 3) 完全没有图片：应当退回文字封面
g3 = os.path.join(ROOT, "NoCoverGame")
exe(os.path.join(g3, "play.exe"), 1_000_000)

# 4) 两个候选主程序：应当弹出选择框
g4 = os.path.join(ROOT, "MultipleExe")
exe(os.path.join(g4, "launcher.exe"), 10_000)
exe(os.path.join(g4, "game_bin.exe"), 4_000_000)
art(os.path.join(g4, "package.png"), 600, 800, (14, 111, 143), (95, 208, 216), "Multiple")

for p in sorted(os.listdir(ROOT)):
    print(" ", p)
print("testdata ready:", os.path.abspath(ROOT), "| fake exe:", "real" if os.path.exists(FAKE) else "placeholder")
