import { Buffer } from 'buffer';
import { unzipSync } from 'fflate';
import type { PrinterStatus } from './types';
import { MAX_PREVIEW_ARCHIVE_BYTES } from './ftps';

const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;

export function previewPaths(status: PrinterStatus): string[] {
  const file = status.gcodeFile?.split('/').pop();
  const name = file?.toLowerCase().endsWith('.3mf')
    ? file
    : status.jobName
      ? `${status.jobName.replace(/(?:\.gcode)?\.3mf$/i, '')}.gcode.3mf`
      : undefined;
  if (!name || name.length > 1024 || /[\/\\\r\n\0]/.test(name) || name.startsWith('.')) return [];
  const names = [name];
  if (!file?.toLowerCase().endsWith('.3mf')) names.push(name.replace(/\.gcode\.3mf$/i, '.3mf'));
  const paths = names.flatMap((candidate) =>
    ['/', '/cache/', '/model/'].map((dir) => `${dir}${candidate}`),
  );
  if (
    file?.toLowerCase().endsWith('.3mf') &&
    status.gcodeFile?.startsWith('/') &&
    !/[\\\r\n\0]/.test(status.gcodeFile) &&
    !status.gcodeFile.split('/').some((part) => part === '..' || part === '.')
  )
    paths.unshift(status.gcodeFile);
  return [...new Set(paths)];
}

/** Extract only the reported plate, or a sole plate when no index is reported. */
export function extractPreview(archive: Uint8Array, gcodeFile?: string): string | undefined {
  if (archive.length > MAX_PREVIEW_ARCHIVE_BYTES) return undefined;
  const plate = /(?:^|\/)plate_(\d+)\.gcode$/i.exec(gcodeFile ?? '')?.[1];
  let thumbnailCount = 0;
  let selectedCount = 0;
  try {
    const entries = unzipSync(archive, {
      filter: (entry) => {
        if (!/^Metadata\/plate_\d+\.png$/.test(entry.name)) return false;
        thumbnailCount++;
        if (plate && entry.name !== `Metadata/plate_${plate}.png`) return false;
        selectedCount++;
        return (
          selectedCount === 1 &&
          entry.originalSize > 0 &&
          entry.originalSize <= MAX_THUMBNAIL_BYTES &&
          entry.size <= MAX_THUMBNAIL_BYTES
        );
      },
    });
    if ((!plate && thumbnailCount !== 1) || selectedCount !== 1) return undefined;
    const images = Object.values(entries);
    if (images.length !== 1) return undefined;
    const png = Buffer.from(images[0]);
    if (
      png.length < 24 ||
      png.length > MAX_THUMBNAIL_BYTES ||
      png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
      png.subarray(12, 16).toString('ascii') !== 'IHDR'
    )
      return undefined;
    const width = png.readUInt32BE(16);
    const height = png.readUInt32BE(20);
    if (!width || !height || width > 2048 || height > 2048) return undefined;
    return `data:image/png;base64,${png.toString('base64')}`;
  } catch {
    return undefined;
  }
}
