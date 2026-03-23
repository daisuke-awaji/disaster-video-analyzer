import * as cdk from "aws-cdk-lib";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as dynamodb from "aws-cdk-lib/aws-dynamodb";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as nodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as sfn from "aws-cdk-lib/aws-stepfunctions";
import * as tasks from "aws-cdk-lib/aws-stepfunctions-tasks";
import * as iam from "aws-cdk-lib/aws-iam";
import * as logs from "aws-cdk-lib/aws-logs";
import { Construct } from "constructs";
import * as path from "path";

export class DisasterVideoAnalyzerStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ========================================
    // S3 Bucket - Videos + Frames
    // ========================================
    const bucket = new s3.Bucket(this, "VideoBucket", {
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // ========================================
    // DynamoDB Table
    // ========================================
    const table = new dynamodb.Table(this, "FrameAnalysisTable", {
      tableName: "DisasterVideoAnalysis",
      partitionKey: { name: "videoId", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "itemType", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    table.addGlobalSecondaryIndex({
      indexName: "LabelSearch",
      partitionKey: { name: "label", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "analyzedAt", type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    table.addGlobalSecondaryIndex({
      indexName: "SeveritySearch",
      partitionKey: { name: "severity", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "analyzedAt", type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ========================================
    // FFmpeg Lambda Layer
    // ========================================
    const ffmpegLayer = new lambda.LayerVersion(this, "FfmpegLayer", {
      code: lambda.Code.fromAsset(path.join(__dirname, "../layers/ffmpeg")),
      compatibleRuntimes: [lambda.Runtime.NODEJS_22_X],
      compatibleArchitectures: [lambda.Architecture.X86_64],
      description: "FFmpeg and FFprobe static binaries",
    });

    // ========================================
    // Lambda: ExtractFrames
    // ========================================
    const extractFramesFn = new nodejs.NodejsFunction(
      this,
      "ExtractFramesFn",
      {
        entry: path.join(__dirname, "../lambda/extract-frames/index.ts"),
        handler: "handler",
        runtime: lambda.Runtime.NODEJS_22_X,
        architecture: lambda.Architecture.X86_64,
        memorySize: 1024,
        timeout: cdk.Duration.minutes(5),
        ephemeralStorageSize: cdk.Size.mebibytes(2048),
        layers: [ffmpegLayer],
        environment: {
          BUCKET_NAME: bucket.bucketName,
          TABLE_NAME: table.tableName,
        },
        bundling: {
          externalModules: ["@aws-sdk/*"],
        },
      }
    );

    bucket.grantReadWrite(extractFramesFn);
    table.grantWriteData(extractFramesFn);

    // ========================================
    // Lambda: AnalyzeFrame
    // ========================================
    const analyzeFrameFn = new nodejs.NodejsFunction(this, "AnalyzeFrameFn", {
      entry: path.join(__dirname, "../lambda/analyze-frame/index.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.X86_64,
      memorySize: 512,
      timeout: cdk.Duration.seconds(90),
      environment: {
        BUCKET_NAME: bucket.bucketName,
        TABLE_NAME: table.tableName,
      },
      bundling: {
        externalModules: ["@aws-sdk/*"],
      },
    });

    bucket.grantRead(analyzeFrameFn);
    table.grantWriteData(analyzeFrameFn);
    analyzeFrameFn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["bedrock:InvokeModel"],
        resources: ["*"],
      })
    );

    // ========================================
    // Lambda: Finalize
    // ========================================
    const finalizeFn = new nodejs.NodejsFunction(this, "FinalizeFn", {
      entry: path.join(__dirname, "../lambda/finalize/index.ts"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.X86_64,
      memorySize: 128,
      timeout: cdk.Duration.seconds(30),
      environment: {
        TABLE_NAME: table.tableName,
      },
      bundling: {
        externalModules: ["@aws-sdk/*"],
      },
    });

    table.grantReadWriteData(finalizeFn);

    // ========================================
    // Step Functions Workflow
    // ========================================
    const extractFramesTask = new tasks.LambdaInvoke(
      this,
      "ExtractFramesTask",
      {
        lambdaFunction: extractFramesFn,
        outputPath: "$.Payload",
        retryOnServiceExceptions: true,
      }
    );

    const analyzeFrameTask = new tasks.LambdaInvoke(
      this,
      "AnalyzeFrameTask",
      {
        lambdaFunction: analyzeFrameFn,
        outputPath: "$.Payload",
        retryOnServiceExceptions: true,
      }
    );
    analyzeFrameTask.addRetry({
      errors: ["ThrottlingException", "TooManyRequestsException"],
      interval: cdk.Duration.seconds(5),
      maxAttempts: 3,
      backoffRate: 2,
    });

    const analyzeAllFrames = new sfn.Map(this, "AnalyzeAllFrames", {
      itemsPath: "$.frames",
      maxConcurrency: 10,
      resultPath: "$.analysisResults",
    });
    analyzeAllFrames.itemProcessor(analyzeFrameTask);

    const finalizeTask = new tasks.LambdaInvoke(this, "FinalizeTask", {
      lambdaFunction: finalizeFn,
      outputPath: "$.Payload",
      retryOnServiceExceptions: true,
    });

    const definition = extractFramesTask
      .next(analyzeAllFrames)
      .next(finalizeTask);

    const logGroup = new logs.LogGroup(this, "StateMachineLogGroup", {
      logGroupName: "/aws/stepfunctions/DisasterVideoAnalysis",
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      retention: logs.RetentionDays.ONE_WEEK,
    });

    const stateMachine = new sfn.StateMachine(
      this,
      "VideoAnalysisStateMachine",
      {
        stateMachineName: "DisasterVideoAnalysis",
        definitionBody: sfn.DefinitionBody.fromChainable(definition),
        timeout: cdk.Duration.minutes(30),
        logs: {
          destination: logGroup,
          level: sfn.LogLevel.ALL,
        },
      }
    );

    // ========================================
    // Outputs
    // ========================================
    new cdk.CfnOutput(this, "BucketName", {
      value: bucket.bucketName,
      description: "S3 bucket for videos and frames",
    });

    new cdk.CfnOutput(this, "TableName", {
      value: table.tableName,
      description: "DynamoDB table for analysis results",
    });

    new cdk.CfnOutput(this, "StateMachineArn", {
      value: stateMachine.stateMachineArn,
      description: "Step Functions state machine ARN",
    });
  }
}
