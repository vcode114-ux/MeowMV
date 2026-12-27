# 给 AI 的提示词：帮我安装「喵影 MeowMV」运行环境

> 用法：把下面「提示词正文」整段复制给能操作你电脑的 AI 助手（需要它能下载/解压文件或运行命令）。

---

## 提示词正文

我在换新电脑，需要装一个本地 Windows 软件「喵影 MeowMV」（把音乐 + 歌词 + 封面批量做成歌词视频的小工具，本地运行，只访问 127.0.0.1，不联网也能用）。请你帮我装好它的运行环境并验证能打开。**我是电脑小白，请一步步做，做完用中文告诉我结果和打开方式。**

### 你会拿到的两个压缩包（我已经下载到电脑上，路径由我告诉你）

1. **`MeowMV-运行环境-Windows-x64.zip`**（就是当前这个包），解压后包含：
   - `AI安装提示词.md` —— 本文件
   - `SHASUMS256.txt` —— Node.js 官方 SHA256 校验清单
   - `node-v24.24.0-win-x64.zip` —— Node.js 官方免安装绿色版（推荐，无需管理员权限）
   - `node-v24.24.0-x64.msi` —— Node.js 官方 64 位安装包（备选，装到系统里）
2. **`MeowMV-程序包.zip`**，解压后是 `MeowMV\` 文件夹，里面有 `启动喵影.bat`、`server.js`、`bin\ffmpeg.exe`、`使用说明.md` 等。ffmpeg 已随程序自带，不需要单独装。这个包是空白版，不包含任何个人数据。

### 这个软件需要什么

- Windows 10/11 x64
- 只要能运行 **Node.js ≥ 20** 即可，不需要 `npm install`，没有任何第三方依赖
- 屏幕字体直接用 Windows 自带字体（如微软雅黑），无需安装字库
- 不需要 Python、Git、Visual Studio

### 安装步骤（建议按 A → 不行再用 B）

先做一步校验（可选但推荐）：解压环境包后，在解压出来的目录里用 PowerShell 执行：

```powershell
Get-FileHash .\node-v24.24.0-win-x64.zip -Algorithm SHA256   # 应为 97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc
Get-FileHash .\node-v24.24.0-x64.msi  -Algorithm SHA256      # 应为 50f26ad6f4edf20c2e85800d344addc9c8173b174c2920cb926d4514282622c6
```

把 `MeowMV-程序包.zip` 解压到一个你能找到的位置（例如 `D:\MeowMV\`，解压后里面直接是 `MeowMV\启动喵影.bat`、`MeowMV\server.js` 这一层）。

**方案 A（推荐，免管理员权限、不改系统）：使用绿色版**

1. 确保 `MeowMV\` 目录下有一个 `node\` 文件夹（没有就新建）。
2. 用 PowerShell 把 `node-v24.24.0-win-x64.zip` 里的**内容**直接解压到这个 `node\` 目录，最终必须存在 `MeowMV\node\node.exe` 和 `MeowMV\node\npm.cmd`，**不要多套一层 `node-v24.24.0-win-x64\` 目录**。命令示例（路径按实际改）：
   ```powershell
   Expand-Archive -Path '.\node-v24.24.0-win-x64.zip' -DestinationPath '.\_node_tmp' -Force
   Copy-Item '.\_node_tmp\node-v24.24.0-win-x64\*' 'D:\MeowMV\node\' -Recurse -Force
   Remove-Item '.\_node_tmp' -Recurse -Force
   ```
3. 程序自带的 `MeowMV\启动喵影.bat` 会优先使用同目录下的 `node\node.exe`，不需要改 PATH，也不需要管理员权限。
4. 进入下一步「验收」。

**方案 B：安装 MSI（装到系统里，A 失败时再用）**

1. 双击（或 `Start-Process msiexec.exe -ArgumentList '/i', '.\node-v24.24.0-x64.msi' -Wait`），按默认选项安装到 `C:\Program Files\nodejs\`，需要管理员权限（UAC 点“是”）。
2. 重新打开一个新的命令行窗口，执行 `node -v`，应显示 `v24.24.0`。
3. `启动喵影.bat` 会通过 PATH 或默认安装目录 `C:\Program Files\nodejs\node.exe` 找到它。

### 验收标准（请逐条确认并把结果告诉我）

1. `MeowMV\node\node.exe -v`（方案 B 用 `node -v`）输出 `v24.24.0`。
2. 启动程序方式：双击 `MeowMV\启动喵影.bat`（或 `start.bat`），会出现一个黑色命令行窗口显示 `MeowMV / 喵影 已启动` 和地址，通常会自动打开浏览器；如果没有自动打开，手动访问 <http://127.0.0.1:7878>（端口被占用时会自动顺延到 7879、7880…，以窗口里打印的地址为准）。
3. 用 PowerShell 检查健康接口（端口换成窗口里显示的）：
   ```powershell
   Invoke-RestMethod http://127.0.0.1:7878/api/health | ConvertTo-Json -Depth 4
   ```
   应看到 `ok: true`、`ffmpeg.available: true`；`ffmpeg.encoders.nvenc` / `ffmpeg.encoders.qsv` 显示本机硬件编码检测结果（`available: true/false` 和原因，例如 NVIDIA P106 矿卡没有 NVENC 单元会显示不可用）。这是正常的，程序会自动使用 CPU x264。
4. 页面上曲库是空的（这是全新包，没有我以前的记录），「模板」下拉有 7 套内置风格；点击「示例」可以导入自带演示歌曲《夜色信号》并预览。
5. 如果做完整验证：选「示例」歌曲，点一次「生成预览」，几秒到几十秒后 `MeowMV\output\previews\` 里出现 `preview-*.mp4` 即表示渲染链路（自带 ffmpeg）正常。
6. 如果电脑有较新的 NVIDIA 显卡（GTX 10 系列及以后、驱动正常）：在「输出」页把编码器设为「自动」或「NVIDIA NVENC」，状态行应显示「NVIDIA NVENC 可用」。没有 NVIDIA 显卡、显卡没有编码单元（P106 等矿卡）或驱动太旧时会显示不可用原因，程序自动用 CPU x264 导出，不影响使用；想用 NVENC 需要先更新 NVIDIA 官方驱动。

### 常见问题排查

- **提示找不到 Node.js（`Node.js not found` 或中文提示）**：说明 `MeowMV\node\node.exe` 没解压对（常见是解压后多套了一层 `node-v24.24.0-win-x64`），或没装 MSI；按方案 A 检查路径层级。
- **127.0.0.1:7878 连不上**：看黑色窗口里实际打印的端口和报错；服务只监听本机，不要用局域网 IP。端口被占时程序会自动换下一个端口，以窗口为准。
- **首次预览/导出失败并提示 ffmpeg**：确认 `MeowMV\bin\ffmpeg.exe` 存在且没被杀毒软件隔离；程序运行期间不要关闭那个黑色窗口；压缩包请先完整解压再运行，不要直接在压缩包里双击。
- **不要**从第三方站点下载 Node.js，也不要让我去装 Python / Git / Visual Studio；这个程序统统不需要。

### 请你不要做的事

- 不要删除或改动 `MeowMV\data\` 里的任何文件（程序会自己创建需要的数据目录）；不要修改 `server.js` 等源码。
- 不要把任何文件上传到外部服务；本软件不联网也能用，不需要注册账号。
- 安装完成后，把最终用的方案（A 或 B）、启动方式、访问地址、健康检查结果用一两句话告诉我即可；以后我换电脑也要能照做。

---

## 附：本包文件来源（供 AI 核对）

- 全部来自 Node.js 官方发布：<https://nodejs.org/dist/v24.24.0/>（v24.24.0 LTS，win-x64）。
- `SHASUMS256.txt` 为官方校验文件，两个安装包的 SHA256 均已与官方清单核对一致。
