import * as path from 'node:path';
import * as vscode from 'vscode';
import { diagramChanges } from './diagram-changes';
import { activeDiagram } from './generate-command';
import { headVersion } from './git-head';
import type { VirtualDocuments } from './virtual-documents';

const NOTHING_TO_COMPARE = {
  new: (name: string) => `${name} is new: it is not in HEAD yet, so there is nothing to compare.`,
  'no-repository': (name: string) =>
    `${name} is not in a git repository that VS Code can open, so there is nothing to compare.`,
  'no-git': () =>
    'Git is not available in VS Code (switched off, not installed or the workspace is not trusted), so there is nothing to compare.',
};

/**
 * "Show Changes Since Last Commit": lists what changed in the diagram compared with `HEAD`, in a
 * read-only document. Returns that document, or the message shown instead of it.
 */
export async function showChangesCommand(
  virtual: VirtualDocuments,
  uri?: vscode.Uri,
): Promise<vscode.Uri | string | undefined> {
  const diagram = activeDiagram(uri);
  if (!diagram) {
    void vscode.window.showWarningMessage('Open a saga diagram (*.saga.yaml) to see its changes.');
    return undefined;
  }
  const name = path.basename(diagram.fsPath);
  const inform = (message: string): string => {
    void vscode.window.showInformationMessage(message);
    return message;
  };
  try {
    // What is in the editor, saved or not.
    const now = (await vscode.workspace.openTextDocument(diagram)).getText();
    const head = await headVersion(diagram);
    if (head.kind !== 'found') return inform(NOTHING_TO_COMPARE[head.kind](name));
    const changes = diagramChanges(name, head.text, now);
    if (changes.kind === 'unchanged') return inform(changes.message);
    if (changes.kind === 'invalid') {
      void vscode.window.showErrorMessage(changes.message);
      return changes.message;
    }
    const list = virtual.add(`${name} (changes since HEAD)`, changes.text);
    await vscode.window.showTextDocument(list, { preview: false });
    return list;
  } catch (e) {
    const message = `Could not compare ${name} with HEAD: ${(e as Error).message}`;
    void vscode.window.showErrorMessage(message);
    return message;
  }
}
