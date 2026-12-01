import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { projectFolder, projectSources } from './project-files';

describe('projectSources', () => {
  let root: string;
  const write = (file: string, text = '') => {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
    return full;
  };
  const read = async (file: string) => fs.promises.readFile(file, 'utf8');

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ariadne-project-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('reads the other C# files of the nearest .csproj folder', async () => {
    write('Shop/Shop.csproj');
    const saga = write('Shop/Sagas/OrderStateMachine.cs', 'saga');
    const base = write('Shop/Common/Base.cs', 'base');
    write('Shop/obj/Debug/Gen.cs');
    write('Other/Other.cs');
    expect(await projectFolder(saga, root)).toBe(path.join(root, 'Shop'));
    const { sources } = await projectSources(saga, root, read);
    expect(sources).toEqual([{ path: base, content: 'base' }]);
  });

  it('takes the workspace folder without a .csproj, the file folder without a workspace', async () => {
    const saga = write('src/Sagas/OrderStateMachine.cs');
    expect(await projectFolder(saga, root)).toBe(root);
    expect(await projectFolder(saga, undefined)).toBe(path.dirname(saga));
  });

  it('leaves out a file it cannot read', async () => {
    const saga = write('A.cs');
    write('B.cs');
    const { sources } = await projectSources(saga, root, async () => undefined);
    expect(sources).toEqual([]);
  });
});
