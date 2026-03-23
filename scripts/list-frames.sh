#!/bin/bash
set -e

# List all analyzed frames for a video
# Usage: ./scripts/list-frames.sh <video-id>

if [ $# -lt 1 ]; then
  echo "Usage: $0 <video-id>"
  exit 1
fi

VIDEO_ID="$1"

echo "Frames for video: $VIDEO_ID"
echo "========================================"

aws dynamodb query \
  --table-name DisasterVideoAnalysis \
  --key-condition-expression "videoId = :v AND begins_with(itemType, :f)" \
  --expression-attribute-values "{\":v\":{\"S\":\"$VIDEO_ID\"},\":f\":{\"S\":\"FRAME#\"}}" \
  --query 'Items[].{Timestamp:timestampSec.N,Severity:severity.S,Labels:labels.SS,Description:description.S}' \
  --output table
