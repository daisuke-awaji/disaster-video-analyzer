import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { DynamoDBClient, PutItemCommand } from "@aws-sdk/client-dynamodb";
import { Readable } from "stream";

const s3 = new S3Client({});
const bedrock = new BedrockRuntimeClient({ region: "us-east-1" });
const dynamo = new DynamoDBClient({});

const TABLE_NAME = process.env.TABLE_NAME!;
const MODEL_ID = "us.anthropic.claude-sonnet-4-20250514-v1:0";

const SYSTEM_PROMPT = `あなたは防災専門のAI画像分析官です。
災害現場や防災カメラの映像フレームを分析し、状況を正確に報告してください。

以下のJSON形式で回答してください。JSON以外は出力しないでください。

{
  "description": "画像の状況を具体的に描写（日本語、100-200文字）",
  "labels": ["該当するラベルを選択"],
  "severity": "normal または warning または critical",
  "detectedObjects": ["検出された物体"],
  "confidence": 0.0〜1.0
}

■ ラベル一覧（該当するものを全て選択）:
河川氾濫 / 河川増水 / 河川通常 / 濁流
山火事 / 煙検知 / 延焼
土砂崩れ / 地滑り / 崖崩れ
建物倒壊 / 建物損傷
浸水 / 冠水 / 道路冠水
道路寸断 / 道路陥没
降雨 / 降雪 / 強風
避難者 / 救助活動
通常 / 異常なし

■ severity 判定基準:
- normal: 異常なし、平常時の状態
- warning: 注意が必要な変化あり（水位上昇、煙の発生等）
- critical: 災害発生中、緊急対応が必要`;

interface AnalyzeFrameEvent {
  videoId: string;
  bucket: string;
  frameS3Key: string;
  timestampSec: number;
  frameIndex: number;
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export const handler = async (event: AnalyzeFrameEvent) => {
  console.log("AnalyzeFrame event:", JSON.stringify(event));

  const { videoId, bucket, frameS3Key, timestampSec } = event;

  // 1. Download frame from S3
  const getObj = await s3.send(
    new GetObjectCommand({ Bucket: bucket, Key: frameS3Key })
  );
  const frameBuffer = await streamToBuffer(getObj.Body as Readable);
  const base64Image = frameBuffer.toString("base64");

  console.log(
    `Frame downloaded: ${frameS3Key} (${frameBuffer.length} bytes)`
  );

  // 2. Call Bedrock Claude Vision via Converse API
  const response = await bedrock.send(
    new ConverseCommand({
      modelId: MODEL_ID,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [
        {
          role: "user",
          content: [
            {
              image: {
                format: "jpeg",
                source: { bytes: frameBuffer },
              },
            },
            {
              text: "この画像を分析してください。",
            },
          ],
        },
      ],
      inferenceConfig: {
        maxTokens: 1024,
        temperature: 0.1,
      },
    })
  );

  // 3. Parse response
  const outputText =
    response.output?.message?.content?.[0]?.text || "{}";
  console.log("Claude response:", outputText);

  let analysis: {
    description: string;
    labels: string[];
    severity: string;
    detectedObjects: string[];
    confidence: number;
  };

  try {
    const jsonMatch = outputText.match(/\{[\s\S]*\}/);
    analysis = JSON.parse(jsonMatch ? jsonMatch[0] : outputText);
  } catch (e) {
    console.error("Failed to parse Claude response:", e);
    analysis = {
      description: outputText.slice(0, 200),
      labels: ["解析エラー"],
      severity: "normal",
      detectedObjects: [],
      confidence: 0,
    };
  }

  const now = new Date().toISOString();
  const timestampPadded = String(timestampSec).padStart(5, "0");

  // 4. Save frame analysis record
  await dynamo.send(
    new PutItemCommand({
      TableName: TABLE_NAME,
      Item: {
        videoId: { S: videoId },
        itemType: { S: `FRAME#${timestampPadded}` },
        timestampSec: { N: String(timestampSec) },
        frameS3Key: { S: frameS3Key },
        description: { S: analysis.description },
        labels: { SS: analysis.labels.length > 0 ? analysis.labels : ["不明"] },
        severity: { S: analysis.severity || "normal" },
        detectedObjects: {
          SS:
            analysis.detectedObjects.length > 0
              ? analysis.detectedObjects
              : ["なし"],
        },
        confidence: { N: String(analysis.confidence || 0) },
        analyzedAt: { S: now },
      },
    })
  );

  // 5. Save label index records (one per label for GSI search)
  for (const label of analysis.labels) {
    await dynamo.send(
      new PutItemCommand({
        TableName: TABLE_NAME,
        Item: {
          videoId: { S: `${videoId}#FRAME#${timestampPadded}` },
          itemType: { S: `LABEL#${label}` },
          label: { S: label },
          originalVideoId: { S: videoId },
          timestampSec: { N: String(timestampSec) },
          severity: { S: analysis.severity || "normal" },
          description: { S: analysis.description },
          frameS3Key: { S: frameS3Key },
          analyzedAt: { S: now },
        },
      })
    );
  }

  console.log(
    `Saved analysis for ${videoId} frame@${timestampSec}s: labels=[${analysis.labels}], severity=${analysis.severity}`
  );

  return {
    videoId,
    timestampSec,
    labels: analysis.labels,
    severity: analysis.severity,
    description: analysis.description,
  };
};
