#!/bin/sh
# Check built releases the way a stranger's Mac will: open each dmg,
# and ask macOS whether it would let the app inside run.
# Usage: npm run verify-release [-- path/to/StarSweep.dmg ...]
set -u
[ $# -gt 0 ] || set -- dist/StarSweep-*.dmg
[ -f "$1" ] || { echo "没有找到 dmg，先运行 npm run dist"; exit 1; }

total=0
for dmg in "$@"; do
  mnt=$(mktemp -d)
  if ! hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$dmg" >/dev/null 2>&1; then
    echo "$dmg"; echo "  ✗ dmg 打不开"; total=1; rmdir "$mnt"; continue
  fi
  app="$mnt/StarSweep.app"
  bin="$app/Contents/MacOS/StarSweep"
  fail=0
  check() { if eval "$2" >/dev/null 2>&1; then echo "  ✓ $1"; else echo "  ✗ $1"; fail=1; fi; }

  # The file name says which chip it is for; the app inside must match exactly.
  case "$dmg" in
    *-arm64.dmg)     want="arm64";        chip="Apple 芯片" ;;
    *-x64.dmg)       want="x86_64";       chip="Intel 芯片" ;;
    *-universal.dmg) want="x86_64 arm64"; chip="Apple 芯片和 Intel 芯片" ;;
    *)               want="?";            chip="（文件名里看不出芯片）" ;;
  esac

  echo "$dmg（$(du -h "$dmg" | cut -f1 | tr -d ' ')）"
  check "里面有 StarSweep.app"                    "[ -d \"$app\" ]"
  check "只装了 $chip 的版本"                  "[ \"\$(lipo -archs \"$bin\")\" = \"$want\" ]"
  check "签名完整（下载后不会显示“已损坏”）" "codesign --verify --deep --strict \"$app\""
  check "开了硬化运行时"                       "codesign -dvv \"$app\" 2>&1 | grep -q 'flags=.*runtime'"

  if codesign -dvv "$app" 2>&1 | grep -q 'Authority=Developer ID Application'; then
    echo "  正式签名（Developer ID）"
    check "公证票据已钉进 App"                 "xcrun stapler validate \"$app\""
    check "Gatekeeper 允许打开"                "spctl -a -t exec \"$app\""
    [ $fail = 0 ] && echo "  可以发布：用户双击就能打开。" || echo "  还不能发布：别人下载后会被 macOS 拦住。"
  else
    echo "  临时签名（没有开发者证书，没有公证）"
    [ $fail = 0 ] && echo "  可以发布，但用户第一次打开要去 系统设置 → 隐私与安全性 → 仍要打开。" \
                  || echo "  还不能发布：别人下载后会看到“已损坏，无法打开”。"
  fi

  hdiutil detach "$mnt" >/dev/null 2>&1; rmdir "$mnt"
  [ $fail = 0 ] || total=1
  echo
done
exit $total
