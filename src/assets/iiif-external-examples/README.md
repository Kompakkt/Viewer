# External IIIF example manifests

Manifests provided by partners, kept exactly as received (IDs, formatting and all). They are listed in the
viewer's IIIF import panel (`src/app/iiif/example-manifests.ts`) and serve as reference input for features
that are still being implemented.

Unlike `src/assets/iiif-examples/`, this folder is **not** checked by the IIIF Presentation Validator in CI:
the manifests use features that are ahead of the current 4.0 schema.

## `lightswitch/`

Interactive light switch, provided by the IIIF 3D Technical Specification Group / Smithsonian Voyager team.
The model is `https://smithsonian.github.io/voyager-dev/models/light_switch.glb`.

- `lightswitch.json`: close to the specification example
  ([Interactive 3D light switch](https://iiif.io/api/presentation/4.0/#interactive-3d-light-switch)), with an
  additional light, so that the scene is not completely dark when the switchable light is off.
- `lightswitch-animated.json`: as above, plus `start` actions that play the switch animation (glTF animation
  `SwitchAction`) through an `AnimationSelector`. The selector's `speed` (`1` / `-1`, to play the animation
  backwards) is not part of the specification (yet).
- `lightswitch-animated-anno.json`: as above, but the commenting annotation, not the model, is the element that
  triggers the `activating` annotations.
- `voyager_iiif_lightswitch.json`, `voyager_iiif_lightswitch_anim.json`: the first two manifests, exported from
  the Voyager Story authoring tool. Voyager adds an ImageBasedLight and writes the comment as a `List` of a
  `Choice`; functionally they should be equivalent.

Related specification discussions: [IIIF/api#2502](https://github.com/IIIF/api/issues/2502),
[IIIF/api#2503](https://github.com/IIIF/api/issues/2503).

Known validator errors (IIIF Presentation Validator, version 4.0): the `activating` annotations' bodies of type
`List` (the schema only accepts content resource types) have no `id`; targets of type `SpecificResource` without
`id`; in the Voyager exports, `summary` contains `null`.
