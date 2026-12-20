#!/usr/bin/env bash
# One-time setup. Run in AWS CloudShell (the >_ icon in the AWS console top bar)
# from a checkout of this repo:  bash deploy/bootstrap-aws.sh [--keep-admin]
# Lets GitHub Actions in MdIbuA/blanket-run (main branch only) deploy this app,
# using short-lived OIDC credentials: no AWS access keys are stored anywhere.
#
# Least privilege (see deploy/iam/ and docs/SECURITY.md):
#   blanket-run-github-deploy   OIDC role: may only drive the blanket-run stack,
#                               upload artifacts/site files, invalidate the CDN,
#                               invoke the function for seeding.
#   blanket-run-cfn-exec        CloudFormation execution role: creates the app's
#                               resources, scoped to blanket-run-* names; may only
#                               create IAM roles that carry the boundary below.
#   blanket-run-function-boundary  ceiling for the Lambda's role.
# --keep-admin leaves AdministratorAccess attached (use for the first deploy of
# the new workflow, then run again without it). Idempotent.
set -euo pipefail
KEEP_ADMIN=false; [ "${1:-}" = "--keep-admin" ] && KEEP_ADMIN=true
HERE="$(cd "$(dirname "$0")" && pwd)"
REGION="${AWS_REGION:-ap-south-1}"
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
render() { sed -e "s/ACCOUNT_ID/${ACCOUNT}/g" -e "s/REGION/${REGION}/g" "$HERE/iam/$1"; }

# Permissions boundary for the function role (create, or add a new default version).
BOUNDARY_ARN="arn:aws:iam::${ACCOUNT}:policy/blanket-run-function-boundary"
render function-boundary-policy.json > /tmp/boundary.json
if aws iam get-policy --policy-arn "$BOUNDARY_ARN" >/dev/null 2>&1; then
  # IAM keeps at most 5 versions: drop the oldest non-default one first.
  old=$(aws iam list-policy-versions --policy-arn "$BOUNDARY_ARN" --query 'Versions[?!IsDefaultVersion].VersionId' --output text | awk '{print $NF}')
  [ "$(aws iam list-policy-versions --policy-arn "$BOUNDARY_ARN" --query 'length(Versions)')" -ge 5 ] && aws iam delete-policy-version --policy-arn "$BOUNDARY_ARN" --version-id "$old"
  aws iam create-policy-version --policy-arn "$BOUNDARY_ARN" --policy-document file:///tmp/boundary.json --set-as-default >/dev/null
else
  aws iam create-policy --policy-name blanket-run-function-boundary --policy-document file:///tmp/boundary.json >/dev/null
fi

# CloudFormation execution role.
render cfn-exec-trust.json > /tmp/cfn-trust.json
render cfn-exec-policy.json > /tmp/cfn-exec.json
aws iam get-role --role-name blanket-run-cfn-exec >/dev/null 2>&1 &&
  aws iam update-assume-role-policy --role-name blanket-run-cfn-exec --policy-document file:///tmp/cfn-trust.json ||
  aws iam create-role --role-name blanket-run-cfn-exec --assume-role-policy-document file:///tmp/cfn-trust.json \
    --description "CloudFormation execution role for the blanket-run stack" >/dev/null
aws iam put-role-policy --role-name blanket-run-cfn-exec --policy-name blanket-run-cfn-exec --policy-document file:///tmp/cfn-exec.json

# Scoped permissions for the GitHub OIDC role.
render github-deploy-policy.json > /tmp/gh-deploy.json
aws iam put-role-policy --role-name "$ROLE" --policy-name blanket-run-deploy --policy-document file:///tmp/gh-deploy.json

if $KEEP_ADMIN; then
  aws iam attach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
  echo "AdministratorAccess kept on ${ROLE} (--keep-admin). Run again without it after a green deploy."
else
  aws iam detach-role-policy --role-name "$ROLE" --policy-arn arn:aws:iam::aws:policy/AdministratorAccess 2>/dev/null || true
  echo "AdministratorAccess detached from ${ROLE}; it now has only the scoped blanket-run-deploy policy."
fi
echo
echo "Done. Your AWS account ID is: ${ACCOUNT}"
