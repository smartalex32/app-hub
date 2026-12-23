#!/bin/sh
# Sets up App Hub on macOS or Linux. Safe to run again, for example after an update.
# Takes the options of "hub setup", plus --install-node to install Node.js without asking.
cd "$(dirname "$0")" || exit 1

install=ask
for option; do
  shift
  if [ "$option" = --install-node ]; then install=yes; else set -- "$@" "$option"; fi
done

good_node() { node -e 'process.exit(+process.versions.node.split(".")[0] < 22 ? 1 : 0)' 2>/dev/null; }

good_node || PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
if ! good_node; then
  echo "App Hub needs Node.js 22 or later."
  if command -v brew >/dev/null; then
    if [ "$install" = ask ] && [ -t 0 ]; then
      printf 'Install it with Homebrew now? [y/N] '
      read -r answer
      case $answer in [yY]*) install=yes ;; esac
    fi
    [ "$install" = yes ] && brew install node
  fi
  if ! good_node; then
    echo "Install it from https://nodejs.org or with your package manager, then run ./setup.sh again."
    exit 1
  fi
fi

exec ./hub setup "$@"
