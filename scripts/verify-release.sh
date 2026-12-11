#!/bin/sh
# Check a built release the way a stranger's Mac will: open the dmg,
# and ask macOS whether it would let the app inside run.
# Usage: npm run verify-release [-- path/to/Vacuum.dmg]
set -u
dmg="${1:-$(ls -t dist/*.dmg 2>/dev/null | head -1)}"
[ -n "$dmg" ] && [ -f "$dmg" ] || { echo "没有找到 dmg，先运行 npm run dist"; exit 1; }

mnt=$(mktemp -d)
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$dmg" >/dev/null 2>&1 || { echo "dmg 打不开"; exit 1; }
trap 'hdiutil detach "$mnt" >/dev/null 2>&1; rmdir "$mnt"' EXIT
app="$mnt/Vacuum.app"
fail=0
check() { if eval "$2" >/dev/null 2>&1; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }

echo "$dmg"
check "里面有 Vacuum.app"                    "[ -d \"$app\" ]"
check "同时支持 Apple 芯片和 Intel"          "lipo -archs \"$app/Contents/MacOS/Vacuum\" | grep -q x86_64 && lipo -archs \"$app/Contents/MacOS/Vacuum\" | grep -q arm64"
check "签名完整（下载后不会显示“已损坏”）" "codesign --verify --deep --strict \"$app\""
check "开了硬化运行时"                       "codesign -dvv \"$app\" 2>&1 | grep -q 'flags=.*runtime'"

if codesign -dvv "$app" 2>&1 | grep -q 'Authority=Developer ID Application'; then
  echo "  正式签名（Developer ID）"
  check "公证票据已钉进 App"                 "xcrun stapler validate \"$app\""
  check "Gatekeeper 允许打开"                "spctl -a -t exec \"$app\""
  [ $fail = 0 ] && echo "可以发布：用户双击就能打开。" || echo "还不能发布：别人下载后会被 macOS 拦住。"
else
  echo "  临时签名（没有开发者证书，没有公证）"
  [ $fail = 0 ] && echo "可以发布，但用户第一次打开要去 系统设置 → 隐私与安全性 → 仍要打开。" \
                || echo "还不能发布：别人下载后会看到“已损坏，无法打开”。"
fi
exit $fail
