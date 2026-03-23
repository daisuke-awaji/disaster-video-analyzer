#!/bin/bash
set -e

# Build FFmpeg Lambda Layer for x86_64
# Downloads a static FFmpeg build and packages it for Lambda

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR"

echo "Downloading static FFmpeg build for Linux x86_64..."

# Create the bin directory structure expected by Lambda layers
rm -rf bin
mkdir -p bin

# Download static ffmpeg and ffprobe from johnvansickle.com
FFMPEG_URL="https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-amd64-static.tar.xz"
curl -L "$FFMPEG_URL" -o ffmpeg.tar.xz

echo "Extracting..."
tar xf ffmpeg.tar.xz
FFMPEG_DIR=$(ls -d ffmpeg-*-amd64-static)

cp "$FFMPEG_DIR/ffmpeg" bin/ffmpeg
cp "$FFMPEG_DIR/ffprobe" bin/ffprobe
chmod +x bin/ffmpeg bin/ffprobe

# Clean up
rm -rf ffmpeg.tar.xz "$FFMPEG_DIR"

echo "FFmpeg layer built successfully!"
echo "Contents:"
ls -la bin/
echo ""
echo "ffmpeg version:"
./bin/ffmpeg -version 2>&1 | head -1
