const ZIP_LOCAL_FILE_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_STREAM_CHUNK_BYTES = 256 * 1024;
const ZIP_MAX_EOCD_SEARCH = 65558;

function yieldToMainThread(): Promise<void> {
  return new Promise(resolve => {
    if (typeof window !== 'undefined' && typeof window.setTimeout === 'function') {
      window.setTimeout(resolve, 0);
      return;
    }
    setTimeout(resolve, 0);
  });
}

function normalizeArchiveEntryName(name: string) {
  return String(name || '')
    .replace(/\\/gu, '/')
    .replace(/^\/+/u, '');
}

export async function isZipBlob(file: Blob): Promise<boolean> {
  if (file.size < 4) return false;
  const header = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  return header[0] === 0x50 && header[1] === 0x4b && header[2] === 0x03 && header[3] === 0x04;
}

export interface StreamingZipBuilder {
  addFile: (name: string, bytes: Uint8Array, options?: { compress?: boolean }) => Promise<void>;
  finish: () => Promise<Blob>;
}

/**
 * 逐文件流式构建 ZIP：每次只处理单个文件切片，压缩输出分块写入 BlobPart[]，
 * 避免在手机 WebView 里拼出几百 MB 的巨型字符串或整包内存缓冲导致 OOM 闪退。
 */
export async function createStreamingZipBuilder(): Promise<StreamingZipBuilder> {
  const { Zip, ZipDeflate, ZipPassThrough } = await import('fflate');
  const chunks: BlobPart[] = [];
  let streamError: unknown = null;
  let resolveDone!: () => void;
  let rejectDone!: (error: unknown) => void;
  const donePromise = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });

  const zipper = new Zip((error, data, final) => {
    if (error) {
      streamError = error;
      rejectDone(error);
      return;
    }
    if (data && data.byteLength > 0) {
      // 复制独立片段，避免 fflate 复用内部缓冲导致 Blob 内容被覆盖。
      chunks.push(data.slice());
    }
    if (final) resolveDone();
  });

  async function addFile(name: string, bytes: Uint8Array, options?: { compress?: boolean }) {
    if (streamError) throw streamError;
    const entryName = normalizeArchiveEntryName(name);
    if (!entryName) throw new Error('压缩包内文件路径为空');
    const shouldCompress = options?.compress !== false && bytes.byteLength > 128;
    const entry = shouldCompress ? new ZipDeflate(entryName, { level: 3 }) : new ZipPassThrough(entryName);
    zipper.add(entry);

    if (bytes.byteLength === 0) {
      entry.push(new Uint8Array(0), true);
      return;
    }

    for (let offset = 0; offset < bytes.byteLength; offset += ZIP_STREAM_CHUNK_BYTES) {
      if (streamError) throw streamError;
      const end = Math.min(offset + ZIP_STREAM_CHUNK_BYTES, bytes.byteLength);
      const isLast = end >= bytes.byteLength;
      entry.push(bytes.subarray(offset, end), isLast);
      if (!isLast) await yieldToMainThread();
    }
  }

  async function finish(): Promise<Blob> {
    if (streamError) throw streamError;
    zipper.end();
    await donePromise;
    return new Blob(chunks, { type: 'application/zip' });
  }

  return { addFile, finish };
}

export interface LazyZipEntry {
  compressedSize: number;
  compressionMethod: number;
  localHeaderOffset: number;
  name: string;
  uncompressedSize: number;
}

export interface LazyZipArchive {
  getEntry: (name: string) => LazyZipEntry | undefined;
  has: (name: string) => boolean;
  listNames: () => string[];
  readEntryBytes: (name: string) => Promise<Uint8Array>;
  readEntryJson: <T = unknown>(name: string) => Promise<T>;
  readEntryText: (name: string) => Promise<string>;
}

/**
 * 按需读取 ZIP：初始化时只读取末尾几十 KB 的中央目录（Central Directory），
 * 导入时按需用 Blob.slice 逐个解压单个文件，绝不一次性把整包解压进内存。
 */
export async function openLazyZipArchive(file: Blob): Promise<LazyZipArchive> {
  if (file.size < 22) throw new Error('ZIP 文件不完整或已损坏');
  const tailStart = Math.max(0, file.size - ZIP_MAX_EOCD_SEARCH);
  const tailBytes = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer());
  const tailView = new DataView(tailBytes.buffer, tailBytes.byteOffset, tailBytes.byteLength);

  let eocdOffset = -1;
  for (let index = tailBytes.byteLength - 22; index >= 0; index -= 1) {
    if (tailView.getUint32(index, true) === ZIP_EOCD_SIG) {
      const commentLen = tailView.getUint16(index + 20, true);
      if (index + 22 + commentLen === tailBytes.byteLength) {
        eocdOffset = index;
        break;
      }
    }
  }
  if (eocdOffset < 0) throw new Error('不是有效的 ZIP 备份文件（未找到中央目录）');

  const cdSize = tailView.getUint32(eocdOffset + 12, true);
  const cdOffset = tailView.getUint32(eocdOffset + 16, true);
  if (cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error('暂不支持超过 4 GB 的 ZIP64 压缩包');
  }
  if (cdOffset + cdSize > file.size) {
    throw new Error('ZIP 备份文件目录越界，可能下载不完整');
  }

  const cdBytes = new Uint8Array(await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const cdView = new DataView(cdBytes.buffer, cdBytes.byteOffset, cdBytes.byteLength);
  const decoder = new TextDecoder('utf-8');
  const entries = new Map<string, LazyZipEntry>();

  let cursor = 0;
  while (cursor + 46 <= cdBytes.byteLength) {
    if (cdView.getUint32(cursor, true) !== ZIP_CENTRAL_DIR_HEADER_SIG) break;
    const compressionMethod = cdView.getUint16(cursor + 10, true);
    const compressedSize = cdView.getUint32(cursor + 20, true);
    const uncompressedSize = cdView.getUint32(cursor + 24, true);
    const nameLen = cdView.getUint16(cursor + 28, true);
    const extraLen = cdView.getUint16(cursor + 30, true);
    const commentLen = cdView.getUint16(cursor + 32, true);
    const localHeaderOffset = cdView.getUint32(cursor + 42, true);
    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > cdBytes.byteLength) throw new Error('ZIP 中央目录文件名越界');
    const name = normalizeArchiveEntryName(decoder.decode(cdBytes.subarray(cursor + 46, nameEnd)));
    if (name && !name.endsWith('/')) {
      entries.set(name, {
        compressedSize,
        compressionMethod,
        localHeaderOffset,
        name,
        uncompressedSize,
      });
    }
    cursor = nameEnd + extraLen + commentLen;
  }

  let cachedInflateSync: ((data: Uint8Array) => Uint8Array) | null = null;

  async function readEntryBytes(name: string): Promise<Uint8Array> {
    const normalized = normalizeArchiveEntryName(name);
    const entry = entries.get(normalized);
    if (!entry) throw new Error(`ZIP 备份中缺少文件：${normalized}`);
    if (entry.localHeaderOffset + 30 > file.size) {
      throw new Error(`ZIP 文件头损坏：${normalized}`);
    }
    const localHeaderBuf = await file.slice(entry.localHeaderOffset, entry.localHeaderOffset + 30).arrayBuffer();
    const localView = new DataView(localHeaderBuf);
    if (localView.getUint32(0, true) !== ZIP_LOCAL_FILE_HEADER_SIG) {
      throw new Error(`ZIP 局部文件头无效：${normalized}`);
    }
    const nameLen = localView.getUint16(26, true);
    const extraLen = localView.getUint16(28, true);
    const dataStart = entry.localHeaderOffset + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > file.size) {
      throw new Error(`ZIP 数据段越界：${normalized}`);
    }
    const compressed = new Uint8Array(await file.slice(dataStart, dataEnd).arrayBuffer());
    if (entry.compressionMethod === 0) return compressed;
    if (entry.compressionMethod === 8) {
      if (!cachedInflateSync) {
        const mod = await import('fflate');
        cachedInflateSync = mod.inflateSync;
      }
      return cachedInflateSync(compressed);
    }
    throw new Error(`ZIP 使用了不支持的压缩方式（method=${entry.compressionMethod}）：${normalized}`);
  }

  async function readEntryText(name: string): Promise<string> {
    const bytes = await readEntryBytes(name);
    return new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/u, '');
  }

  async function readEntryJson<T = unknown>(name: string): Promise<T> {
    const text = await readEntryText(name);
    if (!text.trim()) throw new Error(`ZIP 内文件为空（${name}）`);
    return JSON.parse(text) as T;
  }

  return {
    getEntry: name => entries.get(normalizeArchiveEntryName(name)),
    has: name => entries.has(normalizeArchiveEntryName(name)),
    listNames: () => [...entries.keys()],
    readEntryBytes,
    readEntryJson,
    readEntryText,
  };
}
