import { parseEditorMessage, parseHostMessage, readCopy, writeCopy } from './index';

const file = (over: object = {}) =>
  JSON.stringify({
    version: 3,
    nodes: [{ id: 'state-1', type: 'state', name: 'Paid' }],
    edges: [],
    ...over,
  });

const notCopies: unknown[] = [
  undefined,
  42,
  '',
  'hello',
  'null',
  '[]',
  file({ version: 2 }),
  file({ version: 4 }),
  file({ nodes: [] }),
  file({ nodes: 'all' }),
  file({ edges: [{ id: 'e', source: 'state-1', target: 'gone' }] }),
];

describe('writeCopy and readCopy', () => {
  it('keeps the states with everything they carry, and their transitions', () => {
    const fragment = {
      nodes: [
        {
          id: 'state-1',
          type: 'state' as const,
          name: 'Paid',
          activities: [{ kind: 'command' as const, name: 'ShipOrder' }],
        },
        { id: 'end-1', type: 'end' as const, name: 'Done' },
      ],
      edges: [
        { id: 'edge-1', source: 'state-1', target: 'end-1', kind: 'forward' as const, event: 'Go' },
      ],
    };
    expect(readCopy(writeCopy(fragment))).toEqual(fragment);
  });
});

describe('parseHostMessage', () => {
  it('reads init with its settings', () => {
    expect(
      parseHostMessage({
        v: 1,
        type: 'init',
        text: 'x',
        theme: 'dark',
        settings: { autoLayout: false },
      }),
    ).toEqual({ v: 1, type: 'init', text: 'x', theme: 'dark', settings: { autoLayout: false } });
  });

  it('fills missing settings with the defaults', () => {
    const message = parseHostMessage({ v: 1, type: 'init', text: '', theme: 'light' });
    expect(message).toMatchObject({ settings: { autoLayout: true } });
  });

  it('reads documentChanged and theme', () => {
    expect(parseHostMessage({ v: 1, type: 'documentChanged', text: 'a' })).toEqual({
      v: 1,
      type: 'documentChanged',
      text: 'a',
    });
    expect(parseHostMessage({ v: 1, type: 'theme', kind: 'high-contrast' })).toEqual({
      v: 1,
      type: 'theme',
      kind: 'high-contrast',
    });
  });

  it('reads a clipboard', () => {
    const content = file();
    expect(parseHostMessage({ v: 1, type: 'clipboard', content })).toEqual({
      v: 1,
      type: 'clipboard',
      content,
    });
  });

  it.each(notCopies)('rejects a clipboard with the content %j', (content) => {
    expect(parseHostMessage({ v: 1, type: 'clipboard', content })).toBeNull();
  });

  it('rejects a clipboard of another protocol version', () => {
    expect(parseHostMessage({ v: 2, type: 'clipboard', content: file() })).toBeNull();
  });

  it.each([
    null,
    'init',
    42,
    {},
    { type: 'init', text: '', theme: 'dark' },
    { v: 2, type: 'documentChanged', text: '' },
    { v: 1, type: 'documentChanged' },
    { v: 1, type: 'init', text: '', theme: 'sepia' },
    { v: 1, type: 'theme', kind: 'blue' },
    { v: 1, type: 'requestExport', format: 'svg' },
    { v: 1, type: 'edit', text: '' },
  ])('rejects %j', (data) => {
    expect(parseHostMessage(data)).toBeNull();
  });
});

describe('parseEditorMessage', () => {
  it('reads a copy', () => {
    const content = file();
    expect(parseEditorMessage({ v: 1, type: 'copy', content })).toEqual({
      v: 1,
      type: 'copy',
      content,
    });
  });

  it.each(notCopies)('rejects a copy with the content %j', (content) => {
    expect(parseEditorMessage({ v: 1, type: 'copy', content })).toBeNull();
  });

  it('rejects a copy of another protocol version', () => {
    expect(parseEditorMessage({ v: 2, type: 'copy', content: file() })).toBeNull();
  });

  it('reads ready, showAsText, edit and error', () => {
    expect(parseEditorMessage({ v: 1, type: 'ready' })).toEqual({ v: 1, type: 'ready' });
    expect(parseEditorMessage({ v: 1, type: 'showAsText' })).toEqual({ v: 1, type: 'showAsText' });
    expect(parseEditorMessage({ v: 1, type: 'edit', text: 'a' })).toEqual({
      v: 1,
      type: 'edit',
      text: 'a',
    });
    expect(parseEditorMessage({ v: 1, type: 'error', message: 'bad' })).toEqual({
      v: 1,
      type: 'error',
      message: 'bad',
    });
  });

  it('reads goToCode with its target', () => {
    expect(
      parseEditorMessage({ v: 1, type: 'goToCode', target: { kind: 'state', id: 'state-1' } }),
    ).toEqual({ v: 1, type: 'goToCode', target: { kind: 'state', id: 'state-1' } });
    expect(
      parseEditorMessage({
        v: 1,
        type: 'goToCode',
        target: { kind: 'transition', id: 'e1', x: 1 },
      }),
    ).toEqual({ v: 1, type: 'goToCode', target: { kind: 'transition', id: 'e1' } });
  });

  it.each([
    { v: 1, type: 'goToCode' },
    { v: 1, type: 'goToCode', target: { kind: 'node', id: 'a' } },
    { v: 1, type: 'goToCode', target: { kind: 'state' } },
    { v: 1, type: 'goToCode', target: 'state-1' },
  ])('rejects the bad goToCode %j', (data) => {
    expect(parseEditorMessage(data)).toBeNull();
  });

  it.each([
    undefined,
    {},
    { v: 1 },
    { v: 0, type: 'ready' },
    { v: 1, type: 'edit' },
    { v: 1, type: 'error', message: 1 },
    { v: 1, type: 'init', text: '', theme: 'dark' },
  ])('rejects %j', (data) => {
    expect(parseEditorMessage(data)).toBeNull();
  });
});
