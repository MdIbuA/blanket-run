#!/usr/bin/env bash
# One-time setup. Paste into AWS CloudShell (the >_ icon in the AWS console top bar).
# Lets GitHub Actions in MdIbuA/blanket-run (main branch only) deploy this app,
# using short-lived OIDC credentials: no AWS access keys are stored anywhere.
set -euo pipefail
REPO="MdIbuA/blanket-run"
ROLE="blanket-run-github-deploy"
OWNER="${REPO%%/*}"; NAME="${REPO##*/}"
# GitHub's OIDC subject is either repo:owner/name:ref:... or, on accounts using
# immutable IDs, repo:owner@<id>/name@<id>:ref:... Both are accepted below.
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
PROVIDER="arn:aws:iam::${ACCOUNT}:oidc-provider/token.actions.githubusercontent.com"

aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER" >/dev/null 2>&1 ||
  aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com \
    --client-id-list sts.amazonaws.com \
    --thumbprint-list 6938fd4d98bab03faadb97b34396831e3780aea1 1c58a3a8518e8759bf075b76b750d4f2df264fcd >/dev/null
# An existing provider (e.g. from an earlier tutorial) may lack the audience GitHub's AWS action uses.
aws iam add-client-id-to-open-id-connect-provider --open-id-connect-provider-arn "$PROVIDER" --client-id sts.amazonaws.com 2>/dev/null || true

cat > /tmp/trust.json <<JSON
{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Federated":"${PROVIDER}"},
"Action":"sts:AssumeRoleWithWebIdentity","Condition":{
"StringEquals":{"token.actions.githubusercontent.com:aud":"sts.amazonaws.com"},
"StringLike":{"token.actions.githubusercontent.com:sub":["repo:${OWNER}/${NAME}:ref:refs/heads/main","repo:${OWNER}@*/${NAME}@*:ref:refs/heads/main"]}}}]}
JSON
aws iam get-role --role-name "$ROLE" >/dev/null 2>&1 &&
  aws iam update-assume-role-policy --role-name "$ROLE" --policy-document file:///tmp/trust.json ||
  aws iam create-role --role-name "$ROLE" --assume-role-policy-document file:///tmp/trust.json \
    --description "GitHub Actions deploy for ${REPO}" >/dev/null
# Broad for a hackathon account; trust is pinned to this repo's main branch only.
aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
echo
echo "Done. Your AWS account ID is: ${ACCOUNT}"
