import { Service, inject, signal } from '@angular/core';
import type { IEntity } from '@kompakkt/common';
import { baseEntity } from '../../assets/defaults';
import { decodeURIUntilStable } from '../helpers';
import { BabylonService } from '../services/babylon/babylon.service';
import { LoadingScreenService } from '../services/babylon/loadingscreen';
import { MessageService } from '../services/message/message.service';
import { ProcessingService } from '../services/processing/processing.service';
import { TranslateService } from '../services/translate/translate.service';
import type { ExportAudio, ExportCamera, ExportLight } from './exporter';
import { resolveExternalAnnotationPages } from './external-pages';
import type { IIIFCanvasItem, IIIFComment, IIIFInteraction, IIIFSceneModel } from './model';
import { IIIFParseError, parseManifest } from './parser';
import {
  IIIFSceneBuilderService,
  type IIIFBuildResult,
  type IIIFCameraChoice,
  type IIIFLoadedModel,
} from './scene-builder';
import { withSceneTiming } from './scene-export';
import type { TimelinePlayback } from './timeline';
import { TimelinePlayerService } from './timeline-player.service';
import {
  addDuration,
  defaultDuration,
  removeDuration,
  sameTiming,
  timingOf,
  withTiming,
  type IIIFSceneTiming,
  type TimingEdit,
} from './timing-edit';
import type { LanguageMap } from './types';

/** What the IIIF export needs from an imported IIIF scene. */
export interface IIIFSceneExport {
  /** summary, metadata, rights, … of the imported Manifest, as they are */
  descriptive?: Record<string, unknown>;
  /** seconds: the Scene's timeline */
  duration?: number;
  models: IIIFLoadedModel[];
  canvases: IIIFCanvasItem[];
  /** Imported comments (with their TextualBodies in all languages) */
  comments: IIIFComment[];
  /** Interactive activating annotations of the manifest */
  interactions: IIIFInteraction[];
  /** Labels of the Manifest and the Scene in all languages, if the manifest has them */
  labels: { manifest?: LanguageMap; scene?: LanguageMap };
  /** Entity name created from the manifest label (labels only apply while it is unchanged) */
  name: string;
  /** The manifest's default camera as displayed; undefined if the manifest has none. */
  describeCamera?: () => ExportCamera;
  /** The other cameras of the default camera's Choice */
  describeCameraAlternatives: () => ExportCamera[];
  /** The manifest's lights */
  describeLights: () => ExportLight[];
  /** The manifest's audio emitters */
  describeAudio: () => ExportAudio[];
  /** Applies the show/hide steps of activating annotations targeting a comment */
  activateComment: (commentAnnotationId: string) => void;
}

/**
 * Imports the Scene of a IIIF Presentation 4.0 manifest (from a URL or as JSON): loads referenced
 * AnnotationPages, parses the manifest, builds the scene and loads it as a standalone entity.
 * Keeps what the imported scene needs afterwards (camera choices, activations, export data).
 */
@Service()
export class IIIFImportService {
  #processing = inject(ProcessingService);
  #babylon = inject(BabylonService);
  #loadingScreen = inject(LoadingScreenService);
  #message = inject(MessageService);
  #translate = inject(TranslateService);
  #sceneBuilder = inject(IIIFSceneBuilderService);
  #timelinePlayer = inject(TimelinePlayerService);

  /** Switchable cameras of an imported IIIF scene (a Choice of cameras); empty otherwise. */
  public cameraChoices = signal<IIIFCameraChoice[]>([]);
  public activeCameraChoice = signal<string | undefined>(undefined);
  /** The imported scene's model with its current (possibly edited) timing; undefined: none. */
  public sceneModel = signal<IIIFSceneModel | undefined>(undefined);
  /** whether the timeline editor is open */
  public editorOpen = signal(false);
  #manifestTiming?: IIIFSceneTiming;
  #rebuildTimeline?: (model: IIIFSceneModel) => TimelinePlayback | undefined;

  constructor() {
    this.#babylon.onClearSceneObservable.add(() => {
      this.sceneModel.set(undefined);
      this.editorOpen.set(false);
      this.#manifestTiming = undefined;
      this.#rebuildTimeline = undefined;
    });
  }

  /** Models of the imported IIIF scene, tied to the entity created for it. */
  #scene?: { entity: IEntity } & IIIFSceneExport;

  /** Exportable content of the entity if it is an imported IIIF scene, otherwise undefined. */
  public getScene(entity: IEntity | undefined): IIIFSceneExport | undefined {
    return entity && this.#scene?.entity === entity ? this.#scene : undefined;
  }

  /**
   * Edits the timing of the imported scene: applies the change, rebuilds the timeline (the player
   * keeps its time), updates the export data and shows what the editing rules changed.
   */
  public editTiming(change: (timing: IIIFSceneTiming) => TimingEdit) {
    const model = this.sceneModel();
    const rebuild = this.#rebuildTimeline;
    const scene = this.#scene;
    if (!model || !rebuild || !scene) return;
    const { timing, notices } = change(timingOf(model));
    const next = withTiming(model, timing);
    if (!sameTiming(timingOf(next), timingOf(model))) {
      const playback = rebuild(next);
      this.sceneModel.set(next);
      this.#scene = withSceneTiming(scene, next);
      this.#timelinePlayer.replace(playback);
    }
    if (notices.length) this.#message.info(notices.join(' · '));
  }

  /** Back to the timing of the manifest */
  public resetTiming() {
    const original = this.#manifestTiming;
    if (original) this.editTiming(() => ({ timing: original, notices: [] }));
  }

  /** Gives an untimed imported scene a timeline and opens the editor. */
  public addTimeline() {
    const model = this.sceneModel();
    if (!model || model.duration) return;
    this.editTiming(timing => addDuration(timing, defaultDuration(model)));
    this.editorOpen.set(true);
  }

  /** Removes the timeline: the scene plays as an untimed one. */
  public removeTimeline() {
    if (this.sceneModel()?.duration) this.editTiming(removeDuration);
    this.editorOpen.set(false);
  }

  /** A comment of an imported IIIF scene was activated (selected): run its activating annotations. */
  public activateComment(commentAnnotationId: string) {
    this.#timelinePlayer.seekToComment(commentAnnotationId);
    this.getScene(this.#processing.entity())?.activateComment(commentAnnotationId);
  }

  public selectCameraChoice(id: string) {
    const choice = this.cameraChoices().find(c => c.id === id);
    if (!choice) return;
    choice.apply();
    this.activeCameraChoice.set(choice.id);
  }

  /** Imports the manifest at the URL and keeps the URL in the `manifest` query parameter. */
  public async importFromUrl(manifestUrl: string) {
    const normalizedUrl = decodeURIUntilStable(manifestUrl.trim().replace(/^['"]|['"]$/g, ''));
    const manifestJson = await fetch(normalizedUrl)
      .then(res => {
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        return res.json() as object;
      })
      .catch(error => {
        console.log('Error loading manifest:', error);
        return undefined;
      });
    if (!manifestJson) {
      console.error('Manifest could not be loaded from URL', normalizedUrl);
      this.#message.error('Manifest could not be loaded from URL.');
      return;
    }
    this.#setManifestUrlParam(normalizedUrl);
    return this.#import(manifestJson);
  }

  /** Imports a manifest given as JSON (e.g. a file); it has no URL, so the parameter is removed. */
  public importJson(manifestJson: object) {
    this.#setManifestUrlParam(undefined);
    return this.#import(manifestJson);
  }

  #setManifestUrlParam(manifestUrl: string | undefined) {
    const url = new URL(window.location.href);
    if (manifestUrl) url.searchParams.set('manifest', manifestUrl);
    else url.searchParams.delete('manifest');
    url.searchParams.delete('document');
    window.history.replaceState(
      window.history.state,
      '',
      `${url.pathname}${url.search}${url.hash}`,
    );
  }

  async #import(manifestJson: unknown) {
    this.#loadingScreen.show();
    this.cameraChoices.set([]);
    this.activeCameraChoice.set(undefined);

    try {
      this.#babylon.clearScene();
      this.#babylon.cameraManager.setCameraType('ArcRotateCamera');
    } catch (error) {
      console.warn('[IIIF] Failed to clear scene before import', error);
    }

    // Referenced AnnotationPages are loaded first, so the parser sees them embedded.
    const external = await resolveExternalAnnotationPages(manifestJson, async url => {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
      if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
      return response.json();
    });

    let model: IIIFSceneModel;
    try {
      // Labels and multilingual comments are shown in the viewer's language.
      model = parseManifest(external.manifest, { languages: [this.#translate.locale()] });
      model.warnings.unshift(...external.warnings);
    } catch (error) {
      console.error('[IIIF] Manifest parsing failed', error);
      this.#message.error(
        error instanceof IIIFParseError ? error.message : 'Failed to parse IIIF manifest JSON.',
      );
      this.#loadingScreen.hide();
      return;
    }
    model.warnings.forEach(warning => console.warn('[IIIF]', warning));

    let result: IIIFBuildResult;
    try {
      result = await this.#sceneBuilder.build(model);
    } catch (error) {
      console.error('[IIIF] Building the scene failed', error);
      this.#message.error('Failed to build the IIIF scene.');
      this.#loadingScreen.hide();
      return;
    }
    this.cameraChoices.set(result.cameraChoices);
    this.activeCameraChoice.set(result.cameraChoices[0]?.id);

    if (result.meshes.length) {
      const entity = {
        ...baseEntity(),
        _id: 'standalone_entity',
        name: model.label,
        relatedDigitalEntity: { _id: 'standalone_entity' },
        settings: result.entitySettings,
        mediaType: 'model',
        // A single-model scene can be exported again; multi-model scenes have no single model file
        externalFile:
          model.models.length === 1 && model.canvases.length === 0
            ? model.models[0].url
            : undefined,
        // Don't inherit the placeholder model paths of baseEntity(): without a single model
        // file, model URL resolution (e.g. for the IIIF export) must find nothing.
        processed: { low: '', medium: '', high: '', raw: '' },
        annotations: Object.fromEntries(
          result.annotations.map(annotation => [String(annotation._id), annotation]),
        ),
      } as IEntity;

      this.#scene = {
        entity,
        descriptive: model.descriptive,
        duration: model.duration,
        models: result.models,
        canvases: model.canvases,
        comments: model.comments,
        interactions: model.interactions ?? [],
        labels: { manifest: model.labelMap, scene: model.sceneLabelMap },
        name: model.label,
        describeCamera: result.describeCamera,
        describeCameraAlternatives: result.describeCameraAlternatives,
        describeLights: result.describeLights,
        describeAudio: result.describeAudio,
        activateComment: result.activateComment,
      };
      // Settings must be in place before updateActiveEntity: the
      // EntitySettingsService setup effect reads them as untracked state.
      this.#processing.localSettings.set(entity.settings);
      this.#processing.serverSettings.set(entity.settings);
      this.#processing.updateActiveEntity(entity, result.meshes);
      this.sceneModel.set(model);
      this.#manifestTiming = timingOf(model);
      this.#rebuildTimeline = result.rebuildTimeline;
      if (result.timeline) this.#timelinePlayer.attach(result.timeline);
    }

    this.#loadingScreen.hide();
    this.#processing.bootstrapped.set(true);

    setTimeout(() => {
      result.applyCamera();
      if (result.hasExplicitCamera) setTimeout(result.applyCamera, 250);
    }, 0);
  }
}
