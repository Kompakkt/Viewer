import type { IAgent, IAnnotation, ICameraPerspective } from '@kompakkt/common';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { cartesianToArcRotate, pointToBabylon, type Vec3 } from './coordinates';
import { rotateDirection } from './placement';
import type { IIIFCameraItem, IIIFComment } from './model';

/** Value that cameraManager.getInitialPosition() returns for ArcRotate cameras. */
export const ARC_ROTATE_CAMERA_TYPE = 'arcRotateCam';

const KOMPAKKT_SOFTWARE = {
  _id: 'kompakkt',
  type: 'software',
  name: 'Kompakkt',
  homepage: 'https://github.com/Kompakkt/Kompakkt',
} as IAgent;

const KOMPAKKT_PERSON = { _id: 'kompakkt', type: 'person', name: 'Kompakkt' } as IAgent;

/** Kompakkt perspective from camera position and target, both in Babylon space. */
export const perspectiveFromPoints = (position: Vec3, target: Vec3): ICameraPerspective => {
  const { alpha, beta, radius } = cartesianToArcRotate(position, target);
  return {
    cameraType: ARC_ROTATE_CAMERA_TYPE,
    position: { x: alpha, y: beta, z: radius },
    target: { ...target },
    preview: '',
  };
};

/**
 * Perspective from a IIIF camera (all points in IIIF space).
 *
 * - Position: the target's PointSelector, otherwise the sum of the TranslateTransforms.
 * - Target: the `lookAt` point. Without one, a camera with RotateTransforms looks along its
 *   rotated view direction (-z, as IIIF cameras do by default); Kompakkt's orbit camera then
 *   targets the point on that view ray closest to `fallbackTarget` (the comment point).
 *   Without rotation, the camera targets `fallbackTarget`.
 */
export const perspectiveFromCamera = (
  camera: IIIFCameraItem,
  fallbackTarget: Vec3,
): ICameraPerspective | undefined => {
  const translates = camera.transforms.filter(t => t.kind === 'translate');
  const iiifPosition =
    camera.position ??
    (translates.length
      ? translates.reduce(
          (sum, t) => ({ x: sum.x + t.value.x, y: sum.y + t.value.y, z: sum.z + t.value.z }),
          { x: 0, y: 0, z: 0 },
        )
      : undefined);
  if (!iiifPosition) return undefined;
  const position = pointToBabylon(iiifPosition);
  if (camera.lookAtPoint)
    return perspectiveFromPoints(position, pointToBabylon(camera.lookAtPoint));

  const fallback = pointToBabylon(fallbackTarget);
  if (!camera.transforms.some(t => t.kind === 'rotate'))
    return perspectiveFromPoints(position, fallback);

  const origin = new Vector3(position.x, position.y, position.z);
  const direction = rotateDirection(new Vector3(0, 0, -1), camera.transforms);
  const toPoint = new Vector3(fallback.x, fallback.y, fallback.z).subtract(origin);
  // Distance along the view ray to the point nearest the comment; if the comment lies behind the
  // camera, keep the view direction and use the distance to the comment instead.
  const along = Vector3.Dot(toPoint, direction);
  const distance = along > 1e-6 ? along : toPoint.length() || 1;
  const target = origin.add(direction.scale(distance));
  return perspectiveFromPoints(position, { x: target.x, y: target.y, z: target.z });
};

/** Camera at `distance` along `normal` in front of `target` (both in Babylon space). */
export const perspectiveAlongNormal = (
  target: Vec3,
  normal: Vec3,
  distance: number,
): ICameraPerspective => {
  const length = Math.hypot(normal.x, normal.y, normal.z) || 1;
  const position = {
    x: target.x + (normal.x / length) * distance,
    y: target.y + (normal.y / length) * distance,
    z: target.z + (normal.z / length) * distance,
  };
  return perspectiveFromPoints(position, target);
};

export const commentToAnnotation = (
  comment: IIIFComment,
  ranking: number,
  perspective: ICameraPerspective,
  referenceNormal: Vec3,
): IAnnotation =>
  ({
    _id: comment.annotationId,
    identifier: comment.annotationId,
    ranking,
    validated: true,
    created: new Date().toISOString(),
    motivation: 'defaultMotivation',
    creator: KOMPAKKT_PERSON,
    lastModifiedBy: KOMPAKKT_PERSON,
    generator: KOMPAKKT_SOFTWARE,
    body: {
      type: 'annotation',
      content: {
        type: 'text',
        title: comment.title,
        description: comment.description,
        relatedPerspective: perspective,
      },
    },
    target: {
      source: { relatedEntity: 'standalone', relatedCompilation: '' },
      selector: {
        referencePoint: pointToBabylon(comment.point),
        referenceNormal,
      },
    },
  }) as IAnnotation;
