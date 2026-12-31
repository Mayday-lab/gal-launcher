# 游戏启动器

极简的 PC 端 galgame 启动器：打开 → 选游戏 → 单击启动。没有搜索、收藏、日文环境转区。

- **成品（请从这里运行）**：`E:\Projects\GalLauncher\GalLauncher.exe`（约 3.4 MB，单文件，需要系统自带的 WebView2，Win10/11 装过 Edge 就有）
- 数据：`E:\Projects\GalLauncher\GalLauncher-data\`（`config.json` 游戏列表与设置、`covers\` 自定义封面、`backgrounds\` 留白背景、`webview\` 界面缓存）
- 技术：Tauri 2（Rust 后端 + WebView2），前端原生 HTML/CSS/JS
- 工具链：`E:\Projects\VibeCodingToolkit\rust`（Rust 1.101），不占 C 盘

> **为什么不能放在工作区里运行**：`E:\WorkStudio\ArkAuto` 是 DSH 的工作区，从这里启动的程序会被沙箱限制写用户目录。
> 游戏（尤其是 Electron 类程序）启动时要写自己的 `AppData` 配置，被限制就会直接退出，表现为"点了没反应"。
> 所以成品必须放在工作区外（如 `E:\Projects\GalLauncher`）。`dist\GalLauncher.exe` 只是构建产物，请勿在那里运行。

## 怎么用

1. 双击 `E:\Projects\GalLauncher\GalLauncher.exe`。
2. 点右上角「＋ 添加游戏」，选中游戏所在的文件夹：
   - 只有一个可执行文件时直接添加；
   - 有多个时弹出列表让你选主程序；
   - 没有找到时可以在弹窗里手动选 `.exe`。
3. 单击游戏启动：
   - 放映厅 / 梦境：单击中间那张（点旁边的会先把它移到中间，滚轮或方向键也可以切换）；
   - 留白：鼠标悬停展开，单击那一行。
4. 右键菜单：启动、以管理员身份启动、打开所在文件夹、更换封面…、恢复自动封面（仅自定义封面时出现）、重命名…、移除…。
5. 右下角切换主题（放映厅 / 留白 / 梦境），会记住选择。

游戏启动后，启动器播放一小段动效然后自动退出；游戏由系统外壳拉起，不随启动器退出。

## 三套主题

- **放映厅**：暗色胶片风格。背景是当前选中游戏封面的模糊映射，随选择交叉淡化；加了暖褐色调、颗粒、暗角、划痕和轻微闪烁，营造复古放映的氛围。右上角「背景」面板有「背景清晰度」滑块（0–100%，默认 60%，模糊约 12px），越清晰越能看清封面，越模糊越像放映机的光晕；设置保存在配置里。没有封面的游戏用它的配色渐变。
- **留白**：近白纸色列表。游戏多时列表可以上下滚动（滚轮、方向键都可以；鼠标悬停到靠下的行会自动把它滚进可视区域）。点右上角「背景」可以选一张自己的图片当背景，并用滑块调节纸色遮罩的不透明度（0–100%，越不透明文字越清楚）。设置保存在配置里。
- **梦境**：黑色底 + 3D 封面流。封面卡片为横版 400×260，当前封面放大到 520×338，底部信息区贴近底边。横版封面（16:9、3:2 等）铺满卡片；竖版封面（如 3:4 的包装图）完整显示，两侧用同一张封面的模糊衬底补满，不再被裁切或压扁。

## 封面

- 添加游戏时会在游戏目录里（最多两层子目录）挑一张最像封面的图：文件名带 cover / package / title / poster / 封面 等的优先，其次看位置、比例和分辨率。找不到就用游戏名生成文字封面。
- 任何时候右键「更换封面…」可以选一张自己的图（jpg/png/webp/bmp/gif），会复制到 `GalLauncher-data\covers\`，立刻生效；「恢复自动封面」回到自动挑选。
- 封面比例与展示框差得多时（如竖版封面放进横版片格）会完整显示，不裁切。

## 数据放在哪

默认在 exe 旁边的 `GalLauncher-data`。exe 所在位置写不了时（比如放在 Program Files）会退回 `%APPDATA%\com.vibecoding.gallauncher`。

可用环境变量改位置：`GAL_LAUNCHER_DATA_DIR`（整个数据文件夹）、`GAL_LAUNCHER_CONFIG`（只改配置文件）、`GAL_LAUNCHER_DATA`（只改 WebView2 缓存）。

## 数据兼容与升级

- 游戏列表、改名、自定义封面、主题、背景、清晰度等全部保存在 `GalLauncher-data` 里，**升级时只替换 `GalLauncher.exe` 即可**，不要覆盖 `GalLauncher-data` 文件夹。
- 新版配置新增的字段（如 `film_clarity`）在读取旧配置时使用默认值，不会影响已有的游戏、改名和封面；旧版 exe 也能读取新版写出的配置（忽略不认识的字段）。
- 自定义封面存在 `GalLauncher-data\covers\`，留白背景存在 `GalLauncher-data\backgrounds\`，配置里记录的是绝对路径；在同一个位置替换 exe 不受影响。如果把整个文件夹搬到别的路径，这两类图片需要重新选一次（游戏路径本来就是各电脑各自的绝对路径）。

## 性能与内存

- 3.36 MB 只是启动器外壳（Rust）。界面由系统的 WebView2（Chromium 内核）渲染，运行时会看到 7 个进程：启动器本体约 30 MB，其余是 WebView2 的浏览器、GPU、渲染、工具进程。空闲时私有内存合计约 185–195 MB，这是 WebView2 的基线，和 exe 大小无关。
- 之前的卡顿来自常驻动画：梦境背景 3 个 `blur(120px)` 光斑无限位移、90 颗星各自闪烁、封面倒影、2560×1600 粒子画布；放映厅的整屏噪声重绘、全屏闪烁、划痕和播放按钮脉冲。这些已改成静态绘制，只在切换 / 悬停 / 启动时做一次性过渡。
- 优化前后（同一台电脑、空闲 5–6 秒取平均）：空闲 CPU 约 85.6% 单核 → 0.3%（梦境）/ 1.0%（放映厅）/ 0%（留白）；7 个进程工作集合计约 770 MB → 406–416 MB。

## 目录

```
ui\                       前端（三套主题的样式和逻辑）
src-tauri\                Rust 后端
  core\                   核心逻辑（游戏列表、封面、背景、启动、配置），不依赖界面框架
  src\lib.rs              窗口与前后端通信
  selftest\selftest.js    自测版注入的测试脚本
tools\                    构建与测试脚本
testdata\                 自测用的假游戏文件夹
build.ps1                 构建正式版并发布到 E:\Projects\GalLauncher
```

## 构建

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
```

## 测试

```powershell
# 1. 核心逻辑（11 项，几秒钟）
cd src-tauri; cargo test -p launcher-core

# 2. 前端：真实 ui/ + 模拟后端，在无头 Chrome 里跑（约 30 秒）
node tools/ui-test.mjs

# 3. 真实程序：自测版 exe 在真实窗口里跑完整流程（约 40 秒）
powershell -NoProfile -ExecutionPolicy Bypass -File tools/build-selftest.ps1
node tools/selftest.mjs
```

第 2、3 项需要先有 `testdata`（`python tools/make-testdata.py`，假游戏 exe 来自 `E:\Projects\VibeCodingToolkit\scratch\fakegame` 的构建产物）。

## 数字签名

本机 Windows SDK 自带 `signtool.exe`，签名脚本是 `tools\sign.ps1`。

- **不签**：自用没问题，别的电脑上 SmartScreen 可能提示一次，点"更多信息 → 仍要运行"。
- **自签名**（免费，只在自己电脑上受信任）：

  ```powershell
  # 1. 生成代码签名证书并导出 pfx
  $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=GalLauncher" -KeyUsage DigitalSignature -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(5)
  $pwd = ConvertTo-SecureString -String "你的密码" -Force -AsPlainText
  Export-PfxCertificate -Cert $cert -FilePath D:\certs\gal.pfx -Password $pwd

  # 2. 让本机信任它：把证书导入"受信任的根证书颁发机构"和"受信任的发布者"
  #    （certmgr.msc → 导出该证书的 .cer → 导入上面两个存储区）

  # 3. 签名 + 验证
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\sign.ps1 -Exe E:\Projects\GalLauncher\GalLauncher.exe -Pfx D:\certs\gal.pfx -Password 你的密码
  ```

  其它电脑默认不信任自签名证书，要各自把证书导入"受信任的根证书颁发机构"和"受信任的发布者"，否则仍会提示。

- **受信任的证书**（给别人的电脑用）：向 CA 购买代码签名证书（个人/组织 OV，或 EV），拿到 `.pfx` 或硬件 Key / 云签名后：

  ```powershell
  # pfx 文件
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\sign.ps1 -Exe E:\Projects\GalLauncher\GalLauncher.exe -Pfx D:\certs\gal.pfx -Password 密码
  # 证书已装在系统证书存储 / USB Key（用 SHA1 指纹）
  powershell -NoProfile -ExecutionPolicy Bypass -File tools\sign.ps1 -Exe E:\Projects\GalLauncher\GalLauncher.exe -Thumbprint <SHA1指纹>
  ```

  签名带 SHA-256 和 RFC 3161 时间戳（`http://timestamp.digicert.com`）。新证书没有下载信誉，SmartScreen 可能仍会提示一段时间。

- 也可以让构建自动签：设置环境变量 `GAL_SIGN_PFX` + `GAL_SIGN_PFX_PASSWORD`，或 `GAL_SIGN_THUMBPRINT`，再运行 `build.ps1`。每次重新构建都要重签。

## 已知限制

- 「以管理员身份启动」会弹系统权限确认，自动测试无法代点，未纳入自动测试。
- 封面不会自动更新：游戏换了封面图，右键「恢复自动封面」或「更换封面…」即可。
- 标题只用文件夹名自动清理（去掉开头的 `[标签]` 和结尾的版本号），不合适的用右键重命名。
- 成品放在工作区内运行时，部分游戏会因为沙箱限制写不了自己的配置而起不来（见开头说明）。
