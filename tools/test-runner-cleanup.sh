#!/usr/bin/env bash
# Linux CI：只给入口进程发送信号，检查它能否自行收回浏览器和测试进程。
set -euo pipefail

cleanup() {
  if [[ -n ${runner:-} ]]; then
    kill -TERM "$runner" 2>/dev/null || true
    wait "$runner" 2>/dev/null || true
  fi
  # 仅清理本次创建的临时测试目录（也可能含 Chrome 自己的缓存）。
  rm -rf -- "${tmp:?}"
}

for signal in INT TERM; do
  tmp=$(mktemp -d)
  trap cleanup EXIT
  log="$tmp/runner.log"
  TMPDIR="$tmp" node tools/run-tests.cjs >"$log" 2>&1 &
  runner=$!
  ready=false
  for _ in {1..400}; do
    mapfile -t children < <(pgrep -P "$runner" || true)
    if (( ${#children[@]} >= 2 )) && grep -q '^--- smoke.cjs ---' "$log"; then
      ready=true
      break
    fi
    kill -0 "$runner" 2>/dev/null || break
    sleep 0.05
  done
  if [[ $ready != true ]] || ! compgen -G "$tmp/soccer-tests-*" >/dev/null; then
    cat "$log"
    echo "未检测到正在运行的测试和浏览器"
    exit 1
  fi

  # 浏览器是入口的直接子进程，并拥有独立的进程组。记录组内的渲染进程等。
  browser=$(ps -o pid=,pgid= --ppid "$runner" | awk '$1 == $2 {print $1}')
  [[ $browser =~ ^[1-9][0-9]*$ ]] || { echo "找不到独立浏览器进程组"; exit 1; }
  mapfile -t members < <(pgrep -g "$browser")
  (( ${#members[@]} > 1 )) || { echo "未发现浏览器子进程"; exit 1; }
  if [[ $signal == TERM ]]; then
    # 模拟浏览器卡死，确保正常退出超时后，强制清理也能收回整组进程。
    kill -STOP -- "-$browser"
  fi
  kill -s "$signal" "$runner"
  status=0
  wait "$runner" || status=$?
  runner=
  if [[ $status != 1 ]] || grep -Eq '^--- test-|清理失败' "$log" || compgen -G "$tmp/soccer-tests-*" >/dev/null; then
    cat "$log"
    echo "SIG$signal 后的退出码、测试顺序或目录清理不符合预期 (exit=$status)"
    exit 1
  fi
  for pid in "${children[@]}" "${members[@]}"; do
    if kill -0 "$pid" 2>/dev/null; then
      echo "SIG$signal 后仍有子进程 $pid"
      exit 1
    fi
  done
  cleanup
  trap - EXIT
  echo "SIG$signal 清理通过（浏览器进程组共 ${#members[@]} 个进程）"
done
