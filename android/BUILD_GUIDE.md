# Elios Recovery Android 工程构建与正式签名指南（v2）

本工程在 v1 的 Apple × INS 极简界面与横竖屏/深浅色适配基础上，补全了：
1. **前台保活服务（Foreground Service，`specialUse` 类型）**：切到 Rabby 钱包签名时常驻静默通知栏，大幅降低后台被系统冻结或杀掉的概率，且支持在通知栏一键停止服务。
2. **正式 Release 签名配置**：不再用 debug key 签 Release；支持本地 `keystore.properties` 与 GitHub Actions Secrets 两种安全注入方式（附 `.gitignore` 防止误提交密钥）。
3. **Debug / Release 共存**：Debug 包使用 `.debug` 后缀，可与正式 Release 版同机安装互不覆盖。

---

## 一、生成正式签名 Keystore（仅需执行一次）

在终端（Windows PowerShell / CMD 或 macOS / Linux，已安装 JDK 17）运行：

```bash
keytool -genkeypair -v \
  -keystore elios-release.jks \
  -alias elios_release \
  -keyalg RSA \
  -keysize 4096 \
  -validity 10000
```

按提示设置密钥库密码（`storePassword`）和密钥密码（`keyPassword`），请务必妥善离线备份 `elios-release.jks` 和密码。

---

## 二、方式 A：Android Studio 本地编译正式 Release APK

1. 将生成的 `elios-release.jks` 放到工程根目录（与 `settings.gradle.kts` 同级）。
2. 复制 `keystore.properties.example` 为 `keystore.properties`，填入刚才设置的密码与别名：
   ```properties
   storeFile=elios-release.jks
   storePassword=你的密钥库密码
   keyAlias=elios_release
   keyPassword=你的密钥密码
   ```
3. 用 **Android Studio** 打开工程根目录，等待 Gradle Sync 完成（JDK 17）。
4. 在右侧 **Gradle** 面板执行 `:app:assembleRelease`（或在终端运行 `gradle assembleRelease`）。
5. 正式签名安装包位于：`app/build/outputs/apk/release/app-release.apk`。

> 若尚未配置 `keystore.properties`，`assembleRelease` 会安全地输出未签名的 `app-release-unsigned.apk`（不会误用 debug key 签名），而 `assembleDebug` 可直接用于开发调试安装。

---

## 三、方式 B：GitHub Actions 云端自动签发正式 Release APK

1. 将 `elios-release.jks` 转为 Base64 字符串：
   - **Windows PowerShell：** `[Convert]::ToBase64String([IO.File]::ReadAllBytes("elios-release.jks")) | Set-Clipboard`
   - **macOS / Linux：** `base64 -i elios-release.jks | tr -d '\n'`
2. 在 GitHub 仓库进入 **Settings → Secrets and variables → Actions → New repository secret**，添加以下 4 项：
   - `ANDROID_KEYSTORE_BASE64`：上一步复制的 Base64 内容
   - `ANDROID_KEYSTORE_PASSWORD`：密钥库密码
   - `ANDROID_KEY_ALIAS`：`elios_release`
   - `ANDROID_KEY_PASSWORD`：密钥密码
3. 推送代码到仓库或手动运行 **Build Elios Recovery APK** 工作流，完成后即可在 **Artifacts** 下载 `Elios-Recovery-Release-Signed-APK`。

---

## 四、使用前台保活服务配合 Rabby 签名

1. 在 App 顶部右上角点击 **「Rabby 服务」→「启动前台保活服务」**。
2. Android 13+ 首次启动会请求通知权限，建议选择**允许**，这样系统通知栏会常驻 `Elios 本地服务运行中` 卡片并显示 `http://127.0.0.1:8787/`。
3. 点击 **「复制地址」** 后切到 Rabby 手机端内置 DApp 浏览器打开即可签名。
4. 签名完成后，可在通知栏直接点击 **「停止服务」** 或回到 App 内关闭，立即释放本地端口。
5. 若在 HyperOS / ColorOS 等国产系统上仍遇到极端后台冻结，可在系统应用信息中将该 App 的省电策略设为「无限制」。
