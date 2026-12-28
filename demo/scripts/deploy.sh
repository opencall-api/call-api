#!/usr/bin/env bash
set -euo pipefail

# ============================================================================
# OpenCALL Demo — Full Deployment Script
# Deploys all 4 services to GCP project "opencall-api":
#   - opencall-api   → Cloud Run  (demo/api)
#   - opencall-app   → Cloud Run  (demo/app)
#   - opencall-web   → Firebase Hosting (site)
#   - opencall-agent → Firebase Hosting (demo/agents)
# ============================================================================

# ---------------------------------------------------------------------------
# Configuration — override via environment or .env file in demo/
# ---------------------------------------------------------------------------
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# Load .env if present (does not override existing env vars)
if [ -f "${REPO_ROOT}/.env" ]; then
  set -a
  source "${REPO_ROOT}/.env"
  set +a
fi

PROJECT_ID="${GCS_PROJECT_ID:-opencall-api}"
REGION="${CLOUD_RUN_REGION:-us-central1}"
GCS_BUCKET="${GCS_BUCKET:-opencall-demo-covers}"

# Fetch secrets from GCP Secret Manager if not already set
if [ -z "${ADMIN_SECRET:-}" ]; then
  echo "--- Fetching ADMIN_SECRET from Secret Manager ---"
  ADMIN_SECRET="$(gcloud secrets versions access latest \
    --secret=ADMIN_SECRET --project="${PROJECT_ID}")"
fi
if [ -z "${COOKIE_SECRET:-}" ]; then
  echo "--- Fetching COOKIE_SECRET from Secret Manager ---"
  COOKIE_SECRET="$(gcloud secrets versions access latest \
    --secret=COOKIE_SECRET --project="${PROJECT_ID}")"
fi

# Production URLs — custom domains, not *.run.app or *.web.app
API_URL="${API_URL:-https://api.opencall-api.com}"
APP_URL="${APP_URL:-https://demo.opencall-api.com}"
WWW_URL="${WWW_URL:-https://www.opencall-api.com}"
AGENTS_URL="${AGENTS_URL:-https://agents.opencall-api.com}"

echo "==> Project: ${PROJECT_ID}  Region: ${REGION}"
echo "==> Repo root: ${REPO_ROOT}"
echo "==> URLs: API=${API_URL} APP=${APP_URL} WWW=${WWW_URL} AGENTS=${AGENTS_URL}"
echo ""

# ---------------------------------------------------------------------------
# 1. Deploy API to Cloud Run
# ---------------------------------------------------------------------------
echo "--- Deploying API to Cloud Run ---"
gcloud run deploy opencall-api \
  --source "${REPO_ROOT}/api" \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --allow-unauthenticated \
  --port 8080 \
  --memory 256Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 3 \
  --set-env-vars "GCS_BUCKET=${GCS_BUCKET},GCS_PROJECT_ID=${PROJECT_ID},ADMIN_SECRET=${ADMIN_SECRET},APP_URL=${APP_URL}" \
  --quiet

echo "==> API deployed"
echo ""

# ---------------------------------------------------------------------------
# 2. Deploy App to Cloud Run
# ---------------------------------------------------------------------------
echo "--- Deploying App to Cloud Run ---"
gcloud run deploy opencall-app \
  --source "${REPO_ROOT}/app" \
  --project "${PROJECT_ID}" \
  --region "${REGION}" \
  --allow-unauthenticated \
  --port 8080 \
  --memory 256Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 3 \
  --set-env-vars "API_URL=${API_URL},COOKIE_SECRET=${COOKIE_SECRET},AGENTS_URL=${AGENTS_URL},WWW_URL=${WWW_URL}" \
  --quiet

echo "==> App deployed"
echo ""

# ---------------------------------------------------------------------------
# 3. Build static sites (template replacement → dist/)
# ---------------------------------------------------------------------------
echo "--- Building static sites ---"
SITE_ROOT="$(cd "${REPO_ROOT}/../site" && pwd)"
(cd "${SITE_ROOT}" && bun install --frozen-lockfile && APP_URL="${APP_URL}" API_URL="${API_URL}" bun run build)
API_URL="${API_URL}" bash "${REPO_ROOT}/agents/build.sh"
echo ""

# ---------------------------------------------------------------------------
# 4. Deploy both hosting sites from demo/ directory
# ---------------------------------------------------------------------------
echo "--- Deploying to Firebase Hosting ---"
cd "${REPO_ROOT}"
firebase deploy \
  --only hosting \
  --project "${PROJECT_ID}" \
  --non-interactive

echo ""

# ---------------------------------------------------------------------------
# Done
# ---------------------------------------------------------------------------
echo "============================================"
echo " Deployment complete!"
echo ""
echo "  API:     ${API_URL}"
echo "  App:     ${APP_URL}"
echo "  WWW:     ${WWW_URL}"
echo "  Agents:  ${AGENTS_URL}"
echo "============================================"
