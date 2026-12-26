import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { api, sample, until } from './helpers';

/** `git` of the test, to set up the repository; the extension reads it through VS Code. */
const git = (cwd: string, ...args: string[]): void => {
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgsign=false',
      ...args,
    ],
    { cwd, stdio: 'pipe' },
  );
};

const changes = (uri: vscode.Uri) =>
  vscode.commands.executeCommand<vscode.Uri | string>('ariadne.showChanges', uri);

describe('Changes since the last commit', () => {
  let dir: string;

  const write = (name: string, text: string): vscode.Uri => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, text);
    return vscode.Uri.file(file);
  };

  beforeEach(async () => {
    await api();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ariadne-changes-'));
  });

  afterEach(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    // Git of VS Code may still be reading the repository.
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  const commit = (): vscode.Uri => {
    git(dir, 'init');
    const uri = write('order.saga.yaml', sample('Order'));
    git(dir, 'add', '.');
    git(dir, 'commit', '-m', 'order');
    return uri;
  };

  it('lists the changes against HEAD in a read-only document', async () => {
    const uri = commit();
    write('order.saga.yaml', sample('Shipment'));
    await vscode.commands.executeCommand('vscode.open', uri);

    const list = await changes(uri);

    assert.ok(list instanceof vscode.Uri, String(list));
    assert.strictEqual(list.scheme, 'ariadne-virtual');
    const shown = await until('the list', () => vscode.window.activeTextEditor?.document);
    assert.strictEqual(shown.uri.toString(), list.toString());
    assert.strictEqual(
      shown.getText(),
      'Other changes:\n  Diagram: name changed from Order to Shipment\n1 difference.\n',
    );
  });

  it('compares what is in the editor, saved or not', async () => {
    const uri = commit();
    const document = await vscode.workspace.openTextDocument(uri);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(uri, new vscode.Range(0, 0, document.lineCount, 0), sample('Unsaved'));
    await vscode.workspace.applyEdit(edit);

    const list = await changes(uri);

    assert.ok(list instanceof vscode.Uri, String(list));
    assert.match((await vscode.workspace.openTextDocument(list)).getText(), /to Unsaved/);
    await vscode.commands.executeCommand('workbench.action.files.revert');
  });

  it('says that a diagram has no changes', async () => {
    const uri = commit();
    assert.strictEqual(await changes(uri), 'order.saga.yaml has no changes compared with HEAD.');
  });

  it('says that a file is new, staged or not', async () => {
    commit();
    const uri = write('new.saga.yaml', sample('New'));
    const message = 'new.saga.yaml is new: it is not in HEAD yet, so there is nothing to compare.';
    assert.strictEqual(await changes(uri), message);
    git(dir, 'add', '.');
    assert.strictEqual(await changes(uri), message);
  });

  it('says that a file is new in a repository without a commit', async () => {
    git(dir, 'init');
    const uri = write('order.saga.yaml', sample('Order'));
    assert.match(String(await changes(uri)), /^order\.saga\.yaml is new/);
  });

  it('says that a folder has no git', async () => {
    const uri = write('order.saga.yaml', sample('Order'));
    assert.match(String(await changes(uri)), /^order\.saga\.yaml is not in a git repository/);
  });
});
