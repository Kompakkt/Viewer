import { HttpClient } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import type { IAnnotation, IEntity, IEntitySettings } from '@kompakkt/common';
import { firstValueFrom } from 'rxjs';
import { baseEntity } from '../../../assets/defaults';
import { minimalSettings } from '../../../assets/settings/settings';
import { decodeBase64, isBase64 } from '../../helpers/base64-helper';
import { IIIFData, convertIIIFAnnotation, isIIIFData } from '../../helpers/iiif-data-helper';
import { IIIFImportService } from '../../iiif/import.service';
import { BabylonService } from '../babylon/babylon.service';
import { MessageService } from '../message/message.service';
import { OverlayService } from '../overlay/overlay.service';
import { ProcessingService } from '../processing/processing.service';
import { directoryOf, resolveStandaloneModelUrl } from './standalone-url';

/** Query parameters of the standalone mode (see the URL parameters in the README). */
export interface StandaloneParams {
  endpoint?: string;
  resource?: string;
  settings?: string;
  annotations?: string;
  manifest?: string;
  document?: string;
  minimal?: string;
}

/**
 * Standalone mode without a backend: imports a IIIF manifest, or loads a model from `endpoint`
 * and/or `resource` with optional settings and annotations (URL, file relative to the model, or
 * Base64 JSON).
 */
@Service()
export class StandaloneService {
  #processing = inject(ProcessingService);
  #iiifImport = inject(IIIFImportService);
  #babylon = inject(BabylonService);
  #http = inject(HttpClient);
  #message = inject(MessageService);
  #overlay = inject(OverlayService);

  public async load(params: StandaloneParams) {
    const { settings, annotations } = params;
    const manifestUrl = params.manifest ?? params.document;
    if (manifestUrl) return this.#iiifImport.importFromUrl(manifestUrl);

    const url = resolveStandaloneModelUrl(params.endpoint, params.resource);
    if (!url) throw new Error('No endpoint or resource defined');
    // Settings and annotation files given by name are relative to the model.
    const directory = directoryOf(url);

    const entity: IEntity = {
      ...baseEntity(),
      _id: 'standalone_entity',
      name: 'Standalone Entity',
      relatedDigitalEntity: { _id: 'standalone_entity' },
      settings: minimalSettings,
      // Remember the loaded model URL so features like the IIIF export resolve it
      externalFile: url,
    };

    if (settings) {
      const loadedSettings = await this.#getResource<IEntitySettings>(settings, directory, true);
      if (loadedSettings) entity.settings = loadedSettings;
    }

    if (annotations) {
      const loaded = await this.#getResource<IAnnotation[] | IIIFData | {}>(
        annotations,
        directory,
        true,
      );
      const list = isIIIFData(loaded)
        ? loaded.annotations.map((anno, index) => convertIIIFAnnotation(anno, index))
        : loaded;
      if (Array.isArray(list)) {
        entity.annotations = Object.fromEntries(list.map(anno => [anno._id.toString(), anno]));
      } else if (list) {
        console.warn('[Standalone] Unknown annotations format', list);
      }
    }

    return this.#babylon
      .loadEntity(true, url)
      .then(meshes => {
        this.#processing.updateActiveEntity(entity, meshes);
        this.#processing.localSettings.set(entity.settings);
        this.#processing.serverSettings.set(entity.settings);
      })
      .catch(error => {
        console.error(error);
        this.#message.error('Connection to entity server to load entity refused.');
        return this.#processing.loadFallbackEntity();
      })
      .then(() => {
        const processing = this.#processing;
        if (params.minimal) {
          processing.showAnnotationEditor.set(false);
          processing.showSettingsEditor.set(false);
          processing.showSidenav.set(false);
        } else {
          processing.showAnnotationEditor.set(!annotations);
          processing.showSettingsEditor.set(!settings);
          const overlay = !settings ? 'settings' : !annotations ? 'annotation' : '';
          processing.showSidenav.set(!!overlay);
          this.#overlay.toggleSidenav(overlay, !!overlay);
        }
        processing.bootstrapped.set(true);
      });
  }

  /** A remote URL, a JSON file relative to the model directory, or Base64 (JSON) content. */
  async #getResource<T>(
    resource: string,
    directory: string,
    parseJson = false,
  ): Promise<T | undefined> {
    if (resource.startsWith('http://') || resource.startsWith('https://')) {
      return firstValueFrom(this.#http.get<T>(resource));
    }
    if (resource.endsWith('.json')) {
      return firstValueFrom(this.#http.get<T>(`${directory}/${resource}`));
    }
    if (isBase64(resource)) {
      const decoded = decodeBase64(resource);
      if (!decoded) return undefined;
      return parseJson ? (JSON.parse(decoded) as T) : (decoded as T);
    }
    return undefined;
  }
}
