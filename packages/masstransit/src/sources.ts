import { IMPORT_LIMITS, ImportWarning } from './import';

/** One entry of a folder, as the host (Node, VS Code) lists it. */
export interface FolderEntry {
  /** The full path, as the host writes it. */
  path: string;
  name: string;
  directory: boolean;
}

/** Folders of build output and tools: never code a person wrote. */
const SKIPPED_FOLDERS = new Set(['bin', 'obj', 'node_modules']);

/** Whether a file is C# that a person wrote: `*.cs`, but not generated `*.g.cs` or `*.Designer.cs`. */
export const isCSharpSource = (name: string): boolean =>
  /\.cs$/i.test(name) && !/\.(g|designer)\.cs$/i.test(name);

/**
 * The C# files under `folder`, in a stable order: `*.cs` in every subfolder, without `bin/`,
 * `obj/`, `node_modules/`, hidden folders (`.git`), `*.g.cs` and `*.Designer.cs`. At most `limit`
 * files are taken (`IMPORT_LIMITS.maxFiles`); more are said in a warning instead of a long wait.
 */
export async function findCSharpFiles(
  folder: string,
  list: (folder: string) => Promise<FolderEntry[]>,
  limit: number = IMPORT_LIMITS.maxFiles,
): Promise<{ paths: string[]; warnings: ImportWarning[] }> {
  const paths: string[] = [];
  const queue = [folder];
  while (queue.length > 0) {
    const entries = [...(await list(queue.shift()!))].sort((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    );
    for (const entry of entries) {
      if (entry.directory) {
        if (!SKIPPED_FOLDERS.has(entry.name.toLowerCase()) && !entry.name.startsWith('.')) {
          queue.push(entry.path);
        }
      } else if (isCSharpSource(entry.name)) {
        if (paths.length === limit) {
          return {
            paths,
            warnings: [
              {
                path: folder,
                line: 1,
                message: `This folder has more than ${limit} C# files; Ariadne reads the first ${limit}. Import a smaller folder, or the files themselves.`,
              },
            ],
          };
        }
        paths.push(entry.path);
      }
    }
  }
  return { paths, warnings: [] };
}
