#!/bin/bash
set -e

# Search frames by severity level
# Usage: ./scripts/search-by-severity.sh <severity>

if [ $# -lt 1 ]; then
  echo "Usage: $0 <severity>"
  echo "  severity: normal | warning | critical"
  exit 1
fi

SEVERITY="$1"

echo "Searching for severity: $SEVERITY"
echo "========================================"

aws dynamodb query \
  --table-name DisasterVideoAnalysis \
  --index-name SeveritySearch \
  --key-condition-expression "severity = :s" \
  --expression-attribute-values "{\":s\":{\"S\":\"$SEVERITY\"}}" \
  --query 'Items[].{VideoId:originalVideoId.S,Timestamp:timestampSec.N,Label:label.S,Description:description.S}' \
  --output table
