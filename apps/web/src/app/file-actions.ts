import { Component, computed, inject, viewChild } from '@angular/core';
import { DocumentRegistry, OpenDocument } from './document-registry';
import { documentShortcutCode } from './document-shortcut';
import { DocumentStart } from './document-start';
import { Icon } from './editor/icon';
import { ImportDialog } from './editor/import-dialog';
import { NewDiagramDialog } from './editor/new-diagram-dialog';
import { SamplesDialog } from './editor/samples-dialog';
import { commitTyping } from './editor/text-entry';
import { AppErrors } from './error-handler';
import { EditorHost } from './host/editor-host';
import { SagaImport } from './import/saga-import';
import { Sample, findSample, sampleDiagram } from './samples';
import { takeStartParams } from './sample-link';
import { DiagramDocument } from './storage/diagram-document';
import { FileRef, FileStorage, OpenedFile, isSameFile } from './storage/file-storage';

/**
 * The file actions of the shell (ADR 0025): New, Samples, Open and Import C# each open a document
 * in a tab of its own (Open shows the tab that already has the file); Save and Save as write the
 * active one. Not in a host (VS Code), which owns the files.
 */
@Component({
  selector: 'app-file-actions',
  imports: [Icon, NewDiagramDialog, SamplesDialog, ImportDialog],
  host: { '(window:keydown)': 'onKeydown($event)' },
  templateUrl: './file-actions.html',
  styleUrl: './file-actions.scss',
})
export class FileActions {
  private readonly registry = inject(DocumentRegistry);
  private readonly storage = inject(FileStorage);
  private readonly sagaImport = inject(SagaImport);
  private readonly errors = inject(AppErrors);
  protected readonly embedded = inject(EditorHost).embedded;

  private readonly newDialog = viewChild.required(NewDiagramDialog);
  private readonly samplesDialog = viewChild.required(SamplesDialog);
  private readonly importDialog = viewChild.required(ImportDialog);

  /** The document Save and Save as act on. */
  private readonly active = computed(() => this.registry.activeGet(DiagramDocument));
  protected readonly dirty = computed(() => this.active()?.dirty() ?? false);

  constructor() {
    // A link such as `?sample=order` opens that sample (not in a host, which owns the document).
    if (!this.embedded) void this.openSampleFromUrl();
  }

  /** Asks for the saga's name (and description) first, so a new diagram never starts unnamed. */
  protected async newDiagram(): Promise<void> {
    const details = await this.newDialog().open();
    if (!details) return;
    this.documentOf(this.registry.open()).newDiagram(details);
  }

  protected async openSample(): Promise<void> {
    const sample = await this.samplesDialog().open();
    if (sample) this.openSampleTab(sample);
  }

  /** Picks a file, then shows the tab that already has it or opens it in a new one. */
  protected async open(): Promise<void> {
    const before = this.active();
    let opened: OpenedFile | null;
    try {
      opened = await this.storage.open();
    } catch (e) {
      before?.setError((e as Error).message);
      return;
    }
    if (!opened) return;
    const known = await this.findOpen(opened.ref);
    if (known) {
      this.registry.activate(known.id);
      return;
    }
    const previousId = this.registry.activeId();
    const tab = this.registry.open();
    const document = this.documentOf(tab);
    if (await document.open(opened)) return;
    // An invalid file leaves no empty tab behind; the reason is shown on the document the user came from.
    const error = document.error();
    this.registry.close(tab.id);
    if (previousId) this.registry.activate(previousId);
    before?.setError(error);
  }

  /**
   * Builds a diagram from MassTransit saga state machines in C# files. Everything happens here in
   * the browser; the diagram opens as a new, unsaved one, after the user has seen what was found
   * and what could not be shown.
   */
  protected async importCsharp(): Promise<void> {
    const files = await this.sagaImport.pick();
    if (!files) return;
    const current = this.active();
    current?.setNotice('Reading the C# files…');
    try {
      const result = await this.sagaImport.read(files);
      current?.setNotice(null);
      const saga = await this.importDialog().open(result, files.length);
      if (saga) this.documentOf(this.registry.open()).openImported(saga.diagram);
    } catch (e) {
      current?.setNotice(null);
      current?.setError(`The C# files could not be read: ${(e as Error).message}`);
    }
  }

  protected save(): void {
    void this.active()?.save();
  }

  protected saveAs(): void {
    void this.active()?.saveAs();
  }

  protected onKeydown(event: KeyboardEvent): void {
    if (this.embedded) return;
    // Alt+N: the same as New; the tab keys are the tab bar's.
    if (documentShortcutCode(event) === 'KeyN') {
      void this.newDiagram();
      event.preventDefault();
      return;
    }
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key?.toLowerCase();
    if (key !== 's' && key !== 'o') return;
    // The field the user is in applies its edit first.
    commitTyping(event.target);
    if (key === 'o') void this.open();
    else if (event.shiftKey) this.saveAs();
    else this.save();
    event.preventDefault();
  }

  /** Opens a sample as an unsaved copy, under the name of the sample's file, in a new tab. */
  private openSampleTab(sample: Sample): DocumentStart {
    const tab = this.registry.open();
    this.documentOf(tab).openSample(sampleDiagram(sample), sample.fileName);
    return tab.injector.get(DocumentStart);
  }

  /**
   * `?sample=<id>` in the address: opens that sample like Samples does; `&path=example` also shows the
   * path of its example instance, on the diagram and as a timeline. What cannot be opened is said so.
   */
  private async openSampleFromUrl(): Promise<void> {
    const { sample: id, path } = takeStartParams();
    if (!id) return;
    const sample = await findSample(id);
    if (!sample) {
      this.errors.report(`There is no sample ${id}.`);
      return;
    }
    const start = this.openSampleTab(sample);
    if (!path) return;
    if (path !== 'example' || !sample.path) {
      this.errors.report(
        path === 'example'
          ? `The sample ${id} has no example path.`
          : `There is no path “${path}”: use path=example.`,
      );
      return;
    }
    start.showPath(sample.path);
  }

  private documentOf(tab: OpenDocument): DiagramDocument {
    return tab.injector.get(DiagramDocument);
  }

  private async findOpen(ref: FileRef): Promise<OpenDocument | undefined> {
    for (const tab of this.registry.documents()) {
      const file = this.documentOf(tab).file();
      if (file && (await isSameFile(ref, file))) return tab;
    }
    return undefined;
  }
}
