import { Component, computed, ElementRef, inject, signal, viewChild } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import {
  ButtonComponent,
  ButtonRowComponent,
  InputComponent,
  MenuOptionComponent,
  SelectComponent,
  TextareaComponent,
} from '@kompakkt/komponents';
import { EXAMPLE_MANIFEST_GROUPS } from '../../../iiif/example-manifests';
import { IIIFExportService } from '../../../iiif/export.service';
import { IIIFImportService } from '../../../iiif/import.service';
import { MessageService } from '../../../services/message/message.service';
import { ProcessingService } from '../../../services/processing/processing.service';
import { TranslateService } from '../../../services/translate/translate.service';
import { FluentPipe } from '../../../pipes/fluent.pipe';

@Component({
  selector: 'app-dialog-iiif-import',
  templateUrl: './dialog-iiif-import.component.html',
  styleUrls: ['./dialog-iiif-import.component.scss'],
  imports: [
    ButtonComponent,
    ButtonRowComponent,
    InputComponent,
    MenuOptionComponent,
    SelectComponent,
    TextareaComponent,
    FluentPipe,
  ],
})
export class DialogIiifImportComponent {
  // Optional so the component also works when embedded outside a MatDialog
  private dialogRef = inject(MatDialogRef, { optional: true });
  private iiifImport = inject(IIIFImportService);
  private message = inject(MessageService);
  private iiifExport = inject(IIIFExportService);
  private processing = inject(ProcessingService);
  private translate = inject(TranslateService);

  /**
   * An imported scene is loaded: it can be exported again (with the changes made in Kompakkt),
   * e.g. in the demo mode, which shows no annotation editor with its export button.
   */
  canExport = computed(
    () => this.iiifExport.isExportable() && !!this.iiifImport.getScene(this.processing.entity()),
  );
  isExporting = signal(false);

  manifestUrl = signal('');
  manifestJsonText = signal('');
  isImportingUrl = signal(false);
  manifestFile = signal<File | undefined>(undefined);
  isImportingFile = signal(false);
  fileInput = viewChild.required<ElementRef<HTMLInputElement>>('fileInput');

  exampleManifestGroups = EXAMPLE_MANIFEST_GROUPS;

  async importExampleManifest(url: string) {
    try {
      await this.iiifImport.importFromUrl(url);
      this.closeDialogIfPresent();
    } catch (error) {
      console.error(error);
      this.message.error(this.translate.getTranslation('k_dialog-iiif-import-example-error'));
    }
  }

  onExampleManifestSelect(value: string) {
    const selected = this.exampleManifestGroups
      .flatMap(group => group.manifests)
      .find(ex => ex.value === value);
    if (selected?.url) {
      void this.importExampleManifest(selected.url);
    }
  }

  async exportManifest() {
    if (this.isExporting()) return;
    this.isExporting.set(true);
    try {
      await this.iiifExport.exportEntity();
    } finally {
      this.isExporting.set(false);
    }
  }

  private closeDialogIfPresent() {
    this.dialogRef?.close();
  }

  async importFromUrl() {
    const manifestUrl = this.manifestUrl()
      .trim()
      .replace(/^['"]|['"]$/g, '');
    if (!manifestUrl || this.isImportingUrl()) return;
    this.isImportingUrl.set(true);
    try {
      await this.iiifImport.importFromUrl(manifestUrl);
      this.closeDialogIfPresent();
    } catch (error) {
      console.error(error);
      this.message.error(this.translate.getTranslation('k_dialog-iiif-import-url-error'));
    } finally {
      this.isImportingUrl.set(false);
    }
  }

  onManifestFileSelected(event: Event) {
    this.manifestFile.set((event.target as HTMLInputElement).files?.[0]);
  }

  async importFromFile() {
    const file = this.manifestFile();
    if (!file || this.isImportingFile()) return;
    this.isImportingFile.set(true);
    try {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch (error) {
        console.error(error);
        this.message.error(
          this.translate.getTranslation('k_dialog-iiif-import-file-invalid-json', {
            name: file.name,
          }),
        );
        return;
      }
      await this.iiifImport.importJson(parsed as object);
      this.manifestFile.set(undefined);
      this.fileInput().nativeElement.value = '';
      this.closeDialogIfPresent();
    } catch (error) {
      console.error(error);
      this.message.error(this.translate.getTranslation('k_dialog-iiif-import-file-error'));
    } finally {
      this.isImportingFile.set(false);
    }
  }

  async importFromJsonText() {
    const text = this.manifestJsonText();
    if (!text.trim()) return;
    try {
      const parsed = JSON.parse(text);
      await this.iiifImport.importJson(parsed);
      this.closeDialogIfPresent();
    } catch (error) {
      console.error(error);
      this.message.error(this.translate.getTranslation('k_dialog-iiif-import-json-error'));
    }
  }
}
