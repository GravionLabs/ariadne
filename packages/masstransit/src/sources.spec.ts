import { describe, expect, it } from 'vitest';
import { FolderEntry, findCSharpFiles, isCSharpSource } from './sources';

/** A folder tree as nested objects: a string is a file. */
type Tree = { [name: string]: Tree | string };

function lister(tree: Tree) {
  const at = (path: string): Tree =>
    path
      .split('/')
      .slice(1)
      .reduce((t, name) => t[name] as Tree, tree);
  return async (folder: string): Promise<FolderEntry[]> =>
    Object.entries(at(folder)).map(([name, value]) => ({
      path: `${folder}/${name}`,
      name,
      directory: typeof value !== 'string',
    }));
}

describe('findCSharpFiles', () => {
  it('finds *.cs in every subfolder, without build output, hidden folders and generated code', async () => {
    const list = lister({
      'Order.cs': '',
      'Order.g.cs': '',
      'Form.Designer.cs': '',
      'readme.md': '',
      Sagas: { 'Base.cs': '', Deep: { 'Ext.CS': '' } },
      bin: { 'Old.cs': '' },
      obj: { 'Gen.cs': '' },
      '.git': { 'x.cs': '' },
    });
    expect(await findCSharpFiles('.', list)).toEqual({
      paths: ['./Order.cs', './Sagas/Base.cs', './Sagas/Deep/Ext.CS'],
      warnings: [],
    });
  });

  it('stops at the limit and says so', async () => {
    const result = await findCSharpFiles('.', lister({ 'A.cs': '', 'B.cs': '', 'C.cs': '' }), 2);
    expect(result.paths).toEqual(['./A.cs', './B.cs']);
    expect(result.warnings).toEqual([
      {
        path: '.',
        line: 1,
        message:
          'This folder has more than 2 C# files; Ariadne reads the first 2. Import a smaller folder, or the files themselves.',
      },
    ]);
  });

  it('takes exactly as many files as the limit without a warning', async () => {
    const result = await findCSharpFiles('.', lister({ 'A.cs': '', 'B.cs': '' }), 2);
    expect(result.warnings).toEqual([]);
  });

  it('tells C# a person wrote from generated C#', () => {
    expect(['A.cs', 'A.g.cs', 'A.designer.cs', 'A.csx'].map(isCSharpSource)).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
