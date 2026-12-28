#!/bin/bash
# Run after a fresh checkout with the authenticated Firebase CLI on the nvm PATH.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
project=hsk-learning-webapp
bundle=app.hskflashcards.mobile
config=App/App/GoogleService-Info.plist

if [[ ! -f "$config" ]]; then
  app_id=$(firebase apps:list ios --project "$project" --json |
    node -e '
      const payload = JSON.parse(require("fs").readFileSync(0, "utf8"))
      const matches = payload.result.filter(app =>
        app.bundleId === process.argv[1] && app.state === "ACTIVE")
      if (matches.length !== 1) throw new Error("Expected one active iOS registration")
      process.stdout.write(matches[0].appId)
    ' "$bundle")
  firebase apps:sdkconfig ios "$app_id" --project "$project" --out "$config" >/dev/null
fi

read_config() {
  /usr/bin/plutil -extract "$1" raw -o - "$config"
}
if [[ $(read_config BUNDLE_ID) != "$bundle" || $(read_config PROJECT_ID) != "$project" ]]; then
  echo "The iOS Firebase configuration belongs to a different app." >&2
  exit 1
fi
scheme=$(read_config REVERSED_CLIENT_ID)
if [[ ! "$scheme" =~ ^com\.googleusercontent\.apps\.[a-zA-Z0-9-]+$ ]]; then
  echo "The Firebase configuration lacks a valid Google callback scheme." >&2
  exit 1
fi
printf 'GOOGLE_REVERSED_CLIENT_ID = %s\n' "$scheme" > firebase.xcconfig
