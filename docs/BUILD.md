# 构建说明

本项目不使用 Gradle，直接用 Android SDK 的构建工具打包。这样做的好处是依赖极少、产物可控；代价是需要手动准备工具链（`tools/setup.ps1` 已自动化）。

## 环境

- Windows 10/11（脚本用 `tar.exe` 解压，PowerShell 5.1 即可）
- Node.js 18+（下载脚本、dex 注入、校验脚本）
- 无需安装 Android Studio

工具链由 `tools/setup.ps1` 下载并校验 SHA-256：

| 组件 | 版本 |
| --- | --- |
| Temurin JDK | 17.0.21.1+2 |
| Android platform | 35 |
| build-tools | 34.0.0 |

安装位置 `tools/x/`，已 git-ignore。

```powershell
powershell -ExecutionPolicy Bypass -File tools\setup.ps1
```

## 签名

仓库不保存任何签名材料。首次构建前自行生成一个 keystore：

```powershell
$env:JAVA_HOME = "$PWD\tools\x\jdk17\jdk-17.0.21.1+2"
& "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -v `
    -keystore keystore\release.p12 -storetype PKCS12 -alias cangdi `
    -keyalg RSA -keysize 2048 -validity 10950 `
    -dname "CN=Your Name, O=Your Project, C=CN"
```

构建时通过环境变量提供口令：

```powershell
$env:APK_KS_PASS = '...'
powershell -ExecutionPolicy Bypass -File build.ps1
```

也可以覆盖默认路径：`APK_KEYSTORE`（keystore 路径）、`JAVA_HOME`、`ANDROID_BUILD_TOOLS`、`ANDROID_PLATFORM`。

只做编译验证、不需要安装包可签名时：

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1 -Unsigned
```

⚠️ `keystore/` 与口令一旦泄露，他人就能给你的包名签发「升级包」，系统不会拦截。请只保存在本地或 CI Secrets 中。

## 流水线

| 步骤 | 命令 | 说明 |
| --- | --- | --- |
| 1 | `aapt2 compile` | 编译资源为 flat 文件 |
| 2 | `aapt2 link` | 生成 APK 骨架、`R.java`，写入 min/target SDK 与版本号 |
| 3 | `javac` | 以 `android.jar` 为 bootclasspath 编译 Java 8 字节码 |
| 4 | `jar` | 打包 class 文件 |
| 5 | `d8` | 转换为 `classes.dex`（min-api 26） |
| 6 | `tools/add-dex.js` | 把 dex 追加进 APK。**不能用 `jar uf`**：重写 zip 会压缩 `resources.arsc`，Android 11+ 会拒绝安装 |
| 7 | `zipalign` | 4 字节对齐、未压缩条目对齐 |
| 8 | `apksigner` | v2 + v3 签名，输出到 `dist/` |

版本号与应用名不写死在脚本里：`build.ps1` 从 `AndroidManifest.xml` 读 `versionCode` / `versionName`，从 `res/values/strings.xml` 读 `app_name`（仅用于日志）。输出文件名固定用 ASCII 前缀：`cangdi-v<版本>.apk` —— 中文文件名在部分上传/同步环节会被吞掉，v1.4 的 Release 附件就曾变成 `-v1.4.apk`。

## 脚本

| 文件 | 用途 |
| --- | --- |
| `tools/setup.ps1` | 下载并校验工具链 |
| `tools/download.js` | 带重定向与进度输出的下载器 |
| `tools/list-pkgs.js` | 查询 Google SDK 仓库清单中的包地址 |
| `tools/add-dex.js` | 向 APK 追加 `classes.dex`，保持 `resources.arsc` 不被重压 |
| `tools/verify-apk.js` | 校验条目压缩方式与 4 字节对齐 |
| `tools/test-bridge.js` | 用 Chromium 回归测试 `res/raw/inject.js` 的 blob 下载链路 |
| `tools/cdp-shot.js` | 移动端设备模拟截图 + 控制台异常采集 |
| `tools/make-icon.py` | 从素材生成自适应图标各密度位图与预览（需 Pillow） |

## 校验产物

```powershell
node tools\verify-apk.js dist\cangdi-v1.6.6.apk   # 期望输出 RESULT: OK
```

另外建议手动确认：

- `apksigner verify --print-certs` 指纹与上一版一致（否则用户无法覆盖升级）
- `aapt2 dump badging` 的 `application-label`、`versionCode`、`targetSdkVersion` 正确
