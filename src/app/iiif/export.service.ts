import { Service, computed, inject } from '@angular/core';
import { saveAs } from 'file-saver';
import { AnnotationService } from '../services/annotation/annotation.service';
import { EntityDescriptionService } from '../services/entity-description/entity-description.service';
import { MessageService } from '../services/message/message.service';
import { ProcessingService } from '../services/processing/processing.service';
import { TranslateService } from '../services/translate/translate.service';
import { exportManifest, type ManifestExportInput } from './exporter';
import { IIIFImportService } from './import.service';
import { getEffectiveModelTransform } from './loaded-model-placement';
import {
  importedSceneExportInput,
  manifestFileName,
  manifestIds,
  type SceneExportInput,
} from './scene-export';

const isExportableMediaType = (mediaType: string | undefined) =>
  mediaType === 'model' || mediaType === 'entity';

/**
 * Exports the loaded entity as a IIIF Presentation 4.0 manifest (download): its model(s) where
 * they are displayed, settings, annotations and descriptive metadata. An imported IIIF scene keeps
 * what the manifest had (models, Canvases, cameras, lights, labels, comment texts, activations).
 */
@Service()
export class IIIFExportService {
  #processing = inject(ProcessingService);
  #annotations = inject(AnnotationService);
  #iiifImport = inject(IIIFImportService);
  #entityDescription = inject(EntityDescriptionService);
  #message = inject(MessageService);
  #translate = inject(TranslateService);

  /** IIIF export is only offered for 3D models */
  public isExportable = computed(() => isExportableMediaType(this.#processing.mediaType()));

  public async exportEntity() {
    const entity = this.#processing.entity();
    if (!entity) return;
    if (!isExportableMediaType(entity.mediaType)) {
      this.#message.error(
        this.#translate.getTranslation('k_dialog-iiif-import-export-not-3d-error'),
      );
      return;
    }

    // Read before any await: the export shows the state when it was requested.
    const annotations = this.#annotations.activeAnnotations();
    const settings = this.#processing.settings().localSettings;
    const toAbsolute = (url: string) => new URL(url, window.location.href).toString();
    const warnings: string[] = [];
    let modelInput: SceneExportInput | Pick<ManifestExportInput, 'modelUrl' | 'modelTransform'>;
    const iiifScene = this.#iiifImport.getScene(entity);
    if (iiifScene && (iiifScene.models.length || iiifScene.canvases.length)) {
      const scene = importedSceneExportInput(iiifScene, entity.name, {
        toAbsolute,
        placementOf: getEffectiveModelTransform,
      });
      warnings.push(...scene.warnings);
      modelInput = scene.input;
    } else {
      const resolvedUrl = this.#processing.resolveEntityModelUrl(entity);
      if (!resolvedUrl) {
        this.#message.error(
          this.#translate.getTranslation('k_dialog-iiif-import-export-no-model-error'),
        );
        return;
      }
      // Kompakkt auto-places the model; export where it is actually displayed.
      const placement = getEffectiveModelTransform(this.#processing.meshes());
      warnings.push(...placement.warnings);
      modelInput = { modelUrl: toAbsolute(resolvedUrl), modelTransform: placement.transform };
    }

    const { manifest, warnings: exportWarnings } = exportManifest({
      entityId: String(entity._id),
      entityName: entity.name,
      descriptive: await this.#entityDescription.descriptiveProperties(entity),
      ...modelInput,
      settings,
      annotations,
      ...manifestIds(window.location.href, String(entity._id)),
    });
    warnings.push(...exportWarnings);
    warnings.forEach(warning => console.warn('[IIIF export]', warning));
    if (warnings.length) {
      const more = warnings.length > 1 ? ` (+${warnings.length - 1} more, see console)` : '';
      this.#message.info(`${warnings[0]}${more}`);
    }

    saveAs(
      new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/ld+json;charset=utf-8' }),
      manifestFileName(entity.name),
    );
  }
}
