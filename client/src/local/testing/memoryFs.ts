/** Папка «на диске» в памяти — для тестов, где нет настоящей File System Access API. */

type Entry = MemoryDir | MemoryFile;

class MemoryFile {
  readonly kind = 'file' as const;
  data: Uint8Array = new Uint8Array();
  constructor(readonly name: string) {}

  async getFile(): Promise<File> {
    return new File([this.data as BlobPart], this.name);
  }

  async createWritable(): Promise<FileSystemWritableFileStream> {
    const chunks: Uint8Array[] = [];
    let finished = false;
    const stream = {
      write: async (chunk: unknown) => {
        if (finished) throw new TypeError('Поток уже закрыт');
        if (typeof chunk === 'string') chunks.push(new TextEncoder().encode(chunk));
        else if (chunk instanceof Blob) chunks.push(new Uint8Array(await chunk.arrayBuffer()));
        else if (chunk instanceof ArrayBuffer) chunks.push(new Uint8Array(chunk));
        else if (ArrayBuffer.isView(chunk)) chunks.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
        else throw new TypeError('Неподдерживаемые данные');
      },
      close: async () => {
        if (finished) return;
        finished = true;
        const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
        const next = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) {
          next.set(chunk, offset);
          offset += chunk.length;
        }
        this.data = next;
      },
      abort: async () => {
        finished = true;
        chunks.length = 0;
      },
    };
    return stream as unknown as FileSystemWritableFileStream;
  }
}

const key = (name: string): string => name.normalize('NFC').toLowerCase();

class NotFound extends Error {
  override name = 'NotFoundError';
}

class MemoryDir {
  readonly kind = 'directory' as const;
  /** Ключ — имя без регистра, как на диске macOS/Windows; имя сохраняется как есть. */
  readonly children = new Map<string, Entry>();
  permission: PermissionState = 'granted';
  constructor(readonly name: string) {}

  async getDirectoryHandle(name: string, options: { create?: boolean } = {}): Promise<MemoryDir> {
    const found = this.children.get(key(name));
    if (found?.kind === 'directory') return found;
    if (found) throw new TypeError('Это файл');
    if (!options.create) throw new NotFound(name);
    const created = new MemoryDir(name);
    this.children.set(key(name), created);
    return created;
  }

  async getFileHandle(name: string, options: { create?: boolean } = {}): Promise<MemoryFile> {
    const found = this.children.get(key(name));
    if (found?.kind === 'file') return found;
    if (found) throw new TypeError('Это папка');
    if (!options.create) throw new NotFound(name);
    const created = new MemoryFile(name);
    this.children.set(key(name), created);
    return created;
  }

  async removeEntry(name: string, options: { recursive?: boolean } = {}): Promise<void> {
    const found = this.children.get(key(name));
    if (!found) throw new NotFound(name);
    if (found.kind === 'directory' && found.children.size > 0 && !options.recursive) {
      throw new Error('Папка не пуста');
    }
    this.children.delete(key(name));
  }

  async *entries(): AsyncGenerator<[string, Entry]> {
    for (const entry of Array.from(this.children.values())) yield [entry.name, entry];
  }

  async queryPermission(): Promise<PermissionState> {
    return this.permission;
  }

  async requestPermission(): Promise<PermissionState> {
    return this.permission;
  }
}

export type MemoryDirectory = MemoryDir;

export function memoryFs(): FileSystemDirectoryHandle & MemoryDir {
  return new MemoryDir('root') as unknown as FileSystemDirectoryHandle & MemoryDir;
}

/** Положить файл в `path` (папки создаются) — для подготовки тестов. */
export async function putFile(
  root: FileSystemDirectoryHandle,
  path: string,
  content: string | Uint8Array,
): Promise<void> {
  const parts = path.split('/');
  const name = parts.pop() as string;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part, { create: true });
  const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await writable.write(content as FileSystemWriteChunkType);
  await writable.close();
}
