import * as path from 'node:path';
import * as vscode from 'vscode';

// The part of the API of the Git extension that ships with VS Code (`vscode.git`) used here.
interface Repository {
  getObjectDetails(treeish: string, path: string): Promise<unknown>;
  show(ref: string, path: string): Promise<string>;
}

interface GitApi {
  readonly state: 'uninitialized' | 'initialized';
  onDidChangeState: vscode.Event<'uninitialized' | 'initialized'>;
  openRepository(root: vscode.Uri): Promise<Repository | null>;
  getRepository(uri: vscode.Uri): Repository | null;
}

interface GitExtension {
  readonly enabled: boolean;
  getAPI(version: 1): GitApi;
}

/** A file at `HEAD`, or why there is none to read. */
export type HeadVersion =
  | { kind: 'found'; text: string }
  | { kind: 'new' | 'no-repository' | 'no-git' };

async function gitApi(): Promise<GitApi | undefined> {
  const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
  const git = extension && (await extension.activate());
  // Off with the setting `git.enabled`, without a git installation and in an untrusted workspace.
  if (!git?.enabled) return undefined;
  const api = git.getAPI(1);
  if (api.state !== 'initialized') {
    await new Promise<void>((resolve) => {
      const listener = api.onDidChangeState((state) => {
        if (state !== 'initialized') return;
        listener.dispose();
        resolve();
      });
    });
  }
  return api;
}

/** Git does not know the path at `HEAD`, or there is no commit yet. */
function notInHead(error: unknown): boolean {
  const { gitErrorCode, stderr } = error as { gitErrorCode?: string; stderr?: string };
  return gitErrorCode === 'UnknownPath' || /Not a valid object name HEAD/.test(stderr ?? '');
}

/** The committed text of a file, read through the Git extension; no `git` process of our own. */
export async function headVersion(file: vscode.Uri): Promise<HeadVersion> {
  const git = await gitApi();
  if (!git) return { kind: 'no-git' };
  // Opens the innermost repository of the folder, if VS Code has not found it by itself yet.
  await git.openRepository(vscode.Uri.file(path.dirname(file.fsPath)));
  const repository = git.getRepository(file);
  if (!repository) return { kind: 'no-repository' };
  try {
    await repository.getObjectDetails('HEAD', file.fsPath);
  } catch (e) {
    if (notInHead(e)) return { kind: 'new' };
    throw e;
  }
  return { kind: 'found', text: await repository.show('HEAD', file.fsPath) };
}
