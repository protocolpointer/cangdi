# 沧滴

> **网页版总是排队、限流？换个入口用。**
>
> DeepSeek 网页版在高峰时段经常要排队，历史记录也都留在网页里。这个 App 走 API 通道，三步就能把阵地搬过来：
>
> 1. **装**：从 [Releases](../../releases) 下载 `沧滴-*.apk`，装到手机上；
> 2. **填**：到 [platform.deepseek.com/api_keys](https://platform.deepseek.com/api_keys) 申请一个 API Key，粘贴进 App 的「设置」；
> 3. **搬**：在网页版的设置里「导出」聊天数据拿到 ZIP，再到 App 的「设置 → 数据管理 → 导入历史对话」把这个 ZIP 上传，历史记录就过来了。
>
> 全程只需要一个 API Key，不用再注册别的账号。
>
> ⚠️ 动手前先看清楚三件事：
>
> - **API 是单独计费的**，和网页版额度互不相干，需要先给 API 账户充值（按量计费，用多少扣多少）；
> - **导入是一次性迁移**：之后网页版的新对话不会再同步过来，App 里的对话也不会传回网页版；
> - **导入会覆盖** App 内已有的对话和附件（第一次导入时应用里还是空的，没有影响；之后再用要谨慎）。

把 [DeepSeek 官方聊天 Demo](https://cdn.deepseek.com/chat-demo) 封装成安卓 App 的 WebView 壳。

官方 Demo 是个纯前端页面，浏览器里能直接跑；「沧滴」把它固定成桌面入口，并补上 Android WebView 默认缺失的几项浏览器能力（录音权限、文件上传、blob 下载等）。

> 非官方项目，与 DeepSeek 无关联。应用不包含官方前端代码，运行时加载官方托管的页面。

<p align="center">
  <img src="docs/images/app-settings.png" width="260" alt="首次启动的设置页" />
  <img src="docs/images/icon-preview.png" width="420" alt="启动器图标" />
</p>

## 特性

- **始终跟随官方版本**：加载线上页面，官方改版后自动生效，无需重新发版
- **语音输入**：处理 `onPermissionRequest`，按需申请录音权限（页面走 `getUserMedia`）
- **文件 / 图片上传**：处理 `onShowFileChooser`，调系统文件选择器
- **导出历史对话**：页面用 `blob:` + 游离 `<a download>` 下载，WebView 原生不支持；注入脚本接管 `HTMLAnchorElement.click`，分块（256 KB）经 `@JavascriptInterface` 写入系统「下载」目录
- **下载与外部链接**：普通下载走 DownloadManager，`deepseek.com` 站内留在应用内，其余跳系统浏览器
- **返回键**：优先网页后退，到根页面再退出
- **深色模式 / 断网重试**：跟随系统主题；加载失败显示重试页

## 安装

从 [Releases](../../releases) 下载 `沧滴-v*.apk`，传到手机后用文件管理器打开：

1. 首次会提示「禁止安装未知来源应用」，按提示允许当前文件管理器安装；
2. 如出现 Play 保护机制提示，选择「仍然安装」；
3. 打开应用，在设置里填入**你自己的** DeepSeek API Key；
4. 想把网页版的历史记录带过来，点「数据管理 → 导入历史对话」上传网页版导出的 ZIP。

最低支持 Android 8.0（API 26），目标 API 34。

## 从网页版迁移

1. 手机 / 电脑浏览器打开 DeepSeek 网页版，在设置里找到「导出数据」，下载得到 ZIP；
2. 把 ZIP 传到手机；
3. App 内「设置 → 数据管理 → 导入历史对话」→ 选择该 ZIP → 等待进度条走完。

注意事项：

- 导入会**覆盖**应用内已有的对话与附件，只在首次迁移时操作最稳妥；
- 附件方面，图片原图会被一并导入，其他类型附件只保留文件信息（这是官方 Demo 的既有行为）；
- 这是**单向的一次性迁移**，之后两端各自独立，不会互相同步。

## 构建

不使用 Gradle，流水线是 `aapt2 → javac → d8 → zip → zipalign → apksigner`，详见 [docs/BUILD.md](docs/BUILD.md)。

```powershell
powershell -ExecutionPolicy Bypass -File tools\setup.ps1   # 下载固定版本工具链，约 300 MB
$env:APK_KS_PASS = '你的签名口令'
powershell -ExecutionPolicy Bypass -File build.ps1
```

签名文件不进仓库：口令从 `APK_KS_PASS` 读取，keystore 默认放在 `keystore/release.p12`（已 git-ignore）。

## 已知限制

- 必须自备 API Key，本应用不提供任何免费额度，费用由 API 账户自行承担
- 页面功能由官方 Demo 决定，本仓库只补浏览器能力，不注入业务逻辑（唯一的注入是 blob 下载接管）
- WebView 内没有 PDF 阅读器，PDF 类附件预览可能是空白页
- 需要联网，无离线模式
- 自签名证书：自行构建的包与 Release 里的包签名不同，不能互相覆盖安装

## 隐私

- 应用本身不采集任何数据、没有统计和崩溃上报
- API Key 由页面保存在本机 WebView 的 `localStorage`，不会上传到本仓库作者
- 聊天请求直接发往 `api.deepseek.com`，受 DeepSeek 的服务条款约束
- 注意：页面 JS 由官方托管并随时更新，应用启动时会执行这份远端代码

## 许可证

代码以 [MIT](LICENSE) 协议开源。

启动器图标为使用方提供的素材生成的位图，不在 MIT 许可范围内；如需商用或再分发，请自行确认素材授权。
