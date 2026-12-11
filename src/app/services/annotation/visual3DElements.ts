import {
  Camera,
  Mesh,
  MeshBuilder,
  Scene,
  Space,
  StandardMaterial,
  Tags,
  TransformNode,
  Vector3,
} from '@babylonjs/core';

export const createMarkerName = (id: string) => `${id}_marker`;

/** Radius of the HTML marker on screen (annotation-marker.component: 32 px) */
const MARKER_SCREEN_RADIUS = 16;

/** Size of a CSS pixel in world units at the marker's distance from the camera. */
const worldUnitsPerPixel = (scene: Scene, camera: Camera, position: Vector3) => {
  const engine = scene.getEngine();
  const height = engine.getRenderingCanvas()?.clientHeight || engine.getRenderHeight();
  if (!height) return undefined;
  if (camera.mode === Camera.ORTHOGRAPHIC_CAMERA) {
    return ((camera.orthoTop ?? 0) - (camera.orthoBottom ?? 0)) / height || undefined;
  }
  const distance = Vector3.Distance(camera.globalPosition, position);
  return (2 * distance * Math.tan(camera.fov / 2)) / height;
};

export const createMarker = (scene: Scene, id: string, position?: Vector3, normal?: Vector3) => {
  const radius = 0.1;
  const mat = new StandardMaterial(`${id}_material`, scene);
  mat.alpha = 0;
  const markerName = createMarkerName(id);
  const marker = MeshBuilder.CreateDisc(markerName, { radius }, scene);
  Tags.AddTagsTo(marker, 'marker');
  Tags.AddTagsTo(marker, 'solid_marker');
  Tags.AddTagsTo(marker, id);
  Tags.AddTagsTo(marker, markerName);
  if (position && normal) {
    marker.position = position;
    // TODO: Discuss if this is needed
    // When uncommented, this breaks the IIIF example
    // If its needed, the distance parameter should be relative to the model size
    marker.translate(normal, 1 / 1_000, Space.LOCAL);
  }
  marker.billboardMode = Mesh.BILLBOARDMODE_ALL;
  marker.material = mat;
  marker.renderingGroupId = 1;

  marker.occlusionType = Mesh.OCCLUSION_TYPE_OPTIMISTIC;
  marker.occlusionQueryAlgorithmType = Mesh.OCCLUSION_ALGORITHM_TYPE_ACCURATE;

  // The invisible disc is the marker's pick area: keep it as large on screen as the HTML marker,
  // so that it neither covers small objects nor shrinks to nothing on large ones.
  const resize = scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera;
    if (!camera) return;
    const perPixel = worldUnitsPerPixel(scene, camera, marker.getAbsolutePosition());
    // Markers are parented (to the 'center' mesh), whose scaling must be undone.
    const parentScale = Math.abs((marker.parent as TransformNode | null)?.absoluteScaling.x ?? 1);
    if (perPixel && parentScale) {
      marker.scaling.setAll((MARKER_SCREEN_RADIUS * perPixel) / radius / parentScale);
    }
  });
  marker.onDisposeObservable.addOnce(() => scene.onBeforeRenderObservable.remove(resize));

  return marker;
};
