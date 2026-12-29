#!/bin/zsh
set -eu
cd -- "${0:A:h}"
if [[ "$(uname -m)" != arm64 ]]; then
  echo "这个合集适用于 Apple 芯片 Mac，请使用对应宿主的独立包。"
  exit 1
fi
if (( $# )); then
  exec ./runtime/bin/node ./install.mjs "$@"
fi
print '本地画布 · Codex 2.4.10 / DSH Desktop 2.2.0 / Web 2.1.0   请先保存作品并退出目标应用'
print '1  Codex      2  DeepSeek 桌面版      3  DeepSeek Web'
read 'choice?选择要安装的应用，直接回车安装 Codex，按 q 取消 > '
case "$choice" in
  1|"") selected=codex ;;
  2) selected=desktop ;;
  3) selected=web ;;
  *) exit 0 ;;
esac
print '正在检查环境和安装包，请稍候…'
result=0
./runtime/bin/node ./install.mjs "$selected" || result=$?
read 'finish?按回车关闭。'
exit "$result"
