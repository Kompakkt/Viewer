import { Service, computed, effect, inject, signal } from '@angular/core';
import { isDigitalEntity, type IEntity } from '@kompakkt/common';
import { IIIFImportService } from '../../iiif/import.service';
import {
  descriptiveForDisplay,
  digitalEntityToDescriptive,
  hasDisplayContent,
  type DescriptiveDisplay,
  type DescriptiveProperties,
} from '../../iiif/metadata';
import { BackendService } from '../backend/backend.service';
import { ProcessingService } from '../processing/processing.service';
import { TranslateService } from '../translate/translate.service';

/**
 * Descriptive information of the loaded entity (summary, metadata, rights, …), for the info panel
 * and the IIIF export: that of an imported IIIF manifest, or that of a Kompakkt object's digital
 * entity.
 */
@Service()
export class EntityDescriptionService {
  #processing = inject(ProcessingService);
  #iiifImport = inject(IIIFImportService);
  #backend = inject(BackendService);
  #translate = inject(TranslateService);

  /**
   * Descriptive properties of the entity: those of an imported IIIF manifest as they are,
   * otherwise from the entity's digital entity (fetched if the entity only references it).
   */
  public async descriptiveProperties(entity: IEntity | undefined): Promise<DescriptiveProperties> {
    if (!entity) return {};
    const iiifScene = this.#iiifImport.getScene(entity);
    if (iiifScene) return (iiifScene.descriptive ?? {}) as DescriptiveProperties;
    // Standalone, default and fallback entities have no digital entity on the server.
    if (['standalone_entity', 'default', 'fallback'].includes(String(entity._id))) return {};
    const related = entity.relatedDigitalEntity;
    if (isDigitalEntity(related)) return digitalEntityToDescriptive(related);
    const id = (related as { _id?: unknown } | undefined)?._id;
    if (id === undefined || id === null) return {};
    const fetched = await this.#backend.getDigitalEntity(String(id)).catch(() => undefined);
    return digitalEntityToDescriptive(fetched);
  }

  /** Descriptive properties of the loaded entity, resolved whenever the entity changes. */
  #entityDescriptive = signal<DescriptiveProperties | undefined>(undefined);

  #resolveEntityDescriptive = effect(() => {
    const entity = this.#processing.entity();
    this.#entityDescriptive.set(undefined);
    if (!entity) return;
    void this.descriptiveProperties(entity).then(descriptive => {
      if (this.#processing.entity() === entity) this.#entityDescriptive.set(descriptive);
    });
  });

  /** Descriptive information of the loaded entity in the viewer's language; undefined if none. */
  public description = computed<DescriptiveDisplay | undefined>(() => {
    const entity = this.#processing.entity();
    const descriptive = this.#iiifImport.getScene(entity)?.descriptive ?? this.#entityDescriptive();
    const display = descriptiveForDisplay(descriptive, [this.#translate.locale()]);
    return hasDisplayContent(display) ? display : undefined;
  });
}
