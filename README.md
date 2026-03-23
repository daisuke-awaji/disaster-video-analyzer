# Disaster Video Analyzer

AI-powered disaster video analysis pipeline using Amazon Bedrock Claude Vision.

Extracts frames from disaster-related videos (river flooding, wildfires, landslides, etc.) at 10-second intervals, generates scene descriptions and labels using Claude's vision capabilities, and stores results in DynamoDB for searchable retrieval.

## Architecture

```
[S3: Source Video] → [Step Functions Workflow]
                          │
                          ├─ 1. ExtractFrames (Lambda + FFmpeg)
                          │     └─ Extract JPEG frames every 10s → S3
                          │
                          ├─ 2. Map (Parallel × N frames)
                          │     └─ AnalyzeFrame (Lambda + Bedrock Claude Vision)
                          │           └─ Generate description + labels → DynamoDB
                          │
                          └─ 3. Finalize (Lambda)
                                └─ Update video status to COMPLETED
```

## Prerequisites

- AWS CLI configured with appropriate credentials
- Node.js 22+
- AWS CDK CLI (`npm install -g aws-cdk`)
- Amazon Bedrock access enabled for Claude Sonnet in us-east-1

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Build FFmpeg Lambda Layer

```bash
cd layers/ffmpeg
bash build.sh
cd ../..
```

### 3. Deploy

```bash
npx cdk bootstrap  # First time only
npx cdk deploy
```

Note the outputs:
- `BucketName` - S3 bucket for videos and frames
- `TableName` - DynamoDB table name
- `StateMachineArn` - Step Functions ARN

## Usage

### 1. Upload a video to S3

```bash
BUCKET=$(aws cloudformation describe-stacks \
  --stack-name DisasterVideoAnalyzerStack \
  --query 'Stacks[0].Outputs[?OutputKey==`BucketName`].OutputValue' \
  --output text)

aws s3 cp your-video.mp4 s3://$BUCKET/videos/your-video.mp4
```

### 2. Run analysis

```bash
./scripts/run-analysis.sh $BUCKET videos/your-video.mp4 your-video-id
```

Or directly:

```bash
STATE_MACHINE_ARN=$(aws cloudformation describe-stacks \
  --stack-name DisasterVideoAnalyzerStack \
  --query 'Stacks[0].Outputs[?OutputKey==`StateMachineArn`].OutputValue' \
  --output text)

aws stepfunctions start-execution \
  --state-machine-arn $STATE_MACHINE_ARN \
  --input '{"bucket":"BUCKET_NAME","key":"videos/your-video.mp4","videoId":"your-video-id"}'
```

### 3. Search results

**Search by label:**
```bash
./scripts/search-by-label.sh 河川氾濫
./scripts/search-by-label.sh 山火事
```

**Search by severity:**
```bash
./scripts/search-by-severity.sh critical
./scripts/search-by-severity.sh warning
```

**List all frames for a video:**
```bash
./scripts/list-frames.sh your-video-id
```

## Available Labels

| Category | Labels |
|----------|--------|
| River | 河川氾濫 / 河川増水 / 河川通常 / 濁流 |
| Fire | 山火事 / 煙検知 / 延焼 |
| Landslide | 土砂崩れ / 地滑り / 崖崩れ |
| Building | 建物倒壊 / 建物損傷 |
| Flooding | 浸水 / 冠水 / 道路冠水 |
| Road | 道路寸断 / 道路陥没 |
| Weather | 降雨 / 降雪 / 強風 |
| People | 避難者 / 救助活動 |
| Normal | 通常 / 異常なし |

## Severity Levels

- **normal**: No abnormality
- **warning**: Notable changes requiring attention
- **critical**: Disaster in progress, emergency response needed

## Cost Estimate (Per Execution)

| Service | Cost |
|---------|------|
| S3 | < $0.03 |
| Lambda | < $0.01 |
| Bedrock Claude Sonnet (~30 frames) | ~$0.15-0.30 |
| DynamoDB | < $0.01 |
| Step Functions | < $0.01 |
| **Total** | **< $0.50** |

## Clean Up

```bash
npx cdk destroy
```

## Tech Stack

- AWS CDK (TypeScript)
- AWS Lambda (Node.js 22.x)
- Amazon Bedrock (Claude Sonnet - Converse API)
- AWS Step Functions
- Amazon DynamoDB
- Amazon S3
- FFmpeg (Lambda Layer)

