#!/bin/bash
set -e

# Run video analysis pipeline
# Usage: ./scripts/run-analysis.sh <s3-bucket> <s3-key> <video-id>

if [ $# -lt 3 ]; then
  echo "Usage: $0 <s3-bucket> <s3-key> <video-id>"
  echo "Example: $0 my-bucket videos/river-cam.mp4 river-cam-2026-03-23"
  exit 1
fi

BUCKET="$1"
KEY="$2"
VIDEO_ID="$3"

STATE_MACHINE_ARN=$(aws cloudformation describe-stacks \
  --stack-name DisasterVideoAnalyzerStack \
  --query 'Stacks[0].Outputs[?OutputKey==`StateMachineArn`].OutputValue' \
  --output text)

echo "Starting analysis..."
echo "  Bucket: $BUCKET"
echo "  Key: $KEY"
echo "  Video ID: $VIDEO_ID"
echo "  State Machine: $STATE_MACHINE_ARN"

EXECUTION_ARN=$(aws stepfunctions start-execution \
  --state-machine-arn "$STATE_MACHINE_ARN" \
  --input "{\"bucket\":\"$BUCKET\",\"key\":\"$KEY\",\"videoId\":\"$VIDEO_ID\"}" \
  --query 'executionArn' \
  --output text)

echo ""
echo "Execution started: $EXECUTION_ARN"
echo ""
echo "Monitor progress:"
echo "  aws stepfunctions describe-execution --execution-arn $EXECUTION_ARN --query 'status'"
