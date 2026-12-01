import { NgTemplateOutlet } from '@angular/common';
import { Component, inject } from '@angular/core';
import { FileActions } from './file-actions';
import { EditorHost } from './host/editor-host';
import { Icon } from './editor/icon';
import { Theme } from './theme';
import { ToolbarSlot } from './toolbar-slot';

/**
 * The toolbar of the shell: brand, file actions, and the theme. The mounted editor
 * adds its own controls through the {@link ToolbarSlot}. Not in a host (VS Code), which has none.
 */
@Component({
  imports: [FileActions, Icon, NgTemplateOutlet],
  selector: 'app-toolbar',
  styleUrl: './toolbar.scss',
  templateUrl: './toolbar.html',
})
export class Toolbar {
  protected readonly embedded = inject(EditorHost).embedded;
  protected readonly slot = inject(ToolbarSlot);
  protected readonly theme = inject(Theme);
}
