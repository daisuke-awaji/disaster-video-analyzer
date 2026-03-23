#!/bin/bash
set -e

# Search frames by label
# Usage: ./scripts/search-by-label.sh <label>

if [ $# -lt 1 ]; then
  echo "Usage: $0 <label>"
  echo ""
  echo "Available labels:"
  echo "  河川氾濫 / 河川増水 / 河川通常 / 濁流"
  echo "  山火事 / 煙検知 / 延焼"
  echo "  土砂崩れ / 地滑り / 崖崩れ"
  echo "  建物倒壊 / 建物損傷"
  echo "  浸水 / 冠水 / 道路冠水"
  echo "  道路寸断 / 道路陥没"
  echo "  降雨 / 降雪 / 強風"
  echo "  避難者 / 救助活動"
  echo "  通常 / 異常なし"
  exit 1
fi

LABEL="$1"

echo "Searching for label: $LABEL"
echo "========================================"

aws dynamodb query \
  --table-name DisasterVideoAnalysis \
  --index-name LabelSearch \
  --key-condition-expression "label = :l" \
  --expression-attribute-values "{\":l\":{\"S\":\"$LABEL\"}}" \
  --query 'Items[].{VideoId:originalVideoId.S,Timestamp:timestampSec.N,Severity:severity.S,Description:description.S,Frame:frameS3Key.S}' \
  --output table
