import { Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { Vector3 } from '@babylonjs/core';
import {
  ButtonComponent,
  ButtonRowComponent,
  DetailsComponent,
  InputComponent,
  LabelledCheckboxComponent,
  SliderComponent,
} from '@kompakkt/komponents';
import { ColorFieldComponent } from '../../color-field/color-field.component';
import { IColor } from '@kompakkt/common';
import { FluentPipe } from '../../../pipes/fluent.pipe';
import { BabylonService } from '../../../services/babylon/babylon.service';
import { EntitySettingsService } from '../../../services/entitysettings/entitysettings.service';
import { ProcessingService } from '../../../services/processing/processing.service';
import { AsAbsolutePipe } from 'src/app/pipes/as-absolute.pipe';

@Component({
  selector: 'app-entity-feature-settings-mesh',
  templateUrl: './entity-feature-settings-mesh.component.html',
  styleUrls: ['./entity-feature-settings-mesh.component.scss'],

  imports: [
    ColorFieldComponent,
    FluentPipe,
    AsAbsolutePipe,
    ButtonRowComponent,
    ButtonComponent,
    DetailsComponent,
    LabelledCheckboxComponent,
    SliderComponent,
    InputComponent,
  ],
})
export class EntityFeatureSettingsMeshComponent implements OnDestroy {
  #babylon = inject(BabylonService);
  entitySettings = inject(EntitySettingsService);
  processing = inject(ProcessingService);

  boundingBoxVisibility = signal(false);
  boundingBoxMeshesVisibility = signal(false);
  localAxisVisibility = signal(false);
  worldAxisVisibility = signal(false);
  groundVisibility = signal(false);
  groundScalingFactor = signal(1);
  localAxisScalingFactor = signal(1);
  worldAxisScalingFactor = signal(1);
  rotationGizmoActive = signal(false);
  groundColor = signal<IColor>({ r: 255, g: 255, b: 255, a: 1 });

  mirroredAxes = computed(() => {
    const settings = this.processing.settings().localSettings;
    const scale = settings.scale;
    const mirroredAxes: string[] = [];
    if (scale.x < 0) mirroredAxes.push('X');
    if (scale.y < 0) mirroredAxes.push('Y');
    if (scale.z < 0) mirroredAxes.push('Z');
    return mirroredAxes.length > 0 ? mirroredAxes.join(', ') : '';
  });

  public completeMeshSettings() {
    this.resetVisualUIMeshSettingsHelper();
    this.entitySettings.completeMeshSettings();
    this.rotationGizmoActive.set(false);
  }

  ngOnDestroy() {
    this.rotationGizmoActive.set(false);
    this.entitySettings.setRotationGizmoEnabled(false);
  }

  public async setBackgroundColor(color: IColor) {
    this.processing.localSettings.update(s => ({
      ...s,
      background: { ...s.background, color },
    }));
    this.entitySettings.loadBackgroundSettings();
  }
  // ________Mesh Settings__________

  // Scaling
  public async handleChangeDimension(value: number) {
    const { scale } = this.processing.localSettings();
    const signX = scale.x >= 0 ? 1 : -1;
    const signY = scale.y >= 0 ? 1 : -1;
    const signZ = scale.z >= 0 ? 1 : -1;
    this.processing.localSettings.update(s => ({
      ...s,
      scale: {
        x: Math.abs(value) * signX,
        y: Math.abs(value) * signY,
        z: Math.abs(value) * signZ,
      },
    }));
    this.entitySettings.loadScaling();
  }

  // Mirror
  public async handleMirrorAxis(axis: 'x' | 'y' | 'z' | 'reset') {
    this.processing.localSettings.update(s => {
      const { scale } = s;
      if (axis === 'reset') {
        return {
          ...s,
          scale: { x: Math.abs(scale.x), y: Math.abs(scale.y), z: Math.abs(scale.z) },
        };
      }
      return { ...s, scale: { ...scale, [axis]: scale[axis] * -1 } };
    });
    this.entitySettings.loadScaling();
  }

  // Rotation
  public async setRotation(axis: 'x' | 'y' | 'z' | 'xyz_reset', degree: number) {
    this.processing.localSettings.update(s => {
      const rotation = { ...s.rotation };
      if (axis === 'xyz_reset') {
        rotation.x = 0;
        rotation.y = 0;
        rotation.z = 0;
      } else {
        rotation[axis] = degree;
      }
      return { ...s, rotation };
    });
    this.entitySettings.loadRotation();
  }

  public toggleRotationGizmo(enabled: boolean) {
    this.rotationGizmoActive.set(enabled);
    this.entitySettings.setRotationGizmoEnabled(enabled);
  }

  // _____ Helpers for Mesh Settings _______
  public resetVisualUIMeshSettingsHelper() {
    const meshes = this.processing.meshes();
    if (!meshes) {
      console.error('Center missing', this);
      return;
    }
    this.setBoundingBoxEntityVisibility(false);
    this.setBoundingBoxMeshesVisibility(false);
    this.setAxesVisibility('worldAxis', false);
    this.setScalingFactorAxis(1, 'world');
    this.setAxesVisibility('localAxis', false);
    this.setScalingFactorAxis(1, 'local');
    this.setGroundVisibility(false);
    this.setScalingFactorGround(1);
    this.entitySettings.setGroundMaterial();
    this.groundColor.set({ r: 255, g: 255, b: 255, a: 1 });
    this.resetBackgroundColor();
  }

  public setGroundColor(color: IColor) {
    this.groundColor.set(color);
    this.entitySettings.setGroundMaterial(color);
  }

  public resetBackgroundColor() {
    const settings = this.processing.settings().serverSettings;
    const color = settings.background.color;
    this.processing.serverSettings.set(settings);
    this.entitySettings.setGroundMaterial(color);
  }

  public setScalingFactorAxis(factor: number, space: 'world' | 'local') {
    if (space === 'world') {
      this.worldAxisScalingFactor.set(factor);
      const transformNode = this.#babylon.getScene().getTransformNodesByTags('worldAxis').at(0);
      if (transformNode) transformNode.scaling = new Vector3(factor, factor, factor);
    } else {
      this.localAxisScalingFactor.set(factor);
      const transformNode = this.#babylon.getScene().getTransformNodesByTags('localAxis').at(0);
      if (transformNode) transformNode.scaling = new Vector3(factor, factor, factor);
    }
  }

  public setScalingFactorGround(factor: number | null) {
    const applied = factor || 1;
    if (!this.entitySettings.ground) {
      console.error('Ground missing', this);
      return;
    }
    this.groundScalingFactor.set(applied);
    this.entitySettings.ground.scaling = new Vector3(applied, applied, applied);
  }

  public setBoundingBoxEntityVisibility(enabled: boolean) {
    if (!this.entitySettings.boundingBox) {
      console.error('BoundingBox missing', this);
      return;
    }
    this.boundingBoxVisibility.set(enabled);
    this.entitySettings.boundingBox.visibility = this.boundingBoxVisibility() ? 1 : 0;
  }

  public setBoundingBoxMeshesVisibility(enabled: boolean) {
    const meshes = this.processing.meshes();
    if (!meshes) {
      console.error('Meshes missing', this);
      return;
    }
    this.boundingBoxMeshesVisibility.set(enabled);
    meshes.forEach(mesh => (mesh.showBoundingBox = this.boundingBoxMeshesVisibility()));
  }

  public setAxesVisibility(axis: string, enabled: boolean) {
    if (axis === 'localAxis') {
      this.localAxisVisibility.set(enabled);
    }
    if (axis === 'worldAxis') {
      this.worldAxisVisibility.set(enabled);
    }
    this.visibilityMesh(axis, enabled);
  }

  public setGroundVisibility(enabled: boolean) {
    this.groundVisibility.set(enabled);
    this.visibilityMesh('ground', this.groundVisibility());
  }

  private visibilityMesh(tag: string, visibility: boolean) {
    const scene = this.#babylon.getScene();
    const nodes = scene.getTransformNodesByTags(tag);
    const meshes = scene.getMeshesByTags(tag);
    for (const el of [...nodes, ...meshes]) {
      el.setEnabled(visibility);
    }
  }
}
