#!/usr/bin/env bash
# The owner's script for the test site (#1454). Read docs/engineering/test-site.md first.
#
#   bash scripts/test-site.sh setup    creates the test site, or repairs it
#   bash scripts/test-site.sh update   puts the newest main on it
#
# It creates and changes only `metsanilo-test` on Vercel and Turso. It reads no .env file, prints no secret, and works
# in a temporary copy of main, so it never changes which Vercel project your own folder is linked to.
set -euo pipefail
export LC_ALL=C

PROJECT=metsanilo-test
DATABASE=metsanilo-test
SITE=https://metsanilo-test.vercel.app

say() { printf '\n%s\n' "$1"; }
stop() { printf '\nSTOP: %s\n' "$1" >&2; exit 1; }
yes_to() {
  local answer=""
  read -r -p "$1 [y/N] " answer || true
  [[ "$answer" == "y" || "$answer" == "Y" ]]
}

MODE="${1:-}"
[[ "$MODE" == "setup" || "$MODE" == "update" ]] || stop "Use: bash scripts/test-site.sh setup  (or: update)"

for tool in git node npm tar vercel turso curl openssl; do
  command -v "$tool" >/dev/null 2>&1 || stop "'$tool' is not installed."
done

# Nothing left in this terminal from earlier work may reach the test site, and no variable may point Vercel elsewhere.
unset TURSO_DATABASE_URL TURSO_AUTH_TOKEN BETTER_AUTH_SECRET BETTER_AUTH_URL BLOB_READ_WRITE_TOKEN \
  SHOP_ID SHOP_SLUG SHOP_NAME_FI SHOP_NAME_EN SHOP_TIMEZONE SHARED_SEASONS_ENFORCED \
  PICKUP_NAME_FI PICKUP_NAME_EN PICKUP_ADDRESS PICKUP_INSTRUCTIONS_FI PICKUP_INSTRUCTIONS_EN PICKUP_TIME \
  CONTACT_PHONE CONTACT_EMAIL CONTACT_HOURS BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_PASSWORD ADMIN_DISPLAY_NAME \
  SEED_ALLOW_EXISTING SEED_DRY_RUN RELEASE_PREFLIGHT NODE_ENV VERCEL_PROJECT_ID VERCEL_ORG_ID

vercel whoami >/dev/null 2>&1 || stop "Sign in to Vercel first: vercel login"
turso auth whoami >/dev/null 2>&1 || stop "Sign in to Turso first: turso auth login"

ROOT=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
git -C "$ROOT" fetch --quiet origin main
SHA=$(git -C "$ROOT" rev-parse origin/main)

say "This puts the newest main on $SITE:"
git -C "$ROOT" log -1 --format='  %h  %s  (%cd)' --date=short "$SHA"
if [[ "$MODE" == "setup" ]]; then
  say "It creates, if missing, the Vercel project '$PROJECT' and the Turso database '$DATABASE', and saves the site's settings."
fi
yes_to "Continue?" || stop "Nothing was changed."

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
git -C "$ROOT" archive "$SHA" | tar -x -C "$WORK"
cd "$WORK"

say "Installing packages in a temporary copy (about a minute)..."
npm ci --silent --no-audit --no-fund

if [[ "$MODE" == "setup" ]]; then
  turso db show "$DATABASE" >/dev/null 2>&1 || turso db create "$DATABASE" --wait
  vercel project add "$PROJECT" >/dev/null 2>&1 || true
else
  turso db show "$DATABASE" >/dev/null 2>&1 || stop "There is no test database yet. Run: bash scripts/test-site.sh setup"
  # Linking below would create a missing project, without any of its settings.
  vercel project inspect "$PROJECT" >/dev/null 2>&1 || stop "There is no test project yet. Run: bash scripts/test-site.sh setup"
fi

vercel link --yes --project "$PROJECT" >/dev/null || stop "Vercel could not open the project '$PROJECT'."
LINKED=$(node -p 'JSON.parse(require("node:fs").readFileSync(".vercel/project.json","utf8")).projectName' 2>/dev/null || true)
[[ "$LINKED" == "$PROJECT" ]] || stop "Vercel linked another project ('$LINKED'), not '$PROJECT'. Nothing was changed on it."

URL=$(turso db show "$DATABASE" --url)
[[ "$URL" == libsql://metsanilo-test-* ]] || stop "The database address is not the test database's."

export TURSO_DATABASE_URL="$URL" SHOP_ID=shop-main SHOP_SLUG=metsanilo RELEASE_PREFLIGHT=true
TURSO_AUTH_TOKEN=$(turso db tokens create "$DATABASE" --expiration 1d)
export TURSO_AUTH_TOKEN

say "Preparing the test database..."
npm run --silent db:migrate

if [[ "$MODE" == "setup" ]]; then
  BETTER_AUTH_SECRET=$(openssl rand -hex 32)
  export BETTER_AUTH_SECRET BETTER_AUTH_URL="$SITE"

  # The made-up shop. Days to reserve run from today for a year.
  export SHOP_NAME_FI="Metsänilo" SHOP_NAME_EN="Metsänilo" \
    PICKUP_NAME_FI="Testinouto" PICKUP_NAME_EN="Test pickup" PICKUP_ADDRESS="Testitie 1, 00000 Testilä" \
    PICKUP_INSTRUCTIONS_FI="Tämä on testikauppa." PICKUP_INSTRUCTIONS_EN="This is a test shop." \
    SEED_PRODUCT_CODE=BLUEBERRY SEED_PRODUCT_NAME_FI=Mustikka SEED_PRODUCT_NAME_EN=Blueberry \
    SEED_PACKAGE_LABEL_FI="10 l ämpäri" SEED_PACKAGE_LABEL_EN="10 l bucket" SEED_PACKAGE_ML=10000 SEED_PACKAGE_PRICE_CENTS=6000 \
    SEED_DAILY_CAPACITY_ML=200000
  SEED_AVAILABLE_FROM=$(node -p 'new Date().toISOString().slice(0, 10)')
  SEED_AVAILABLE_THROUGH=$(node -p 'new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10)')
  export SEED_AVAILABLE_FROM SEED_AVAILABLE_THROUGH

  if CHECK=$(SEED_DRY_RUN=true npm run --silent db:seed 2>&1); then
    say "Choose the password for the test admin. Sign-in name: admin@example.com"
    say "At least 8 characters, with a small letter, a capital letter, a number and a mark such as ! or -. Do not use your real shop's password."
    while true; do
      read -r -s -p "Password: " PASSWORD || stop "No password was given."; printf '\n'
      read -r -s -p "Again: " AGAIN || stop "No password was given."; printf '\n'
      if [[ "$PASSWORD" != "$AGAIN" ]]; then say "The two are not the same."
      elif [[ ${#PASSWORD} -lt 8 || ! "$PASSWORD" =~ [a-z] || ! "$PASSWORD" =~ [A-Z] || ! "$PASSWORD" =~ [0-9] || ! "$PASSWORD" =~ [^A-Za-z0-9] ]]; then say "That password is too simple."
      else break
      fi
    done
    say "Testers see a phone number on every step. Type yours, or press Enter for none."
    while true; do
      read -r -p "Phone number: " PHONE || PHONE=""
      PHONE="${PHONE// /}"
      [[ -z "$PHONE" || "$PHONE" =~ ^\+?[0-9]{7,15}$ ]] && break
      say "Use digits only, such as +358401234567."
    done
    BOOTSTRAP_ADMIN_EMAIL=admin@example.com BOOTSTRAP_ADMIN_PASSWORD="$PASSWORD" ADMIN_DISPLAY_NAME="Test admin" CONTACT_PHONE="$PHONE" \
      npm run --silent db:seed
  elif [[ "$CHECK" == *"existing shop detected"* ]]; then
    say "The test shop is already filled. Its data and admin password stay as they are."
  else
    printf '%s\n' "$CHECK" >&2
    stop "The made-up shop could not be checked."
  fi

  say "Saving the test site's settings in Vercel..."
  # Each value goes in through the input, so it is in no command line and on no screen.
  setting() {
    local said
    said=$(printf '%s' "$2" | vercel env add "$1" production --force "$3" 2>&1) || stop "Vercel did not save $1. It said: $said"
  }
  setting TURSO_DATABASE_URL "$URL" --no-sensitive
  setting TURSO_AUTH_TOKEN "$(turso db tokens create "$DATABASE" --expiration 365d)" --sensitive
  setting BETTER_AUTH_SECRET "$BETTER_AUTH_SECRET" --sensitive
  setting BETTER_AUTH_URL "$SITE" --no-sensitive
  setting SHOP_ID shop-main --no-sensitive
  setting SHOP_SLUG metsanilo --no-sensitive
  # As in the real shop.
  setting SHARED_SEASONS_ENFORCED true --no-sensitive
fi

say "Building and publishing the test site (a few minutes)..."
vercel deploy --prod --yes --build-env RELEASE_COMMIT_SHA="$SHA" --env RELEASE_COMMIT_SHA="$SHA"

say "Checking $SITE ..."
HEALTH=$(curl -sS "$SITE/api/health" || true)
printf '%s\n' "$HEALTH"
[[ "$HEALTH" == *'"status":"ok"'* && "$HEALTH" == *"\"commit\":\"$SHA\""* ]] ||
  stop "$SITE does not show the new version as healthy. See 'If something is wrong' in docs/engineering/test-site.md."
curl -sSI "$SITE/fi" | grep -qi '^x-robots-tag: *noindex' || stop "$SITE may be listed by search engines. Do not share it. Tell the developer."

say "Done. Shop: $SITE/fi   Admin: $SITE/admin"
