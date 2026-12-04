#!/bin/sh
# Caffeinator helper: owns one shared `caffeinate` process for every Claude chat.
# Usage: caffeinator.sh status | start <mode> [secs] | stop | busy <id> | idle <id>
#        | clamshell on|off | lowpower on|off | display on|off | hide | quitothers
# mode: manual | timer | idle | sessions. All state lives in $DIR.
DIR="${CAFFEINATOR_DIR:-$HOME/.claude/caffeinator}"
mkdir -p "$DIR/busy"
PIDF="$DIR/caffeinate.pid"; WDF="$DIR/watchdog.pid"; CONF="$DIR/conf"
SELF="$0"

get() { [ -f "$DIR/$1" ] && cat "$DIR/$1" || echo "${2:-}"; }
put() { printf '%s' "$2" > "$DIR/$1"; }
alive() { [ -n "$1" ] && kill -0 "$1" 2>/dev/null; }
cpid() { p=$(get caffeinate.pid); alive "$p" && ps -p "$p" -o comm= 2>/dev/null | grep -q caffeinate && echo "$p"; }

# Run a root command: sudo without a password if allowed, else the macOS admin prompt.
asroot() {
  sudo -n /bin/sh -c "$1" 2>/dev/null && return 0
  esc=$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g')
  osascript -e "do shell script \"$esc\" with administrator privileges" >/dev/null 2>&1
}

status() {
  p=$(cpid); on=false; [ -n "$p" ] && on=true
  until=$(get until 0); now=$(date +%s); busy=0
  for f in "$DIR"/busy/*; do [ -f "$f" ] && [ $((now - $(stat -f %m "$f"))) -lt 21600 ] && busy=$((busy+1)); done
  printf '{"on":%s,"mode":"%s","until":%s,"now":%s,"clamshell":%s,"lowpower":%s,"display":%s,"busy":%s}\n' \
    "$on" "$(get mode manual)" "$until" "$now" "$(get clamshell false)" "$(get lowpower false)" "$(get display true)" "$busy"
}

launch() { # $1 pidfile; detached from Claude so the assertion outlives any one chat
  nohup perl -MPOSIX -e 'POSIX::setsid(); open(F, ">", shift) && print(F $$) && close(F); exec @ARGV' "$@" >/dev/null 2>&1 &
}

spawn_caffeinate() {
  old=$(cpid); [ -n "$old" ] && kill "$old" 2>/dev/null
  flags="-ims"; [ "$(get display true)" = true ] && flags="-dims"
  secs=$(get secs 0)
  if [ "$secs" -gt 0 ] 2>/dev/null; then
    left=$(( $(get until 0) - $(date +%s) )); [ "$left" -lt 1 ] && left=1
    launch "$PIDF" /usr/bin/caffeinate $flags -t "$left"
  else
    launch "$PIDF" /usr/bin/caffeinate $flags
  fi
  sleep 0.3
}

start() {
  mode="${1:-manual}"; secs="${2:-0}"
  put mode "$mode"; put secs "$secs"
  if [ "$secs" -gt 0 ] 2>/dev/null; then put until $(( $(date +%s) + secs )); else put until 0; fi
  put started "$(date +%s)"
  spawn_caffeinate
  w=$(get watchdog.pid); alive "$w" || launch "$WDF" /bin/sh "$SELF" watchdog
}

stop() {
  p=$(cpid); [ -n "$p" ] && kill "$p" 2>/dev/null
  rm -f "$PIDF" "$DIR/until"
  w=$(get watchdog.pid); [ -n "$w" ] && [ "$w" != "$$" ] && kill "$w" 2>/dev/null
  rm -f "$WDF"
  # Root guards restore clamshell / Low Power themselves once caffeinate ends.
  put clamshell false
  [ "$(get lowpower false)" = true ] && { put lowpower false; dim up; }
}

# Root guard: set a pmset key now, put it back when our caffeinate exits.
guard() { # $1 key $2 on-value $3 off-value
  p=$(cpid); [ -z "$p" ] && return 1
  asroot "pmset -a $1 $2; nohup /bin/sh -c 'while kill -0 $p 2>/dev/null; do sleep 10; done; pmset -a $1 $3' >/dev/null 2>&1 &"
}

dim() { # best effort: needs Accessibility for System Events key codes
  k=145; [ "$1" = up ] && k=144; n=16; [ "$1" = up ] && n=8
  osascript -e "tell application \"System Events\" to repeat $n times
key code $k
end repeat" >/dev/null 2>&1
}

hide_others() {
  osascript -e 'tell application "System Events" to set visible of (every process whose visible is true and background only is false and name is not "Claude" and name is not "Finder") to false' >/dev/null 2>&1
}

quit_others() { # polite quit: apps with unsaved work will ask first
  osascript -e 'tell application "System Events" to set names to name of (every process whose background only is false and name is not "Claude" and name is not "Finder")' \
    -e 'repeat with n in names' -e 'try' -e 'tell application n to quit' -e 'end try' -e 'end repeat' >/dev/null 2>&1
}

watchdog() {
  quiet=0; seen=0
  while :; do
    sleep 20
    [ -z "$(cpid)" ] && { rm -f "$WDF"; put clamshell false; put lowpower false; exit 0; }
    case "$(get mode manual)" in
      idle)
        idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {print int($NF/1000000000); exit}')
        [ "${idle:-0}" -ge "${CAFFEINATOR_IDLE:-1800}" ] && { stop; exit 0; } ;;
      sessions)
        n=$(status | sed 's/.*"busy":\([0-9]*\).*/\1/')
        if [ "$n" -gt 0 ]; then seen=1; quiet=0; else quiet=$((quiet+1)); fi
        # all chats idle for ~1 min (or ~3 min if none was busy yet): release and sleep
        if { [ $seen = 1 ] && [ $quiet -ge 3 ]; } || [ $quiet -ge 9 ]; then
          stop; sleep 2; pmset sleepnow >/dev/null 2>&1; exit 0
        fi ;;
    esac
  done
}

case "$1" in
  status) status ;;
  start) start "$2" "$3"; status ;;
  stop) stop; status ;;
  busy) touch "$DIR/busy/$2" ;;
  idle) rm -f "$DIR/busy/$2" ;;
  clamshell)
    if [ "$2" = on ]; then [ -z "$(cpid)" ] && start manual 0 >/dev/null
      guard disablesleep 1 0 && put clamshell true
    else asroot "pmset -a disablesleep 0" && put clamshell false; fi
    status ;;
  lowpower)
    if [ "$2" = on ]; then [ -z "$(cpid)" ] && start manual 0 >/dev/null
      guard lowpowermode 1 0 && { put lowpower true; put display false; spawn_caffeinate; dim down; hide_others; }
    else asroot "pmset -a lowpowermode 0" ; put lowpower false; dim up; fi
    status ;;
  display) put display "$([ "$2" = on ] && echo true || echo false)"; [ -n "$(cpid)" ] && spawn_caffeinate; status ;;
  hide) hide_others ;;
  quitothers) quit_others ;;
  watchdog) watchdog ;;
  *) echo "usage: $0 status|start|stop|..." >&2; exit 2 ;;
esac
