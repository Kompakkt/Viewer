import { Component, computed, inject, signal, viewChildren } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { saveAs } from 'file-saver';
import { ButtonComponent, TooltipDirective } from '@kompakkt/komponents';
import { FluentPipe } from '../../../pipes/fluent.pipe';
import { AnnotationService } from '../../../services/annotation/annotation.service';
import { exportManifest, type ManifestExportInput as ExportInput } from '../../../iiif/exporter';
import { getEffectiveModelTransform } from '../../../iiif/loaded-model-placement';
import { digitalEntityToDescriptive, type DescriptiveProperties } from '../../../iiif/metadata';
import { isDigitalEntity, type IEntity } from '@kompakkt/common';
import { BackendService } from '../../../services/backend/backend.service';
import { MessageService } from '../../../services/message/message.service';
import { ProcessingService } from '../../../services/processing/processing.service';
import { UserdataService } from '../../../services/userdata/userdata.service';
import { AnnotationComponentForEditorComponent } from '../annotation/annotation-for-editor.component';
import { AnnotationComponent } from '../annotation/annotation.component';

const isIIIFExportableMediaType = (mediaType: string | undefined) =>
  mediaType === 'model' || mediaType === 'entity';

@Component({
  selector: 'app-annotations-editor',
  templateUrl: './annotations-editor.component.html',
  styleUrls: ['./annotations-editor.component.scss'],

  imports: [
    AnnotationComponentForEditorComponent,
    MatIconModule,
    FluentPipe,
    TooltipDirective,
    ButtonComponent,
  ],
})
export class AnnotationsEditorComponent {
  readonly annotationsList = viewChildren(AnnotationComponent);

  annotationService = inject(AnnotationService);
  processing = inject(ProcessingService);
  userdata = inject(UserdataService);
  message = inject(MessageService);
  backend = inject(BackendService);

  /**
   * Descriptive properties for the IIIF export: those of an imported manifest as they are,
   * otherwise from the entity's digital entity (fetched if the entity only references it).
   */
  private async descriptiveProperties(entity: IEntity): Promise<DescriptiveProperties> {
    const iiifScene = this.processing.getIIIFScene(entity);
    if (iiifScene) return (iiifScene.descriptive ?? {}) as DescriptiveProperties;
    // Standalone, default and fallback entities have no digital entity on the server.
    if (
      this.processing.isStandalone() ||
      this.processing.isDefaultEntity() ||
      this.processing.isFallbackEntity()
    ) {
      return {};
    }
    const related = entity.relatedDigitalEntity;
    if (isDigitalEntity(related)) return digitalEntityToDescriptive(related);
    const id = (related as { _id?: unknown } | undefined)?._id;
    if (id === undefined || id === null) return {};
    const fetched = await this.backend.getDigitalEntity(String(id)).catch(() => undefined);
    return digitalEntityToDescriptive(fetched);
  }

  // external
  isDefaultAnnotationMode = computed(() => {
    const hasAnnotationAllowance = this.processing.hasAnnotationAllowance();
    const isCompilationLoaded = this.processing.compilation() !== undefined;
    return hasAnnotationAllowance && !isCompilationLoaded;
  });

  // TODO: Is this check correct?
  isForbidden = computed(() => {
    const isInUpload = this.processing.isInUpload();
    const hasAnnotationAllowance = this.processing.hasAnnotationAllowance();
    const isCompilationLoaded = this.processing.compilation() !== undefined;
    const isDefaultEntityLoaded = this.processing.isDefaultEntity();
    return !isInUpload && !hasAnnotationAllowance && !isCompilationLoaded && !isDefaultEntityLoaded;
  });

  /** IIIF export is only offered for 3D models */
  isIIIFExportable = computed(() => isIIIFExportableMediaType(this.processing.mediaType()));

  exportAnnotations() {
    const activeAnnotations = this.annotationService.activeAnnotations();
    saveAs(
      new Blob([JSON.stringify(activeAnnotations)], {
        type: 'text/plain;charset=utf-8',
      }),
      'annotations.json',
    );
  }

  #dismissedNotes = signal<string[]>([]);
  isDismissed(note: string) {
    return this.#dismissedNotes().includes(note);
  }

  closeNote(note: string) {
    this.#dismissedNotes.update(notes => [...notes, note]);
  }

  async exportIIIFManifest() {
    const entity = this.processing.entity();
    if (!entity) return;
    if (!isIIIFExportableMediaType(entity.mediaType)) {
      this.message.error('IIIF export is only available for 3D models.');
      return;
    }
    const annotations = this.annotationService.activeAnnotations();
    const settings = this.processing.settings();

    const toAbsolute = (url: string) => new URL(url, window.location.href).toString();
    const placementWarnings: string[] = [];
    let modelInput: Pick<
      ExportInput,
      | 'modelUrl'
      | 'modelTransform'
      | 'models'
      | 'canvases'
      | 'camera'
      | 'cameraAlternatives'
      | 'lights'
      | 'labels'
      | 'commentSources'
      | 'commentActivations'
    >;

    const iiifScene = this.processing.getIIIFScene(entity);
    if (iiifScene && (iiifScene.models.length || iiifScene.canvases.length)) {
      // Imported IIIF scene: export every model where it is displayed, the Canvases as placed
      // in the manifest and the manifest's default camera (none: the importer places it).
      modelInput = {
        models: iiifScene.models.map(model => {
          const placement = getEffectiveModelTransform(model.meshes);
          placementWarnings.push(...placement.warnings);
          return {
            url: toAbsolute(model.url),
            transform: placement.transform,
            sourceId: model.annotationId,
            ...(model.hidden ? { hidden: true } : {}),
          };
        }),
        canvases: iiifScene.canvases.map(({ canvas, transforms, position, polygonZ }) => ({
          canvas,
          transforms,
          position,
          polygonZ,
        })),
        camera: iiifScene.describeCamera?.() ?? null,
        cameraAlternatives: iiifScene.describeCameraAlternatives(),
        lights: iiifScene.describeLights(),
        // Languages of the imported manifest are kept while the texts are unchanged.
        labels: entity.name === iiifScene.name ? iiifScene.labels : undefined,
        // Show/hide steps of imported activating annotations, by comment.
        commentActivations: Object.fromEntries(
          iiifScene.comments
            .filter(comment => comment.activationSteps?.length)
            .map(comment => [
              comment.annotationId,
              comment.activationSteps!.map(step => ({
                sourceId: step.annotationId,
                actions: step.actions,
              })),
            ]),
        ),
        commentSources: Object.fromEntries(
          iiifScene.comments.map(({ annotationId, title, description, bodies }) => [
            annotationId,
            { title, description, bodies: bodies ?? [] },
          ]),
        ),
      };
    } else {
      const resolvedUrl = this.processing.resolveEntityModelUrl(entity);
      if (!resolvedUrl) {
        this.message.error('This object has no model file that could be exported.');
        return;
      }
      // Kompakkt auto-places the model; export where it is actually displayed.
      const placement = getEffectiveModelTransform(this.processing.meshes());
      placementWarnings.push(...placement.warnings);
      modelInput = { modelUrl: toAbsolute(resolvedUrl), modelTransform: placement.transform };
    }

    const viewerBase = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, '')}`;
    const entityId = encodeURIComponent(String(entity._id));

    const descriptive = await this.descriptiveProperties(entity);
    const { manifest, warnings: exportWarnings } = exportManifest({
      entityId: String(entity._id),
      entityName: entity.name,
      descriptive,
      ...modelInput,
      settings: settings.localSettings,
      annotations,
      manifestId: `${viewerBase}?entity=${entityId}`,
      baseId: `${viewerBase}iiif/${entityId}`,
    });
    const warnings = [...placementWarnings, ...exportWarnings];
    warnings.forEach(warning => console.warn('[IIIF export]', warning));
    if (warnings.length) {
      const more = warnings.length > 1 ? ` (+${warnings.length - 1} more, see console)` : '';
      this.message.info(`${warnings[0]}${more}`);
    }

    const fileName = `${entity.name.replace(/[^\w-]+/g, '_') || 'entity'}-iiif-manifest.json`;
    saveAs(
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/ld+json;charset=utf-8' }),
      fileName,
    );
  }
}
