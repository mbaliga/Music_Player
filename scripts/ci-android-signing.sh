#!/usr/bin/env bash
# ci-android-signing.sh — resolve Android release-signing secrets for CI. Prints presence booleans ONLY, never values.
# No `set -x`. Every secret value is ::add-mask::ed before it is touched. Outputs go to $GITHUB_OUTPUT / $GITHUB_ENV.
#
# The workflow maps every supported secret name into this step's env (a missing secret is simply an empty string). The first non-empty
# name wins, in this order. The app's own names first, then conventional names, then alternates:
#   keystore (base64 of .jks/.keystore): RUNOUT_UPLOAD_KEYSTORE_B64 ANDROID_KEYSTORE_BASE64 KEYSTORE_BASE64 RELEASE_KEYSTORE_BASE64 UPLOAD_KEYSTORE_BASE64 KEYSTORE_FILE ANDROID_KEYSTORE SIGNING_KEYSTORE_BASE64
#   store password: RUNOUT_UPLOAD_KEYSTORE_PASSWORD ANDROID_KEYSTORE_PASSWORD KEYSTORE_PASSWORD STORE_PASSWORD RELEASE_KEYSTORE_PASSWORD RELEASE_STORE_PASSWORD ANDROID_STORE_PASSWORD UPLOAD_STORE_PASSWORD SIGNING_STORE_PASSWORD
#   key alias: RUNOUT_UPLOAD_KEY_ALIAS ANDROID_KEY_ALIAS KEY_ALIAS RELEASE_KEY_ALIAS UPLOAD_KEY_ALIAS ANDROID_KEYSTORE_ALIAS KEYSTORE_ALIAS SIGNING_KEY_ALIAS
#   key password: RUNOUT_UPLOAD_KEY_PASSWORD ANDROID_KEY_PASSWORD KEY_PASSWORD RELEASE_KEY_PASSWORD UPLOAD_KEY_PASSWORD ANDROID_KEYSTORE_KEY_PASSWORD SIGNING_KEY_PASSWORD
#     (key password missing -> the store password is tried, the usual setup for PKCS12 keystores; reported as missing)
# Keep this name list in sync with the `env:` block of the "Resolve signing secrets" step in .github/workflows/android.yml.
set -uo pipefail

KS_NAMES="RUNOUT_UPLOAD_KEYSTORE_B64 ANDROID_KEYSTORE_BASE64 KEYSTORE_BASE64 RELEASE_KEYSTORE_BASE64 UPLOAD_KEYSTORE_BASE64 KEYSTORE_FILE ANDROID_KEYSTORE SIGNING_KEYSTORE_BASE64"
SP_NAMES="RUNOUT_UPLOAD_KEYSTORE_PASSWORD ANDROID_KEYSTORE_PASSWORD KEYSTORE_PASSWORD STORE_PASSWORD RELEASE_KEYSTORE_PASSWORD RELEASE_STORE_PASSWORD ANDROID_STORE_PASSWORD UPLOAD_STORE_PASSWORD SIGNING_STORE_PASSWORD"
KA_NAMES="RUNOUT_UPLOAD_KEY_ALIAS ANDROID_KEY_ALIAS KEY_ALIAS RELEASE_KEY_ALIAS UPLOAD_KEY_ALIAS ANDROID_KEYSTORE_ALIAS KEYSTORE_ALIAS SIGNING_KEY_ALIAS"
KP_NAMES="RUNOUT_UPLOAD_KEY_PASSWORD ANDROID_KEY_PASSWORD KEY_PASSWORD RELEASE_KEY_PASSWORD UPLOAD_KEY_PASSWORD ANDROID_KEYSTORE_KEY_PASSWORD SIGNING_KEY_PASSWORD"

# Mask everything first.
# (aliases are public in the certificate and not masked: masking a short alias would garble unrelated log lines)
for n in $KS_NAMES $SP_NAMES $KP_NAMES; do
  v="${!n:-}"
  [ -n "$v" ] && echo "::add-mask::$v"
  if [ -n "$v" ]; then v2=$(printf '%s' "$v" | tr -d ' \r\n'); [ -n "$v2" ] && echo "::add-mask::$v2"; fi
done

pick() { # sets PICK_NAME / PICK_VAL from the first non-empty name
  PICK_NAME=""; PICK_VAL=""
  for n in "$@"; do v="${!n:-}"; if [ -n "$v" ]; then PICK_NAME="$n"; PICK_VAL="$v"; return; fi; done
}
pick $KS_NAMES; KS_N="$PICK_NAME"; KS_V="$PICK_VAL"
pick $SP_NAMES; SP_N="$PICK_NAME"; SP_V="$PICK_VAL"
pick $KA_NAMES; KA_N="$PICK_NAME"; KA_V="$PICK_VAL"
pick $KP_NAMES; KP_N="$PICK_NAME"; KP_V="$PICK_VAL"
st() { [ -n "$1" ] && echo present || echo missing; }

SUMMARY="signing: keystore=$(st "$KS_V") alias=$(st "$KA_V") storepass=$(st "$SP_V") keypass=$(st "$KP_V")"
echo "$SUMMARY"
echo "  secret names matched: keystore=${KS_N:-none} alias=${KA_N:-none} storepass=${SP_N:-none} keypass=${KP_N:-none}"

SIGNED=false; REASON=""
MISSING=""
[ -z "$KS_V" ] && MISSING="$MISSING ANDROID_KEYSTORE_BASE64"
[ -z "$SP_V" ] && MISSING="$MISSING ANDROID_KEYSTORE_PASSWORD"
[ -z "$KA_V" ] && MISSING="$MISSING ANDROID_KEY_ALIAS"
[ -z "$KP_V" ] && MISSING="$MISSING ANDROID_KEY_PASSWORD"

if [ -n "$KS_V" ] && [ -n "$SP_V" ] && [ -n "$KA_V" ]; then
  KS_PATH="$RUNNER_TEMP/runout-release.keystore"
  umask 077
  if printf '%s' "$KS_V" | tr -d ' \r\n' | base64 -d > "$KS_PATH" 2>/dev/null && [ -s "$KS_PATH" ]; then
    # Verify store password + alias without printing anything but a pass/fail.
    if SP_PROBE="$SP_V" keytool -list -keystore "$KS_PATH" -storepass:env SP_PROBE -alias "$KA_V" >/dev/null 2>&1; then
      SIGNED=true
      echo "RUNOUT_KEYSTORE_FILE=$KS_PATH" >> "$GITHUB_ENV"
      echo "RUNOUT_KEYSTORE_PASSWORD=$SP_V" >> "$GITHUB_ENV"
      echo "RUNOUT_KEY_ALIAS=$KA_V" >> "$GITHUB_ENV"
      echo "RUNOUT_KEY_PASSWORD=${KP_V:-$SP_V}" >> "$GITHUB_ENV"
    else
      REASON="keystore decoded but keytool could not open it with the store password and alias found (wrong password or alias name?)"
    fi
  else
    REASON="keystore secret is not valid base64 (expected: base64 -w0 your.jks)"
    rm -f "$KS_PATH"
  fi
else
  REASON="missing secrets:${MISSING}"
fi

echo "signed=$SIGNED" >> "$GITHUB_OUTPUT"
{
  echo "## Android signing"
  echo "- $SUMMARY"
  echo "- matched secret names: keystore=\`${KS_N:-none}\` alias=\`${KA_N:-none}\` storepass=\`${SP_N:-none}\` keypass=\`${KP_N:-none}\`"
  if [ "$SIGNED" = true ]; then
    echo "- result: **release-signed** build requested (key password $( [ -n "$KP_V" ] && echo "from secret" || echo "defaulted to the store password" ))"
  else
    echo "- result: **debug-signed** fallback. Reason: $REASON"
    echo "- To get a release-signed AAB add repository secrets (Settings > Secrets and variables > Actions):${MISSING:- (none missing; fix the reason above)}"
    echo "  - \`ANDROID_KEYSTORE_BASE64\` = \`base64 -w0 upload-key.jks\`, \`ANDROID_KEYSTORE_PASSWORD\`, \`ANDROID_KEY_ALIAS\`, \`ANDROID_KEY_PASSWORD\`"
  fi
} >> "$GITHUB_STEP_SUMMARY"
[ "$SIGNED" = true ] || echo "::warning::AAB will be DEBUG-signed (not uploadable to Play): $REASON"
exit 0
