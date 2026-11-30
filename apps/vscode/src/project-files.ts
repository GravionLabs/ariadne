import * as fs from 'node:fs';
import * as path from 'node:path';
import { findCSharpFiles, type ImportWarning, type SourceFile } from '@ariadne/masstransit';

const isInside = (dir: string, root: string): boolean => {
  const relative = path.relative(root, dir);
  return !relative.startsWith('..') && !path.isAbsolute(relative);
};

/**
 * The folder of the project a C# file belongs to: the nearest folder with a `.csproj`, from the
 * file's folder up to `root` (the workspace folder); else `root`; else the file's folder.
 */
export async function projectFolder(file: string, root: string | undefined): Promise<string> {
  let dir = path.dirname(file);
  while (root && isInside(dir, root)) {
    const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
    if (names.some((n) => n.toLowerCase().endsWith('.csproj'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir || path.relative(root, dir) === '') break;
    dir = parent;
  }
  return root ?? path.dirname(file);
}

/**
 * The other C# files of the project of `file` (see {@link projectFolder}), so that base classes
 * and extension methods in them are found. `read` gives the text of a file (an open document may
 * not be saved); a file it cannot read is left out.
 */
export async function projectSources(
  file: string,
  root: string | undefined,
  read: (file: string) => Promise<string | undefined>,
): Promise<{ sources: SourceFile[]; warnings: ImportWarning[] }> {
  const folder = await projectFolder(file, root);
  const { paths, warnings } = await findCSharpFiles(folder, async (dir) => {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => []);
    return entries.map((e) => ({
      path: path.join(dir, e.name),
      name: e.name,
      directory: e.isDirectory(),
    }));
  });
  const others = paths.filter((p) => path.relative(p, file) !== '');
  const texts = await Promise.all(others.map(read));
  const sources = others
    .map((p, i) => ({ path: p, content: texts[i] }))
    .filter((s): s is SourceFile => s.content !== undefined);
  return { sources, warnings };
}
