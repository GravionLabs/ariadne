import orderSaga from '../../../docs/examples/order.saga.yaml?raw';
import travelBooking from '../../../docs/examples/travel-booking.saga.yaml?raw';
import orderCode from '../../../samples/sagas/order/OrderStateMachine.cs?raw';
import orderGolden from '../../../samples/sagas/order/OrderStateMachine.saga.yaml?raw';
import bookingCode from '../../../samples/sagas/booking/BookingStateMachine.cs?raw';
import fancyCode from '../../../samples/sagas/base-class/FancyStateMachine.cs?raw';
import auditedCode from '../../../samples/sagas/base-class/AuditedStateMachine.cs?raw';
import fancyGolden from '../../../samples/sagas/base-class/FancyStateMachine.saga.yaml?raw';
import { Diagram, parseDiagram, serializeDiagram, serializeDiagramJson } from '@ariadne/core';
import { largeSaga } from '@ariadne/core/testing';
import { createNodeParser } from '@ariadne/masstransit/node';
import { describe, expect, it } from 'vitest';
import pkg from '../package.json' with { type: 'json' };
import { Io, VERSION, run } from './cli';
import { testFonts } from './test-fonts';

/** The command line on an in-memory disk. */
function setup(files: Record<string, string> = {}, overrides: Partial<Io> = {}, stdin = '') {
  const disk = new Map<string, string | Uint8Array>(Object.entries(files));
  const out: string[] = [];
  const err: string[] = [];
  const io: Io = {
    async readText(path) {
      if (path.endsWith('/')) throw new Error('EISDIR: illegal operation on a directory, read');
      const data = disk.get(path);
      if (data === undefined) throw new Error('no such file');
      return typeof data === 'string' ? data : new TextDecoder().decode(data);
    },
    async writeFile(path, data) {
      if (path.startsWith('/readonly/')) throw new Error('read-only');
      disk.set(path, data);
    },
    readStdin: async () => stdin,
    exists: async (path) => disk.has(path),
    async list(path) {
      const prefix = path === '.' ? '' : `${path.replace(/\/+$/, '')}/`;
      const entries = new Map<string, boolean>();
      for (const key of disk.keys()) {
        if (!key.startsWith(prefix)) continue;
        const [name, ...rest] = key.slice(prefix.length).split('/');
        entries.set(name!, rest.length > 0 || entries.get(name!) === true);
      }
      if (entries.size === 0 || disk.has(path)) return undefined;
      return [...entries].map(([name, directory]) => ({
        path: `${prefix}${name}`,
        name,
        directory,
      }));
    },
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    git: async () => {
      throw new Error('no git in this test');
    },
    csharpParser: createNodeParser,
    pngFonts: testFonts,
    ...overrides,
  };
  return {
    disk,
    stdout: () => out.join(''),
    stderr: () => err.join(''),
    run: (...args: string[]) => run(args, io),
  };
}

const bad = `version: 3
nodes:
  - { id: start-1, type: start, name: Initial }
  - { id: state-1, type: state, name: Working }
  - { id: lost, type: state, name: Orphan }
  - { id: end-1, type: end, name: Done }
edges:
  - { id: e1, source: start-1, target: state-1 }
  - { id: e2, source: state-1, target: end-1 }
`;

describe('ariadne', () => {
  it('shows the usage without arguments (a mistake), and with --help', async () => {
    const none = setup();
    expect(await none.run()).toBe(2);
    expect(none.stdout()).toContain('Usage:');
    const help = setup();
    expect(await help.run('--help')).toBe(0);
    expect(help.stdout()).toContain('ariadne lint');
    expect(help.stdout()).toContain('ariadne export');
  });

  it('shows the version of the package', async () => {
    const t = setup();
    expect(await t.run('--version')).toBe(0);
    expect(t.stdout().trim()).toBe(pkg.version);
    expect(VERSION).toBe(pkg.version);
  });

  it('refuses an unknown command and an unknown option, with the usage', async () => {
    const t = setup();
    expect(await t.run('frobnicate')).toBe(2);
    expect(t.stderr()).toContain('Unknown command “frobnicate”');
    expect(t.stderr()).toContain('Usage:');
    expect(await t.run('lint', '--nope', 'x.yaml')).toBe(2);
  });
});

describe('ariadne lint', () => {
  it('passes the example sagas', async () => {
    const t = setup({ 'order.saga.yaml': orderSaga, 'travel.saga.yaml': travelBooking });
    expect(await t.run('lint', 'order.saga.yaml', 'travel.saga.yaml')).toBe(0);
    expect(t.stdout()).not.toMatch(/: (error|warning):/);
    expect(t.stdout()).toMatch(/0 errors, 0 warnings, \d+ hints? in 2 files\./);
  });

  it('says so when there is nothing to report', async () => {
    const clean = `version: 3
nodes:
  - { id: s, type: start, name: Initial }
  - { id: e, type: end, name: Done }
edges:
  - { id: e1, source: s, target: e }
`;
    const t = setup({ 'clean.saga.yaml': clean });
    expect(await t.run('lint', 'clean.saga.yaml')).toBe(0);
    expect(t.stdout()).toBe('No problems in 1 file.\n');
  });

  it('reports errors with the name of the element and fails', async () => {
    const t = setup({ 'bad.saga.yaml': bad });
    expect(await t.run('lint', 'bad.saga.yaml')).toBe(1);
    const lines = t.stdout().trim().split('\n');
    expect(lines[0]).toBe(
      'bad.saga.yaml:5:36: error: “Orphan” cannot be reached from the initial state. [Orphan] (unreachable-state)',
    );
    // Errors first, then warnings, and a transition is named by its two ends.
    expect(lines).toContain(
      'bad.saga.yaml:9:11: warning: The transition from “Working” to “Done” has no event. [Working → Done] (missing-event)',
    );
    expect(lines.at(-1)).toBe('1 error, 2 warnings, 0 hints in 1 file.');
  });

  it.each([
    ['a YAML file', 'bad.saga.yaml', bad, [5, 36], [9, 11]],
    ['a JSON file', 'bad.saga.json', serializeDiagramJson(parseDiagram(bad)), [18, 15], [34, 13]],
    ['the standard input', '-', bad, [5, 36], [9, 11]],
  ])(
    'says where the element of a finding is written, in %s',
    async (_what, file, text, orphan, transition) => {
      const [state, edge] = [orphan.join(':'), transition.join(':')];
      const plain = setup({ [file]: text }, {}, text);
      expect(await plain.run('lint', file)).toBe(1);
      const lines = plain.stdout().split('\n');
      expect(lines.find((l) => l.includes('unreachable-state'))).toMatch(
        new RegExp(`^${file}:${state}: error: `),
      );
      expect(lines.find((l) => l.includes('missing-event'))).toMatch(
        new RegExp(`^${file}:${edge}: warning: `),
      );

      const json = setup({ [file]: text }, {}, text);
      expect(await json.run('lint', '--format', 'json', file)).toBe(1);
      const [report] = JSON.parse(json.stdout());
      expect(report.findings[0]).toEqual({
        severity: 'error',
        code: 'unreachable-state',
        message: '“Orphan” cannot be reached from the initial state.',
        elementId: 'lost',
        element: 'Orphan',
        line: orphan[0],
        column: orphan[1],
      });
    },
  );

  it('gives a finding about the whole diagram no line and column', async () => {
    const noStart = `version: 3
nodes:
  - { id: e, type: end, name: Done }
`;
    const plain = setup({ 'a.saga.yaml': noStart });
    expect(await plain.run('lint', 'a.saga.yaml')).toBe(1);
    expect(plain.stdout()).toContain('a.saga.yaml: error: The saga has no initial state.');
    const json = setup({ 'a.saga.yaml': noStart });
    await json.run('lint', '--format', 'json', 'a.saga.yaml');
    const [report] = JSON.parse(json.stdout());
    expect(report.findings[0]).not.toHaveProperty('line');
    expect(report.findings[0]).not.toHaveProperty('column');
  });

  it('counts a file that is not a diagram as an error', async () => {
    const t = setup({ 'broken.saga.yaml': 'version: 7\n', 'order.saga.yaml': orderSaga });
    expect(await t.run('lint', 'broken.saga.yaml', 'order.saga.yaml')).toBe(1);
    expect(t.stdout()).toContain(
      'broken.saga.yaml: error: not a valid saga diagram: Unsupported format version 7',
    );
  });

  it('refuses a file over the size limit with the message, and fails', async () => {
    const huge = `version: 3\nname: ${'x'.repeat(5_000_000)}\n`;
    const t = setup({ 'huge.saga.yaml': huge });
    expect(await t.run('lint', 'huge.saga.yaml')).toBe(1);
    expect(t.stdout()).toContain(
      'huge.saga.yaml: error: not a valid saga diagram: The file is 5 MB; Ariadne reads diagrams up to 5 MB.',
    );
  });

  it('fails on warnings only above --max-warnings', async () => {
    const warned = bad.replace('  - { id: lost, type: state, name: Orphan }\n', '');
    const t = setup({ 'warned.saga.yaml': warned });
    expect(await t.run('lint', 'warned.saga.yaml')).toBe(0);
    expect(await t.run('lint', 'warned.saga.yaml', '--max-warnings', '1')).toBe(0);
    expect(await t.run('lint', 'warned.saga.yaml', '--max-warnings', '0')).toBe(1);
  });

  it('writes the findings as JSON', async () => {
    const t = setup({ 'bad.saga.yaml': bad, 'broken.saga.yaml': 'version: 3\nnodes: 3\n' });
    expect(await t.run('lint', '--format', 'json', 'bad.saga.yaml', 'broken.saga.yaml')).toBe(1);
    const reports = JSON.parse(t.stdout());
    expect(reports.map((r: { file: string }) => r.file)).toEqual([
      'bad.saga.yaml',
      'broken.saga.yaml',
    ]);
    expect(reports[0].invalid).toBeNull();
    expect(reports[0].findings[0]).toMatchObject({
      severity: 'error',
      code: 'unreachable-state',
      elementId: 'lost',
      element: 'Orphan',
    });
    expect(reports[1].invalid).toContain('nodes must be a list');
  });

  describe('--format github', () => {
    const github = async (files: Record<string, string>, ...args: string[]) => {
      const t = setup(files);
      const code = await t.run('lint', '--format', 'github', ...args);
      return { code, lines: t.stdout().trimEnd().split('\n') };
    };

    it('writes a workflow command per finding, errors first, and the summary', async () => {
      const { code, lines } = await github({ 'bad.saga.yaml': bad }, 'bad.saga.yaml');
      expect(code).toBe(1);
      expect(lines[0]).toBe(
        '::error file=bad.saga.yaml,line=5,col=36,title=unreachable-state::“Orphan” cannot be reached from the initial state.',
      );
      expect(lines).toContain(
        '::warning file=bad.saga.yaml,line=9,col=11,title=missing-event::The transition from “Working” to “Done” has no event.',
      );
      expect(lines.slice(0, -1).every((l) => /^::(error|warning) /.test(l))).toBe(true);
      expect(lines.at(-1)).toBe('1 error, 2 warnings, 0 hints in 1 file.');
    });

    it('writes a hint as a notice', async () => {
      const { code, lines } = await github({ 'o.saga.yaml': orderSaga }, 'o.saga.yaml');
      expect(code).toBe(0);
      expect(lines[0]).toMatch(/^::notice file=o\.saga\.yaml,line=\d+,col=\d+,title=[a-z-]+::./);
      expect(lines.at(-1)).toMatch(/^0 errors, 0 warnings, \d+ hints? in 1 file\.$/);
    });

    it('leaves out the position of a finding about the whole diagram', async () => {
      const noStart = 'version: 3\nnodes:\n  - { id: e, type: end, name: Done }\n';
      const { lines } = await github({ 'a.saga.yaml': noStart }, 'a.saga.yaml');
      expect(lines[0]).toBe(
        '::error file=a.saga.yaml,title=no-initial-state::The saga has no initial state.',
      );
    });

    it('writes a file that is not a diagram as one error, with its position if known', async () => {
      const { code, lines } = await github(
        { 'broken.saga.yaml': 'version: 3\nnodes: 3\n', 'old.saga.yaml': '[\n' },
        'broken.saga.yaml',
        'old.saga.yaml',
      );
      expect(code).toBe(1);
      expect(lines).toHaveLength(3);
      expect(lines[0]).toMatch(
        /^::error file=broken\.saga\.yaml,line=2,col=\d+::not a valid saga diagram: .*nodes must be a list/,
      );
      expect(lines[1]).toMatch(/^::error file=old\.saga\.yaml,line=\d+,col=\d+::not a valid/);
      expect(lines.at(-1)).toBe('2 errors, 0 warnings, 0 hints in 2 files.');
    });

    it('writes no position when none is known', async () => {
      const huge = `version: 3\nname: ${'x'.repeat(5_000_000)}\n`;
      const { lines } = await github({ 'huge.saga.yaml': huge }, 'huge.saga.yaml');
      expect(lines[0]).toBe(
        '::error file=huge.saga.yaml::not a valid saga diagram: The file is 5 MB; Ariadne reads diagrams up to 5 MB.',
      );
    });

    it('escapes the message and the properties', async () => {
      const odd = bad.replace('name: Orphan', 'name: "50%, a:b\\r\\nc"');
      const file = 'a:b,c%\r\n.saga.yaml';
      const { lines } = await github({ [file]: odd }, file);
      expect(lines[0]).toBe(
        '::error file=a%3Ab%2Cc%25%0D%0A.saga.yaml,line=5,col=36,title=unreachable-state::“50%25, a:b%0D%0Ac” cannot be reached from the initial state.',
      );
    });

    it('writes the path without ./', async () => {
      const { lines } = await github({ './d/bad.saga.yaml': bad }, './d/bad.saga.yaml');
      expect(lines[0]).toMatch(/^::error file=d\/bad\.saga\.yaml,/);
    });

    it('gives the standard input neither a file nor a position', async () => {
      const t = setup({}, {}, bad);
      expect(await t.run('lint', '--format', 'github', '-')).toBe(1);
      expect(t.stdout().split('\n')[0]).toBe(
        '::error title=unreachable-state::“Orphan” cannot be reached from the initial state.',
      );
    });

    it('fails on warnings only above --max-warnings', async () => {
      const warned = bad.replace('  - { id: lost, type: state, name: Orphan }\n', '');
      const files = { 'w.saga.yaml': warned };
      expect((await github(files, 'w.saga.yaml')).code).toBe(0);
      expect((await github(files, 'w.saga.yaml', '--max-warnings', '1')).code).toBe(0);
      expect((await github(files, 'w.saga.yaml', '--max-warnings', '0')).code).toBe(1);
      expect((await github({}, 'missing.saga.yaml')).code).toBe(2);
    });
  });

  it('needs files, and a known format and a number', async () => {
    const t = setup({ 'order.saga.yaml': orderSaga });
    expect(await t.run('lint')).toBe(2);
    expect(await t.run('lint', '--format', 'xml', 'order.saga.yaml')).toBe(2);
    expect(t.stderr()).toContain('use text, json or github.');
    expect(await t.run('lint', '--max-warnings', 'many', 'order.saga.yaml')).toBe(2);
  });

  it('exits with 2 for a file it cannot read', async () => {
    const t = setup();
    expect(await t.run('lint', 'missing.saga.yaml')).toBe(2);
    expect(t.stderr()).toContain('cannot read missing.saga.yaml');
  });
});

describe('ariadne export', () => {
  const files = { 'sagas/order.saga.yaml': orderSaga };

  it('prints Mermaid text', async () => {
    const t = setup(files);
    expect(await t.run('export', 'sagas/order.saga.yaml', '--format', 'mermaid')).toBe(0);
    expect(t.stdout()).toMatch(/^---\ntitle: "OrderSaga"\n---\nstateDiagram-v2\n/);
    expect(t.stdout().endsWith('\n')).toBe(true);
  });

  it('writes PlantUML text to the standard output or to the file of -o', async () => {
    const toOut = setup(files);
    expect(await toOut.run('export', 'sagas/order.saga.yaml', '--format', 'plantuml')).toBe(0);
    expect(toOut.stdout()).toMatch(/^@startuml\ntitle OrderSaga\n[\s\S]*\n@enduml\n$/);
    const toFile = setup(files);
    expect(
      await toFile.run('export', 'sagas/order.saga.yaml', '-f', 'plantuml', '-o', 'o.puml'),
    ).toBe(0);
    expect(toFile.stdout()).toBe('');
    expect(String(toFile.disk.get('o.puml'))).toBe(toOut.stdout());
  });

  it('writes a Markdown page, titled with the saga’s name or else the file name', async () => {
    const named = setup(files);
    expect(
      await named.run('export', 'sagas/order.saga.yaml', '-f', 'md', '-o', 'out/order.md'),
    ).toBe(0);
    expect(named.stdout()).toBe('');
    expect(String(named.disk.get('out/order.md'))).toMatch(/^# OrderSaga\n/);
    const unnamed = setup({
      'sagas/refund.saga.yaml': orderSaga.replace(/^name: .*\n|^description: .*\n/gm, ''),
    });
    await unnamed.run('export', 'sagas/refund.saga.yaml', '--format', 'md');
    expect(unnamed.stdout()).toMatch(/^# refund\n/);
  });

  it('writes an SVG, to a file or to the standard output', async () => {
    const toFile = setup(files);
    expect(
      await toFile.run(
        'export',
        'sagas/order.saga.yaml',
        '--format',
        'svg',
        '--output',
        'order.svg',
      ),
    ).toBe(0);
    expect(String(toFile.disk.get('order.svg'))).toMatch(
      /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"/,
    );
    const toOut = setup(files);
    await toOut.run('export', 'sagas/order.saga.yaml', '--format', 'svg');
    expect(toOut.stdout()).toContain('<svg');
  });

  it('rasterises a PNG at twice the size', async () => {
    const t = setup(files);
    expect(
      await t.run('export', 'sagas/order.saga.yaml', '--format', 'png', '-o', 'order.png'),
    ).toBe(0);
    const png = t.disk.get('order.png') as Uint8Array;
    expect(Array.from(png.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    // Width and height are in the IHDR chunk, big-endian.
    const view = new DataView(png.buffer, png.byteOffset);
    const svg = setup(files);
    await svg.run('export', 'sagas/order.saga.yaml', '--format', 'svg');
    const width = Number(/width="(\d+)"/.exec(svg.stdout())![1]);
    expect(view.getUint32(16)).toBe(width * 2);
  });

  it('exports the travel booking saga in every format', async () => {
    const t = setup({ 't.saga.yaml': travelBooking });
    for (const format of ['mermaid', 'svg', 'md']) {
      expect(await t.run('export', 't.saga.yaml', '--format', format)).toBe(0);
    }
    expect(await t.run('export', 't.saga.yaml', '--format', 'png', '-o', 't.png')).toBe(0);
  });

  it('scales a PNG down so that no side is longer than 16 384 px, instead of drawing 300 megapixels', async () => {
    // 150 states in a line are 37 000 px tall: at 2× the picture would be 300 megapixels.
    const t = setup({ 'big.saga.yaml': serializeDiagram(largeSaga(150)) });
    expect(await t.run('export', 'big.saga.yaml', '--format', 'png', '-o', 'big.png')).toBe(0);
    const png = t.disk.get('big.png') as Uint8Array;
    const view = new DataView(png.buffer, png.byteOffset);
    const [width, height] = [view.getUint32(16), view.getUint32(20)];
    expect(height).toBe(16_384);
    expect(width).toBeGreaterThan(500);
    expect(width).toBeLessThan(2_000);
  });

  it("draws the text of a PNG with the font it was given, not the machine's fonts", async () => {
    const withFonts = setup({ 'o.saga.yaml': orderSaga });
    const without = setup({ 'o.saga.yaml': orderSaga }, { pngFonts: () => [] });
    expect(await withFonts.run('export', 'o.saga.yaml', '--format', 'png', '-o', 'o.png')).toBe(0);
    expect(await without.run('export', 'o.saga.yaml', '--format', 'png', '-o', 'o.png')).toBe(0);
    // No system fonts are read, so with no font file there is no text: a smaller picture.
    const size = (t: typeof withFonts) => (t.disk.get('o.png') as Uint8Array).length;
    expect(size(withFonts)).toBeGreaterThan(size(without) * 1.1);
  });

  it('is used wrongly without a format, with an unknown one, with PNG to the console, or with two files and no -o', async () => {
    const t = setup(files);
    expect(await t.run('export', 'sagas/order.saga.yaml')).toBe(2);
    expect(await t.run('export', 'sagas/order.saga.yaml', '--format', 'pdf')).toBe(2);
    expect(await t.run('export', 'sagas/order.saga.yaml', '--format', 'png')).toBe(2);
    expect(t.stderr()).toContain('add -o <file.png>');
    expect(await t.run('export', '--format', 'svg')).toBe(2);
    expect(await t.run('export', 'a.saga.yaml', 'b.saga.yaml', '--format', 'svg')).toBe(2);
  });

  it('says why when the diagram is invalid (exit 1), or a file cannot be read or written (exit 2)', async () => {
    const t = setup({ ...files, 'old.saga.yaml': 'version: 9\n' });
    expect(await t.run('export', 'old.saga.yaml', '--format', 'svg')).toBe(1);
    expect(t.stderr()).toContain('old.saga.yaml: not a valid saga diagram');
    expect(await t.run('export', 'nope.saga.yaml', '--format', 'svg')).toBe(2);
    expect(
      await t.run('export', 'sagas/order.saga.yaml', '--format', 'svg', '-o', '/readonly/x.svg'),
    ).toBe(2);
    expect(t.stderr()).toContain('cannot write /readonly/x.svg');
  });
});

describe('ariadne generate', () => {
  it('writes the C# files into the directory and lists them', async () => {
    const t = setup({ 'order.saga.yaml': orderSaga });
    expect(await t.run('generate', 'order.saga.yaml', '-o', 'out/')).toBe(0);
    const names = [...t.disk.keys()].filter((k) => k.startsWith('out/'));
    expect(names.every((n) => n.endsWith('.cs'))).toBe(true);
    expect(names.length).toBe(3);
    expect(t.stdout().trim().split('\n')).toEqual(names);
    expect(t.disk.get(names[0])).toContain('MassTransitStateMachine<');
  });

  it('writes nothing when a target exists, and names each one', async () => {
    const t = setup({
      'order.saga.yaml': orderSaga,
      'out/OrderState.cs': 'mine',
      'out/Contracts.cs': 'mine too',
    });
    expect(await t.run('generate', 'order.saga.yaml', '-o', 'out')).toBe(1);
    expect(t.disk.get('out/OrderState.cs')).toBe('mine');
    expect(t.disk.get('out/Contracts.cs')).toBe('mine too');
    expect(t.disk.size).toBe(3);
    expect(t.stdout()).toBe('');
    for (const name of ['OrderState.cs', 'Contracts.cs']) {
      expect(t.stderr()).toContain(`out/${name}: already exists; nothing written`);
    }
    expect(t.stderr().match(/already exists/g)).toHaveLength(2);
  });

  it('overwrites the existing files with --force', async () => {
    const t = setup({ 'order.saga.yaml': orderSaga, 'out/OrderState.cs': 'mine' });
    expect(await t.run('generate', 'order.saga.yaml', '-o', 'out', '--force')).toBe(0);
    expect(t.disk.get('out/OrderState.cs')).not.toBe('mine');
    expect(t.disk.size).toBe(4);
    expect(t.stdout().trim().split('\n')).toHaveLength(3);
  });

  it('needs one file', async () => {
    const t = setup();
    expect(await t.run('generate')).toBe(2);
    expect(t.stderr()).toContain('generate needs exactly one file');
  });

  it('reports a file that is not a diagram', async () => {
    const t = setup({ 'x.saga.yaml': 'nodes: 3' });
    expect(await t.run('generate', 'x.saga.yaml')).toBe(1);
    expect(t.stderr()).toContain('not a valid saga diagram');
  });
});

describe('ariadne import', () => {
  it('writes a *.saga.yaml per saga and lists them', async () => {
    const t = setup({ 'Order.cs': orderCode, 'Booking.cs': bookingCode });
    expect(await t.run('import', 'Order.cs', 'Booking.cs', '-o', 'out')).toBe(0);
    expect(t.stdout().trim().split('\n')).toEqual([
      'out/OrderStateMachine.saga.yaml',
      'out/BookingStateMachine.saga.yaml',
    ]);
    expect(t.disk.get('out/OrderStateMachine.saga.yaml')).toBe(orderGolden);
  });

  it('says where in the code something could not be shown', async () => {
    const code = orderCode.replace(
      'Initially(',
      'WhenLeave(Shipping, x => x);\n        Initially(',
    );
    const t = setup({ 'Order.cs': code });
    await t.run('import', 'Order.cs', '-o', 'out');
    expect(t.stderr()).toMatch(/^Order\.cs:\d+: warning: /m);
  });

  it('exits with 1 when there is no saga', async () => {
    const t = setup({ 'A.cs': 'class A {}' });
    expect(await t.run('import', 'A.cs')).toBe(1);
    expect(t.stderr()).toContain('No MassTransit saga state machine');
  });

  it('needs a file', async () => {
    expect(await setup().run('import')).toBe(2);
  });

  it('reads every *.cs under a directory, so a base class in another file is found', async () => {
    const t = setup({
      'src/Fancy/FancyStateMachine.cs': fancyCode,
      'src/Common/AuditedStateMachine.cs': auditedCode,
      'src/bin/Debug/Copy.cs': 'this is not read',
      'src/obj/Generated.cs': 'neither is this',
      'src/Fancy/Fancy.g.cs': 'nor this',
    });
    expect(await t.run('import', 'src/', '-o', 'out')).toBe(0);
    expect(t.stdout()).toBe('out/FancyStateMachine.saga.yaml\n');
    expect(t.disk.get('out/FancyStateMachine.saga.yaml')).toBe(fancyGolden);
    expect(t.stderr()).toBe('');
  });

  it('takes files and directories together', async () => {
    const t = setup({ 'Order.cs': orderCode, 'more/Booking.cs': bookingCode });
    expect(await t.run('import', 'Order.cs', 'more', '-o', 'out')).toBe(0);
    expect(t.stdout().trim().split('\n')).toEqual([
      'out/OrderStateMachine.saga.yaml',
      'out/BookingStateMachine.saga.yaml',
    ]);
  });
});

describe('ariadne import over an existing diagram', () => {
  const target = 'out/OrderStateMachine.saga.yaml';
  /** The imported order diagram after a person has worked on it. */
  const edited = () => {
    const diagram = parseDiagram(orderGolden);
    diagram.description = 'By hand';
    diagram.nodes.push({ id: 'gone', type: 'state', name: 'Gone', color: 'red' });
    return serializeDiagram(diagram);
  };

  it('replaces it without --merge', async () => {
    const t = setup({ 'Order.cs': orderCode, [target]: edited() });
    expect(await t.run('import', 'Order.cs', '-o', 'out')).toBe(0);
    expect(t.disk.get(target)).toBe(orderGolden);
  });

  it('--merge keeps what a person wrote and reports what was removed', async () => {
    const t = setup({ 'Order.cs': orderCode, [target]: edited() });
    expect(await t.run('import', 'Order.cs', '-o', 'out', '--merge')).toBe(0);
    const merged = parseDiagram(t.disk.get(target) as string);
    expect(merged.description).toBe('By hand');
    expect(merged.nodes.some((n) => n.id === 'gone')).toBe(false);
    expect(t.stderr()).toContain(`${target}: “Gone” removed, its color is lost`);
    expect(t.stdout()).toBe(`${target}\n`);
  });

  it('--merge keeps the event sources of a file in which all transitions end in one final state', async () => {
    // As an Ariadne before ADR 0037 wrote it, with sources added by hand.
    const old = parseDiagram(orderGolden);
    const finals = old.nodes.filter((n) => n.type === 'end').map((n) => n.id);
    old.nodes = [
      ...old.nodes.filter((n) => n.type !== 'end'),
      { id: 'end-1', type: 'end', name: 'Final' },
    ];
    for (const edge of old.edges.filter((e) => finals.includes(e.target))) {
      edge.target = 'end-1';
      edge.eventSource = `Source of ${edge.event}`;
    }
    const t = setup({ 'Order.cs': orderCode, [target]: serializeDiagram(old) });
    expect(await t.run('import', 'Order.cs', '-o', 'out', '--merge')).toBe(0);
    const merged = parseDiagram(t.disk.get(target) as string);
    expect(
      merged.edges.filter((e) => e.eventSource).map((e) => [e.id, e.target, e.eventSource]),
    ).toEqual([
      ['edge-3', 'end-order-rejected', 'Source of StockUnavailable'],
      ['edge-5', 'end-order-rejected', 'Source of PaymentFailed'],
      ['edge-6', 'end-order-completed', 'Source of OrderShipped'],
    ]);
    expect(merged.nodes.some((n) => n.id === 'end-1')).toBe(false);
  });

  it('--merge writes a missing target as without it', async () => {
    const t = setup({ 'Order.cs': orderCode });
    expect(await t.run('import', 'Order.cs', '-o', 'out', '--merge')).toBe(0);
    expect(t.disk.get(target)).toBe(orderGolden);
  });

  it('--merge looks only at the target in the chosen --format', async () => {
    const t = setup({ 'Order.cs': orderCode, [target]: edited() });
    expect(await t.run('import', 'Order.cs', '-o', 'out', '--format', 'json', '--merge')).toBe(0);
    expect(t.disk.get(target)).toBe(edited());
    const json = parseDiagram(t.disk.get('out/OrderStateMachine.saga.json') as string);
    expect(json.description).toBeUndefined();
  });

  it('--merge leaves an invalid target alone and writes the other sagas', async () => {
    const t = setup({ 'Order.cs': orderCode, 'Booking.cs': bookingCode, [target]: 'version: 9\n' });
    expect(await t.run('import', 'Order.cs', 'Booking.cs', '-o', 'out', '--merge')).toBe(1);
    expect(t.disk.get(target)).toBe('version: 9\n');
    expect(t.disk.has('out/BookingStateMachine.saga.yaml')).toBe(true);
    expect(t.stderr()).toContain(`${target}: not a valid saga diagram`);
    expect(t.stdout()).toBe('out/BookingStateMachine.saga.yaml\n');
  });
});

describe('ariadne diff', () => {
  const files = { 'order.saga.yaml': orderGolden, 'Order.cs': orderCode };

  it('is quiet about a diagram and the code it came from', async () => {
    const t = setup(files);
    expect(await t.run('diff', 'order.saga.yaml', 'Order.cs')).toBe(0);
    expect(t.stdout()).toContain('agree');
  });

  it('lists the differences and exits with 1', async () => {
    const t = setup({
      ...files,
      'Order.cs': orderCode.replace('When(StockReserved)', 'When(StockUnavailable)'),
    });
    expect(await t.run('diff', 'order.saga.yaml', 'Order.cs')).toBe(1);
    expect(t.stdout()).toContain('is in the diagram, not in the code');
    expect(t.stdout()).toMatch(/\d+ differences?\./);
  });

  it('needs --class when the files have several state machines and the diagram does not say', async () => {
    const t = setup({
      'd.saga.yaml': 'version: 3\nnodes:\n  - { id: s, type: start, name: Initial }\nedges: []\n',
      'All.cs': orderCode + bookingCode,
    });
    expect(await t.run('diff', 'd.saga.yaml', 'All.cs')).toBe(2);
    expect(t.stderr()).toContain('Pass --class');
    expect(await t.run('diff', 'd.saga.yaml', 'All.cs', '--class', 'Nope')).toBe(1);
  });

  const drifted = orderCode.replace('When(StockReserved)', 'When(StockUnavailable)');
  const diff = async (code: string, ...args: string[]) => {
    const t = setup({ ...files, 'Order.cs': code });
    const exit = await t.run('diff', 'order.saga.yaml', 'Order.cs', ...args);
    return { exit, out: t.stdout(), err: t.stderr() };
  };

  it('writes the same text with and without --format text', async () => {
    const plain = await diff(drifted);
    expect(await diff(drifted, '--format', 'text')).toEqual(plain);
    const lines = plain.out.trimEnd().split('\n');
    expect(lines.at(-1)).toBe(`${lines.length - 1} differences.`);
    expect(lines[0]).toMatch(
      /^order\.saga\.yaml: Transition \w+ → \w+ on StockReserved is in the diagram, not in the code\.$/,
    );
    expect((await diff(orderCode)).out).toBe('order.saga.yaml and OrderStateMachine agree.\n');
  });

  it('writes the differences with --format json', async () => {
    const text = await diff(drifted);
    const result = await diff(drifted, '--format', 'json');
    expect(result.exit).toBe(1);
    const { differences } = JSON.parse(result.out);
    expect(differences).toContainEqual({
      kind: 'transition',
      change: 'missing',
      message: expect.stringMatching(/^Transition \w+ → \w+ on StockReserved is in the diagram/),
    });
    expect(differences.map((d: { message: string }) => `order.saga.yaml: ${d.message}`)).toEqual(
      text.out.trimEnd().split('\n').slice(0, -1),
    );
    const same = await diff(orderCode, '--format', 'json');
    expect(JSON.parse(same.out)).toEqual({ differences: [] });
    expect(same.exit).toBe(0);
  });

  it('writes a Markdown list with --format md, the names as code', async () => {
    const result = await diff(drifted, '--format', 'md');
    expect(result.exit).toBe(1);
    const lines = result.out.trimEnd().split('\n');
    expect(lines.every((line) => line.startsWith('- '))).toBe(true);
    expect(result.out).toMatch(
      /^- Transition `\w+` → `\w+` on `StockReserved` is in the diagram, not in the code\.$/m,
    );
    const same = await diff(orderCode, '--format', 'md');
    expect(same.out).toBe('No differences between `order.saga.yaml` and `OrderStateMachine`.\n');
    expect(same.exit).toBe(0);
  });

  it('keeps the warnings of the import out of the JSON', async () => {
    const t = setup({ ...files, 'src/Order.cs': orderCode, 'src/Broken.cs': 'class {{{' });
    await t.run('diff', 'order.saga.yaml', 'src', '--format', 'json');
    expect(t.stderr()).toContain('src/Broken.cs:1: warning:');
    expect(JSON.parse(t.stdout())).toEqual({ differences: [] });
  });

  it('takes a directory of C# like import', async () => {
    const t = setup({
      'fancy.saga.yaml': fancyGolden,
      'src/FancyStateMachine.cs': fancyCode,
      'src/AuditedStateMachine.cs': auditedCode,
    });
    expect(await t.run('diff', 'fancy.saga.yaml', 'src')).toBe(0);
    expect(t.stdout()).toContain('agree');
  });
});

describe('ariadne diff, two diagrams', () => {
  /** The order saga with `edit` applied to it, as the second file of a comparison. */
  const changed = (edit: (diagram: Diagram) => void, source = orderGolden) => {
    const diagram = parseDiagram(source);
    edit(diagram);
    return serializeDiagram(diagram);
  };
  const compare = async (after: string, before = orderGolden, ...args: string[]) => {
    const t = setup({ 'old.saga.yaml': before, 'new.saga.yaml': after });
    const code = await t.run('diff', 'old.saga.yaml', 'new.saga.yaml', ...args);
    return { code, out: t.stdout(), err: t.stderr() };
  };
  const nodeNamed = (d: Diagram, name: string) => d.nodes.find((n) => n.name === name)!;
  const edgeOn = (d: Diagram, event: string) => d.edges.find((e) => e.event === event)!;

  it('exits with 0 when the two do not differ', async () => {
    const result = await compare(orderGolden);
    expect(result).toEqual({
      code: 0,
      out: 'old.saga.yaml and new.saga.yaml agree.\n',
      err: '',
    });
  });

  it('reports a renamed state by its old and new name', async () => {
    const result = await compare(
      changed((d) => {
        nodeNamed(d, 'Shipping').name = 'Dispatching';
      }),
    );
    expect(result.code).toBe(1);
    expect(result.out).toBe(
      'Structural changes:\n  State Shipping renamed to Dispatching\n1 difference.\n',
    );
  });

  it('reports added and removed states, transitions and events by name', async () => {
    const result = await compare(
      changed((d) => {
        d.nodes = d.nodes.filter((n) => n.name !== 'Shipping');
        d.edges = d.edges.filter((e) => e.event !== 'PaymentCharged' && e.event !== 'OrderShipped');
        d.nodes.push({ id: 'new', type: 'state', name: 'Refunding' });
        d.edges.push({
          id: 'new-edge',
          source: 'state-charging-payment',
          target: 'new',
          kind: 'forward',
          event: 'RefundRequested',
        });
      }),
    );
    expect(result.code).toBe(1);
    for (const line of [
      'State Shipping removed',
      'State Shipping no longer sends ShipOrder',
      'State Refunding added',
      'Transition ChargingPayment → Shipping on PaymentCharged removed',
      'Transition ChargingPayment → Refunding on RefundRequested added',
      'Event OrderShipped removed',
      'Event RefundRequested added',
    ]) {
      expect(result.out).toContain(`  ${line}\n`);
    }
    expect(result.out).not.toContain('state-charging-payment');
  });

  it('reports a transition with another target as changed, with both targets', async () => {
    const result = await compare(
      changed((d) => {
        edgeOn(d, 'StockUnavailable').target = 'state-shipping';
      }),
    );
    expect(result.out).toContain(
      'Transition from ReservingStock on StockUnavailable: target changed from Final to Shipping\n1 difference.',
    );
  });

  it('reports changed activities, requests, timers, routing slips, ignores and events', async () => {
    const result = await compare(
      changed((d) => {
        const shipping = nodeNamed(d, 'Shipping');
        shipping.activities = [{ kind: 'event', name: 'OrderPacked' }];
        shipping.requests = [{ name: 'CheckAddress' }];
        shipping.timers = [{ action: 'schedule', name: 'ShipTimeout', delay: '1d' }];
        shipping.routingSlips = [{ name: 'Fulfil', activities: [{ name: 'Pick' }] }];
        shipping.ignores = ['StockReserved'];
        d.events![0]!.correlation = 'x => x.OrderId';
      }),
    );
    for (const line of [
      'State Shipping no longer sends ShipOrder',
      'State Shipping now publishes OrderPacked',
      'State Shipping now makes request CheckAddress',
      'State Shipping now schedules timer ShipTimeout',
      'State Shipping now starts routing slip Fulfil',
      'State Shipping now ignores StockReserved',
      'Event OrderSubmitted: correlation changed from',
    ]) {
      expect(result.out).toContain(`  ${line}`);
    }
  });

  it('lists appearance and notes under their own heading after the structure', async () => {
    const result = await compare(
      changed((d) => {
        d.direction = 'left-right';
        d.spacing = 'compact';
        const shipping = nodeNamed(d, 'Shipping');
        Object.assign(shipping, {
          name: 'Dispatching',
          color: 'red',
          description: 'First line.\nSecond line.',
          retry: '3 times',
          timeout: '30s',
        });
      }),
    );
    expect(result.out).toBe(
      [
        'Structural changes:',
        '  State Shipping renamed to Dispatching',
        '',
        'Other changes:',
        '  State Dispatching: color changed from none to red',
        '  State Dispatching: description changed from none to First line.\\nSecond line.',
        '  State Dispatching: retry changed from none to 3 times',
        '  State Dispatching: timeout changed from none to 30s',
        '  Diagram: direction changed from top-bottom to left-right',
        '  Diagram: spacing changed from normal to compact',
        '7 differences.',
        '',
      ].join('\n'),
    );
  });

  it('writes a Markdown list with --format md, the values as code', async () => {
    const result = await compare(
      changed((d) => {
        nodeNamed(d, 'Shipping').name = '@team `x`';
        d.direction = 'left-right';
      }),
      orderGolden,
      '--format',
      'md',
    );
    expect(result.code).toBe(1);
    expect(result.out).toBe(
      [
        '### Structural changes',
        '',
        '- State `Shipping` renamed to `` @team `x` ``',
        '',
        '### Other changes',
        '',
        '- Diagram: direction changed from `top-bottom` to `left-right`',
        '',
      ].join('\n'),
    );
    const same = await compare(orderGolden, orderGolden, '--format', 'md');
    expect(same.out).toBe('No differences between `old.saga.yaml` and `new.saga.yaml`.\n');
    expect(same.code).toBe(0);
  });

  it('writes both lists with --format json', async () => {
    const result = await compare(
      changed((d) => {
        nodeNamed(d, 'Shipping').name = 'Dispatching';
      }),
      orderGolden,
      '--format',
      'json',
    );
    expect(result.code).toBe(1);
    expect(JSON.parse(result.out)).toEqual({
      structure: [
        {
          element: 'state',
          change: 'renamed',
          name: 'Dispatching',
          from: 'Shipping',
          to: 'Dispatching',
          message: 'State Shipping renamed to Dispatching',
        },
      ],
      other: [],
    });
    const same = await compare(orderGolden, orderGolden, '--format', 'json');
    expect(JSON.parse(same.out)).toEqual({ structure: [], other: [] });
    expect(same.code).toBe(0);
  });

  it('reads JSON, format version 1 and 2, the standard input and every diagram ending', async () => {
    const json = serializeDiagramJson(parseDiagram(orderGolden));
    const v = (n: number) =>
      `version: ${n}\nnodes:\n  - { id: s, type: start, name: Initial }\nedges: []\n`;
    const names = ['a.saga.yml', 'a.saga.json', 'a.yaml', 'a.yml', 'a.json', 'A.SAGA.YAML'];
    for (const name of names) {
      const t = setup({ 'o.saga.yaml': orderGolden, [name]: json }, {}, orderGolden);
      expect(await t.run('diff', 'o.saga.yaml', name), name).toBe(0);
      expect(await t.run('diff', '-', name), name).toBe(0);
    }
    const t = setup({ 'one.saga.yaml': v(1), 'two.saga.yaml': v(2) });
    expect(await t.run('diff', 'one.saga.yaml', 'two.saga.yaml')).toBe(0);
  });

  it('takes a directory named like a diagram, and several arguments, as C#', async () => {
    const t = setup({ 'order.saga.yaml': orderGolden, 'code.json/Order.cs': orderCode });
    expect(await t.run('diff', 'order.saga.yaml', 'code.json')).toBe(0);
    expect(t.stdout()).toContain('order.saga.yaml and OrderStateMachine agree.');
    const several = setup({ 'order.saga.yaml': orderGolden, 'Order.cs': orderCode });
    await several.run('diff', 'order.saga.yaml', 'Order.cs', 'order.saga.yaml');
    expect(several.stdout()).not.toContain('Structural changes');
  });

  it('is a usage error to mix the options of the two forms, or to name an unknown format', async () => {
    const files = { 'a.saga.yaml': orderGolden, 'O.cs': orderCode };
    for (const [args, message] of [
      [['a.saga.yaml', 'O.cs', '--format', 'xml'], 'Unknown diff format'],
      [['a.saga.yaml', 'a.saga.yaml', '--class', 'X'], '--class is for a diagram and C#'],
      [['a.saga.yaml', 'a.saga.yaml', '--format', 'xml'], 'Unknown diff format'],
    ] as const) {
      const t = setup(files);
      expect(await t.run('diff', ...args), args.join(' ')).toBe(2);
      expect(t.stderr()).toContain(message);
      expect(t.stdout()).toBe('');
    }
  });

  it('exits with 1 for a file that is not a diagram, 2 for one it cannot read', async () => {
    const invalid = await compare('version: 3\nnodes: 7\n');
    expect(invalid.code).toBe(1);
    expect(invalid.err).toContain('new.saga.yaml: not a valid saga diagram');
    expect(invalid.out).toBe('');
    const t = setup({ 'old.saga.yaml': orderGolden });
    expect(await t.run('diff', 'old.saga.yaml', 'gone.saga.yaml')).toBe(2);
    expect(await t.run('diff', 'gone.saga.yaml', 'old.saga.yaml')).toBe(2);
    expect(t.stderr()).toContain('cannot read gone.saga.yaml');
  });
});

describe('ariadne diff --base', () => {
  const file = 'docs/order.saga.yaml';
  const oldVersion = `version: 3
nodes:
  - { id: s, type: start, name: Initial }
  - { id: a, type: state, name: Waiting }
  - { id: z, type: end, name: Done }
edges:
  - { id: e1, source: s, target: a, event: Submitted }
  - { id: e2, source: a, target: z, event: Paid }
`;
  const newVersion = oldVersion.replace('name: Waiting', 'name: Charging');

  /** A repository with one commit, reachable as `ref`, that has `tree` (paths from the root). */
  function git(tree: Record<string, string>, ref = 'origin/main') {
    const calls: string[][] = [];
    const run: Io['git'] = async (args) => {
      calls.push([...args]);
      const [, folder, command, ...rest] = args;
      const ok = (stdout: string) => ({ status: 0, stdout, stderr: '' });
      if (command === 'rev-parse') {
        return rest.at(-1) === `${ref}^{commit}` ? ok('c0ffee\n') : { ...ok(''), status: 1 };
      }
      if (command === 'ls-tree') {
        const path = `${folder === '.' ? '' : `${folder}/`}${rest.at(-1)!.replace(/^\.\//, '')}`;
        return ok(path in tree ? `100644 blob ${path}\t${path}\n` : '');
      }
      return ok(tree[rest.at(-1)!]!);
    };
    return { calls, run };
  }

  it.each(['text', 'json', 'md'])(
    'prints as %s what the form with two files prints',
    async (format) => {
      const two = setup({ 'old.saga.yaml': oldVersion, [file]: newVersion });
      expect(await two.run('diff', 'old.saga.yaml', file, '--format', format)).toBe(1);
      const repo = git({ [file]: oldVersion });
      const t = setup({ [file]: newVersion }, { git: repo.run });
      expect(await t.run('diff', '--base', 'origin/main', file, '--format', format)).toBe(1);
      expect(t.stdout()).toBe(two.stdout());
      expect(t.stdout()).toContain('Charging');
      expect(t.stderr()).toBe('');
      // Git is asked in the folder of the file.
      expect(repo.calls.every(([c, folder]) => c === '-C' && folder === 'docs')).toBe(true);
    },
  );

  it('exits with 0 when the file did not change, naming the version it compared with', async () => {
    const t = setup(
      { 'order.saga.yaml': oldVersion },
      { git: git({ 'order.saga.yaml': oldVersion }).run },
    );
    expect(await t.run('diff', '--base=origin/main', 'order.saga.yaml')).toBe(0);
    expect(t.stdout()).toBe('origin/main:order.saga.yaml and order.saga.yaml agree.\n');
  });

  it.each([
    ['text', `${file} is a new diagram: it does not exist at origin/main.\n`],
    ['md', `\`${file}\` is a new diagram: it does not exist at \`origin/main\`.\n`],
    [
      'json',
      `{"newDiagram":true,"message":"${file} is a new diagram: it does not exist at origin/main.","structure":[],"other":[]}\n`,
    ],
  ])('reports a file the ref does not have in one line (%s), exit 1', async (format, line) => {
    const t = setup({ [file]: newVersion }, { git: git({}).run });
    expect(await t.run('diff', '--base', 'origin/main', file, '--format', format)).toBe(1);
    expect(t.stdout()).toBe(line);
  });

  it('does not call a new file a diagram when it is not one', async () => {
    const t = setup({ [file]: 'nodes: 1' }, { git: git({}).run });
    expect(await t.run('diff', '--base', 'origin/main', file)).toBe(1);
    expect(t.stdout()).toBe('');
    expect(t.stderr()).toContain(`${file}: not a valid saga diagram`);
  });

  it('names the version at the ref when that one is not a diagram', async () => {
    const t = setup({ [file]: newVersion }, { git: git({ [file]: 'nodes: 1' }).run });
    expect(await t.run('diff', '--base', 'origin/main', file)).toBe(1);
    expect(t.stderr()).toContain(`origin/main:${file}: not a valid saga diagram`);
  });

  it('exits with 2 for a file that is not in the working tree, without asking git', async () => {
    const repo = git({ [file]: oldVersion });
    const t = setup({}, { git: repo.run });
    expect(await t.run('diff', '--base', 'origin/main', file)).toBe(2);
    expect(t.stderr()).toBe(`ariadne: cannot read ${file}: no such file\n`);
    expect(repo.calls).toEqual([]);
  });

  it.each<[string, Io['git'], string]>([
    [
      'outside a repository',
      async () => ({
        status: 128,
        stdout: '',
        stderr: 'fatal: not a git repository (or any of the parent directories): .git\n',
      }),
      `ariadne: cannot read ${file} at nope: not a git repository (or any of the parent directories): .git\n`,
    ],
    ['with an unknown ref', git({}).run, 'ariadne: unknown git ref “nope”.\n'],
    [
      'without git on the path',
      async () => {
        throw new Error('it is not on the path');
      },
      'ariadne: cannot run git: it is not on the path\n',
    ],
    [
      'when git cannot list the commit',
      async ([, , command]) =>
        command === 'rev-parse'
          ? { status: 0, stdout: 'c0ffee\n', stderr: '' }
          : { status: 128, stdout: '', stderr: 'error: bad object\nfatal: more\n' },
      `ariadne: cannot read ${file} at nope: bad object\n`,
    ],
    [
      'when git cannot read the old version',
      async ([, , command]) =>
        command === 'cat-file'
          ? { status: 128, stdout: '', stderr: '' }
          : { status: 0, stdout: `100644 blob abc\t${file}\n`, stderr: '' },
      `ariadne: cannot read ${file} at nope: git failed\n`,
    ],
  ])('prints one line and exits with 2 %s', async (_, run, line) => {
    const t = setup({ [file]: newVersion }, { git: run });
    expect(await t.run('diff', '--base', 'nope', file)).toBe(2);
    expect(t.stderr()).toBe(line);
    expect(t.stdout()).toBe('');
  });

  it.each([
    ['a second diagram', ['--base', 'main', file, 'other.saga.yaml'], 'takes one diagram'],
    ['C# files', ['--base', 'main', file, 'Order.cs'], 'takes one diagram'],
    ['only a C# file', ['--base', 'main', 'Order.cs'], 'takes one diagram'],
    ['no file', ['--base', 'main'], 'takes one diagram'],
    ['the standard input', ['--base', 'main', '-'], 'not the standard input'],
    ['--class', ['--base', 'main', file, '--class', 'X'], '--class is for'],
    ['an empty ref', ['--base=', file], 'needs a git ref'],
    ['an unknown format', ['--base', 'main', file, '--format', 'xml'], 'Unknown diff format'],
  ])('takes --base with %s as a usage error', async (_, args, message) => {
    const t = setup({ [file]: newVersion });
    expect(await t.run('diff', ...args)).toBe(2);
    expect(t.stderr()).toContain(message);
    expect(t.stderr()).toContain('Usage:');
  });
});

describe('ariadne, files it cannot use', () => {
  const oneLine = (text: string) => {
    expect(text.trimEnd().split('\n')).toHaveLength(1);
    expect(text).not.toMatch(/\n\s+at /);
  };

  it('a directory given as the file: one line, no stack, exit 2', async () => {
    const t = setup();
    expect(await t.run('generate', 'some/dir/')).toBe(2);
    expect(t.stderr()).toBe(
      'ariadne: cannot read some/dir/: EISDIR: illegal operation on a directory, read\n',
    );
    oneLine(t.stderr());
    expect(t.stdout()).toBe('');
  });

  it('a missing file: one line, no stack, exit 2', async () => {
    const t = setup();
    expect(await t.run('lint', 'missing.saga.yaml')).toBe(2);
    expect(t.stderr()).toBe('ariadne: cannot read missing.saga.yaml: no such file\n');
    oneLine(t.stderr());
  });

  it('a binary file: reported as not a diagram, on one line, exit 1', async () => {
    const bytes = new Uint8Array(Array.from({ length: 300 }, (_, i) => (i * 37) % 256));
    const t = setup();
    t.disk.set('blob.saga.yaml', bytes);
    expect(await t.run('lint', 'blob.saga.yaml')).toBe(1);
    const [first] = t.stdout().split('\n');
    expect(first).toMatch(/^blob\.saga\.yaml: error: not a valid saga diagram: .+/);
    expect(await t.run('generate', 'blob.saga.yaml')).toBe(1);
    expect(t.stderr()).toMatch(/^blob\.saga\.yaml: not a valid saga diagram: [^\n]+\n$/);
  });

  it('YAML with a syntax error: the reason and the position on one line', async () => {
    const t = setup({ 'bad.saga.yaml': 'version: 3\nnodes: [\n  - a: b\nedges: {\n' });
    expect(await t.run('lint', 'bad.saga.yaml')).toBe(1);
    const lines = t.stdout().trimEnd().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('Not valid YAML: Block collections are not allowed');
    expect(lines[0]).toContain('at line 3, column 3');
  });

  it('-o into a folder it cannot write: one line, no stack, exit 2', async () => {
    const t = setup({ 'OrderStateMachine.cs': orderCode });
    expect(await t.run('import', 'OrderStateMachine.cs', '-o', '/readonly/out')).toBe(2);
    expect(t.stderr()).toContain(
      'ariadne: cannot write /readonly/out/OrderStateMachine.saga.yaml: read-only',
    );
    oneLine(
      t
        .stderr()
        .split('\n')
        .filter((l) => l.startsWith('ariadne:'))
        .join('\n'),
    );
    expect(t.stderr()).not.toContain('Usage:');
  });

  describe('JSON and stdin', () => {
    const json = serializeDiagramJson(parseDiagram(orderSaga));

    it('lint, export, generate and diff read JSON, from a file or from stdin', async () => {
      const t = setup({ 'order.saga.json': json, 'O.cs': orderCode }, {}, json);
      expect(await t.run('lint', 'order.saga.json', '-')).toBe(0);
      expect(await t.run('export', 'order.saga.json', '-f', 'mermaid')).toBe(0);
      expect(t.stdout()).toContain('stateDiagram-v2');
      expect(await t.run('export', '-', '-f', 'md')).toBe(0);
      expect(await t.run('generate', '-', '-o', 'out')).toBe(0);
      expect([...t.disk.keys()].some((k) => k.startsWith('out/'))).toBe(true);
      expect(await t.run('diff', 'order.saga.json', 'O.cs')).toBeLessThanOrEqual(1);
    });

    it('lint --format json: the position of an error in JSON text', async () => {
      const t = setup({ 'bad.saga.json': '{\n  "version": 3,\n  "nodes": [,]\n}\n' });
      expect(await t.run('lint', 'bad.saga.json', '--format', 'json')).toBe(1);
      const [report] = JSON.parse(t.stdout());
      expect(report.invalid).toContain('Not valid JSON');
      expect(report.location).toMatchObject({ line: 3 });
    });

    it('import --format json writes *.saga.json; the default stays YAML', async () => {
      const t = setup({ 'OrderStateMachine.cs': orderCode });
      expect(await t.run('import', 'OrderStateMachine.cs', '-o', 'd', '--format', 'json')).toBe(0);
      expect(JSON.parse(t.disk.get('d/OrderStateMachine.saga.json') as string).version).toBe(3);
      expect(await t.run('import', 'OrderStateMachine.cs', '-o', 'd')).toBe(0);
      expect(t.disk.has('d/OrderStateMachine.saga.yaml')).toBe(true);
      expect(await t.run('import', 'OrderStateMachine.cs', '--format', 'xml')).toBe(2);
    });

    it('import writes sagas of the same class name in different namespaces to distinct files', async () => {
      const other = orderCode.replace(/namespace\s+[\w.]+/, 'namespace Billing');
      const t = setup({ 'OrderStateMachine.cs': orderCode, 'Billing.cs': other });
      expect(await t.run('import', 'OrderStateMachine.cs', 'Billing.cs', '-o', 'd')).toBe(0);
      const written = [...t.disk.keys()].filter((k) => k.startsWith('d/')).sort();
      expect(written).toHaveLength(2);
      expect(written).toContain('d/Billing.OrderStateMachine.saga.yaml');
    });
  });

  describe('convert', () => {
    const json = serializeDiagramJson(parseDiagram(orderSaga));

    it('writes the other container next to the file and keeps the source', async () => {
      const t = setup({ 'docs/order.saga.yaml': orderSaga, 'docs/o.saga.json': json });
      expect(
        await t.run('convert', 'docs/order.saga.yaml', 'docs/o.saga.json', '--to', 'json'),
      ).toBe(1);
      expect(t.disk.get('docs/order.saga.json')).toBe(json);
      expect(t.disk.get('docs/order.saga.yaml')).toBe(orderSaga);
      // docs/o.saga.json would be overwritten by itself
      expect(t.stderr()).toContain('docs/o.saga.json: already exists');
      const back = setup({ 'order.saga.json': json });
      expect(await back.run('convert', 'order.saga.json', '--to', 'yaml')).toBe(0);
      expect(back.disk.get('order.saga.yaml')).toBe(serializeDiagram(parseDiagram(orderSaga)));
      expect(back.stdout()).toBe('order.saga.yaml\n');
    });

    it('stdin to -o, or to the standard output without -o; invalid input exits 1', async () => {
      const t = setup({}, {}, json);
      expect(await t.run('convert', '-', '--to', 'yaml', '-o', 'docs/order.saga.yaml')).toBe(0);
      expect(t.disk.get('docs/order.saga.yaml')).toBe(serializeDiagram(parseDiagram(orderSaga)));
      const o = setup({}, {}, json);
      expect(await o.run('convert', '-', '--to', 'yaml')).toBe(0);
      expect(o.stdout()).toBe(serializeDiagram(parseDiagram(orderSaga)));
      const bad = setup({}, {}, 'not a diagram: [');
      expect(await bad.run('convert', '-', '--to', 'json', '-o', 'x.saga.json')).toBe(1);
      expect(bad.stderr()).toContain('<stdin>: not a valid saga diagram');
      expect(bad.disk.size).toBe(0);
    });

    it('an invalid file writes nothing but the others are converted', async () => {
      const t = setup({ 'bad.saga.yaml': 'version: 9\n', 'ok.saga.yaml': orderSaga });
      expect(
        await t.run('convert', 'bad.saga.yaml', 'ok.saga.yaml', '--to', 'json', '-o', 'out'),
      ).toBe(1);
      expect(t.disk.has('out/bad.saga.json')).toBe(false);
      expect(t.disk.has('out/ok.saga.json')).toBe(true);
    });

    it('does not overwrite without --force', async () => {
      const t = setup({ 'order.saga.yaml': orderSaga, 'order.saga.json': 'old' });
      expect(await t.run('convert', 'order.saga.yaml', '--to', 'json')).toBe(1);
      expect(t.disk.get('order.saga.json')).toBe('old');
      expect(await t.run('convert', 'order.saga.yaml', '--to', 'json', '--force')).toBe(0);
      expect(t.disk.get('order.saga.json')).toBe(json);
    });

    it('--merge keeps what a person wrote and reports what was removed', async () => {
      const written = parseDiagram(orderSaga);
      const edited = {
        ...written,
        description: 'By hand',
        nodes: [
          ...written.nodes,
          { id: 'gone', type: 'state' as const, name: 'Gone', color: 'red' as const },
        ],
      };
      const t = setup({ 'order.saga.json': json, 'order.saga.yaml': serializeDiagram(edited) });
      expect(await t.run('convert', 'order.saga.json', '--to', 'yaml', '--merge')).toBe(0);
      const merged = parseDiagram(t.disk.get('order.saga.yaml') as string);
      expect(merged.description).toBe('By hand');
      expect(merged.nodes.some((n) => n.id === 'gone')).toBe(false);
      expect(t.stderr()).toContain('“Gone” removed, its color is lost');
      // unchanged structure: byte for byte
      const same = setup({ 'order.saga.json': json, 'order.saga.yaml': orderSaga });
      expect(await same.run('convert', 'order.saga.json', '--to', 'yaml', '--merge')).toBe(0);
      expect(same.disk.get('order.saga.yaml')).toBe(serializeDiagram(parseDiagram(orderSaga)));
    });

    it('--merge takes the direction of the input when the file sets none', async () => {
      const incoming = JSON.stringify({ ...JSON.parse(json), direction: 'left-right' });
      const bare = JSON.stringify({ ...JSON.parse(json), direction: undefined });
      const t = setup({ 'order.saga.json': incoming, 'order.saga.yaml': bare });
      expect(await t.run('convert', 'order.saga.json', '--to', 'yaml', '--merge')).toBe(0);
      expect(parseDiagram(t.disk.get('order.saga.yaml') as string).direction).toBe('left-right');
    });

    it('--merge into an invalid file leaves it alone', async () => {
      const t = setup({ 'order.saga.json': json, 'order.saga.yaml': 'version: 9\n' });
      expect(await t.run('convert', 'order.saga.json', '--to', 'yaml', '--merge')).toBe(1);
      expect(t.disk.get('order.saga.yaml')).toBe('version: 9\n');
    });

    it('wrong usage: no --to, bad --to, no file', async () => {
      expect(await setup().run('convert', 'a.saga.yaml')).toBe(2);
      expect(await setup().run('convert', 'a.saga.yaml', '--to', 'xml')).toBe(2);
      expect(await setup().run('convert', '--to', 'json')).toBe(2);
    });
  });
});

describe('ariadne, directories', () => {
  const json = serializeDiagramJson(parseDiagram(orderSaga));
  const tree = {
    'docs/order.saga.yaml': orderSaga,
    'docs/sub/deep/travel.saga.yml': travelBooking,
    'docs/sub/refund.saga.json': json,
    // None of these is a diagram to work on.
    'docs/notes.yaml': 'a: 1\n',
    'docs/bin/a.saga.yaml': bad,
    'docs/sub/obj/b.saga.yaml': bad,
    'docs/node_modules/c.saga.yaml': bad,
    'docs/.hidden/d.saga.yaml': bad,
  };
  const found = [
    'docs/order.saga.yaml',
    'docs/sub/refund.saga.json',
    'docs/sub/deep/travel.saga.yml',
  ];
  const written = (t: ReturnType<typeof setup>, prefix: string) =>
    [...t.disk.keys()].filter((k) => k.startsWith(prefix)).sort();

  it('lint checks every diagram below the directory, without build and hidden folders', async () => {
    const t = setup(tree);
    expect(await t.run('lint', '--format', 'json', 'docs/')).toBe(0);
    expect(JSON.parse(t.stdout()).map((r: { file: string }) => r.file)).toEqual(found);
  });

  it('lint takes files and directories, and each file once', async () => {
    const t = setup({ ...tree, 'other.saga.yaml': orderSaga });
    const args = ['docs/order.saga.yaml', 'docs', './docs/order.saga.yaml', 'other.saga.yaml'];
    expect(await t.run('lint', '--format', 'json', ...args, 'docs')).toBe(0);
    expect(JSON.parse(t.stdout()).map((r: { file: string }) => r.file)).toEqual([
      ...found,
      'other.saga.yaml',
    ]);
  });

  it.each([
    ['lint', []],
    ['export', ['-f', 'svg', '-o', 'out']],
    ['convert', ['--to', 'json']],
  ])('%s reports a directory without a diagram in one line, exit 1', async (command, args) => {
    const t = setup({ 'empty/notes.txt': 'x' });
    expect(await t.run(command, 'empty', ...args)).toBe(1);
    expect(t.stderr()).toBe(
      'empty: no diagram (*.saga.yaml, *.saga.yml, *.saga.json) in this directory.\n',
    );
    expect(t.stdout()).toBe('');
    expect(t.disk.size).toBe(1);
  });

  it('a directory without a diagram does not stop the other arguments', async () => {
    const t = setup({ 'empty/notes.txt': 'x', 'a.saga.yaml': orderSaga });
    expect(await t.run('lint', 'empty', 'a.saga.yaml')).toBe(1);
    expect(t.stdout()).toContain('in 1 file.');
  });

  it.each([
    ['svg', 'svg'],
    ['png', 'png'],
    ['md', 'md'],
    ['mermaid', 'mmd'],
    ['plantuml', 'puml'],
  ])('export --format %s writes one file per diagram, named after it', async (format, ext) => {
    const t = setup(tree);
    expect(await t.run('export', 'docs', '--format', format, '-o', 'out/')).toBe(0);
    const targets = [`out/order.${ext}`, `out/sub/refund.${ext}`, `out/sub/deep/travel.${ext}`];
    expect(written(t, 'out/')).toEqual([...targets].sort());
    expect(t.stdout()).toBe(targets.map((f) => `${f}\n`).join(''));
  });

  it('export of several files, or of a directory with one diagram, takes -o as a directory', async () => {
    const t = setup({ 'a/x.saga.yaml': orderSaga, 'y.saga.yaml': orderSaga });
    expect(await t.run('export', 'a/x.saga.yaml', 'y.saga.yaml', '-f', 'svg', '-o', 'out')).toBe(0);
    expect(written(t, 'out/')).toEqual(['out/x.svg', 'out/y.svg']);
    expect(await t.run('export', 'a', '-f', 'svg', '-o', 'one')).toBe(0);
    expect(written(t, 'one')).toEqual(['one/x.svg']);
    // The same file twice is one file: -o stays a file.
    expect(await t.run('export', 'y.saga.yaml', './y.saga.yaml', '-f', 'svg', '-o', 'y.svg')).toBe(
      0,
    );
    expect(t.disk.has('y.svg')).toBe(true);
    expect(await t.run('export', 'a', '-f', 'md')).toBe(2);
    expect(t.stderr()).toContain('needs -o <dir>');
  });

  it('export does not overwrite the file of one diagram with another, and goes on', async () => {
    const t = setup({
      'd/a.saga.json': json,
      'd/a.saga.yaml': orderSaga,
      'd/broken.saga.yaml': 'version: 9\n',
      'd/z.saga.yaml': orderSaga,
    });
    expect(await t.run('export', 'd', '-f', 'mermaid', '-o', 'out')).toBe(1);
    expect(t.stderr()).toContain(
      'd/a.saga.yaml: not written: out/a.mmd is already the file for d/a.saga.json.',
    );
    expect(t.stderr()).toContain('d/broken.saga.yaml: not a valid saga diagram');
    expect(written(t, 'out/')).toEqual(['out/a.mmd', 'out/z.mmd']);
  });

  it('convert converts every diagram below the directory, and leaves those already there', async () => {
    const t = setup(tree);
    expect(await t.run('convert', 'docs', '--to', 'json')).toBe(0);
    expect(t.stdout()).toBe('docs/order.saga.json\ndocs/sub/deep/travel.saga.json\n');
    expect(t.disk.get('docs/sub/refund.saga.json')).toBe(json);
    expect(t.disk.has('docs/bin/a.saga.json')).toBe(false);
    expect(t.stderr()).toBe('');
  });

  it('convert of a directory with -o keeps the subfolders and does not search -o', async () => {
    const t = setup(tree);
    expect(await t.run('convert', 'docs', '--to', 'yaml', '-o', 'docs/out')).toBe(0);
    const targets = [
      'docs/out/order.saga.yaml',
      'docs/out/sub/deep/travel.saga.yaml',
      'docs/out/sub/refund.saga.yaml',
    ];
    expect(written(t, 'docs/out/')).toEqual(targets);
    expect(await t.run('convert', 'docs', '--to', 'yaml', '-o', 'docs/out', '--force')).toBe(0);
    expect(written(t, 'docs/out/')).toEqual(targets);
  });

  it('convert of a directory: --force and --merge work as for files', async () => {
    const edited = serializeDiagram({ ...parseDiagram(orderSaga), description: 'By hand' });
    const files = { 'd/a.saga.json': json, 'd/a.saga.yaml': edited };
    const plain = setup(files);
    expect(await plain.run('convert', 'd', '--to', 'yaml')).toBe(1);
    expect(plain.disk.get('d/a.saga.yaml')).toBe(edited);
    expect(plain.stderr()).toContain('d/a.saga.yaml: already exists');
    const force = setup(files);
    expect(await force.run('convert', 'd', '--to', 'yaml', '--force')).toBe(0);
    expect(force.disk.get('d/a.saga.yaml')).toBe(serializeDiagram(parseDiagram(json)));
    const merge = setup(files);
    expect(await merge.run('convert', 'd', '--to', 'yaml', '--merge')).toBe(0);
    expect(parseDiagram(merge.disk.get('d/a.saga.yaml') as string).description).toBe('By hand');
  });

  it('convert writes two diagrams with the same target once', async () => {
    const other = serializeDiagram(parseDiagram(travelBooking));
    const t = setup({ 'd/a.saga.yaml': orderSaga, 'd/a.saga.yml': other });
    expect(await t.run('convert', 'd', '--to', 'json', '--force')).toBe(1);
    expect(t.disk.get('d/a.saga.json')).toBe(json);
    expect(t.stderr()).toContain('d/a.saga.yml: not written');
  });

  it('a subfolder that cannot be listed: one line, exit 2', async () => {
    const t = setup(
      {},
      {
        list: async (path) => {
          if (path === 'd/locked') throw new Error('permission denied');
          return [{ path: 'd/locked', name: 'locked', directory: true }];
        },
      },
    );
    expect(await t.run('lint', 'd')).toBe(2);
    expect(t.stderr()).toBe('ariadne: cannot read d/locked: permission denied\n');
  });
});
