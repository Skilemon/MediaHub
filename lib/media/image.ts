import { stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { isRawExtension } from "./kind";
import { runCommandToFile } from "./exec";

export type ImageArtifacts = {
  width: number;
  height: number;
  inputPath: string;
};

async function extractRawPreview(
  sourcePath: string,
  workDir: string,
): Promise<string> {
  const preview = join(workDir, "raw-preview.jpg");
  try {
    await runCommandToFile(
      "exiftool",
      ["-b", "-PreviewImage", sourcePath],
      preview,
      { timeoutMs: 60_000 },
    );
    const info = await stat(preview);
    if (info.size > 4096) return preview;
  } catch {
    // fall through to dcraw
  }

  const dcraw = join(workDir, "raw-dcraw.jpg");
  await runCommandToFile(
    "dcraw_emu",
    ["-c", "-w", "-q", "3", sourcePath],
    dcraw,
    { timeoutMs: 180_000 },
  );
  const info = await stat(dcraw);
  if (info.size <= 1024) {
    throw new Error("无法解码 RAW 预览图");
  }
  return dcraw;
}

export async function prepareImageArtifacts(options: {
  sourcePath: string;
  ext: string;
  workDir: string;
  displayPath: string;
  thumbPath: string;
  analysisPath: string;
  imageMaxEdge: number;
  jpegQuality: number;
}): Promise<ImageArtifacts> {
  let inputPath = options.sourcePath;
  if (isRawExtension(options.ext.replace(/^\./, ""))) {
    inputPath = await extractRawPreview(options.sourcePath, options.workDir);
  }

  const base = sharp(inputPath, { limitInputPixels: 1_000_000_000 }).rotate();

  const display = await base
    .clone()
    .resize({
      width: 2560,
      height: 2560,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 82 })
    .toBuffer({ resolveWithObject: true });
  await writeFile(options.displayPath, display.data);

  const thumb = await base
    .clone()
    .resize({ width: 480, height: 480, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 78 })
    .toBuffer();
  await writeFile(options.thumbPath, thumb);

  const analysis = await base
    .clone()
    .resize({
      width: options.imageMaxEdge,
      height: options.imageMaxEdge,
      fit: "inside",
      withoutEnlargement: true,
    })
    .jpeg({ quality: options.jpegQuality, mozjpeg: true })
    .toBuffer();
  await writeFile(options.analysisPath, analysis);

  return {
    width: display.info.width,
    height: display.info.height,
    inputPath,
  };
}
