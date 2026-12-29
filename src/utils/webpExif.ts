// exifr understands TIFF but not the surrounding WebP container.
// Read only chunk headers and the EXIF slice of the already cached blob.
function header(blob: Blob, offset: number): Promise<DataView> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(new DataView(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob.slice(offset, offset + 12));
  });
}

export async function webpExif(blob: Blob): Promise<Blob | undefined> {
  if (blob.size < 12) return;
  const riff = await header(blob, 0);
  if (riff.getUint32(0) !== 0x52494646 || riff.getUint32(8) !== 0x57454250) return;
  const end = Math.min(blob.size, riff.getUint32(4, true) + 8);
  let offset = 12;
  for (let i = 0; i < 128 && offset + 8 <= end; i++) {
    const chunk = await header(blob, offset);
    const size = chunk.getUint32(4, true);
    const start = offset + 8;
    if (start + size > end) return;
    if (chunk.getUint32(0) === 0x45584946 && size >= 8) { // EXIF
      const prefix = chunk.getUint32(8) === 0x45786966 ? 6 : 0;
      return blob.slice(start + prefix, start + size);
    }
    offset = start + size + (size % 2);
  }
}
