#!/usr/bin/env bash
# Blanket Run, Phase 1, pre-merge steps 1-3 for AWS CloudShell. No git clone needed.
#   Upload this file (CloudShell: Actions -> Upload file), then:  bash cloudshell-phase1.sh
# 1. Validates the IAM policies with IAM Access Analyzer (stops on any ERROR).
# 2. Runs deploy/bootstrap-aws.sh --keep-admin (boundary, CloudFormation exec role,
#    scoped deploy policy; AdministratorAccess stays attached for now).
# 3. Puts the permissions boundary on the live function role, then checks the API.
# Safe to re-run. Makes no change outside IAM.
set -euo pipefail
ACCOUNT=935824161374; REGION=ap-south-1; API=https://nfbl4hlxs9.execute-api.ap-south-1.amazonaws.com
export AWS_REGION=$REGION AWS_DEFAULT_REGION=$REGION
got=$(aws sts get-caller-identity --query Account --output text)
[ "$got" = "$ACCOUNT" ] || { echo "Wrong AWS account: $got (expected $ACCOUNT)"; exit 1; }
W=$(mktemp -d); mkdir -p "$W/deploy/iam"
cat > "$W/deploy/bootstrap-aws.sh" <<'BLANKET_EOF'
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
BLANKET_EOF
cat > "$W/deploy/iam/cfn-exec-policy.json" <<'BLANKET_EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ExpandTheSamTransform",
      "Effect": "Allow",
      "Action": "cloudformation:CreateChangeSet",
      "Resource": "arn:aws:cloudformation:REGION:aws:transform/Serverless-2016-10-31"
    },
    {
      "Sid": "Table",
      "Effect": "Allow",
      "Action": [
        "dynamodb:CreateTable", "dynamodb:DeleteTable", "dynamodb:DescribeTable", "dynamodb:UpdateTable",
        "dynamodb:DescribeTimeToLive", "dynamodb:UpdateTimeToLive", "dynamodb:DescribeContinuousBackups",
        "dynamodb:UpdateContinuousBackups", "dynamodb:TagResource", "dynamodb:UntagResource", "dynamodb:ListTagsOfResource"
      ],
      "Resource": "arn:aws:dynamodb:REGION:ACCOUNT_ID:table/blanket-run-*"
    },
    {
      "Sid": "Function",
      "Effect": "Allow",
      "Action": [
        "lambda:CreateFunction", "lambda:DeleteFunction", "lambda:GetFunction", "lambda:GetFunctionConfiguration",
        "lambda:UpdateFunctionCode", "lambda:UpdateFunctionConfiguration", "lambda:ListTags", "lambda:TagResource",
        "lambda:UntagResource", "lambda:AddPermission", "lambda:RemovePermission", "lambda:GetPolicy",
        "lambda:ListVersionsByFunction", "lambda:PublishVersion", "lambda:GetRuntimeManagementConfig",
        "lambda:PutFunctionConcurrency", "lambda:DeleteFunctionConcurrency"
      ],
      "Resource": "arn:aws:lambda:REGION:ACCOUNT_ID:function:blanket-run-*"
    },
    {
      "Sid": "ReadFunctionCodeArtifacts",
      "Effect": "Allow",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::aws-sam-cli-managed-default-samclisourcebucket-*/*"
    },
    {
      "Sid": "FunctionRoleOnlyWithTheBoundary",
      "Effect": "Allow",
      "Action": [
        "iam:CreateRole", "iam:PutRolePolicy", "iam:AttachRolePolicy", "iam:DetachRolePolicy",
        "iam:DeleteRolePolicy", "iam:PutRolePermissionsBoundary"
      ],
      "Resource": "arn:aws:iam::ACCOUNT_ID:role/blanket-run-*",
      "Condition": { "StringEquals": { "iam:PermissionsBoundary": "arn:aws:iam::ACCOUNT_ID:policy/blanket-run-function-boundary" } }
    },
    {
      "Sid": "FunctionRoleHousekeeping",
      "Effect": "Allow",
      "Action": [
        "iam:GetRole", "iam:DeleteRole", "iam:UpdateRole", "iam:TagRole", "iam:UntagRole", "iam:GetRolePolicy",
        "iam:ListRolePolicies", "iam:ListAttachedRolePolicies", "iam:UpdateAssumeRolePolicy"
      ],
      "Resource": "arn:aws:iam::ACCOUNT_ID:role/blanket-run-*"
    },
    {
      "Sid": "PassFunctionRoleToLambdaOnly",
      "Effect": "Allow",
      "Action": "iam:PassRole",
      "Resource": "arn:aws:iam::ACCOUNT_ID:role/blanket-run-*",
      "Condition": { "StringEquals": { "iam:PassedToService": "lambda.amazonaws.com" } }
    },
    {
      "Sid": "NeverRemoveTheBoundaryOrTouchThePipelineRoles",
      "Effect": "Deny",
      "Action": "iam:*",
      "Resource": [
        "arn:aws:iam::ACCOUNT_ID:role/blanket-run-cfn-exec",
        "arn:aws:iam::ACCOUNT_ID:role/blanket-run-github-deploy",
        "arn:aws:iam::ACCOUNT_ID:policy/blanket-run-function-boundary"
      ]
    },
    {
      "Sid": "NeverRemoveBoundaries",
      "Effect": "Deny",
      "Action": "iam:DeleteRolePermissionsBoundary",
      "Resource": "*"
    },
    {
      "Sid": "HttpApi",
      "Effect": "Allow",
      "Action": ["apigateway:GET", "apigateway:POST", "apigateway:PUT", "apigateway:PATCH", "apigateway:DELETE"],
      "Resource": ["arn:aws:apigateway:REGION::/apis", "arn:aws:apigateway:REGION::/apis/*", "arn:aws:apigateway:REGION::/tags/*"]
    },
    {
      "Sid": "Logs",
      "Effect": "Allow",
      "Action": [
        "logs:CreateLogGroup", "logs:DeleteLogGroup", "logs:PutRetentionPolicy", "logs:DeleteRetentionPolicy",
        "logs:TagResource", "logs:UntagResource", "logs:TagLogGroup", "logs:ListTagsForResource", "logs:ListTagsLogGroup"
      ],
      "Resource": "arn:aws:logs:REGION:ACCOUNT_ID:log-group:/aws/lambda/blanket-run-*"
    },
    {
      "Sid": "LogsDescribeHasNoResource",
      "Effect": "Allow",
      "Action": "logs:DescribeLogGroups",
      "Resource": "*"
    },
    {
      "Sid": "SiteBucket",
      "Effect": "Allow",
      "Action": [
        "s3:CreateBucket", "s3:DeleteBucket", "s3:GetBucketLocation", "s3:ListBucket",
        "s3:PutBucketPolicy", "s3:GetBucketPolicy", "s3:DeleteBucketPolicy",
        "s3:PutEncryptionConfiguration", "s3:GetEncryptionConfiguration",
        "s3:PutBucketPublicAccessBlock", "s3:GetBucketPublicAccessBlock",
        "s3:PutBucketTagging", "s3:GetBucketTagging", "s3:PutBucketOwnershipControls", "s3:GetBucketOwnershipControls"
      ],
      "Resource": "arn:aws:s3:::blanket-run-sitebucket-*"
    },
    {
      "Sid": "Cdn",
      "Effect": "Allow",
      "Action": [
        "cloudfront:CreateDistribution", "cloudfront:UpdateDistribution",
        "cloudfront:GetDistribution", "cloudfront:GetDistributionConfig", "cloudfront:DeleteDistribution",
        "cloudfront:TagResource", "cloudfront:UntagResource", "cloudfront:ListTagsForResource",
        "cloudfront:CreateOriginAccessControl", "cloudfront:GetOriginAccessControl", "cloudfront:GetOriginAccessControlConfig",
        "cloudfront:UpdateOriginAccessControl", "cloudfront:DeleteOriginAccessControl", "cloudfront:ListOriginAccessControls"
      ],
      "Resource": [
        "arn:aws:cloudfront::ACCOUNT_ID:distribution/*",
        "arn:aws:cloudfront::ACCOUNT_ID:origin-access-control/*"
      ]
    },
    {
      "Sid": "CoordinatorUserPool",
      "Effect": "Allow",
      "Action": [
        "cognito-idp:CreateUserPool", "cognito-idp:DescribeUserPool", "cognito-idp:UpdateUserPool", "cognito-idp:DeleteUserPool",
        "cognito-idp:AddCustomAttributes", "cognito-idp:SetUserPoolMfaConfig", "cognito-idp:GetUserPoolMfaConfig",
        "cognito-idp:CreateUserPoolClient", "cognito-idp:DescribeUserPoolClient", "cognito-idp:UpdateUserPoolClient", "cognito-idp:DeleteUserPoolClient",
        "cognito-idp:CreateUserPoolDomain", "cognito-idp:DescribeUserPoolDomain", "cognito-idp:UpdateUserPoolDomain", "cognito-idp:DeleteUserPoolDomain",
        "cognito-idp:CreateGroup", "cognito-idp:GetGroup", "cognito-idp:UpdateGroup", "cognito-idp:DeleteGroup",
        "cognito-idp:TagResource", "cognito-idp:UntagResource", "cognito-idp:ListTagsForResource"
      ],
      "Resource": "*",
      "Condition": { "StringEquals": { "aws:RequestedRegion": "REGION" } }
    }
  ]
}
BLANKET_EOF
cat > "$W/deploy/iam/cfn-exec-trust.json" <<'BLANKET_EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": { "Service": "cloudformation.amazonaws.com" },
      "Action": "sts:AssumeRole",
      "Condition": { "StringEquals": { "aws:SourceAccount": "ACCOUNT_ID" } }
    }
  ]
}
BLANKET_EOF
cat > "$W/deploy/iam/function-boundary-policy.json" <<'BLANKET_EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AppTableOnly",
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query",
        "dynamodb:Scan", "dynamodb:BatchGetItem", "dynamodb:BatchWriteItem", "dynamodb:ConditionCheckItem", "dynamodb:DescribeTable"
      ],
      "Resource": ["arn:aws:dynamodb:REGION:ACCOUNT_ID:table/blanket-run-*", "arn:aws:dynamodb:REGION:ACCOUNT_ID:table/blanket-run-*/index/*"]
    },
    {
      "Sid": "OwnLogs",
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:REGION:ACCOUNT_ID:log-group:/aws/lambda/blanket-run-*"
    },
    {
      "Sid": "Tracing",
      "Effect": "Allow",
      "Action": ["xray:PutTraceSegments", "xray:PutTelemetryRecords", "xray:GetSamplingRules", "xray:GetSamplingTargets", "xray:GetSamplingStatisticSummaries"],
      "Resource": "*"
    }
  ]
}
BLANKET_EOF
cat > "$W/deploy/iam/github-deploy-policy.json" <<'BLANKET_EOF'
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DriveOnlyThisAppsStacks",
      "Effect": "Allow",
      "Action": [
        "cloudformation:CreateChangeSet", "cloudformation:DescribeChangeSet", "cloudformation:ExecuteChangeSet",
        "cloudformation:DeleteChangeSet", "cloudformation:DescribeStacks", "cloudformation:DescribeStackEvents",
        "cloudformation:DescribeStackResource", "cloudformation:DescribeStackResources", "cloudformation:ListStackResources",
        "cloudformation:GetTemplate", "cloudformation:GetTemplateSummary"
      ],
      "Resource": [
        "arn:aws:cloudformation:REGION:ACCOUNT_ID:stack/blanket-run/*",
        "arn:aws:cloudformation:REGION:ACCOUNT_ID:stack/aws-sam-cli-managed-default/*"
      ]
    },
    {
      "Sid": "UseTheSamTransform",
      "Effect": "Allow",
      "Action": "cloudformation:CreateChangeSet",
      "Resource": "arn:aws:cloudformation:REGION:aws:transform/Serverless-2016-10-31"
    },
    {
      "Sid": "TemplateValidationHasNoResource",
      "Effect": "Allow",
      "Action": ["cloudformation:ValidateTemplate", "cloudformation:GetTemplateSummary"],
      "Resource": "*"
    },
    {
      "Sid": "HandResourceChangesToTheCloudFormationExecutionRole",
      "Effect": "Allow",
      "Action": ["iam:PassRole", "iam:GetRole"],
      "Resource": "arn:aws:iam::ACCOUNT_ID:role/blanket-run-cfn-exec",
      "Condition": { "StringEqualsIfExists": { "iam:PassedToService": "cloudformation.amazonaws.com" } }
    },
    {
      "Sid": "UploadBuildArtifacts",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:ListBucket", "s3:GetBucketLocation"],
      "Resource": [
        "arn:aws:s3:::aws-sam-cli-managed-default-samclisourcebucket-*",
        "arn:aws:s3:::aws-sam-cli-managed-default-samclisourcebucket-*/*"
      ]
    },
    {
      "Sid": "PublishTheWebApp",
      "Effect": "Allow",
      "Action": ["s3:ListBucket", "s3:GetBucketLocation", "s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": ["arn:aws:s3:::blanket-run-sitebucket-*", "arn:aws:s3:::blanket-run-sitebucket-*/*"]
    },
    {
      "Sid": "InvalidateTheCdn",
      "Effect": "Allow",
      "Action": ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"],
      "Resource": "arn:aws:cloudfront::ACCOUNT_ID:distribution/*"
    },
    {
      "Sid": "SeedDemoData",
      "Effect": "Allow",
      "Action": "lambda:InvokeFunction",
      "Resource": "arn:aws:lambda:REGION:ACCOUNT_ID:function:blanket-run-ApiFunction-*"
    }
  ]
}
BLANKET_EOF

echo "== 1/3 Validating policies with IAM Access Analyzer"
errors=0
for f in "$W"/deploy/iam/*-policy.json; do
  sed -e "s/ACCOUNT_ID/$ACCOUNT/g" -e "s/REGION/$REGION/g" "$f" > "$f.rendered"
  n=$(aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document "file://$f.rendered" \
      --query 'length(findings[?findingType==`ERROR`])' --output text)
  echo "   $(basename "$f"): $n error(s)"
  if [ "$n" != "0" ]; then
    aws accessanalyzer validate-policy --policy-type IDENTITY_POLICY --policy-document "file://$f.rendered" \
      --query 'findings[?findingType==`ERROR`].[issueCode,findingDetails]' --output text
    errors=1
  fi
done
[ "$errors" = 0 ] || { echo "STOP: policy errors above. Nothing was changed. Send this output to Claude."; exit 1; }

echo "== 2/3 Creating boundary, CloudFormation exec role, scoped deploy policy (admin kept)"
bash "$W/deploy/bootstrap-aws.sh" --keep-admin

echo "== 3/3 Boundary on the live function role"
FN_ROLE=$(aws cloudformation describe-stack-resource --stack-name blanket-run --logical-resource-id ApiFunctionRole \
  --query StackResourceDetail.PhysicalResourceId --output text)
aws iam put-role-permissions-boundary --role-name "$FN_ROLE" \
  --permissions-boundary "arn:aws:iam::$ACCOUNT:policy/blanket-run-function-boundary"
echo "   boundary set on $FN_ROLE; waiting 15s for IAM to propagate"
sleep 15
ok=0
for i in 1 2 3; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$API/state"); echo "   GET /state -> $code"
  [ "$code" = 200 ] && { ok=1; break; }; sleep 10
done
if [ "$ok" != 1 ]; then
  echo "API not healthy: removing the boundary again."
  aws iam delete-role-permissions-boundary --role-name "$FN_ROLE"
  echo "STOP: send this output to Claude."; exit 1
fi
echo
echo "ALL GOOD. Steps 1-3 done. Tell Claude: steps 1 to 3 done."
