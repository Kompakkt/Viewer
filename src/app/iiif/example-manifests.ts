/**
 * Example manifests offered by the IIIF import dialog: the examples of the IIIF 3D Technical
 * Specification Group (https://github.com/IIIF/3d), those of this repository
 * (src/assets/iiif-examples/), for features without an upstream example, and manifests provided
 * by partners (src/assets/iiif-external-examples/), kept as received.
 */

/** Branch of this repository the Kompakkt examples are loaded from. */
export const KOMPAKKT_EXAMPLES_BRANCH = 'main';

const upstream = (path: string) =>
  `https://raw.githubusercontent.com/IIIF/3d/main/manifests/${path}`;
/** raw GitHub URL of a file below src/assets/ of this repository */
const kompakkt = (path: string) =>
  `https://raw.githubusercontent.com/Kompakkt/Viewer/${KOMPAKKT_EXAMPLES_BRANCH}/src/assets/${path}`;

export interface ExampleManifest {
  label: string;
  /** option value in the dialog's select */
  value: string;
  url: string;
}

export interface ExampleManifestGroup {
  label: string;
  manifests: ExampleManifest[];
}

export const EXAMPLE_MANIFEST_GROUPS: ExampleManifestGroup[] = [
  {
    label: '1. Basic Model in Scene',
    manifests: [
      {
        label: 'Single Model',
        value: 'model_origin',
        url: upstream('1_basic_model_in_scene/model_origin.json'),
      },
      {
        label: 'Single Model with background color',
        value: 'model_origin_bgcolor',
        url: upstream('1_basic_model_in_scene/model_origin_bgcolor.json'),
      },
    ],
  },
  {
    label: '2. Cameras',
    manifests: [
      {
        label: 'Model with Explicit Perspective Camera',
        value: 'perspective_camera',
        url: upstream('2_cameras/perspective_camera.json'),
      },
      {
        label: 'Model with Explicit Perspective Camera Looking at an Annotation',
        value: 'positioned_camera_lookat_anno',
        url: upstream('2_cameras/positioned_camera_lookat_anno.json'),
      },
      {
        label: 'Model with Explicit Perspective Camera Looking at a Point',
        value: 'positioned_camera_lookat_point',
        url: upstream('2_cameras/positioned_camera_lookat_point.json'),
      },
      {
        label: 'Choice of Cameras (switchable)',
        value: 'zz_choice_of_cameras',
        url: upstream('2_cameras/zz_choice_of_cameras.json'),
      },
      {
        label: 'Orthographic Camera',
        value: 'zz_orthographic_camera',
        url: upstream('2_cameras/zz_orthographic_camera.json'),
      },
    ],
  },
  {
    label: '3. Lights',
    manifests: [
      {
        label: 'Model with Green AmbientLight',
        value: 'ambient_green_light',
        url: upstream('3_lights/ambient_green_light.json'),
      },
      {
        label: 'Model with DirectionalLight',
        value: 'direction_light_lookat_positioned',
        url: upstream('3_lights/direction_light_lookat_positioned.json'),
      },
      {
        label: 'Model with Rotated DirectionalLight',
        value: 'direction_light_transform_rotate',
        url: upstream('3_lights/direction_light_transform_rotate.json'),
      },
      {
        label: 'Model with Multiple Lights with Intensities and Colors',
        value: 'multiple_lights_with_intensities_and_colors',
        url: upstream('3_lights/multiple_lights_with_intensities_and_colors.json'),
      },
    ],
  },
  {
    label: '4. Transform and Position',
    manifests: [
      {
        label: 'Single Positioned Model',
        value: 'model_position',
        url: upstream('4_transform_and_position/model_position.json'),
      },
      {
        label: 'Model shown normally and mirrored',
        value: 'model_transform_negative_scale_position',
        url: upstream('4_transform_and_position/model_transform_negative_scale_position.json'),
      },
      {
        label: 'Rotated Model',
        value: 'model_transform_rotate_position',
        url: upstream('4_transform_and_position/model_transform_rotate_position.json'),
      },
      {
        label: 'Rotated Translated Model',
        value: 'model_transform_rotate_translate_position',
        url: upstream('4_transform_and_position/model_transform_rotate_translate_position.json'),
      },
      {
        label: 'Translated, Scaled Model with original for comparison',
        value: 'model_transform_scale_position',
        url: upstream('4_transform_and_position/model_transform_scale_position.json'),
      },
      {
        label: 'Scaled, Translated Model with original for comparison',
        value: 'model_transform_scale_translate_position',
        url: upstream('4_transform_and_position/model_transform_scale_translate_position.json'),
      },
      {
        label: 'Translated Rotated Model',
        value: 'model_transform_translate_rotate_position',
        url: upstream('4_transform_and_position/model_transform_translate_rotate_position.json'),
      },
      {
        label: 'Scaled Model with original for comparison',
        value: 'model_transform_translate_scale_position',
        url: upstream('4_transform_and_position/model_transform_translate_scale_position.json'),
      },
      {
        label: 'Whale Cranium and Mandible Positioned',
        value: 'whale_cranium_and_mandible_position',
        url: upstream('4_transform_and_position/whale_cranium_and_mandible_position.json'),
      },
      {
        label: 'glTF rotation property demonstration (Tipped Astronaut)',
        value: 'tipped_astronaut',
        url: upstream('4_transform_and_position/tipped_astronaut.json'),
      },
      {
        label: 'glTF rotation property with IIIF transform (Tipped and Rotated Astronaut)',
        value: 'tipped_and_rotated_astronaut',
        url: upstream('4_transform_and_position/tipped_and_rotated_astronaut.json'),
      },
    ],
  },
  {
    label: '5. Nesting',
    manifests: [],
  },
  {
    label: '6. 2D Canvases in Scene',
    manifests: [
      {
        label: 'Scene with a Canvas: Backward',
        value: 'iiif_canvas_with_bgcolor_backward',
        url: upstream('6_2d_canvases_in_scene/iiif_canvas_with_bgcolor_backward.json'),
      },
      {
        label: 'Scene with a Canvas: Forward',
        value: 'iiif_canvas_with_bgcolor_forward',
        url: upstream('6_2d_canvases_in_scene/iiif_canvas_with_bgcolor_forward.json'),
      },
    ],
  },
  {
    label: '7. Excluding Model Features',
    manifests: [],
  },
  {
    label: '8. Scenes with Duration',
    manifests: [],
  },
  {
    label: '9. Commenting Annotations',
    manifests: [
      {
        label: 'Single Model with Comment Annotations',
        value: 'astronaut_comment',
        url: upstream('9_commenting_annotations/astronaut_comment.json'),
      },
      {
        label: 'Single Model with Multilingual Comment Annotations',
        value: 'astronaut_multilingual_comment',
        url: upstream('9_commenting_annotations/astronaut_multilingual_comment.json'),
      },
      {
        label: 'Whale Cranium and Mandible with Point Comment Annotation',
        value: 'whale_comment',
        url: upstream('9_commenting_annotations/whale_comment.json'),
      },
      {
        label: 'Whale Cranium and Mandible with Point Comment Annotation and Camera',
        value: 'whale_comment_camera',
        url: upstream('9_commenting_annotations/whale_comment_camera.json'),
      },
      {
        label: 'Whale Cranium and Mandible with Point Comment Annotation Oriented Toward Camera',
        value: 'whale_comment_label_body_position',
        url: upstream('9_commenting_annotations/whale_comment_label_body_position.json'),
      },
      {
        label:
          'Whale Cranium and Mandible with Point Comment Annotation Oriented Toward Camera (2)',
        value: 'whale_comment_label_body_position_rotate',
        url: upstream('9_commenting_annotations/whale_comment_label_body_position_rotate.json'),
      },
      {
        label:
          'Whale Cranium and Mandible with Point and 2D Shape Comment Annotations (shape shown as a point)',
        value: 'whale_comment_point_polygon',
        url: upstream('9_commenting_annotations/whale_comment_point_polygon.json'),
      },
    ],
  },
  {
    label: '10. Activating Annotations',
    manifests: [
      {
        label:
          'Single Model with Comment Annotations and Custom Views Per Annotation (Activating Scope)',
        value: 'astronaut_comment_activating_scope',
        url: upstream('10_activating_annotations/astronaut_comment_activating_scope.json'),
      },
      {
        label:
          'Single Model with Comment Annotations and Custom Views Per Annotation (Activating Motivation)',
        value: 'astronaut_comment_activating_motivation',
        url: upstream('10_activating_annotations/astronaut_comment_activating_motivation.json'),
      },
      {
        label:
          'Whale Cranium and Mandible with Comment Annotations and Custom Per-Anno Views (Activating Annotation)',
        value: 'whale_comment_activating_annotation',
        url: upstream('10_activating_annotations/whale_comment_activating_annotation.json'),
      },
    ],
  },
  {
    // Examples of this repository (src/assets/iiif-examples/), for features without an upstream example
    label: 'Kompakkt Examples',
    manifests: [
      {
        label: 'Single Model with an External Comment Page',
        value: 'kompakkt_external_annotation_pages',
        url: kompakkt('iiif-examples/external-annotation-pages/manifest.json'),
      },
      {
        label: 'Whale with Comments that Show and Hide Parts (Activating Actions)',
        value: 'kompakkt_activating_show_hide',
        url: kompakkt('iiif-examples/activating-show-hide/manifest.json'),
      },
    ],
  },
  {
    // Light switch manifests of the IIIF 3D TSG and Smithsonian Voyager (src/assets/iiif-external-examples/lightswitch/),
    // kept as received, and Kompakkt's light switch with sound (src/assets/iiif-interaction-examples/). Their
    // activating annotations have List bodies, which the IIIF Presentation Validator does not accept yet.
    label: 'Interactions: Light Switch',
    manifests: [
      {
        label: 'Light switch: clicking the switch turns a light on and off',
        value: 'lightswitch',
        url: kompakkt('iiif-external-examples/lightswitch/lightswitch.json'),
      },
      {
        label: 'Animated light switch: the switch also plays its animation',
        value: 'lightswitch_animated',
        url: kompakkt('iiif-external-examples/lightswitch/lightswitch-animated.json'),
      },
      {
        label: 'Animated light switch, triggered by the comment',
        value: 'lightswitch_animated_anno',
        url: kompakkt('iiif-external-examples/lightswitch/lightswitch-animated-anno.json'),
      },
      {
        label: 'Light switch (Voyager Story export)',
        value: 'voyager_lightswitch',
        url: kompakkt('iiif-external-examples/lightswitch/voyager_iiif_lightswitch.json'),
      },
      {
        label: 'Animated light switch (Voyager Story export)',
        value: 'voyager_lightswitch_anim',
        url: kompakkt('iiif-external-examples/lightswitch/voyager_iiif_lightswitch_anim.json'),
      },
      {
        label: 'Light switch with sound: it clicks, and the lamp hums while it is on',
        value: 'kompakkt_lightswitch_audio',
        url: kompakkt('iiif-interaction-examples/lightswitch-audio/manifest.json'),
      },
      {
        label:
          'Light switch on a timeline: the lamp turns on at 2 s, hums 4–10 s, turns off at 12 s',
        value: 'kompakkt_lightswitch_timeline',
        url: kompakkt('iiif-interaction-examples/lightswitch-timeline/manifest.json'),
      },
    ],
  },
];
