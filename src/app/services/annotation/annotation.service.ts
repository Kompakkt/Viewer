import { moveItemInArray } from '@angular/cdk/drag-drop';
import { HttpErrorResponse } from '@angular/common/http';
import { computed, effect, inject, Service, signal, untracked } from '@angular/core';
import { MatDialog, MatDialogConfig } from '@angular/material/dialog';
import {
  ActionManager,
  ExecuteCodeAction,
  Matrix,
  MeshBuilder,
  PositionGizmo,
  Tags,
  UtilityLayerRenderer,
  Vector3,
} from '@babylonjs/core';
import { firstValueFrom, fromEvent } from 'rxjs';
import { IAnnotation, asVector3, isAnnotation } from '@kompakkt/common';
import { annotationFallback, annotationLogo } from '../../../assets/annotations/annotations';
import {
  AuthDialogData,
  AuthResult,
  LoginComponent,
} from 'src/app/components/dialogs/dialog-login/login.component';
import {
  ConfirmDialogData,
  DialogConfirmComponent,
} from '../../components/dialogs/dialog-confirm/dialog-confirm.component';
import {
  DialogShareAnnotationComponent,
  DialogShareAnnotationData,
  DialogShareAnnotationResult,
} from '../../components/dialogs/dialog-share-annotation/dialog-share-annotation.component';
import { BabylonService } from '../babylon/babylon.service';
import { BackendService } from '../backend/backend.service';
import { MessageService } from '../message/message.service';
import { ProcessingService } from '../processing/processing.service';
import { IIIFImportService } from '../../iiif/import.service';
import { UserdataService } from '../userdata/userdata.service';
import { createMarker, createMarkerName } from './visual3DElements';
import { ReorderMovement } from 'src/app/components/entity-feature-annotations/annotation/annotation.component';
import { ExtenderTransformer } from '@kompakkt/plugins/extender';
import { findClosestCloudPoint } from './helpers/find-closest-cloud-point';
import { findClosestSplatPoint } from './helpers/find-closest-splat';
import ObjectID from 'bson-objectid';
import {
  DialogRepositionAnnotationComponent,
  RepositionAnnotationDialogChoice,
} from 'src/app/components/dialogs/dialog-reposition-annotation/dialog-reposition-annotation.component';
import { OverlayService } from '../overlay/overlay.service';

const isEntityAnnotation = (annotation: IAnnotation) =>
  !annotation.target.source.relatedCompilation ||
  annotation.target.source.relatedCompilation === '';

const isCompilationAnnotation = (annotation: IAnnotation) =>
  annotation.target.source.relatedCompilation !== undefined &&
  annotation.target.source.relatedCompilation.length > 0;

const sortByRanking = (a: IAnnotation, b: IAnnotation): number =>
  +a.ranking === +b.ranking ? 0 : +a.ranking < +b.ranking ? -1 : 1;

// Gaussian splatting and point clouds require more complex picking logic, and for meshes we only need the point and the normal anyways, so we define a type for the picking result that is relevant for annotations in our use case
type PartialPick = { pickedPoint: Vector3; pickedNormal: Vector3 };

@Service()
export class AnnotationService {
  private babylon = inject(BabylonService);
  private backend = inject(BackendService);
  private message = inject(MessageService);
  private processing = inject(ProcessingService);
  private iiifImport = inject(IIIFImportService);
  private dialog = inject(MatDialog);
  private userdata = inject(UserdataService);
  private overlay = inject(OverlayService);

  public selectedAnnotation = signal<
    { _id: string; mode: 'view' | 'edit'; fullscreen?: boolean } | undefined
  >(undefined);
  public isAnnotationMode = signal(false);

  public annotations = signal<IAnnotation[]>([]);
  public entityAnnotations = computed(() => this.annotations().filter(isEntityAnnotation));
  public compilationAnnotations = computed(() =>
    this.annotations().filter(isCompilationAnnotation),
  );
  public hiddenAnnotations = signal<string[]>([]);
  public activeAnnotations = computed(() => {
    const annotations = this.annotations();
    const compilation = this.processing.compilation();
    if (!compilation) return annotations.filter(isEntityAnnotation);
    return annotations.filter(isCompilationAnnotation);
  });
  public sortedAnnotations = computed(() => {
    const entityAnnotations = [...this.entityAnnotations()].sort(sortByRanking);
    const compilationAnnotations = [...this.compilationAnnotations()].sort(sortByRanking);
    return [...entityAnnotations, ...compilationAnnotations];
  });

  public isTransitioning = signal(false);

  private defaultOffset = signal(0);

  // Changes whenever the annotation list's membership or order changes, but
  // not on content-only updates, so the ranking effect below cannot loop
  // through its own updateAnnotation writes.
  private rankingSignature = computed(() =>
    this.annotations()
      .map(ann => ann._id)
      .join('|'),
  );

  // Marker meshes only depend on which annotations are active and where they
  // point, so redraws are keyed on that instead of on the annotation objects.
  #markerSignature = computed(() =>
    this.activeAnnotations()
      .map(annotation => {
        const { referencePoint, referenceNormal } = annotation.target.selector;
        const point = asVector3(referencePoint);
        const normal = asVector3(referenceNormal);
        const placement = [point.x, point.y, point.z, normal.x, normal.y, normal.z].join(',');
        return `${annotation._id}:${placement}`;
      })
      .join('|'),
  );

  // loadAnnotations() resets the selection and the whole annotation list, so it
  // is keyed on the identity of the entity and compilation it last ran for.
  // Standalone entities (IIIF imports, standalone models) all share the id
  // 'standalone_entity', so for them the entity object itself is compared too.
  #previousLoaded = signal<{
    entity: undefined | string;
    compilation: undefined | string;
    standaloneEntity?: object;
  }>({
    entity: undefined,
    compilation: undefined,
  });

  /** Comment selected automatically after loading, whose activation is skipped once */
  #skipActivationFor: string | undefined;

  public partialPick = signal<PartialPick | undefined>(undefined);
  public debouncedPick = computed(() => {
    const partialPick = this.partialPick();
    const annotationMode = this.isAnnotationMode();
    if (!annotationMode || !partialPick) return undefined;
    return partialPick;
  });

  constructor() {
    // Imported IIIF scenes: selecting a comment runs the activating annotations that target it
    // (e.g. showing or hiding models and lights).
    effect(() => {
      const id = this.selectedAnnotation()?._id;
      if (!id) return;
      if (id === this.#skipActivationFor) {
        this.#skipActivationFor = undefined;
        return;
      }
      untracked(() => this.iiifImport.activateComment(id));
    });

    effect(() => {
      const debouncedPick = this.debouncedPick();
      if (!debouncedPick) return;
      this.partialPick.set(undefined);
      void untracked(() => this.createNewAnnotation(debouncedPick));
    });

    effect(() => {
      const currentEntity = this.processing.entity();
      const entityId = currentEntity?._id.toString();
      const compilationId = this.processing.compilation()?._id.toString();
      const standaloneEntity = this.processing.isStandalone() ? currentEntity : undefined;
      const previous = this.#previousLoaded();
      if (
        entityId === previous.entity &&
        compilationId === previous.compilation &&
        standaloneEntity === previous.standaloneEntity
      ) {
        return; // Don't reload if same
      }
      if (!entityId) return; // Need at least an entity to load annotations
      untracked(() => {
        this.#previousLoaded.set({
          entity: entityId,
          compilation: compilationId,
          standaloneEntity,
        });
        void this.loadAnnotations();
      });
    });

    effect(onCleanup => {
      const isAnnotatingFeatured = this.processing.isAnnotatingFeatured();
      if (isAnnotatingFeatured) {
        const subscription = this.initializeAnnotationMode();
        onCleanup(() => subscription.unsubscribe());
      }
    });

    effect(() => {
      const hasAnnotationAllowance = this.processing.hasAnnotationAllowance();
      return this.setAnnotationMode(hasAnnotationAllowance);
    });

    effect(() => {
      const entityAnnotations = this.entityAnnotations();
      this.defaultOffset.set(entityAnnotations.length);
    });

    effect(() => {
      this.#markerSignature();
      untracked(() => this.redrawMarker());
    });

    effect(() => {
      this.rankingSignature();
      void untracked(() => this.changedRankingPositions());
    });
  }

  public async moveAnnotationByIndex(from_index: number, to_index: number) {
    // Since all annotations are in the same array but sorted
    // with defaults first and compilation following
    // we can calculate the offset if needed
    const arr = this.sortedAnnotations();
    const isCompilationLoaded = this.processing.compilation() !== undefined;
    const offset = isCompilationLoaded ? this.defaultOffset() : 0;
    moveItemInArray(arr, from_index + offset, to_index + offset);
    this.annotations.set(arr);
    // await this.changedRankingPositions();
  }

  public async moveAnnotationByReorderMovement(annotationIndex: number, movement: ReorderMovement) {
    switch (movement) {
      case 'first':
        return this.moveAnnotationByIndex(annotationIndex, 0);
      case 'last':
        return this.moveAnnotationByIndex(annotationIndex, this.annotations().length - 1);
      case 'one-up':
        return this.moveAnnotationByIndex(annotationIndex, annotationIndex - 1);
      case 'one-down':
        return this.moveAnnotationByIndex(annotationIndex, annotationIndex + 1);
    }
  }

  public async loadAnnotations() {
    const entity = this.processing.entity();
    const meshes = this.processing.meshes();
    const isStandalone = this.processing.isStandalone();
    const isDefault = this.processing.isDefaultEntity();
    const isFallback = this.processing.isFallbackEntity();
    const isAnnotatingFeatured = this.processing.isAnnotatingFeatured();
    if (!entity) {
      throw new Error('Entity missing');
    }
    Tags.AddTagsTo(meshes, entity._id.toString());
    this.selectedAnnotation.set(undefined);
    this.annotations.set([]);
    this.unsavedAnnotations.set(new Set());

    const loadFromServer = !isStandalone && !isDefault && !isFallback;

    if (loadFromServer) {
      const serverAnnotations = await this.getAnnotationsfromServerDB();
      this.annotations.set(serverAnnotations);
    } else {
      if (isFallback) {
        this.annotations.set([annotationFallback]);
      }
      if (isDefault) {
        if (isAnnotatingFeatured && annotationLogo.length) {
          this.annotations.set(annotationLogo);
        }
      }
      if (isStandalone) {
        this.annotations.set(Object.values(entity.annotations) as IAnnotation[]);
      }
      const annotations = this.annotations();
      const firstId = annotations.at(0)?._id?.toString() ?? '';
      // The automatic selection after loading is not a user interaction: it must not run the
      // comment's IIIF activating annotations, so the scene starts as the manifest defines it.
      this.#skipActivationFor = firstId || undefined;
      this.setSelectedAnnotation(firstId);
    }
  }

  private async getAnnotationsfromServerDB() {
    const entity = this.processing.entity();
    const compilation = this.processing.compilation();
    const isCompilationLoaded = compilation !== undefined;
    const serverAnnotations: IAnnotation[] = [];
    // Annotationen vom Server des aktuellen Entityls...
    for (const id in entity?.annotations) {
      const anno = entity?.annotations[id];
      if (!isAnnotation(anno)) continue;
      serverAnnotations.push(anno);
    }
    // ...und der aktuellen Compilation (if existing)
    if (entity?._id && isCompilationLoaded && compilation?.annotations) {
      const entityID = entity._id;
      for (const id in compilation?.annotations) {
        const anno = compilation?.annotations[id];
        if (!isAnnotation(anno)) continue;
        if (anno?.target?.source?.relatedEntity !== entityID) continue;
        serverAnnotations.push(anno);
      }
    }
    console.log('getAnnotationsfromServerDB', serverAnnotations);
    return serverAnnotations.filter(
      annotation => annotation && annotation._id && annotation.lastModificationDate,
    );
  }

  isRepositioning = signal(false);
  public async initializeRepositionMode(annotation: IAnnotation) {
    const markerName = createMarkerName(annotation._id.toString());
    const marker = this.babylon.getScene().getMeshByName(markerName);
    if (!marker) {
      console.warn('Marker not found for annotation', annotation);
      return;
    }
    console.log('Initializing reposition mode for annotation', { annotation, marker });

    const allAnnotations = this.activeAnnotations();
    const hiddenAnnotations = this.hiddenAnnotations();
    // Hide all markers except the one we want to reposition, to avoid confusion during repositioning
    this.hiddenAnnotations.set(
      allAnnotations
        .filter(anno => anno._id.toString() !== annotation._id.toString())
        .map(anno => anno._id.toString()),
    );

    const originalLocalPosition = marker.position.clone();
    marker.computeWorldMatrix(true);
    const originalWorldPosition = marker.getAbsolutePosition().clone();
    const transformMesh = MeshBuilder.CreateBox(
      `${markerName}_reposition_transform`,
      { size: 0 },
      this.babylon.getScene(),
    );
    transformMesh.visibility = 0;
    transformMesh.position = originalWorldPosition.clone();
    marker.setParent(transformMesh);
    marker.setPositionWithLocalVector(Vector3.Zero());

    const scene = this.babylon.getScene();
    const utilLayer = new UtilityLayerRenderer(scene);
    const gizmo = new PositionGizmo(utilLayer, 2);
    gizmo.updateGizmoPositionToMatchAttachedMesh = true;
    gizmo.updateGizmoRotationToMatchAttachedMesh = true;
    gizmo.attachedMesh = transformMesh;

    this.isRepositioning.set(true);
    this.setSelectedAnnotation('');
    this.overlay.toggleSidenav('annotation', false);

    const dialogRef = this.dialog.open<
      DialogRepositionAnnotationComponent,
      void,
      RepositionAnnotationDialogChoice
    >(DialogRepositionAnnotationComponent, {
      disableClose: true,
      hasBackdrop: false,
      panelClass: 'reposition-dialog-panel',
    });

    const dragRef = gizmo.onDragEndObservable.add(() => {
      // Update camera to current position after drag, which is the position of the transformMesh
      this.babylon.cameraManager.setActiveCameraTarget(transformMesh.position, 2);
      dialogRef.componentInstance.updatePositions({
        prev: originalWorldPosition,
        curr: transformMesh.getAbsolutePosition(),
      });
    });

    const result = await firstValueFrom(dialogRef.afterClosed());

    gizmo.onDragEndObservable.remove(dragRef);
    gizmo.dispose();
    utilLayer.dispose();
    const newWorldPosition = transformMesh.getAbsolutePosition().clone();
    marker.setParent(null);
    transformMesh.dispose();

    const center = this.babylon.getScene().getMeshesByTags('center').at(0);
    if (result === 'apply' && center) {
      const inverseMatrix = Matrix.Invert(center.getWorldMatrix());
      const newLocalPosition = Vector3.TransformCoordinates(newWorldPosition, inverseMatrix);
      annotation.target.selector.referencePoint = {
        x: newLocalPosition.x,
        y: newLocalPosition.y,
        z: newLocalPosition.z,
      };
      marker.setParent(center);
      marker.position = newLocalPosition;
    } else if (center) {
      marker.setParent(center);
      marker.position = originalLocalPosition;
    } else if (result === 'apply') {
      annotation.target.selector.referencePoint = {
        x: newWorldPosition.x,
        y: newWorldPosition.y,
        z: newWorldPosition.z,
      };
      marker.position = newWorldPosition;
    } else {
      marker.position = originalLocalPosition;
    }

    const screenshot = await this.babylon.createPreviewScreenshot();
    if (result === 'apply') {
      annotation.body.content.relatedPerspective = {
        ...this.babylon.cameraManager.getInitialPosition(),
        preview: screenshot,
      };
    } else {
      annotation.body.content.relatedPerspective.preview = screenshot;
    }

    if (result === 'apply') {
      await this.updateAnnotation(annotation);
    }

    this.hiddenAnnotations.set([...hiddenAnnotations]);
    this.isRepositioning.set(false);
    this.setSelectedAnnotation(annotation._id.toString());
    this.overlay.toggleSidenav('annotation', true);
  }

  public initializeAnnotationMode() {
    const scene = this.babylon.getScene();
    const mediaType = this.processing.mediaType();
    if (!mediaType) {
      throw new Error('Media type is undefined, cannot initialize annotation mode');
    }

    const canvas = this.babylon.getCanvas();
    return fromEvent<PointerEvent>(canvas, 'dblclick').subscribe(() => {
      if (!this.isAnnotationMode()) return;
      const pickResult = (() => {
        switch (mediaType) {
          case 'splat': {
            const closestSplat = findClosestSplatPoint(scene);
            console.log('closestSplat', closestSplat);
            if (!closestSplat) return null;
            // Get normal vector from current camera to the splat point
            const camera = this.babylon.getActiveCamera();
            if (!camera) return;
            const normalVector = closestSplat.subtract(camera.position).normalize();
            return { pickedPoint: closestSplat, pickedNormal: normalVector };
          }
          case 'cloud': {
            const closestPoint = findClosestCloudPoint(scene);
            if (!closestPoint) return null;
            const camera = this.babylon.getActiveCamera();
            if (!camera) return;
            const normalVector = closestPoint.subtract(camera.position).normalize();
            return { pickedPoint: closestPoint, pickedNormal: normalVector };
          }
          default: {
            const result = scene.pick(scene.pointerX, scene.pointerY, mesh => mesh.isPickable);
            if (!result?.pickedPoint) return;
            const pickedNormal = (() => {
              const trueTrue = result.getNormal(true, true);
              if (trueTrue) return trueTrue;
              const trueFalse = result.getNormal(true, false);
              if (trueFalse) return trueFalse;
              console.warn(
                'Could not get normal from picking result, using fallback normal',
                result,
              );
              // Fallback normal pointing towards the camera
              const camera = this.babylon.getActiveCamera();
              if (!camera) return;
              return camera.position.subtract(result.pickedPoint).normalize();
            })();
            if (!pickedNormal) {
              console.warn('Could not get normal from picking result after fallback');
              return null;
            }
            return { pickedPoint: result.pickedPoint, pickedNormal };
          }
        }
      })();
      if (!pickResult) {
        console.warn('No valid picking result, not creating annotation');
        return;
      }
      this.partialPick.set(pickResult);
    });
  }

  private setAnnotationMode(enabled: boolean) {
    const mediaType = this.processing.mediaType();
    if (!mediaType || ['video', 'audio'].includes(mediaType)) return;
    this.isAnnotationMode.set(enabled);
    if (enabled) {
      this.babylon.getCanvas().classList.add('annotation-mode');
    } else {
      this.babylon.getCanvas().classList.remove('annotation-mode');
    }
  }

  public async createNewAnnotation(result: PartialPick) {
    const camera = this.babylon.cameraManager.getInitialPosition();
    const activeAnnotations = this.activeAnnotations();
    const entity = this.processing.entity();
    const compilation = this.processing.compilation();
    const isCompilationLoaded = compilation !== undefined;
    const userdata = this.userdata.userdata();

    const detailScreenshot = await this.babylon.createPreviewScreenshot();
    if (!entity) {
      throw new Error(`this.entity not defined: ${entity}`);
    }
    const generatedId = new ObjectID().toString();

    const personName = userdata ? userdata.fullname : 'guest';
    const personID = userdata ? userdata._id : 'guest';

    const referencePoint = result.pickedPoint;
    const referenceNormal = result.pickedNormal;
    if (!referencePoint || !referenceNormal) {
      console.warn('Could not get normal from picking result, using fallback normal', result);
      return;
    }

    const relatedCompilation = isCompilationLoaded && compilation ? compilation._id.toString() : '';

    const { position, target, cameraType } = camera;

    const newAnnotation: IAnnotation = {
      validated: !isCompilationLoaded,
      _id: generatedId,
      identifier: generatedId,
      ranking: activeAnnotations.length + 1,
      creator: {
        type: 'person',
        name: personName,
        _id: personID,
      },
      created: new Date().toISOString(),
      generator: {
        type: 'software',
        name: 'Kompakkt',
        _id: personID,
        homepage: 'https://github.com/Kompakkt/Kompakkt',
      },
      motivation: 'defaultMotivation',
      lastModifiedBy: {
        type: 'person',
        name: personName,
        _id: personID,
      },
      body: {
        type: 'annotation',
        content: {
          type: 'text',
          title: '',
          description: '',
          relatedPerspective: {
            cameraType,
            position,
            target,
            preview: detailScreenshot,
          },
        },
      },
      target: {
        source: {
          relatedEntity: entity._id.toString(),
          relatedCompilation,
        },
        selector: {
          referencePoint,
          referenceNormal,
        },
      },
    };

    console.log('newAnnotation', newAnnotation);
    const transformedAnnotation: IAnnotation = await ExtenderTransformer.applyTransformations<any>(
      'annotation',
      newAnnotation,
    );
    console.log('transformedAnnotation', transformedAnnotation);

    this.selectedAnnotation.set({
      _id: transformedAnnotation._id.toString(),
      mode: 'edit',
      fullscreen: true,
    });
    return this.add(transformedAnnotation);
  }

  unsavedAnnotations = signal(new Set<string>());
  #setUnsavedAnnotation(id: string, unsaved: boolean) {
    this.unsavedAnnotations.update(set => {
      if (set.has(id) === unsaved) return set;
      const newSet = new Set(set);
      if (unsaved) newSet.add(id);
      else newSet.delete(id);
      return newSet;
    });
  }

  public hasContent(annotation: IAnnotation) {
    const { title, description } = annotation.body.content;
    return (title + description).trim().length > 0;
  }

  private async add(_annotation: IAnnotation) {
    let newAnnotation = _annotation;
    newAnnotation.lastModificationDate = new Date().toISOString();
    const isStandalone = this.processing.isStandalone();
    const isDefault = this.processing.isDefaultEntity();
    const isFallback = this.processing.isFallbackEntity();
    const updateBackend = !isStandalone && !isDefault && !isFallback;
    if (updateBackend) {
      if (this.hasContent(newAnnotation)) {
        this.backend
          .updateAnnotation(_annotation)
          .then(resultAnnotation => {
            if (!resultAnnotation)
              throw new Error('No annotation returned from backend after creation');
            newAnnotation = resultAnnotation;
            this.#setUnsavedAnnotation(newAnnotation._id.toString(), false);
          })
          .catch((errorMessage: any) => {
            this.#setUnsavedAnnotation(newAnnotation._id.toString(), true);
            console.log(errorMessage);
          });
      } else {
        console.warn('Not saving annotation with empty content to backend');
        this.#setUnsavedAnnotation(newAnnotation._id.toString(), true);
      }
    }
    this.drawMarker(newAnnotation);
    this.annotations.set(this.annotations().concat(newAnnotation));
    this.selectedAnnotation.set({ _id: newAnnotation._id.toString(), mode: 'edit' });
  }

  public async updateAnnotation(_annotation: IAnnotation) {
    let newAnnotation: IAnnotation = {
      ..._annotation,
      lastModificationDate: new Date().toISOString(),
    };
    const compilation = this.processing.compilation();
    const isCompilationLoaded = compilation !== undefined;
    const isDefault = this.processing.isDefaultEntity();
    const isFallback = this.processing.isFallbackEntity();
    const userOwnsCompilation = compilation && this.userdata.doesUserOwn(compilation);
    if (!isFallback && !isDefault) {
      const isOwner =
        this.userdata.isAnnotationOwner(_annotation) ||
        (isCompilationLoaded && userOwnsCompilation);
      if (isOwner && this.hasContent(_annotation)) {
        this.backend
          .updateAnnotation(_annotation)
          .then(resultAnnotation => {
            if (!resultAnnotation)
              throw new Error('No annotation returned from backend after update');
            newAnnotation = resultAnnotation;
            this.#setUnsavedAnnotation(newAnnotation._id.toString(), false);
          })
          .catch((errorMessage: any) => {
            this.#setUnsavedAnnotation(_annotation._id.toString(), true);
            console.log(errorMessage);
          });
      }
    }
    this.annotations.update(current => {
      const index = current.findIndex(ann => ann._id === _annotation._id);
      if (index === -1) return current;
      const next = [...current];
      next.splice(index, 1, newAnnotation);
      return next;
    });
    return newAnnotation;
  }

  public async deleteAnnotation(_annotation: IAnnotation) {
    const isDefault = this.processing.isDefaultEntity();
    const isFallback = this.processing.isFallbackEntity();
    if (!this.userdata.isAnnotationOwner(_annotation)) {
      this.message.error('You are not the owner of this annotation.');
      return false;
    }

    if (!isFallback && !isDefault) {
      const confirmed = await this.confirmDeletion();
      if (!confirmed) return false;

      const success = await this.deleteAnnotationFromServer(_annotation._id.toString());
      if (!success) {
        return false;
      }
      this.message.info('Annotation has been deleted.');
    }

    this.setSelectedAnnotation('');
    this.setEditModeAnnotation('');

    this.annotations.set(this.annotations().filter(ann => ann._id !== _annotation._id));
    this.#setUnsavedAnnotation(_annotation._id.toString(), false);
    // this.changedRankingPositions();
    this.redrawMarker();
    return true;
  }

  private async confirmDeletion() {
    const dialogRef = this.dialog.open<DialogConfirmComponent, ConfirmDialogData, boolean>(
      DialogConfirmComponent,
      {
        width: '360px',
        data: {
          title: 'k_login-delete-title',
          message: 'k_login-delete-confirm',
          confirmLabel: 'k_login-delete-forever-button',
        },
      },
    );
    return (await firstValueFrom(dialogRef.afterClosed())) ?? false;
  }

  public async deleteAnnotationFromServer(annotationId: string) {
    const loginData = this.userdata.loginData();
    if (loginData) {
      return this.deleteAnnotationWithCredentials(annotationId, loginData);
    }

    // No stored credentials: try the session cookie, which may still be fresh enough
    const cookieSuccess = await this.deleteAnnotationWithCredentials(annotationId, undefined);
    if (cookieSuccess) return true;

    const auth = await this.promptUserData();
    if (!auth) return false;

    if ('ssoReauth' in auth) {
      if (auth.userData) this.userdata.userdata.set(auth.userData);
      return this.deleteAnnotationWithCredentials(annotationId, undefined);
    }

    this.userdata.userdata.set(auth.userData);
    const credentials = { username: auth.username, password: auth.password };
    this.userdata.loginData.set(credentials);
    return this.deleteAnnotationWithCredentials(annotationId, credentials);
  }

  private async deleteAnnotationWithCredentials(
    annotationId: string,
    credentials: { username: string; password: string } | undefined,
  ) {
    const success = await this.backend
      .deleteRequest(annotationId, 'annotation', credentials?.username, credentials?.password)
      .then(() => true)
      .catch((errorMessage: HttpErrorResponse) => {
        if (errorMessage.status === 401) {
          this.message.info('Permission denied');
        }
        return false;
      });

    return success;
  }

  private async promptUserData() {
    const user = this.userdata.userdata();
    const dialogRef = this.dialog.open<LoginComponent, AuthDialogData, AuthResult>(LoginComponent, {
      width: '360px',
      disableClose: true,
      autoFocus: true,
      data: {
        concern: 'delete-annotation',
        username: user?.username,
        mode: user ? 'reauth' : 'login',
        strategy: user?.strategy,
      },
    });

    return await firstValueFrom(dialogRef.afterClosed());
  }

  private changedRankingPositions() {
    // Decide whether we iterate over the first part of this.annotations
    // containing all the default annotations or to iterate over the second part
    // containing all of the compilation annotations
    const arr = this.annotations();
    const isCompilationLoaded = this.processing.compilation() !== undefined;
    const offset = isCompilationLoaded ? this.defaultOffset() : 0;
    const length = isCompilationLoaded ? arr.length : this.defaultOffset();
    const promises = new Array<Promise<IAnnotation>>();
    for (let i = offset; i < length; i++) {
      const annotation = arr[i];
      if (!annotation._id) continue;
      promises.push(this.updateAnnotation({ ...annotation, ranking: i - offset + 1 }));
    }
    return Promise.all(promises);
  }

  public deleteMarker(annotationID: string) {
    this.babylon
      .getScene()
      .getMeshesByTags(annotationID)
      .forEach(value => value.dispose());
  }

  public redrawMarker() {
    const arr = this.activeAnnotations();
    for (const annotation of arr) {
      this.deleteMarker(annotation._id.toString());
      this.drawMarker(annotation);
    }
  }

  public drawMarker(newAnnotation: IAnnotation) {
    const { referencePoint, referenceNormal } = newAnnotation.target.selector;
    if (!referencePoint || !referenceNormal) {
      console.warn('Missing reference point or normal for annotation', newAnnotation);
      return;
    }

    const positionVector = asVector3(referencePoint);
    const normalVector = asVector3(referenceNormal);

    const scene = this.babylon.getScene();
    const id = newAnnotation._id.toString();
    const marker = createMarker(
      scene,
      id,
      Vector3.FromArray(Object.values(positionVector)),
      Vector3.FromArray(Object.values(normalVector)),
    );
    marker.isPickable = true;

    // Parent markers to center to fix offset
    const center = scene.getMeshesByTags('center').at(0) || null;
    marker.parent = center;

    marker.actionManager = new ActionManager(scene);
    // register 'pickCylinder' as the handler function for cylinder picking action.
    marker.actionManager.registerAction(
      new ExecuteCodeAction(ActionManager.OnPickTrigger, () => {
        this.setSelectedAnnotation(id);
      }),
    );
  }

  public setSelectedAnnotation(id: string) {
    const arr = this.activeAnnotations();
    const selectedAnnotation = arr.find(anno => anno._id === id);
    this.selectedAnnotation.set({ _id: id, mode: 'view' });
    if (!selectedAnnotation) return;

    const perspective = selectedAnnotation.body.content.relatedPerspective;
    if (perspective !== undefined) {
      this.babylon.cameraManager.setCameraType('ArcRotateCamera');
      // Saved position is { x: alpha, y: beta, z: radius } (spherical ArcRotate)
      const position = asVector3(perspective.position);
      const target = asVector3(perspective.target);
      const animatable = this.babylon.cameraManager.smoothCameraTransitionFromSpherical({
        camera: this.babylon.cameraManager.getActiveCamera(),
        scene: this.babylon.getScene(),
        alpha: position.x,
        beta: position.y,
        radius: position.z,
        target: Vector3.FromArray(Object.values(target)),
      });
      this.isTransitioning.set(true);
      animatable.onAnimationEndObservable.addOnce(() => this.isTransitioning.set(false));
    }
    this.babylon.hideMesh(selectedAnnotation._id.toString(), true);
  }

  public setEditModeAnnotation(id: string) {
    this.selectedAnnotation.set({ _id: id, mode: 'edit' });
  }

  public async shareAnnotation(annotation: IAnnotation) {
    const dialogConfig = new MatDialogConfig();
    dialogConfig.disableClose = true;
    dialogConfig.autoFocus = true;

    const entity = this.processing.entity();

    if (!entity) {
      throw new Error('Entity missing');
    }

    dialogConfig.data = {
      entityId: entity._id,
    };

    const dialogRef = this.dialog.open<
      DialogShareAnnotationComponent,
      DialogShareAnnotationData,
      DialogShareAnnotationResult
    >(DialogShareAnnotationComponent, dialogConfig);
    const result = await firstValueFrom(dialogRef.afterClosed());
    if (!result) {
      return this.message.error('Annotation has not been shared.');
    }

    const copyAnnotation = await this.createCopyOfAnnotation(
      annotation,
      result.collectionId,
      result.annotationListLength,
    );

    return this.backend
      .updateAnnotation(copyAnnotation)
      .then(() => {
        this.message.info(`Annotation is shared to Collection with id: ${result.collectionId}`);
      })
      .catch(() => this.message.error('Annotation can not be shared.'));
  }

  public async createCopyOfAnnotation(
    annotation: IAnnotation,
    collectionId: string,
    annotationLength: number,
  ): Promise<IAnnotation> {
    const generatedId = new ObjectID().toString();

    const entity = this.processing.entity();
    const userdata = this.userdata.userdata();

    if (!entity) {
      throw new Error('Entity missing');
    }

    return {
      validated: false,
      _id: generatedId,
      identifier: generatedId,
      ranking: annotationLength + 1,
      creator: annotation.creator,
      created: annotation.created,
      generator: annotation.generator,
      motivation: annotation.motivation,
      lastModifiedBy: {
        type: 'person',
        name: userdata ? userdata.fullname : 'guest',
        _id: userdata ? userdata._id : 'guest',
      },
      body: annotation.body,
      target: {
        source: {
          relatedEntity: entity._id,
          relatedCompilation: collectionId,
        },
        selector: annotation.target.selector,
      },
    };
  }

  public setAnnotationVisibility(id: string, visible: boolean) {
    if (visible) {
      this.hiddenAnnotations.update(hidden => hidden.filter(x => x !== id));
    } else {
      this.hiddenAnnotations.update(hidden => [...hidden, id]);
    }
  }
}
