import {
  DynamoDBClient,
  UpdateItemCommand,
  QueryCommand,
} from "@aws-sdk/client-dynamodb";

const dynamo = new DynamoDBClient({});
const TABLE_NAME = process.env.TABLE_NAME!;

interface FinalizeEvent {
  videoId: string;
  totalFrames: number;
  analysisResults: Array<{
    videoId: string;
    timestampSec: number;
    labels: string[];
    severity: string;
    description: string;
  }>;
}

export const handler = async (event: FinalizeEvent) => {
  console.log("Finalize event:", JSON.stringify(event));

  const { videoId, analysisResults } = event;

  // Aggregate results
  const allLabels = new Set<string>();
  let maxSeverity = "normal";
  const severityOrder: Record<string, number> = {
    normal: 0,
    warning: 1,
    critical: 2,
  };

  for (const result of analysisResults) {
    if (result.labels) {
      result.labels.forEach((l) => allLabels.add(l));
    }
    if (
      result.severity &&
      severityOrder[result.severity] > severityOrder[maxSeverity]
    ) {
      maxSeverity = result.severity;
    }
  }

  const now = new Date().toISOString();

  // Update video metadata status to COMPLETED
  await dynamo.send(
    new UpdateItemCommand({
      TableName: TABLE_NAME,
      Key: {
        videoId: { S: videoId },
        itemType: { S: "META" },
      },
      UpdateExpression:
        "SET #status = :status, completedAt = :completedAt, allLabels = :labels, maxSeverity = :severity, analyzedFrames = :frames",
      ExpressionAttributeNames: {
        "#status": "status",
      },
      ExpressionAttributeValues: {
        ":status": { S: "COMPLETED" },
        ":completedAt": { S: now },
        ":labels": {
          SS: allLabels.size > 0 ? Array.from(allLabels) : ["なし"],
        },
        ":severity": { S: maxSeverity },
        ":frames": { N: String(analysisResults.length) },
      },
    })
  );

  console.log(
    `Finalized videoId=${videoId}: status=COMPLETED, labels=[${Array.from(allLabels)}], maxSeverity=${maxSeverity}`
  );

  return {
    videoId,
    status: "COMPLETED",
    analyzedFrames: analysisResults.length,
    allLabels: Array.from(allLabels),
    maxSeverity,
    completedAt: now,
  };
};
