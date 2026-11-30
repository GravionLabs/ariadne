import { DatePipe } from '@angular/common';
import { Component, inject } from '@angular/core';
import { DraftRecovery } from './storage/draft-recovery';

/** Offers the unsaved edits of an earlier session (a crash, a closed tab, a reload) back. */
@Component({
  selector: 'app-draft-banner',
  imports: [DatePipe],
  templateUrl: './draft-banner.html',
  styleUrl: './draft-banner.scss',
})
export class DraftBanner {
  protected readonly recovery = inject(DraftRecovery);
}
