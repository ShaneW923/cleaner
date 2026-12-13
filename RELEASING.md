# 发布 StarSweep

现在用的是**临时签名**（`package.json` 里 `"identity": "-"`）：不需要 Apple 开发者账号，别人从网上下载就能装。

代价是用户第一次打开时会被 macOS 拦一次，要这样放行（只需一次）：

1. 双击 StarSweep，弹窗说“Apple 无法验证…”，点**完成**
2. 打开 **系统设置 → 隐私与安全性**，拉到最下面“安全性”
3. 看到“已阻止 ‘StarSweep’ 以保护 Mac”，点**仍要打开**，输入电脑密码

macOS 15 起，“右键 → 打开”已经不能绕过，只能走系统设置。落地页上要把这三步写清楚。

## 每次发布

1. 改 `package.json` 里的 `version`，运行 `npm test`
2. 打包，Apple 芯片和 Intel 各出一个包（打完会自动把 dmg 再压缩一次，约小四分之一）：

   ```bash
   npm run dist
   ```

3. 检查，每一项都要打勾：

   ```bash
   npm run verify-release
   ```

   “签名完整”这一项最重要：没过的话，用户下载后会看到“已损坏，无法打开”，而且系统设置里也没有“仍要打开”可以点。

4. **在另一台 Mac 上试装一次**：从网上（不是 AirDrop）下载 dmg，拖进“应用程序”，按上面三步打开，扫描一次，卸载一个小 App。
5. 发到 GitHub Releases：

   ```bash
   gh release create v1.0.0 dist/StarSweep-1.0.0-*.dmg dist/StarSweep-1.0.0-*.zip dist/latest-mac.yml --draft --title "StarSweep 1.0.0" --notes "..."
   ```

   落地页的下载按钮链到：
   `https://github.com/ShaneW923/starsweep/releases/latest/download/StarSweep-<版本>-arm64.dmg`（Intel 版把 `arm64` 换成 `x64`）

## 产物

| 文件 | 用途 |
|---|---|
| `StarSweep-x.y.z-arm64.dmg` | 给 Apple 芯片的 Mac 下载，约 75 MB，macOS 11 起 |
| `StarSweep-x.y.z-x64.dmg` | 给 Intel 芯片的 Mac 下载，约 86 MB |
| `StarSweep-x.y.z-*.zip`、`latest-mac.yml` | 留给以后的自动更新 |

`npm run build` 仍然可以很快打出一个只给本机用的 `.app`。

## 以后换成正式签名

办了 Apple Developer Program（99 美元/年）之后，用户双击就能打开，不用去系统设置：

1. Xcode → Settings → Accounts → Manage Certificates → `+` → **Developer ID Application**
2. 在 <https://account.apple.com> 生成 App 专用密码，然后把公证用的凭据存进钥匙串（会提示输入密码）：

   ```bash
   xcrun notarytool store-credentials starsweep-notary --apple-id 你的AppleID邮箱 --team-id 你的TeamID
   ```

3. 删掉 `package.json` 里 `mac` 下的 `"identity": "-"`，可以顺手删掉 `build/entitlements.mac.plist` 里的 `disable-library-validation`
4. 打包时带上凭据，打包后会自动公证：

   ```bash
   APPLE_KEYCHAIN_PROFILE=starsweep-notary npm run dist
   ```

   `npm run verify-release` 会认出这是正式签名，并多检查公证和 Gatekeeper 两项。
