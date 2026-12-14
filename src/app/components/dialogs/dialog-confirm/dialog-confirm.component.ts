import { Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { ButtonComponent, ButtonRowComponent } from '@kompakkt/komponents';
import { FluentPipe } from '../../../pipes/fluent.pipe';

export type ConfirmDialogData = {
  title?: string;
  message: string;
  confirmLabel?: string;
};

@Component({
  selector: 'app-dialog-confirm',
  templateUrl: './dialog-confirm.component.html',
  styleUrls: ['./dialog-confirm.component.scss'],
  imports: [FluentPipe, ButtonComponent, ButtonRowComponent],
})
export class DialogConfirmComponent {
  dialogRef = inject<MatDialogRef<DialogConfirmComponent>>(MatDialogRef);
  data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);

  confirm() {
    this.dialogRef.close(true);
  }

  cancel() {
    this.dialogRef.close(false);
  }
}
