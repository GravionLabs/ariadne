import { Component, ElementRef, signal, viewChild } from '@angular/core';

/** What the user chose for a document with unsaved changes that is about to close. */
export type UnsavedChoice = 'save' | 'discard' | 'cancel';

/**
 * Asks what to do with the unsaved changes of a document that is closing: Save, Discard or Cancel.
 * A native modal `<dialog>` (focus trap, Escape and backdrop come with it); Escape cancels.
 */
@Component({
  selector: 'app-unsaved-dialog',
  templateUrl: './unsaved-dialog.html',
  styleUrl: './unsaved-dialog.scss',
})
export class UnsavedDialog {
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private choice: UnsavedChoice = 'cancel';
  private settle: ((choice: UnsavedChoice) => void) | undefined;

  protected readonly name = signal('');

  /** Shows the dialog for the document called `name`; resolves to what the user chose. */
  ask(name: string): Promise<UnsavedChoice> {
    this.name.set(name);
    this.choice = 'cancel';
    return new Promise((resolve) => {
      this.settle = resolve;
      this.dialog().nativeElement.showModal();
    });
  }

  protected choose(choice: UnsavedChoice): void {
    this.choice = choice;
    this.dialog().nativeElement.close();
  }

  /** Fires for every button and Escape alike. */
  protected onClose(): void {
    this.settle?.(this.choice);
    this.settle = undefined;
  }
}
