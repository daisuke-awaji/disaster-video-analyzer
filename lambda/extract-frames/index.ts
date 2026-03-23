import { S3Client, GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { DynamoDBClient, PutItemCommand } from "@aws-sdk/client-dynamodb";
import { execSync } from "child_process";
import { readFileSync, readdirSync, mkdirSync, writeFileSync } from "fs";
import { Readable } from "stream";
import path from "path";

const s3 = new S3Client({});
const dynamo = new DynamoDBClient({});

const BUCKET_NAME = process.env.BUCKET_NAME!;
const TABLE_NAME = process.env.TABLE_NAME!;
const FRAME_INTERVAL = 10;

interface ExtractFramesEvent {
  bucket: string;
  key: string;
  videoId: string;
}

async function streamToBuffer(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

export const handler = async (event: ExtractFramesEvent) => {
  console.log("ExtractFrames event:", JSON.stringify(event));

  const { bucket, key, videoId } = event;
  const videoPath = `/tmp/video_${videoId}`;
  const framesDir = `/tmp/frames_${videoId}`;

  mkdirSync(framesDir, { recursive: true });

  // 1. Download video from S3
  console.log(`Downloading s3://${bucket}/${key}`);
  const getObj = await s3.send(
    new GetObjectCommand({ Bucket: bucket, Key: key })
  );
  const videoBuffer = await streamToBuffer(getObj.Body as Readable);
  writeFileSync(videoPath, videoBuffer);
  console.log(`Video downloaded: ${videoBuffer.length} bytes`);

  // 2. Get video metadata with ffprobe
  const ffprobePath = "/opt/bin/ffprobe";
  const probeResult = execSync(
    `${ffprobePath} -v quiet -print_format json -show_format -show_streams "${videoPath}"`,
    { encoding: "utf-8" }
  );
  const probeData = JSON.parse(probeResult);
  const duration = Math.floor(parseFloat(probeData.format.duration));
  const videoStream = probeData.streams.find(
    (s: any) => s.codec_type === "video"
  );
  const resolution = videoStream
    ? `${videoStream.width}x${videoStream.height}`
    : "unknown";

  console.log(`Video duration: ${duration}s, resolution: ${resolution}`);

  // 3. Extract frames at 10-second intervals
  const ffmpegPath = "/opt/bin/ffmpeg";
  execSync(
    `${ffmpegPath} -i "${videoPath}" -vf "fps=1/${FRAME_INTERVAL}" -q:v 2 "${framesDir}/frame_%05d.jpg" 2>&1`,
    { encoding: "utf-8" }
  );

  const frameFiles = readdirSync(framesDir)
    .filter((f) => f.endsWith(".jpg"))
    .sort();

  console.log(`Extracted ${frameFiles.length} frames`);

  // 4. Upload frames to S3
  const frames: Array<{
    videoId: string;
    bucket: string;
    frameS3Key: string;
    timestampSec: number;
    frameIndex: number;
  }> = [];

  for (let i = 0; i < frameFiles.length; i++) {
    const timestampSec = i * FRAME_INTERVAL;
    const frameS3Key = `frames/${videoId}/frame_${String(timestampSec).padStart(5, "0")}.jpg`;
    const frameBuffer = readFileSync(path.join(framesDir, frameFiles[i]));

    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET_NAME,
        Key: frameS3Key,
        Body: frameBuffer,
        ContentType: "image/jpeg",
      })
    );

    frames.push({
      videoId,
      bucket: BUCKET_NAME,
      frameS3Key,
      timestampSec,
      frameIndex: i,
    });
  }

  // 5. Create video metadata record in DynamoDB
  const now = new Date().toISOString();
  await dynamo.send(
    new PutItemCommand({
      TableName: TABLE_NAME,
      Item: {
        videoId: { S: videoId },
        itemType: { S: "META" },
        fileName: { S: key.split("/").pop() || key },
        s3Key: { S: key },
        s3Bucket: { S: bucket },
        duration: { N: String(duration) },
        resolution: { S: resolution },
        totalFrames: { N: String(frameFiles.length) },
        status: { S: "PROCESSING" },
        createdAt: { S: now },
      },
    })
  );

  console.log(`Created metadata record for videoId=${videoId}`);

  return {
    videoId,
    bucket: BUCKET_NAME,
    sourceKey: key,
    sourceBucket: bucket,
    duration,
    totalFrames: frameFiles.length,
    frames,
  };
};
